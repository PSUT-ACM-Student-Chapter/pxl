import "server-only";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { db, minidivs, users } from "@/db";
import { atcoderUpcoming } from "./atcoder";
import { board, type BoardId, profile, seasonGains } from "./boards";
import { problemFromLink } from "./ide";
import { hmac, safeEqual } from "./crypto";
import { dailyView } from "./daily";
import { api, COLOR, type Embed, getDiscordConfig, md, pinMessage, postOrEdit, saveDiscordConfig, setupChannels, SITE } from "./discord";
import { duelCommand, GIMME_TOPICS, gimmeCommand, questCommand } from "./discord-play";
import { GRAPH_KINDS } from "./graph-kinds";
import { ownedItems, storeCatalog, wallet } from "./store";
import { equippedItem, SLOT_LABELS } from "./store-catalog";
import { contestsState } from "./live";
import * as cf from "./cf";
import { filterSolves, stalk } from "./stalk";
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
const INTEGER = 4;
const BOOLEAN = 5;
const USER = 6;
const ratingOption = (name: string, description: string, required = false) => ({ type: INTEGER, name, description, required, min_value: 800, max_value: 3500 });
/** The four scoreboards (same as the website) and the GIT GUD points periods. */
const BOARD_CHOICES = [
  { id: "gp", name: "GIT GUD points", icon: "★", unit: "GP", hint: "Points from gitguds: harder, faster, no rerolls and combos pay more." },
  { id: "rating", name: "Codeforces rating", icon: "▲", unit: "", hint: "Codeforces rating, with this season's gain." },
  { id: "streak", name: "Streaks", icon: "▶", unit: "days", hint: "Days in a row with at least one new solve." },
  { id: "duel", name: "Duels", icon: "⚔", unit: "", hint: "Duel rating from 1v1 races (everyone starts at 1200)." },
] as const;
const PERIOD_CHOICES = [
  { id: "day", name: "Today", board: "gg-day" },
  { id: "week", name: "This week", board: "gg-week" },
  { id: "month", name: "This month", board: "gg-month" },
  { id: "all", name: "All time", board: "gg-all" },
] as const;

const topicOption = { type: STRING, name: "topic", description: "A topic (optional)", required: false, choices: GIMME_TOPICS.map((t) => ({ name: t, value: t })) };

export const COMMANDS = [
  { name: "rank", description: "Your (or someone's) place on the GIT GUD boards, rating and streak", options: [{ type: USER, name: "member", description: "Someone else (leave empty for you)", required: false }] },
  {
    name: "board",
    description: "The top 10 of a scoreboard",
    options: [
      { type: STRING, name: "name", description: "Which scoreboard", required: true, choices: BOARD_CHOICES.map((b) => ({ name: b.name, value: b.id })) },
      { type: STRING, name: "period", description: "GIT GUD points: today, this week (default), this month or all time", required: false, choices: PERIOD_CHOICES.map((p) => ({ name: p.name, value: p.id })) },
    ],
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
  {
    name: "graph",
    description: "Plot a chart: rating, performance, extremes, speed, solves, topics, gitguds, PSUT or a round",
    options: [
      { type: STRING, name: "chart", description: "Which chart", required: true, choices: GRAPH_KINDS.map((k) => ({ name: k.label, value: k.id })) },
      { type: USER, name: "member", description: "Someone else (leave empty for you)", required: false },
      { type: STRING, name: "handle", description: "Or a Codeforces handle", required: false },
      { type: INTEGER, name: "contest", description: "For \"A round\": the Codeforces contest id (e.g. 2061)", required: false, min_value: 1, max_value: 99999 },
    ],
  },
  {
    name: "stalk",
    description: "What has someone been solving? Works for any Codeforces handle",
    options: [
      { type: USER, name: "member", description: "A Discord member who linked their account (leave empty for you)", required: false },
      { type: STRING, name: "handle", description: "Or any Codeforces handle", required: false },
      { type: STRING, name: "sort", description: "Most recent (default) or hardest first", required: false, choices: [{ name: "Most recent", value: "recent" }, { name: "Hardest", value: "hardest" }] },
      { ...ratingOption("from", "Only problems rated at least this"), min_value: 0 },
      ratingOption("to", "Only problems rated at most this"),
      topicOption,
    ],
  },
  { name: "contests", description: "The next Codeforces rounds, AtCoder contests and Mini Divs" },
  { name: "wrapup", description: "Last week's story: top gitgudders, most solves, hardest solve" },
  { name: "gitgud", description: "Your gitgud: roll a problem, then mark it solved, reroll or abandon", options: [ratingOption("rating", "Roll a new gitgud at this rating (e.g. 1400)"), topicOption] },
  { name: "gimme", description: "A problem you've never solved, to practice or make your gitgud", options: [ratingOption("rating", "Rating (default: your level)"), ratingOption("to", "Up to this rating, for a range"), topicOption] },
  {
    name: "duel",
    description: "Challenge someone to a 1v1 on a random problem neither of you has tried",
    options: [
      { type: USER, name: "opponent", description: "Who to challenge", required: true },
      ratingOption("rating", "Problem rating (e.g. 1400)", true),
      { type: INTEGER, name: "minutes", description: "How long", required: true, choices: [30, 45, 60, 90].map((m) => ({ name: `${m} min`, value: m })) },
      { type: BOOLEAN, name: "rated", description: "Changes duel ratings (default yes)", required: false },
    ],
  },
  { name: "store", description: "Your GIT GUD point wallet and the store's cosmetics and perks" },
  { name: "ide", description: "Open a Codeforces problem in PXL IDE (with its sample tests if anyone imported them)", options: [{ type: STRING, name: "problem", description: "A problem link or code, e.g. 1754A", required: true }] },
  { name: "help", description: "Suggest an add-on or report a bug to the committee" },
  { name: "link", description: "Connect your Discord to your PXL Arena account (needed for anything about you)" },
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

export type Reply = { content?: string; embeds?: Embed[]; components?: unknown[]; flags?: number; allowed_mentions?: unknown };
const EPHEMERAL = 64;
type Option = { name: string; value: string | number | boolean };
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

const opt = (i: Interaction, name: string) => {
  const v = i.data?.options?.find((o) => o.name === name)?.value;
  return v === undefined ? undefined : String(v);
};
const num = (i: Interaction, name: string) => {
  const v = opt(i, name);
  return v === undefined ? undefined : Number(v);
};

/** Commands whose replies only the person who ran them sees. */
export const PRIVATE_COMMANDS = new Set(["link", "pings", "gimme", "store", "ide", "help"]);
const linkHint = "Use **/link** to connect your Discord to your PXL Arena account first.";
// /board shows the same four scoreboards as the website's HIGH SCORES page.

/** Commands that answer instantly (no database): /link, /pings, /ide and /help. */
export async function quickReply(i: Interaction): Promise<Reply | null> {
  const name = i.data?.name ?? i.data?.custom_id;
  const user = i.member?.user ?? i.user;
  if (!user) return null;

  if (name === "ide") {
    const key = problemFromLink(opt(i, "problem") ?? "");
    if (!key)
      return { flags: EPHEMERAL, content: "That isn't a Codeforces problem. Paste a link like codeforces.com/problemset/problem/1754/A, or a code like **1754A**." };
    return {
      flags: EPHEMERAL,
      content: `⌨ **${key.replace("-", "")}** in PXL IDE: write it, run the samples, then submit on Codeforces.`,
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open in PXL IDE", url: `${SITE}/ide/open?problem=${key}`, emoji: { name: "⌨️" } }] }],
    };
  }

  if (name === "help") {
    return {
      flags: EPHEMERAL,
      content: "Got an idea for the Arena or found a bug? Tell the committee on the Help page. You'll see when they pick it up or reply.",
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open Help", url: `${SITE}/help`, emoji: { name: "🆘" } }] }],
    };
  }

  if (name === "link") {
    const token = linkToken(user.id, user.global_name || user.username);
    return {
      flags: EPHEMERAL,
      content: `Open this link while signed in to PXL Arena to connect **${md(user.global_name || user.username)}** to your Arena account. It works once, for ${LINK_MINUTES} minutes, and only you can see it.`,
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "Connect to PXL Arena", url: `${SITE}/link/discord?t=${encodeURIComponent(token)}` }] }],
    };
  }

  if (name === "pings" && (i.type === 2 || i.data?.custom_id === "pings")) {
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

  if (name === "gitgud") return questCommand(self.id, num(i, "rating"), opt(i, "topic"));
  if (name === "gimme") return gimmeCommand(self.id, num(i, "rating"), num(i, "to"), opt(i, "topic"));
  if (name === "duel") return duelCommand(self.id, opt(i, "opponent")!, num(i, "rating")!, num(i, "minutes")!, opt(i, "rated") !== "false");

  if (name === "store") {
    const m = await memberByDiscord(self.id);
    if (!m) return { content: linkHint };
    const [w, owned, catalog] = await Promise.all([wallet(m.id), ownedItems(m.id), storeCatalog()]);
    const forSale = catalog.filter((it) => !it.hidden || owned.has(it.id));
    const fields = (["frame", "skin", "effect", "title", "perk"] as const)
      .map((kind) => ({
        name: SLOT_LABELS[kind].toLowerCase().replace(/^./, (c) => c.toUpperCase()),
        value: forSale
          .filter((it) => it.kind === kind)
          .map((it) => `${owned.has(it.id) ? "✅" : it.limited ? "⏳" : "▫️"} ${md(it.name)} · ${it.price} GP`)
          .join("\n"),
        inline: true,
      }))
      .filter((f) => f.value);
    return {
      embeds: [
        {
          title: `🛒 GIT GUD store · ${w.balance} GP to spend`,
          url: `${SITE}/store`,
          color: COLOR.amber,
          description: `Earned ${w.earned} GP, spent ${w.spent}. Spending never lowers your scoreboard points. Buy and put things on in the store on the Arena.`,
          fields,
        },
      ],
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open the store", url: `${SITE}/store`, emoji: { name: "🛒" } }] }],
    };
  }

  if (name === "graph") {
    const chart = GRAPH_KINDS.find((k) => k.id === opt(i, "chart"));
    if (!chart) return { content: "Unknown chart." };
    // The version changes every 10 minutes, so Discord doesn't keep showing an old picture.
    const v = Math.floor(Date.now() / 600_000);
    if (chart.scope === "club") {
      return { embeds: [{ title: "PSUT · rating distribution", url: `${SITE}/leaderboard?view=rating`, color: COLOR.acm, image: { url: `${SITE}/api/graph/${chart.id}?v=${v}` } }] };
    }
    if (chart.scope === "round") {
      const contest = Number(opt(i, "contest"));
      if (!Number.isInteger(contest) || contest < 1) return { content: "Add the round's `contest` id, e.g. `/graph chart:A round contest:2061`." };
      return { embeds: [{ title: `Round ${contest} · rating change by place`, url: `${SITE}/ratings?round=${contest}`, color: COLOR.acm, image: { url: `${SITE}/api/graph/${chart.id}?contest=${contest}&v=${v}` } }] };
    }
    let handle = opt(i, "handle")?.trim() ?? null;
    if (!handle) {
      const target = await memberByDiscord(opt(i, "member") ?? self.id);
      if (!target?.cfHandle) return { content: opt(i, "member") ? "That member hasn't linked their Arena account yet." : linkHint };
      handle = target.cfHandle;
    }
    const [m] = await db.select({ handle: users.cfHandle, hidden: users.hidden }).from(users).where(eq(users.cfHandleLower, handle.toLowerCase()));
    if (!m?.handle || m.hidden) return { content: `No Arena member with the handle **${md(handle)}**.` };
    return {
      embeds: [
        {
          title: `${m.handle} · ${chart.label.toLowerCase()}`,
          url: `${SITE}/u/${encodeURIComponent(m.handle)}`,
          color: COLOR.acm,
          image: { url: `${SITE}/api/graph/${chart.id}?handle=${encodeURIComponent(m.handle)}&v=${v}` },
        },
      ],
    };
  }

  if (name === "stalk") {
    let handle = opt(i, "handle")?.trim() ?? null;
    if (!handle) {
      const target = await memberByDiscord(opt(i, "member") ?? self.id);
      if (!target?.cfHandle) return { content: opt(i, "member") ? "That member hasn't linked their Arena account yet. Try their `handle` instead." : linkHint };
      handle = target.cfHandle;
    }
    if (!cf.HANDLE_RE.test(handle)) return { content: `**${md(handle)}** isn't a Codeforces handle.` };
    const data = await stalk(handle);
    if ("error" in data) return { content: data.error };
    const sort = opt(i, "sort") === "hardest" ? "hardest" : "recent";
    const from = num(i, "from") ?? 0;
    const to = num(i, "to") ?? 4000;
    const tag = opt(i, "topic") ?? "";
    const rows = filterSolves(data.solves, { sort, from, to, tag });
    const q = new URLSearchParams({ handle: data.handle, sort, ...(from ? { from: String(from) } : {}), ...(to < 4000 ? { to: String(to) } : {}), ...(tag ? { tag } : {}) });
    const filters = [from || to < 4000 ? `${from || 800}–${to < 4000 ? to : "∞"}` : "", tag].filter(Boolean).join(" · ");
    return {
      embeds: [
        {
          title: `🔍 ${data.handle} · ${sort === "hardest" ? "hardest" : "latest"} solves`,
          url: `${SITE}/stalk?${q}`,
          color: COLOR.acm,
          description: rows.length
            ? rows
                .slice(0, 10)
                .map((r) => `\`${String(r.rating ?? "?").padStart(4)}\` [${r.key.replace("-", "")} · ${md(r.name)}](${cf.problemUrl(r.key)}) <t:${Math.floor(r.at.getTime() / 1000)}:R>`)
                .join("\n")
            : "Nothing matches. Try fewer filters.",
          footer: {
            text: `${rows.length} of ${data.solves.length} solved problems${filters ? ` · ${filters}` : ""}${data.member ? "" : " · not in the Arena (live from Codeforces)"}`,
          },
        },
      ],
      components: [{ type: 1, components: [{ type: 2, style: 5, label: rows.length > 10 ? `See all ${rows.length} on the Arena` : "Open on the Arena", url: `${SITE}/stalk?${q}`, emoji: { name: "🔍" } }] }],
    };
  }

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
    const [monthBoard, gains] = await Promise.all([board("gg-month"), seasonGains()]);
    const monthRank = monthBoard.findIndex((r) => r.id === m.id) + 1 || null;
    const gain = gains.get(m.id);
    const fields = [
      { name: "GP this week", value: p.weekRank ? `#${p.weekRank} · ${p.gp.week} GP` : `${p.gp.week} GP`, inline: true },
      { name: "GP this month", value: monthRank ? `#${monthRank} · ${p.gp.month} GP` : `${p.gp.month} GP`, inline: true },
      { name: "Streak", value: `${p.streak} day${p.streak === 1 ? "" : "s"} (best ${p.bestStreak})`, inline: true },
      {
        name: "Rating",
        value: m.cfRating != null ? `${m.cfRating} (max ${m.cfMaxRating ?? m.cfRating}) · ${m.cfRank ?? ""}${gain ? ` · ${gain > 0 ? "+" : ""}${gain} this season` : ""}` : "unrated",
        inline: true,
      },
      { name: "Solved", value: String(p.totalSolved), inline: true },
      { name: "Duels", value: `${m.duelRating} · ${m.duelWins}W ${m.duelLosses}L ${m.duelDraws}D`, inline: true },
    ];
    if (name === "profile") fields.push({ name: "All-time GP", value: `${p.gp.all} GP · ${p.gp.done} gitguds`, inline: true });
    const title = equippedItem(m.equipped, "title");
    return {
      embeds: [
        {
          title: `${m.cfHandle}${title ? ` « ${title.title} »` : ""}${m.batch ? ` · batch ${m.batch}` : ""}`,
          url: `${SITE}/u/${encodeURIComponent(m.cfHandle!)}`,
          color: COLOR.acm,
          fields,
        },
      ],
    };
  }

  if (name === "board") {
    // Older registrations sent board ids like gg-month; map them to the four boards.
    const raw = opt(i, "name") ?? "gp";
    const old: Record<string, [string, string]> = { "gg-day": ["gp", "day"], "gg-week": ["gp", "week"], "gg-month": ["gp", "month"], "gg-all": ["gp", "all"], improved: ["rating", "week"], pace: ["gp", "week"], zzz: ["gp", "week"] };
    const [view, oldPeriod] = old[raw] ?? [raw, undefined];
    const meta = BOARD_CHOICES.find((b) => b.id === view);
    if (!meta) return { content: "Unknown scoreboard." };
    const period = PERIOD_CHOICES.find((p) => p.id === (opt(i, "period") ?? oldPeriod)) ?? PERIOD_CHOICES.find((p) => p.id === "week")!;
    const id: BoardId = view === "gp" ? period.board : (view as BoardId);
    const [rows, gains] = await Promise.all([board(id).then((r) => r.slice(0, 10)), view === "rating" ? seasonGains() : null]);
    const value = (r: { id: string; value: number }) => {
      const g = gains?.get(r.id);
      const unit = meta.unit === "days" && r.value === 1 ? "day" : meta.unit;
      return `${r.value}${unit ? ` ${unit}` : ""}${g ? ` (${g > 0 ? "+" : ""}${g} this season)` : ""}`;
    };
    return {
      embeds: [
        {
          title: `${meta.icon} ${meta.name.toUpperCase()}${view === "gp" ? ` · ${period.name.toUpperCase()}` : ""}`,
          url: `${SITE}/leaderboard?view=${view}${view === "gp" ? `&period=${period.id}` : ""}`,
          color: COLOR.amber,
          description: rows.length ? rows.map((r, n) => `\`${String(n + 1).padStart(2)}\` **${md(r.handle)}** · ${value(r)}`).join("\n") : "Nobody here yet. Be the first!",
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
          footer: { text: "New problems every day at midnight, Amman time." },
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

// ---------------------------------------------------------------------------
// The pinned guide (#arena-commands) and welcome (#arena-announcements)
// ---------------------------------------------------------------------------

/** The commands guide, as Discord markdown (each message under Discord's 2000-character limit). */
function guideMessages(arena: string, announce: string) {
  return [
    `# 🎮 PXL Arena commands
Type these in <#${arena}>. They follow the website's menus: **play**, **compete**, **ranks** and **code**. Your **/gimme** picks, **/store**, **/ide**, **/help**, **/link** and **/pings** are private: only you see them. Gitguds are public, so everyone sees what you're grinding (only you can press their buttons).

## 🔗 Start here
**\`/link\`** Connect your Discord to your PXL Arena account. Do it once; everything about *you* needs it.
**\`/pings\`** Turn **@Arena** pings on or off: the Daily Gud every midnight, the weekly winners and Arena announcements.

## ▶ Play
**\`/gitgud\`** \`rating\` \`topic\` Your gitgud: a problem to solve for GP. Roll one, then **✔ I solved it** to cash in, **🔁 Reroll** or **✖ Abandon**.
**\`/gimme\`** \`rating\` \`to\` \`topic\` A problem you've never solved. One click makes it your gitgud.
**\`/daily\`** Today's 4 Daily Gud problems and who took first blood.
**\`/duel\`** \`@opponent\` \`rating\` \`minutes\` A 1v1 on a problem neither of you has tried. They get **Accept / Decline** buttons.

## 🏁 Compete
**\`/contests\`** Upcoming Codeforces rounds, AtCoder contests and Mini Divs, in your own time zone.
**\`/wrapup\`** Last week's story: top gitgudders, most solves, hardest solve.`,
    `## 🏆 Ranks
**\`/board\`** \`name\` \`period\` The top 10 of a scoreboard: **GIT GUD points** (today, this week, this month or all time), **Codeforces rating** (with this season's gain), **streaks** or **duels**.
**\`/rank\`** \`@member\` Where you (or someone) stand: GP this week and month, streak, rating, duels.
**\`/profile\`** \`@member\` or \`handle\` Anyone's Arena profile card.
**\`/graph\`** \`chart\` A chart as a picture: rating, performance, extremes, solve speed, difficulty, solves over time, total solved, topics, activity, gitgud history, PSUT's rating distribution, or a round's rating changes by place (with \`contest\`).
**\`/stalk\`** \`@member\` or \`handle\` What someone has been solving: latest or hardest, by rating and topic. Works for any Codeforces handle.

## ⌨ Code
**\`/ide\`** \`problem\` Open a Codeforces problem in PXL IDE (paste its link or a code like 1754A), with its sample tests if anyone imported them.

## 🛒 You
**\`/store\`** Your GP wallet and the store's frames, avatar skins, name glows, titles and perks. Spending never lowers your scoreboard points.
**\`/help\`** Suggest an add-on or report a bug to the committee.

## 📡 What PXL posts by itself
In <#${arena}>: the **Daily Gud** at midnight Amman time (pings @Arena), 🩸 **first bloods**, the **weekly and monthly winners** (pings @Arena), finished **duels** and **Mini Divs**. In <#${announce}>: **Codeforces / AtCoder rounds** when they're announced, a ☀ digest of the day's rounds each morning, and 🚨 1 hour before each round (both ping @Arena). Every round is also under the server's **Events**: mark it *Interested* and Discord reminds you when it starts. Talk about any of them in the post's thread.

-# Everything here is also on the website: ${SITE} · Your progress is the same in both places.`,
  ];
}

/**
 * Post the commands guide in #arena-commands and pin it. If all of its
 * messages are still there they're edited in place; if any was deleted, the
 * leftovers are removed and the whole guide is posted fresh, in order.
 */
export async function publishGuide() {
  let config = await getDiscordConfig();
  if (!config.guildId) throw new Error("Pick the server first.");
  if (!config.guideChannelId) config = await setupChannels(config.guildId);
  const channel = config.guideChannelId!;
  const messages = guideMessages(config.arenaChannelId!, config.announceChannelId ?? config.arenaChannelId!);
  const old = config.guideMessageIds;
  const exists = await Promise.all(old.map((id) => api(`/channels/${channel}/messages/${id}`).then(() => true, () => false)));
  const inPlace = old.length === messages.length && exists.every(Boolean);
  if (!inPlace) await Promise.all(old.filter((_, n) => exists[n]).map((id) => api(`/channels/${channel}/messages/${id}`, { method: "DELETE" }).catch(() => {})));
  const ids: string[] = [];
  for (const [n, content] of messages.entries()) ids.push(await postOrEdit(channel, inPlace ? old[n] : null, { content }));
  await saveDiscordConfig({ guideMessageIds: ids });
  const pinned = await pinMessage(channel, ids[0]);
  return { pinned, channel };
}

/** Post (or update) the welcome announcement with the pings button in #arena-announcements, and pin it. */
export async function publishWelcome() {
  const config = await getDiscordConfig();
  if (!config.announceChannelId || !config.arenaChannelId) throw new Error("Create the channels first (step 4).");
  const guide = config.guideChannelId ? `<#${config.guideChannelId}>` : "/help";
  const id = await postOrEdit(config.announceChannelId, config.welcomeMessageId, {
    embeds: [
      {
        title: "👾 PXL Arena is on Discord",
        color: COLOR.acm,
        description: [
          "**PXL** is the PSUT ACM Arena's bot. It brings the Arena here:",
          "",
          `☀ A new **Daily Gud** every day at midnight (Amman time) in <#${config.arenaChannelId}>`,
          "🩸 First bloods, 🏆 weekly winners, ⚔ duels and ◷ Mini Divs as they happen",
          "⚑ Your **gitguds**, problem picks and duels with slash commands",
          "",
          "**Get started**",
          `1. Type **/link** in <#${config.arenaChannelId}> to connect your Arena account.`,
          "2. Press **🔔 Arena pings** below so the Daily Gud reminds you every morning not to slack.",
          `3. Every command is explained in ${guide}.`,
        ].join("\n"),
        footer: { text: "Press the button again anytime to turn pings off." },
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 1, label: "Arena pings on / off", emoji: { name: "🔔" }, custom_id: "pings" },
          { type: 2, style: 5, label: "Open PXL Arena", url: SITE },
        ],
      },
    ],
  });
  await saveDiscordConfig({ welcomeMessageId: id });
  return { pinned: await pinMessage(config.announceChannelId, id) };
}
