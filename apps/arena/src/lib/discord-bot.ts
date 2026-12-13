import "server-only";
import { and, asc, eq, gte, inArray, isNull } from "drizzle-orm";
import { db, minidivs, users } from "@/db";
import { atcoderUpcoming } from "./atcoder";
import { board, type BoardId, profile, seasonGains } from "./boards";
import { hmac, safeEqual } from "./crypto";
import { dailyView } from "./daily";
import { api, COLOR, type Embed, getDiscordConfig, linkButton, md, pinMessage, postOrEdit, saveDiscordConfig, setupChannels, SITE, stamp } from "./discord";
import { duelCommand, GIMME_TOPICS, gimmeCommand, questCommand } from "./discord-play";
import { opsCommand } from "./discord-ops";
import type { ModalSubmitRow } from "./discord-ops-ui";
import { DIVISIONS, LETTERS } from "./gitgud";
import { GRAPH_KINDS } from "./graph-kinds";
import { contestsState } from "./live";
import { policyForUser } from "./policy";
import * as cf from "./cf";
import { filterSolves, stalk } from "./stalk";
import { weekStart } from "./scoring";
import { addTask, getSort, setTaskStatus, todoList } from "./todo";
import { DISCORD_BUDGET, findBlock, fitLines, LIMITS, oneLine, openInOrder } from "./todo-rules";
import { wrapup } from "./wrapup";
import { getOrBuildPersonalWrapped, latestLiveWrappedYear, loadDiscordSummaryForUser } from "./wrapped";

// The PXL bot, phase 2: slash commands. Discord sends each command to
// /api/discord/interactions (set as the app's "Interactions Endpoint URL");
// this file checks the signature and builds the replies. Commands are
// registered on the club server from /admin → DISCORD.

// The application's public key (Developer Portal → General Information). It is
// public by design: it only lets us check that a request really came from Discord.
const PUBLIC_KEY = process.env.DISCORD_PUBLIC_KEY?.trim() || "aeac83523a13cfc892755412fd49d7a617f4bb14e7dca93226ea0f5ac4fc720d";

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

const SUBCOMMAND = 1;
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
// BY LETTER, like the website's: two options, since 5 divisions × 8 letters is over Discord's 25 choices.
const divOption = { type: STRING, name: "div", description: "BY LETTER: the division (with letter; replaces rating and topic)", required: false, choices: DIVISIONS.map((d) => ({ name: d.label, value: d.id })) };
const letterOption = { type: STRING, name: "letter", description: "BY LETTER: the problem letter (with div)", required: false, choices: LETTERS.map((l) => ({ name: l, value: l })) };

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
  {
    name: "wrapped",
    description: "Your annual PXL Rewind trading card (Arena + Codeforces + Discord)",
    options: [
      { type: USER, name: "member", description: "Someone else (leave empty for you)", required: false },
      { type: STRING, name: "handle", description: "Or a Codeforces handle", required: false },
    ],
  },
  { name: "gitgud", description: "Your gitgud: roll a problem, then mark it solved, reroll or abandon", options: [ratingOption("rating", "Roll a new gitgud at this rating (e.g. 1400)"), ratingOption("to", "Up to this rating, for a range (hides the exact rating)"), topicOption, divOption, letterOption] },
  { name: "gimme", description: "A problem you've never solved, to practice or make your gitgud", options: [ratingOption("rating", "Rating (default: your level)"), ratingOption("to", "Up to this rating, for a range"), topicOption, divOption, letterOption] },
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
  {
    name: "todo",
    description: "Your private to-do list (only you see the replies)",
    options: [
      {
        type: SUBCOMMAND,
        name: "add",
        description: "Add a task to a block, or as a loose task",
        options: [
          { type: STRING, name: "task", description: "What to study (e.g. flutter 1)", required: true, max_length: LIMITS.title },
          { type: STRING, name: "block", description: "The block's name (e.g. Mid 1); leave empty for a loose task", required: false, max_length: LIMITS.blockName },
        ],
      },
      { type: SUBCOMMAND, name: "list", description: "Your open tasks, numbered", options: [{ type: STRING, name: "block", description: "Only this block (its name)", required: false, max_length: LIMITS.blockName }] },
      { type: SUBCOMMAND, name: "done", description: "Mark a task done, by its number in /todo list", options: [{ type: INTEGER, name: "number", description: "The task's number in /todo list", required: true, min_value: 1, max_value: LIMITS.tasks }] },
    ],
  },
  { name: "help", description: "Suggest an add-on or report a bug to the committee" },
  { name: "link", description: "Connect your Discord to your PXL Arena account (needed for anything about you)" },
  { name: "pings", description: "Turn @Arena pings on or off for yourself (daily drop, winners, announcements)" },
  {
    name: "ops",
    description: "Arena ops control panel: prod rollout, freeze, backup, sync, banner, issues (admins & devs)",
    options: [{ type: BOOLEAN, name: "post", description: "Post the persistent panel to this channel (default: only visible to you)", required: false }],
  },
  {
    name: "issue",
    description: "Open a GitHub issue on PSUT-ACM-Student-Chapter/pxl (admins & devs)",
  },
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
// A subcommand (/todo add) arrives as one option with its own options.
type Option = { name: string; value?: string | number | boolean; options?: Option[] };
export type Interaction = {
  type: number;
  id: string;
  token: string;
  application_id: string;
  guild_id?: string;
  channel_id?: string;
  message?: { id: string };
  data?: { name?: string; custom_id?: string; options?: Option[]; components?: ModalSubmitRow[] };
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

/** The subcommand (/todo add) and its options, if the command has one. */
const subcommand = (i: Interaction) => {
  const sub = i.data?.options?.[0];
  return { name: sub?.name, opt: (name: string) => sub?.options?.find((o) => o.name === name)?.value };
};

/** Commands whose replies only the person who ran them sees (personal auth link and private to-do list). */
export const PRIVATE_COMMANDS = new Set(["link", "todo"]);
const linkHint = "Use **/link** to connect your Discord to your PXL Arena account first.";
// /board shows the same four scoreboards as the website's HIGH SCORES page.

/** Commands that answer instantly (no database): /link, /pings and /help. */
export async function quickReply(i: Interaction): Promise<Reply | null> {
  const name = i.data?.name ?? i.data?.custom_id;
  const user = i.member?.user ?? i.user;
  if (!user) return null;

  if (name === "help") {
    return {
      content: "Got an idea for the Arena or found a bug? Tell the committee on the Help page. You'll see when they pick it up or reply.",
      components: [{ type: 1, components: [linkButton("Open Help", `${SITE}/help`, "🆘")] }],
    };
  }

  if (name === "link") {
    const token = linkToken(user.id, user.global_name || user.username);
    return {
      flags: EPHEMERAL,
      content: `Open this link while signed in to PXL Arena to connect **${md(user.global_name || user.username)}** to your Arena account. It works once, for ${LINK_MINUTES} minutes, and only you can see it.`,
      components: [{ type: 1, components: [linkButton("Connect to PXL Arena", `${SITE}/link/discord?t=${encodeURIComponent(token)}`)] }],
    };
  }

  if (name === "pings" && (i.type === 2 || i.data?.custom_id === "pings")) {
    const config = await getDiscordConfig();
    if (!config.arenaRoleId || !i.guild_id || !i.member) return { flags: EPHEMERAL, content: "Arena pings aren't set up on this server yet." };
    const has = i.member.roles.includes(config.arenaRoleId);
    await api(`/guilds/${i.guild_id}/members/${user.id}/roles/${config.arenaRoleId}`, { method: has ? "DELETE" : "PUT" });
    return {
      // Slash command /pings is public; the pinned button in #arena-announcements stays ephemeral so it doesn't clutter that channel.
      ...(i.type === 2 ? {} : { flags: EPHEMERAL }),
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

  if (name === "ops") return opsCommand(self.id, opt(i, "post") === "true", i.channel_id, i.guild_id);
  if (name === "gitgud") return questCommand(self.id, num(i, "rating"), opt(i, "topic"), num(i, "to"), opt(i, "div"), opt(i, "letter"));
  if (name === "gimme") return gimmeCommand(self.id, num(i, "rating"), num(i, "to"), opt(i, "topic"), opt(i, "div"), opt(i, "letter"));
  if (name === "duel") return duelCommand(self.id, opt(i, "opponent")!, num(i, "rating")!, num(i, "minutes")!, opt(i, "rated") !== "false");

  if (name === "todo") return todoCommand(self.id, subcommand(i));

  if (name === "wrapped") {
    const caller = await memberByDiscord(self.id);
    const callerPolicy = await policyForUser(caller ?? null);
    const gate = callerPolicy.feature("wrapped");
    if (!gate.visible) {
      return { flags: EPHEMERAL, content: gate.message ?? "✨ **PXL Rewind** is currently unavailable." };
    }

    const year = await latestLiveWrappedYear();
    if (!year) {
      return { content: "✨ **PXL Rewind** isn't live yet — stay tuned for the launch!" };
    }

    const handleOpt = opt(i, "handle")?.trim();
    const targetDiscordId = opt(i, "member") ?? self.id;
    let member: { id: string; cfHandle: string | null; hidden: boolean } | null = null;

    if (handleOpt) {
      const [m] = await db
        .select({ id: users.id, cfHandle: users.cfHandle, hidden: users.hidden })
        .from(users)
        .where(and(eq(users.cfHandleLower, handleOpt.toLowerCase()), eq(users.banned, false), isNull(users.testExpiresAt)))
        .limit(1);
      member = m ?? null;
    } else {
      const m = await memberByDiscord(targetDiscordId);
      member = m ? { id: m.id, cfHandle: m.cfHandle, hidden: m.hidden } : null;
    }

    // Linked Arena member → show their Trading Card image + full Rewind button!
    if (member?.cfHandle) {
      const isSelf = !opt(i, "member") && !handleOpt;
      const built = await getOrBuildPersonalWrapped(year, member.id, { allowOnDemandCf: isSelf });
      if (built && (built.snapshot.isPublic || isSelf)) {
        const p = built.payload;
        const isPublicCard = built.snapshot.isPublic;
        const v = Math.floor(Date.now() / 300_000);
        const champLine = p.championTitles.length ? `\n👑 **${year} PXL CHAMPION:** ${p.championTitles.join(" · ")}` : "";
        return {
          ...(isPublicCard ? {} : { flags: EPHEMERAL }),
          embeds: [
            {
              title: `✨ ${p.handle} · PXL Rewind ${year}`,
              url: `${SITE}/wrapped/${year}/${encodeURIComponent(p.handle)}`,
              color: COLOR.acm,
              description: `**${p.archetype.icon} ${p.archetype.title}** — *${p.archetype.tagline}*${champLine}${isPublicCard ? "" : "\n\n*🔒 Only you can see this — switch your Rewind to Shareable to show your Trading Card in Discord.*"}`,
              ...(isPublicCard
                ? { image: { url: `${SITE}/api/wrapped/${year}/card?handle=${encodeURIComponent(p.handle)}&format=og&v=${v}` } }
                : {}),
              footer: { text: `PSUT ACM · PXL Rewind ${year}` },
            },
          ],
          components: [
            {
              type: 1,
              components: [
                linkButton(`Open ${p.handle}'s ${year} Rewind`, `${SITE}/wrapped/${year}/${encodeURIComponent(p.handle)}`, "✨"),
                linkButton(`PSUT Club Wrapped ${year}`, `${SITE}/wrapped/${year}`, "🏆"),
              ],
            },
          ],
        };
      }
      if (built && !built.snapshot.isPublic) {
        return { flags: EPHEMERAL, content: `🔒 **${md(member.cfHandle)}**'s ${year} PXL Rewind is set to private.` };
      }
    }

    // Unlinked Discord member (Growth Hook!) → show Discord teaser + /link CTA!
    if (!handleOpt) {
      const dStats = await loadDiscordSummaryForUser(year, targetDiscordId);
      if (dStats) {
        const parts = [
          `**${dStats.messageCount.toLocaleString()}** messages sent`,
          dStats.reactionsReceived ? `**${dStats.reactionsReceived.toLocaleString()}** reactions earned${dStats.topEmoji ? ` (top: ${dStats.topEmoji})` : ""}` : null,
          dStats.topChannel ? `Home channel: **#${md(dStats.topChannel.name)}**` : null,
          dStats.legacyBotCommands ? `**${dStats.legacyBotCommands}** legacy TLE bot commands 📼` : null,
        ].filter(Boolean);

        return {
          embeds: [
            {
              title: `✨ ${md(dStats.username)}'s ${year} Discord Teaser`,
              color: COLOR.acm,
              description: `${parts.join("\n")}\n\nWant your full **${year} PXL Rewind**, Codeforces stats, **16-bit Trading Card**, and \`REWIND '${String(year).slice(-2)}\` badge? Sign in to PXL Arena and run \`/link\`!`,
            },
          ],
          components: [
            {
              type: 1,
              components: [linkButton(`Explore PSUT Club Wrapped ${year}`, `${SITE}/wrapped/${year}`, "🏆")],
            },
          ],
        };
      }
    }

    return {
      content: handleOpt
        ? `No Arena member found for **${md(handleOpt)}**. Check if they're in PSUT's ${year} roster here: ${SITE}/wrapped/${year}/claim/${encodeURIComponent(handleOpt)}`
        : `Link your Arena account with \`/link\` to unlock your **${year} PXL Rewind** & Trading Card!\n${SITE}/wrapped/${year}`,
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
                .map((r) => `\`${String(r.rating ?? "?").padStart(4)}\` [${r.key.replace("-", "")} · ${md(r.name)}](${cf.problemUrl(r.key)}) ${stamp(r.at.getTime(), "R")}`)
                .join("\n")
            : "Nothing matches. Try fewer filters.",
          footer: {
            text: `${rows.length} of ${data.solves.length} solved problems${filters ? ` · ${filters}` : ""}${data.member ? "" : " · not in the Arena (live from Codeforces)"}`,
          },
        },
      ],
      components: [{ type: 1, components: [linkButton(rows.length > 10 ? `See all ${rows.length} on the Arena` : "Open on the Arena", `${SITE}/stalk?${q}`, "🔍")] }],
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
    return {
      embeds: [
        {
          title: `${m.cfHandle}${m.batch ? ` · batch ${m.batch}` : ""}`,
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
    const t = (ms: number) => `${stamp(ms, "f")} (${stamp(ms, "R")})`;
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
// /todo: the website's To-do list (src/lib/todo.ts), private to the member
// ---------------------------------------------------------------------------

async function todoCommand(discordId: string, sub: ReturnType<typeof subcommand>): Promise<Reply> {
  const me = await memberByDiscord(discordId);
  if (!me) return { content: linkHint };
  const gate = (await policyForUser(me)).feature("todo");
  if (!gate.visible) return { content: "The To-do list is turned off right now." };
  // Read-only (admin › POLICY) allows /todo list but no changes, like the website.
  if (sub.name !== "list" && !gate.writable) return { content: gate.message || "The To-do list is read-only right now." };
  const now = new Date();
  const [{ blocks, tasks }, sort] = await Promise.all([todoList(me), getSort(me)]);
  const open = openInOrder(blocks, tasks, sort, now);
  const blockName = (id: string | null) => blocks.find((b) => b.id === id)?.name ?? null;
  const web = `${SITE}/todo`;

  if (sub.name === "add") {
    const title = oneLine(String(sub.opt("task") ?? ""));
    if (!title) return { content: "Type what to study, e.g. `/todo add task:flutter 1`." };
    const asked = sub.opt("block");
    const block = asked ? findBlock(blocks, String(asked)) : null;
    if (asked && !block) return { content: `You have no block called **${md(String(asked))}**. Your blocks: ${blockList(blocks)}.` };
    const r = await addTask(me, block?.id ?? null, title.slice(0, LIMITS.title));
    if ("error" in r) return { content: `⚠ ${r.error}` };
    return { content: `➕ Added **${md(title)}** ${block ? `to **${md(block.name)}**` : "as a loose task"}. [Open your list](${web})` };
  }

  if (sub.name === "done") {
    const n = Number(sub.opt("number"));
    const task = open[n - 1];
    if (!task) return { content: open.length ? `There's no task ${n}: run **/todo list** to see the numbers (1 to ${open.length}).` : "Nothing left to do. 🎉" };
    await setTaskStatus(me, task.id, "done");
    const where = blockName(task.blockId);
    return { content: `✔ Done: **${md(task.title)}**${where ? ` (${md(where)})` : ""}. ${open.length - 1} left. Wrong one? Undo it on [the website](${web}).` };
  }

  // list
  const asked = sub.opt("block");
  const block = asked ? findBlock(blocks, String(asked)) : null;
  if (asked && !block) return { content: `You have no block called **${md(String(asked))}**. Your blocks: ${blockList(blocks)}.` };
  // Numbers stay the ones from the whole list, so /todo done works with a filtered list too.
  const shown = open.map((t, k) => ({ t, n: k + 1 })).filter(({ t }) => !block || t.blockId === block.id);
  if (!shown.length) return { content: `${block ? `Nothing open in **${md(block.name)}**.` : "Nothing open on your list."} Add one with **/todo add**.` };
  const lines: { text: string; task: boolean }[] = [];
  let last: string | null | undefined;
  for (const { t, n } of shown) {
    if (t.blockId !== last) lines.push({ text: `**${md(blockName(t.blockId) ?? "Loose tasks")}**`, task: false });
    last = t.blockId;
    lines.push({ text: `\`${n}\` ${t.status === "doing" ? "◐ " : ""}${md(t.title)}`, task: true });
  }
  const kept = fitLines(lines);
  const hidden = shown.length - kept.filter((l) => l.task).length;
  const text = kept.map((l) => l.text);
  if (hidden) text.push(`…and ${hidden} more on [the website](${web}).`);
  text.push("Mark one done with **/todo done number:<n>**.");
  return { content: text.join("\n") };
}

/** The member's block names, as many as fit in a message. */
function blockList(blocks: { name: string; archivedAt: Date | null }[]) {
  const names = blocks.filter((b) => !b.archivedAt).map((b) => ({ text: `**${md(b.name)}**` }));
  if (!names.length) return "none yet (make one on the website)";
  const kept = fitLines(names, DISCORD_BUDGET - 300);
  return kept.map((b) => b.text).join(", ") + (kept.length < names.length ? ` and ${names.length - kept.length} more` : "");
}

// ---------------------------------------------------------------------------
// The pinned guide (#arena-commands) and welcome (#arena-announcements)
// ---------------------------------------------------------------------------

/** The commands guide, as Discord markdown (each message under Discord's 2000-character limit). */
function guideMessages(arena: string, contests: string) {
  return [
    `# 🎮 PXL Arena commands
Type these in <#${arena}>. They follow the website's menus: **play**, **compete** and **ranks**. Most commands are public so everyone sees what you're up to (only you can press your own **/gitgud** and **/gimme** buttons); **/todo** and **/link** stay private.

## 🔗 Start here
**\`/link\`** Connect your Discord to your PXL Arena account. Do it once; everything about *you* needs it.
**\`/pings\`** Turn **@Arena** pings on or off: the Daily Gud every midnight, the weekly winners and Arena announcements.

## ▶ Play
**\`/gitgud\`** \`rating\` \`to\` \`topic\` \`div\` \`letter\` Your gitgud: a problem to solve for GP (\`to\` rolls from a rating range, \`div\` + \`letter\` rolls BY LETTER, e.g. a Div. 2 D). Roll one, then **✔ I solved it** to cash in, **🔁 Reroll** or **✖ Abandon**. BY LETTER on a split problem (D1/D2): **🔀** switches versions, and after a solve **⬆ Harder version** goes on to D2.
**\`/gimme\`** \`rating\` \`to\` \`topic\` \`div\` \`letter\` A problem you've never solved. One click makes it your gitgud.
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

## 🛒 You
**\`/todo\`** \`add\` \`list\` \`done\` Your private to-do list (the same one as on the website): add a task to a block, see your open tasks numbered, and tick one off by its number.
**\`/help\`** Suggest an add-on or report a bug to the committee.

## 📡 What PXL posts by itself
In <#${arena}>: the **Daily Gud** at midnight Amman time (pings @Arena), 🩸 **first bloods**, the **weekly and monthly winners** (pings @Arena) and finished **duels**. In <#${contests}>: **Codeforces / AtCoder rounds** when they're announced, a ☀ digest of the day's rounds each morning, and 🚨 1 hour before each round (both ping @Arena); **Mini Divs** when they open and 1 hour before they start (both ping @Arena), and when they finish; and rating changes after each round. Every round is also under the server's **Events**: mark it *Interested* and Discord reminds you when it starts. Talk about any of them in the post's thread.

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
  const messages = guideMessages(config.arenaChannelId!, config.contestsChannelId ?? config.announceChannelId ?? config.arenaChannelId!);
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
          linkButton("Open PXL Arena", SITE),
        ],
      },
    ],
  });
  await saveDiscordConfig({ welcomeMessageId: id });
  return { pinned: await pinMessage(config.announceChannelId, id) };
}
