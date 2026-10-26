import "server-only";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { dailyProblems, dailySolves, db, duels, kv, minidivs, users, weeklyResults } from "@/db";
import { atcoderUpcoming } from "./atcoder";
import { doneKeys, dueReminders, length, type Round, type Stage, STAGES } from "./contest-reminders";
import { contestsState } from "./live";
import { getKv, setKv } from "./sync";
import { dailyNumber, dailyWindow } from "./scoring";

// The PXL Discord bot, phase 1: the Arena posts to the club's Discord.
//
//  #arena-announcements  admin announcements (from /admin → ANNOUNCEMENT)
//  #arena                the feed: Daily Gud drops, first bloods, weekly and
//                        monthly winners, finished duels, Mini Divs
//  @Arena (role)         opt-in pings: the daily drop, winners and
//                        announcements mention it; nothing ever pings @everyone
//
// The bot token is the env var DISCORD_BOT_TOKEN (never stored in the
// database or shown anywhere). Which server and channels to use, and which
// events to post, are set from /admin → DISCORD and kept in `kv`.
// Posting never throws: Discord being down must not break the Arena.

// DISCORD_API_BASE only exists for local testing against a fake Discord.
const API = process.env.DISCORD_API_BASE ?? "https://discord.com/api/v10";
export const SITE = process.env.NEXT_PUBLIC_APP_URL ?? "https://arena.psutacm.com";
const CONFIG_KEY = "discord:config";

export const DISCORD_EVENTS = {
  daily: "Daily Gud drop (midnight, Amman time)",
  firstBlood: "Daily Gud first bloods",
  results: "Weekly and monthly GIT GUD winners",
  duels: "Finished duels",
  minidivs: "New and finished Mini Divs",
  contests: "Codeforces & AtCoder rounds (announced, the day before, 1 hour before)",
} as const;
export type DiscordEvent = keyof typeof DISCORD_EVENTS;

/** Posts that can mention the @Arena role (the noisy ones never do). */
export const DISCORD_PINGS = {
  announcements: "Announcements",
  daily: "Daily Gud drop (a daily reminder not to slack)",
  results: "Weekly and monthly winners",
  contests: "A round starts in 1 hour",
} as const;
export type DiscordPing = keyof typeof DISCORD_PINGS;

export type DiscordConfig = {
  guildId: string | null;
  guildName: string | null;
  arenaChannelId: string | null;
  announceChannelId: string | null;
  arenaRoleId: string | null;
  // #arena-commands, where the pinned commands guide lives (its message ids, to edit them later).
  guideChannelId: string | null;
  guideMessageIds: string[];
  welcomeMessageId: string | null;
  // Roles sold in the store (item id → Discord role id), created on first use.
  storeRoles: Record<string, string>;
  events: Record<DiscordEvent, boolean>;
  pings: Record<DiscordPing, boolean>;
};

const DEFAULT_CONFIG: DiscordConfig = {
  guildId: null,
  guildName: null,
  arenaChannelId: null,
  announceChannelId: null,
  arenaRoleId: null,
  guideChannelId: null,
  guideMessageIds: [],
  welcomeMessageId: null,
  storeRoles: {},
  events: { daily: true, firstBlood: true, results: true, duels: true, minidivs: true, contests: true },
  pings: { announcements: true, daily: true, results: true, contests: true },
};

export function discordConfigured() {
  return Boolean(process.env.DISCORD_BOT_TOKEN);
}

export async function getDiscordConfig(): Promise<DiscordConfig> {
  const raw = await getKv(CONFIG_KEY);
  if (!raw) return DEFAULT_CONFIG;
  try {
    const c = JSON.parse(raw) as Partial<DiscordConfig>;
    return { ...DEFAULT_CONFIG, ...c, events: { ...DEFAULT_CONFIG.events, ...c.events }, pings: { ...DEFAULT_CONFIG.pings, ...c.pings } };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function saveDiscordConfig(patch: Partial<DiscordConfig>) {
  const next = { ...(await getDiscordConfig()), ...patch };
  await setKv(CONFIG_KEY, JSON.stringify(next));
  return next;
}

export class DiscordError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message);
  }
}

/** One Discord REST call as the bot. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) throw new DiscordError("DISCORD_BOT_TOKEN is not set.", 0);
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json", "User-Agent": "PXL Arena (https://arena.psutacm.com, 1)" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { message?: string; code?: number };
  if (!res.ok) throw new DiscordError(data.message ?? `Discord answered ${res.status}`, res.status, data.code);
  return data as T;
}

// ---------------------------------------------------------------------------
// Permissions (Discord sends them as bit strings)
// ---------------------------------------------------------------------------

// (tsconfig targets ES2017, so no 1n literals.)
const bit = (n: number) => BigInt(2) ** BigInt(n);
const P = {
  MANAGE_CHANNELS: bit(4),
  ADD_REACTIONS: bit(6),
  VIEW_CHANNEL: bit(10),
  SEND_MESSAGES: bit(11),
  MANAGE_MESSAGES: bit(13),
  EMBED_LINKS: bit(14),
  ATTACH_FILES: bit(15),
  READ_MESSAGE_HISTORY: bit(16),
  MENTION_EVERYONE: bit(17),
  MANAGE_ROLES: bit(28),
  USE_APPLICATION_COMMANDS: bit(31),
  MANAGE_THREADS: bit(34),
  CREATE_PUBLIC_THREADS: bit(35),
  CREATE_PRIVATE_THREADS: bit(36),
  SEND_MESSAGES_IN_THREADS: bit(38),
};
const bits = (...ps: bigint[]) => ps.reduce((a, b) => a | b, BigInt(0)).toString();

/**
 * What the bot needs when it's invited: create the channels and set their
 * permissions (it can only grant or deny permissions it has itself), then post.
 */
export const INVITE_PERMISSIONS = bits(...Object.values(P));

export async function botIdentity() {
  const [me, app] = await Promise.all([
    api<{ id: string; username: string }>("/users/@me"),
    api<{ id: string; name: string }>("/oauth2/applications/@me"),
  ]);
  return { id: me.id, username: me.username, appId: app.id, appName: app.name };
}

export function inviteUrl(appId: string) {
  const q = new URLSearchParams({ client_id: appId, scope: "bot applications.commands", permissions: INVITE_PERMISSIONS });
  return `https://discord.com/oauth2/authorize?${q}`;
}

/** Servers the bot has been invited to. */
export async function botGuilds() {
  return api<{ id: string; name: string }[]>("/users/@me/guilds");
}

type Channel = { id: string; name: string; type: number; parent_id?: string | null };

/**
 * Create (or repair) the @Arena role and the PXL ARENA category with
 * #arena-announcements, #arena and #arena-commands, and set their permissions:
 *  - everyone can read and react in both, but only the bot (and server
 *    admins) can post, so the feeds stay clean;
 *  - in #arena people discuss a post in its thread and (later) use the
 *    bot's slash commands;
 *  - nobody can @everyone through these channels; only the bot can mention
 *    @Arena (the role isn't mentionable, so members can't spam it anywhere).
 * Running it again reuses the existing channels and re-applies the permissions.
 */
export async function setupChannels(guildId: string) {
  const [me, existing] = await Promise.all([api<{ id: string }>("/users/@me"), api<Channel[]>(`/guilds/${guildId}/channels`)]);
  const config = await getDiscordConfig();
  const everyone = guildId; // the @everyone role has the server's id
  // MENTION_EVERYONE lets the bot mention the non-mentionable @Arena role.
  const botAllow = bits(P.VIEW_CHANNEL, P.SEND_MESSAGES, P.EMBED_LINKS, P.ATTACH_FILES, P.READ_MESSAGE_HISTORY, P.ADD_REACTIONS, P.MANAGE_MESSAGES, P.MANAGE_THREADS, P.MENTION_EVERYONE);

  const roles = await api<{ id: string; name: string }[]>(`/guilds/${guildId}/roles`);
  const role =
    roles.find((r) => r.id === config.arenaRoleId) ??
    roles.find((r) => r.name === "Arena") ??
    (await api<{ id: string }>(`/guilds/${guildId}/roles`, {
      method: "POST",
      body: { name: "Arena", color: COLOR.acm, mentionable: false, hoist: false, permissions: "0" },
    }));

  const announceOverwrites = [
    {
      id: everyone,
      type: 0,
      allow: bits(P.VIEW_CHANNEL, P.READ_MESSAGE_HISTORY, P.ADD_REACTIONS),
      deny: bits(P.SEND_MESSAGES, P.CREATE_PUBLIC_THREADS, P.CREATE_PRIVATE_THREADS, P.SEND_MESSAGES_IN_THREADS, P.MENTION_EVERYONE),
    },
    { id: me.id, type: 1, allow: botAllow, deny: "0" },
  ];
  const arenaOverwrites = [
    {
      id: everyone,
      type: 0,
      allow: bits(P.VIEW_CHANNEL, P.READ_MESSAGE_HISTORY, P.ADD_REACTIONS, P.CREATE_PUBLIC_THREADS, P.SEND_MESSAGES_IN_THREADS, P.USE_APPLICATION_COMMANDS),
      deny: bits(P.SEND_MESSAGES, P.CREATE_PRIVATE_THREADS, P.MENTION_EVERYONE),
    },
    { id: me.id, type: 1, allow: botAllow, deny: "0" },
  ];

  const find = (id: string | null, name: string, types: number[]) =>
    existing.find((c) => c.id === id) ?? existing.find((c) => c.name === name && types.includes(c.type));

  let category = find(null, "PXL ARENA", [4]);
  category ??= await api<Channel>(`/guilds/${guildId}/channels`, { method: "POST", body: { name: "PXL ARENA", type: 4 } });

  const upsert = async (id: string | null, name: string, topic: string, overwrites: unknown[], announcement: boolean) => {
    const found = find(id, name, [0, 5]);
    if (found) {
      await api(`/channels/${found.id}`, { method: "PATCH", body: { topic, parent_id: category!.id, permission_overwrites: overwrites } });
      return found.id;
    }
    const body = { name, topic, parent_id: category!.id, permission_overwrites: overwrites };
    if (announcement) {
      // Announcement channels need a Community server; fall back to a normal channel.
      try {
        return (await api<Channel>(`/guilds/${guildId}/channels`, { method: "POST", body: { ...body, type: 5 } })).id;
      } catch (e) {
        if (!(e instanceof DiscordError) || e.status !== 400) throw e;
      }
    }
    return (await api<Channel>(`/guilds/${guildId}/channels`, { method: "POST", body: { ...body, type: 0 } })).id;
  };

  const announceChannelId = await upsert(
    config.announceChannelId,
    "arena-announcements",
    `Official PXL Arena announcements from the PSUT ACM committee · ${SITE}`,
    announceOverwrites,
    true,
  );
  const arenaChannelId = await upsert(
    config.arenaChannelId,
    "arena",
    `Live from PXL Arena: Daily Gud drops, first bloods, winners, duels and Mini Divs. Reply in a post's thread · ${SITE}`,
    arenaOverwrites,
    false,
  );
  const guideChannelId = await upsert(
    config.guideChannelId,
    "arena-commands",
    "Every PXL command and what it does. Use the commands in #arena.",
    // Read-only like the announcements: just the pinned guide.
    announceOverwrites,
    false,
  );
  return saveDiscordConfig({ announceChannelId, arenaChannelId, guideChannelId, arenaRoleId: role.id });
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

export const COLOR = { acm: 0x0085ca, signal: 0xd7263d, amber: 0xf2b134, phosphor: 0x3ddc5f, navy: 0x0b1f4b };

export type Embed = {
  title: string;
  description?: string;
  url?: string;
  color?: number;
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
  image?: { url: string };
};

type Component = { type: number; style?: number; url?: string; components?: Component[] };

/**
 * Every message the bot sends ends with an "Open PXL Arena" link button: at
 * the end of its last row of buttons if there's room (5 per row), otherwise
 * in a row of its own. Skipped if the message already links to the Arena's home.
 */
export function withArenaButton<T extends object>(message: T & { components?: unknown[] }): T {
  const rows = [...((message.components ?? []) as Component[])];
  const hasIt = rows.some((r) => r.components?.some((c) => c.url === SITE || c.url === `${SITE}/`));
  if (hasIt) return message;
  const button = { type: 2, style: 5, label: "Open PXL Arena", url: SITE, emoji: { name: "👾" } };
  const last = rows.at(-1);
  if (last?.type === 1 && (last.components?.length ?? 0) < 5 && last.components?.every((c) => c.type === 2)) {
    rows[rows.length - 1] = { ...last, components: [...last.components!, button] };
  } else if (rows.length < 5) {
    rows.push({ type: 1, components: [button] });
  }
  return { ...message, components: rows };
}

/** Escape Discord markdown in names and handles (a_b_c would turn italic). */
export function md(text: string) {
  return text.replace(/([\\*_~`|>#\-[\]()])/g, "\\$1");
}

/**
 * Post to #arena or #arena-announcements. With `ping`, the message mentions
 * @Arena (if that ping is switched on in /admin). Nothing else can ever be
 * pinged: no @everyone, no users, no other roles, whatever the text says.
 */
export async function postToDiscord(where: "arena" | "announce", message: { content?: string; embeds?: Embed[]; components?: unknown[] }, ping?: DiscordPing) {
  if (!discordConfigured()) return false;
  const config = await getDiscordConfig();
  const channel = where === "arena" ? config.arenaChannelId : config.announceChannelId;
  if (!channel) return false;
  const role = ping && config.pings[ping] ? config.arenaRoleId : null;
  const body = withArenaButton({
    ...message,
    content: role ? `<@&${role}>${message.content ? ` ${message.content}` : ""}` : message.content,
    allowed_mentions: { parse: [], roles: role ? [role] : [] },
  });
  try {
    const msg = await api<{ id: string }>(`/channels/${channel}/messages`, { method: "POST", body });
    // In an announcement channel, publish it to servers that follow the channel (ignored otherwise).
    if (where === "announce") await api(`/channels/${channel}/messages/${msg.id}/crosspost`, { method: "POST" }).catch(() => {});
    return true;
  } catch (e) {
    console.error("[discord] post failed", (e as Error).message);
    return false;
  }
}

/** Pin a message (Discord's newer pins endpoint first, then the older one). False if the bot isn't allowed. */
export async function pinMessage(channelId: string, messageId: string) {
  for (const path of [`/channels/${channelId}/messages/pins/${messageId}`, `/channels/${channelId}/pins/${messageId}`]) {
    try {
      await api(path, { method: "PUT" });
      return true;
    } catch (e) {
      if (!(e instanceof DiscordError) || e.status !== 404) return false;
    }
  }
  return false;
}

/** Post a message, or edit it in place if `messageId` still exists. Returns the message id. */
export async function postOrEdit(channelId: string, messageId: string | null, message: { content?: string; embeds?: Embed[]; components?: unknown[] }) {
  const body = withArenaButton({ ...message, allowed_mentions: { parse: [] } });
  if (messageId) {
    try {
      await api(`/channels/${channelId}/messages/${messageId}`, { method: "PATCH", body });
      return messageId;
    } catch (e) {
      if (!(e instanceof DiscordError) || e.status !== 404) throw e;
    }
  }
  return (await api<{ id: string }>(`/channels/${channelId}/messages`, { method: "POST", body })).id;
}

// ---------------------------------------------------------------------------
// The tick: post what happened since last time, exactly once
// ---------------------------------------------------------------------------

/** Run `fn` once per key (remembered in kv). The key is set first, so a failed post is skipped, never repeated. */
async function once(key: string, fn: () => Promise<unknown>) {
  if (await getKv(`discord:done:${key}`)) return;
  await setKv(`discord:done:${key}`, "1");
  await fn();
}

/** A time cursor per event type; the first run starts "now" so old events don't flood the channel. */
async function cursor(name: string) {
  const key = `discord:cursor:${name}`;
  const raw = await getKv(key);
  const now = new Date();
  if (!raw) {
    await setKv(key, now.toISOString());
    return { since: now, advance: async () => {} };
  }
  return { since: new Date(raw), advance: (to: Date) => setKv(key, to.toISOString()) };
}

const TIER_NAMES: Record<number, string> = { 800: "WARM-UP", 1200: "EASY", 1600: "MEDIUM", 2000: "HARD" };
const problemUrl = (key: string) => {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
};
const hms = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");

/**
 * Called by the 30-minute cron and right after someone records a daily solve.
 * Cheap when there's nothing new; does nothing until Discord is set up.
 */
export async function discordTick() {
  if (!discordConfigured()) return;
  const config = await getDiscordConfig();
  if (!config.arenaChannelId) return;
  const on = config.events;
  const jobs: Promise<unknown>[] = [];
  if (on.daily || on.firstBlood) jobs.push(dailyEvents(on.daily, on.firstBlood));
  if (on.results) jobs.push(resultEvents());
  if (on.duels) jobs.push(duelEvents());
  if (on.minidivs) jobs.push(minidivEvents());
  if (on.contests) jobs.push(contestEvents());
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") console.error("[discord] tick", r.reason);
}

/** Minutes since /api/cron/tick last ran (null if never): the admin's "reminder clock" check. */
export async function reminderClock() {
  const at = Number((await getKv("cron:tick-at")) ?? 0);
  return at ? Math.round((Date.now() - at) / 60_000) : null;
}

/** Upcoming Codeforces and AtCoder rounds, as the reminders see them. */
async function upcomingRounds(): Promise<Round[]> {
  const [cf, atcoder] = await Promise.all([contestsState().catch(() => null), atcoderUpcoming().catch(() => [])]);
  return [
    ...(cf?.upcoming ?? []).map((c) => ({
      key: `cf:${c.id}`,
      site: "Codeforces" as const,
      name: c.name,
      start: c.start,
      durationSec: c.durationSec,
      url: `https://codeforces.com/contests/${c.id}`,
      registerUrl: `https://codeforces.com/contestRegistration/${c.id}`,
    })),
    ...atcoder.map((c) => ({
      key: `atc:${c.id}`,
      site: "AtCoder" as const,
      name: c.name,
      start: c.start,
      durationSec: c.durationSec,
      url: `https://atcoder.jp/contests/${c.id}`,
      registerUrl: `https://atcoder.jp/contests/${c.id}`,
    })),
  ];
}

const STAGE_TEXT: Record<Stage, (site: string) => string> = {
  new: (site) => `📣 New ${site} round`,
  day: (site) => `⏰ Tomorrow on ${site}`,
  hour: (site) => `🚨 Starting in 1 hour on ${site}`,
};

/**
 * Contest reminders: when a round is announced (registration links), the day
 * before, and an hour before (which can ping @Arena). The first run only
 * remembers what's already announced, so turning this on doesn't flood the channel.
 */
async function contestEvents() {
  const rounds = await upcomingRounds();
  if (!rounds.length) return;
  const doneKey = (k: string) => `discord:done:contest:${k}`;
  if (!(await getKv("discord:contests-primed"))) {
    await Promise.all(rounds.map((r) => setKv(doneKey(`new:${r.key}`), "1")));
    await setKv("discord:contests-primed", "1");
  }
  const keys = rounds.flatMap((r) => STAGES.map((st) => `${st}:${r.key}`));
  const rows = await db.select({ key: kv.key }).from(kv).where(inArray(kv.key, keys.map(doneKey)));
  const done = new Set(rows.map((r) => r.key.slice("discord:done:contest:".length)));
  for (const group of dueReminders(rounds, Date.now(), done)) {
    // Remember first, so a failed post is skipped rather than repeated.
    await Promise.all(group.rounds.flatMap((r) => doneKeys(group.stage, r)).map((k) => setKv(doneKey(k), "1")));
    const sites = [...new Set(group.rounds.map((r) => r.site))].join(" & ");
    const t = Math.floor(group.start / 1000);
    const embed: Embed = {
      title: STAGE_TEXT[group.stage](sites),
      url: group.rounds.length === 1 ? group.rounds[0].url : `${SITE}/contests`,
      color: group.stage === "hour" ? COLOR.signal : group.stage === "day" ? COLOR.amber : COLOR.acm,
      description: [
        ...group.rounds.map((r) => `**[${md(r.name)}](${r.url})** · ${length(r.durationSec)}`),
        "",
        // Discord shows these in each reader's own time zone.
        `Starts <t:${t}:F> (<t:${t}:R>)`,
      ].join("\n"),
      footer: {
        text:
          group.stage === "hour"
            ? "Good luck! Follow PSUT live on the Arena."
            : group.stage === "day"
              ? "Register now so you don't miss it."
              : `Register on ${sites} before the round starts. Add every round to your calendar from the Arena.`,
      },
    };
    const buttons = [
      ...group.rounds.slice(0, 3).map((r) => ({ type: 2, style: 5, label: group.rounds.length > 1 ? `Register · ${r.name.slice(0, 40)}` : "Register", url: r.registerUrl })),
      group.stage === "hour" && group.rounds.some((r) => r.site === "Codeforces")
        ? { type: 2, style: 5, label: "Watch PSUT live", url: `${SITE}/live`, emoji: { name: "📡" } }
        : { type: 2, style: 5, label: "Add to my calendar", url: `${SITE}/contests`, emoji: { name: "📅" } },
    ];
    await postToDiscord(
      "arena",
      { content: group.stage === "hour" ? "A round starts in 1 hour!" : undefined, embeds: [embed], components: [{ type: 1, components: buttons }] },
      group.stage === "hour" ? "contests" : undefined,
    );
  }
}

async function dailyEvents(drop: boolean, firstBlood: boolean) {
  const { day, start } = dailyWindow();
  if (Date.now() < start.getTime()) return;
  const problems = await db.select().from(dailyProblems).where(eq(dailyProblems.day, day)).orderBy(asc(dailyProblems.tier));
  if (!problems.length) return;
  const url = `${SITE}/daily?day=${day}`;

  if (drop) {
    const embed: Embed = {
      title: `☀ DAILY GUD #${dailyNumber(day)} is live`,
      url,
      color: COLOR.amber,
      description: "Same 4 problems for all of PSUT. The fastest solve after midnight takes **FIRST BLOOD**.",
      fields: problems.map((p) => ({
        name: `${TIER_NAMES[p.tier] ?? p.tier} · ${p.tier}`,
        value: `[${p.problemKey.replace("-", "")} · ${md(p.problemName)}](${problemUrl(p.problemKey)})`,
        inline: true,
      })),
      footer: { text: "Solve on Codeforces, then press ✔ on the Arena (or wait for the sync)." },
    };
    // Pings @Arena every morning: a daily reminder not to slack.
    await once(`daily:${day}`, () => postToDiscord("arena", { content: "New Daily Gud just dropped. Don't slack!", embeds: [embed] }, "daily"));
  }


  if (firstBlood) {
    // The fastest visible solver per tier so far today.
    const solves = await db
      .select({ tier: dailySolves.tier, seconds: dailySolves.seconds, handle: users.cfHandle })
      .from(dailySolves)
      .innerJoin(users, eq(users.id, dailySolves.userId))
      .where(and(eq(dailySolves.day, day), eq(users.hidden, false), eq(users.banned, false)))
      .orderBy(asc(dailySolves.seconds));
    for (const p of problems) {
      const first = solves.find((s) => s.tier === p.tier);
      if (!first?.handle) continue;
      await once(`fb:${day}:${p.tier}`, () =>
        postToDiscord("arena", {
          embeds: [
            {
              title: `🩸 FIRST BLOOD · ${TIER_NAMES[p.tier] ?? p.tier} ${p.tier}`,
              url,
              color: COLOR.signal,
              description: `**${md(first.handle!)}** solved ${p.problemKey.replace("-", "")} · ${md(p.problemName)} in **${hms(first.seconds)}**.`,
            },
          ],
        }),
      );
    }
  }
}

async function resultEvents() {
  const rows = await db
    .select({ scope: weeklyResults.scope, start: weeklyResults.weekStart, rank: weeklyResults.rank, points: weeklyResults.points, handle: users.cfHandle })
    .from(weeklyResults)
    .innerJoin(users, eq(users.id, weeklyResults.userId))
    .where(and(inArray(weeklyResults.scope, ["gg-week", "gg-month"]), gt(weeklyResults.weekStart, new Date(Date.now() - 40 * 86400_000))))
    .orderBy(asc(weeklyResults.rank));
  const periods = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.scope}:${r.start.toISOString()}`;
    periods.set(key, [...(periods.get(key) ?? []), r]);
  }
  // First run: winners saved before Discord was connected count as already posted.
  if (!(await getKv("discord:results:init"))) {
    for (const key of periods.keys()) await setKv(`discord:done:results:${key}`, "1");
    await setKv("discord:results:init", "1");
    return;
  }
  const medals = ["🥇", "🥈", "🥉"];
  for (const [key, top] of periods) {
    const weekly = top[0].scope === "gg-week";
    await once(`results:${key}`, () =>
      postToDiscord("arena", {
        embeds: [
          {
            title: weekly ? "🏆 This week's top gitgudders" : "👑 This month's top gitgudders",
            url: weekly ? `${SITE}/wrapup` : `${SITE}/leaderboard?view=gp&period=month`,
            color: COLOR.phosphor,
            description: top.map((r, i) => `${medals[i] ?? `${i + 1}.`} **${md(r.handle ?? "?")}** · ${r.points} GP`).join("\n"),
            footer: { text: weekly ? "Read the full weekly wrap-up on the Arena." : "A new month of GIT GUD starts now." },
          },
        ],
      }, "results"),
    );
  }
}

async function duelEvents() {
  const c = await cursor("duels");
  const challenger = alias(users, "challenger");
  const opponent = alias(users, "opponent");
  const done = await db
    .select({
      id: duels.id,
      finishedAt: duels.finishedAt,
      winnerId: duels.winnerId,
      challengerId: duels.challengerId,
      rated: duels.rated,
      rating: duels.problemRating,
      a: challenger.cfHandle,
      b: opponent.cfHandle,
      da: duels.challengerDelta,
      db: duels.opponentDelta,
      resigned: duels.resignedBy,
    })
    .from(duels)
    .innerJoin(challenger, eq(challenger.id, duels.challengerId))
    .innerJoin(opponent, eq(opponent.id, duels.opponentId))
    .where(and(eq(duels.status, "finished"), gt(duels.finishedAt, c.since)))
    .orderBy(asc(duels.finishedAt))
    .limit(10);
  if (!done.length) return;
  await c.advance(done.at(-1)!.finishedAt!);
  const line = (d: (typeof done)[number]) => {
    const a = md(d.a ?? "?");
    const b = md(d.b ?? "?");
    const delta = (n: number | null) => (d.rated && n != null ? ` (${n > 0 ? "+" : ""}${n})` : "");
    if (!d.winnerId) return `🤝 ${a} and ${b} drew${d.rating ? ` on a ${d.rating}` : ""}`;
    const aWon = d.winnerId === d.challengerId;
    const [w, l, dw, dl] = aWon ? [a, b, d.da, d.db] : [b, a, d.db, d.da];
    return `⚔ **${w}**${delta(dw)} beat ${l}${delta(dl)}${d.rating ? ` on a ${d.rating}` : ""}${d.resigned ? " (resigned)" : ""} · [replay](${SITE}/duels/${d.id})`;
  };
  await postToDiscord("arena", { embeds: [{ title: done.length === 1 ? "Duel finished" : `${done.length} duels finished`, url: `${SITE}/duels`, color: COLOR.acm, description: done.map(line).join("\n") }] });
}

async function minidivEvents() {
  const created = await cursor("minidivs:new");
  const fresh = await db.select().from(minidivs).where(gt(minidivs.createdAt, created.since)).orderBy(asc(minidivs.createdAt)).limit(5);
  if (fresh.length) {
    await created.advance(fresh.at(-1)!.createdAt);
    for (const m of fresh) {
      if (m.status === "cancelled") continue;
      const when = m.startsAt ? `<t:${Math.floor(m.startsAt.getTime() / 1000)}:F> (<t:${Math.floor(m.startsAt.getTime() / 1000)}:R>)` : "start time to be set";
      await postToDiscord("arena", {
        embeds: [
          {
            title: `◷ New Mini Div: ${m.title}`,
            url: `${SITE}/minidiv/${m.id}`,
            color: COLOR.navy,
            description: `${m.problemCount} problems · ${m.durationMin} min · ${when}\nUp to 12 players. Join on the Arena ▶`,
          },
        ],
      });
    }
  }

  const finished = await cursor("minidivs:done");
  const ended = await db
    .select({ id: minidivs.id, title: minidivs.title, endsAt: minidivs.endsAt, players: minidivs.playerCount, winner: users.cfHandle })
    .from(minidivs)
    .leftJoin(users, eq(users.id, minidivs.winnerId))
    .where(and(eq(minidivs.status, "finished"), gt(minidivs.endsAt, finished.since)))
    .orderBy(asc(minidivs.endsAt))
    .limit(5);
  if (ended.length) {
    await finished.advance(ended.at(-1)!.endsAt!);
    for (const m of ended) {
      await postToDiscord("arena", {
        embeds: [
          {
            title: `🏁 Mini Div finished: ${m.title}`,
            url: `${SITE}/minidiv/${m.id}`,
            color: COLOR.phosphor,
            description: m.winner ? `🏆 **${md(m.winner)}** wins${m.players ? ` out of ${m.players} players` : ""}.` : "Nobody solved anything this time.",
          },
        ],
      });
    }
  }
}
