import "server-only";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { db, minidivs, users } from "@/db";
import { SCOREBOARDS } from "@/components/sections";
import { atcoderUpcoming } from "./atcoder";
import { board, type BoardId, profile } from "./boards";
import { hmac, safeEqual } from "./crypto";
import { dailyView } from "./daily";
import { api, COLOR, type Embed, getDiscordConfig, md, SITE } from "./discord";
import { contestsState } from "./live";
import { weekStart } from "./scoring";
import { wrapup } from "./wrapup";

// The PXL bot, phase 2: slash commands. Discord sends each command to
// /api/discord/interactions (set as the app's "Interactions Endpoint URL");
// this file checks the signature and builds the replies. Commands are
// registered on the club server from /admin → DISCORD.

// The application's public key (Developer Portal → General Information). It is
// public by design: it only lets us check that a request really came from Discord.
const PUBLIC_KEY = process.env.DISCORD_PUBLIC_KEY ?? "aeac83523a13cfc892755412fd49d7a617f4bb14e7dca93226ea0f5ac4fc720d";

/** Is this request really from Discord? (Ed25519 over timestamp + body; replays older than 5 minutes are refused.) */
export async function verifyInteraction(body: string, signature: string | null, timestamp: string | null) {
  if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature) || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  try {
    const key = await crypto.subtle.importKey("raw", Buffer.from(PUBLIC_KEY, "hex"), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, Buffer.from(signature, "hex"), new TextEncoder().encode(timestamp + body));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Command definitions (registered with Discord from /admin)
// ---------------------------------------------------------------------------

const STRING = 3;
const USER = 6;

export const COMMANDS = [
  { name: "rank", description: "Your (or someone's) place on the GIT GUD boards, rating and streak", options: [{ type: USER, name: "member", description: "Someone else (leave empty for you)", required: false }] },
  {
    name: "board",
    description: "The top 10 of a scoreboard",
    options: [{ type: STRING, name: "name", description: "Which scoreboard", required: true, choices: SCOREBOARDS.map((b) => ({ name: b.label.toLowerCase(), value: b.id })) }],
  },
  { name: "daily", description: "Today's Daily Gud problems and their first bloods" },
  {
    name: "profile",
    description: "An Arena profile card",
    options: [
      { type: USER, name: "member", description: "A Discord member who linked their account", required: false },
      { type: STRING, name: "handle", description: "Or a Codeforces handle", required: false },
    ],
  },
  { name: "contests", description: "The next Codeforces rounds, AtCoder contests and Mini Divs" },
  { name: "wrapup", description: "Last week's story: top gitgudders, most solves, hardest solve" },
  { name: "link", description: "Connect your Discord to your PXL Arena account (needed for /rank and /pings)" },
  { name: "pings", description: "Turn @Arena pings on or off for yourself (daily drop, winners, announcements)" },
];

/** Register (replace) the commands on the club server. Server commands show up instantly. */
export async function registerCommands() {
  const config = await getDiscordConfig();
  if (!config.guildId) throw new Error("Pick the server first.");
  const app = await api<{ id: string }>("/oauth2/applications/@me");
  const saved = await api<unknown[]>(`/applications/${app.id}/guilds/${config.guildId}/commands`, { method: "PUT", body: COMMANDS });
  return saved.length;
}

// ---------------------------------------------------------------------------
// Linking a Discord account to an Arena account
// ---------------------------------------------------------------------------

const LINK_MINUTES = 15;

/** A one-time link (valid 15 minutes) that connects this Discord user to whoever opens it signed in to the Arena. */
export function linkToken(discordId: string, username: string) {
  const exp = Date.now() + LINK_MINUTES * 60_000;
  const name = Buffer.from(username).toString("base64url");
  return `${discordId}.${exp}.${name}.${hmac(`discord-link:${discordId}:${exp}:${name}`)}`;
}

export function readLinkToken(token: string) {
  const [id, exp, name, sig] = token.split(".");
  if (!id || !/^\d{5,25}$/.test(id) || !exp || !name || !sig) return null;
  if (!safeEqual(sig, hmac(`discord-link:${id}:${exp}:${name}`))) return null;
  if (Number(exp) < Date.now()) return null;
  return { discordId: id, username: Buffer.from(name, "base64url").toString() };
}

async function memberByDiscord(discordId: string) {
  const [m] = await db.select().from(users).where(and(eq(users.discordId, discordId), eq(users.banned, false)));
  return m ?? null;
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

export type Reply = { content?: string; embeds?: Embed[]; components?: unknown[]; flags?: number };
const EPHEMERAL = 64;
type Option = { name: string; value: string };
export type Interaction = {
  type: number;
  id: string;
  token: string;
  application_id: string;
  guild_id?: string;
  data?: { name?: string; custom_id?: string; options?: Option[] };
  member?: { user: { id: string; username: string; global_name?: string | null }; roles: string[] };
  user?: { id: string; username: string; global_name?: string | null };
};

const opt = (i: Interaction, name: string) => i.data?.options?.find((o) => o.name === name)?.value;
const linkHint = "Use **/link** to connect your Discord to your PXL Arena account first.";
const UNITS: Record<string, string> = { "gg-week": "GP", "gg-month": "GP", "gg-all": "GP", streak: "days", improved: "", duel: "", rating: "", zzz: "days", pace: "this week" };

/** Commands that answer instantly (no database): /link and /pings. */
export async function quickReply(i: Interaction): Promise<Reply | null> {
  const name = i.data?.name ?? i.data?.custom_id;
  const user = i.member?.user ?? i.user;
  if (!user) return null;

  if (name === "link") {
    const token = linkToken(user.id, user.global_name || user.username);
    return {
      flags: EPHEMERAL,
      content: `Open this link while signed in to PXL Arena to connect **${md(user.global_name || user.username)}** to your Arena account. It works once, for ${LINK_MINUTES} minutes, and only you can see it.`,
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "Connect to PXL Arena", url: `${SITE}/link/discord?t=${encodeURIComponent(token)}` }] }],
    };
  }

  if (name === "pings") {
    const config = await getDiscordConfig();
    if (!config.arenaRoleId || !i.guild_id || !i.member) return { flags: EPHEMERAL, content: "Arena pings aren't set up on this server yet." };
    const has = i.member.roles.includes(config.arenaRoleId);
    await api(`/guilds/${i.guild_id}/members/${user.id}/roles/${config.arenaRoleId}`, { method: has ? "DELETE" : "PUT" });
    return {
      flags: EPHEMERAL,
      content: has
        ? "🔕 Arena pings are **off**. Run /pings (or press the button in #arena) to turn them back on."
        : "🔔 Arena pings are **on**: you'll be pinged for the Daily Gud every morning, weekly winners and Arena announcements. Run /pings again to turn them off.",
    };
  }
  return null;
}

/** Commands that read the Arena's data. Called after Discord has been told "PXL is thinking…". */
export async function slowReply(i: Interaction): Promise<Reply> {
  const name = i.data?.name;
  const self = (i.member?.user ?? i.user)!;

  if (name === "rank" || name === "profile") {
    const handleOpt = opt(i, "handle");
    const memberOpt = opt(i, "member");
    let handle = handleOpt?.trim() ?? null;
    if (!handle) {
      const target = await memberByDiscord(memberOpt ?? self.id);
      if (!target?.cfHandle) return { content: memberOpt ? "That member hasn't linked their Arena account yet." : linkHint };
      handle = target.cfHandle;
    }
    const p = await profile(handle);
    if (!p) return { content: `No Arena member with the handle **${md(handle)}**.` };
    const m = p.member;
    const monthBoard = await board("gg-month");
    const monthRank = monthBoard.findIndex((r) => r.id === m.id) + 1 || null;
    const fields = [
      { name: "Weekly GG", value: p.weekRank ? `#${p.weekRank} · ${p.gp.week} GP` : `${p.gp.week} GP`, inline: true },
      { name: "Monthly GG", value: monthRank ? `#${monthRank} · ${p.gp.month} GP` : `${p.gp.month} GP`, inline: true },
      { name: "Streak", value: `${p.streak} day${p.streak === 1 ? "" : "s"} (best ${p.bestStreak})`, inline: true },
      { name: "Rating", value: m.cfRating != null ? `${m.cfRating} (max ${m.cfMaxRating ?? m.cfRating}) · ${m.cfRank ?? ""}` : "unrated", inline: true },
      { name: "Solved", value: String(p.totalSolved), inline: true },
      { name: "Duels", value: `${m.duelRating} · ${m.duelWins}W ${m.duelLosses}L ${m.duelDraws}D`, inline: true },
    ];
    if (name === "profile") fields.push({ name: "All-time GP", value: `${p.gp.all} GP · ${p.gp.done} quests`, inline: true });
    return { embeds: [{ title: `${m.cfHandle}${m.batch ? ` · batch ${m.batch}` : ""}`, url: `${SITE}/u/${encodeURIComponent(m.cfHandle!)}`, color: COLOR.acm, fields }] };
  }

  if (name === "board") {
    const id = opt(i, "name") as BoardId;
    const meta = SCOREBOARDS.find((b) => b.id === id);
    if (!meta) return { content: "Unknown scoreboard." };
    const rows = (await board(id)).slice(0, 10);
    const unit = UNITS[id] ?? "";
    const value = (v: number) => `${id === "improved" && v > 0 ? "+" : ""}${v}${unit ? ` ${unit}` : ""}`;
    return {
      embeds: [
        {
          title: `${meta.icon} ${meta.label}`,
          url: `${SITE}/leaderboard?board=${id}`,
          color: COLOR.amber,
          description: rows.length ? rows.map((r, n) => `\`${String(n + 1).padStart(2)}\` **${md(r.handle)}** · ${value(r.value)}`).join("\n") : "Nobody here yet. Be the first!",
          footer: { text: meta.hint },
        },
      ],
    };
  }

  if (name === "daily") {
    const v = await dailyView();
    return {
      embeds: [
        {
          title: `☀ DAILY GUD #${v.number}`,
          url: `${SITE}/daily?day=${v.day}`,
          color: COLOR.amber,
          fields: v.tiers.map((t) => ({
            name: `${t.tier} · ${t.problemKey.replace("-", "")}`,
            value: `${md(t.problemName)}\n${t.solvers[0] ? `🩸 ${md(t.solvers[0].handle)}` : "no solver yet"} · ${t.solvers.length} solved`,
            inline: true,
          })),
          footer: { text: "New problems every day at 08:00 Amman." },
        },
      ],
    };
  }

  if (name === "contests") {
    const [state, atcoder, divs] = await Promise.all([
      contestsState(),
      atcoderUpcoming().catch(() => []),
      db.select().from(minidivs).where(and(inArray(minidivs.status, ["lobby", "running"]), gte(minidivs.createdAt, new Date(Date.now() - 30 * 86400_000)))).orderBy(asc(minidivs.startsAt)),
    ]);
    const t = (ms: number) => `<t:${Math.floor(ms / 1000)}:f> (<t:${Math.floor(ms / 1000)}:R>)`;
    const lines = [
      ...state.live.map((c) => `🔴 **LIVE** [${md(c.name)}](https://codeforces.com/contests/${c.id})`),
      ...state.upcoming.slice(0, 5).map((c) => `• [${md(c.name)}](https://codeforces.com/contests/${c.id}) · ${t(c.start)}`),
      ...atcoder.slice(0, 3).map((c) => `• [${md(c.name)}](https://atcoder.jp/contests/${c.id}) · ${t(c.start)}`),
      ...divs.map((d) => `• Mini Div: [${md(d.title)}](${SITE}/minidiv/${d.id})${d.startsAt ? ` · ${t(d.startsAt.getTime())}` : ""}`),
    ];
    return { embeds: [{ title: "📅 Upcoming contests", url: `${SITE}/contests`, color: COLOR.navy, description: lines.join("\n") || "Nothing scheduled right now." }] };
  }

  if (name === "wrapup") {
    const start = weekStart(new Date(weekStart().getTime() - 86400_000));
    const w = await wrapup(start);
    const list = (rows: { handle: string }[], value: (r: never) => string) => rows.map((r, n) => `${["🥇", "🥈", "🥉"][n]} ${md(r.handle)} · ${value(r as never)}`).join("\n") || "—";
    return {
      embeds: [
        {
          title: "≡ Last week's wrap-up",
          url: `${SITE}/wrapup`,
          color: COLOR.phosphor,
          description: `${w.totals.solves} problems solved by ${w.totals.active} PSUT players.`,
          fields: [
            { name: "Top gitgudders", value: list(w.gitgudders, (r: { value: number }) => `${r.value} GP`), inline: true },
            { name: "Most solves", value: list(w.solvers, (r: { n: number }) => String(r.n)), inline: true },
            { name: "Hardest solve", value: w.hardest ? `${md(w.hardest.handle)} · ${w.hardest.problemRating}` : "—", inline: true },
          ],
        },
      ],
    };
  }

  return { content: "Unknown command." };
}
