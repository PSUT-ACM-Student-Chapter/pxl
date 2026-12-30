import "server-only";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { after } from "next/server";
import { dailyProblems, dailySolves, db, duels, hiitChecks, hiitDays, hiitEditions, kv, minidivs, solves, users, weeklyResults } from "@/db";
import { atcoderUpcoming } from "./atcoder";
import { ammanClock, DIGEST_HOUR, length, newRounds, reminderCopy, reminderPlan, type Round, roundEvent, todaysRounds } from "./contest-reminders";
import { contestsState } from "./live";
import { getKv, setKv } from "./kv";
import { addDaysKey, ammanMidnight, DAILY_TIER_NAMES, dailyNumber, dailyWindow, dayKey } from "./scoring";
import { gitGudBoard } from "./boards";
import type { RoundResult } from "./rated-rounds";
import { type RankMove, signed } from "./rating-moves";
import { notHidden, visibleMember } from "./filters";
import { md } from "./discord-md";
import { buildArenaRatingPublishMessage, type ArenaRatingPublishNotice } from "./arena-rating-rules";
import {
  hiitDayDeadlineAt,
  hiitDayUnlockAt,
  isHiitDayUnlockedAt,
  isHiitEditorialUnlockedAt,
  isHiitManualCheckEligible,
} from "./hiit-rules";
import { policyForUser } from "./policy";

export { md };

// The PXL Discord bot, phase 1: the Arena posts to the club's Discord.
//
//  #arena-announcements     admin announcements (from /admin → ANNOUNCEMENT)
//  #contest-announcements   Codeforces and AtCoder rounds, Mini Divs (new,
//                           1 hour before, finished), rating changes
//  #arena                   the feed: Daily Gud drops, first bloods, weekly
//                           and monthly winners, finished duels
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
  results: "Daily, weekly and monthly GIT GUD winners",
  duels: "Finished duels",
  minidivs: "New Mini Divs, 1 hour before one starts, and finished ones",
  contests: "Codeforces & AtCoder rounds (announced, a morning digest, 1 hour before, and Discord events)",
  ratings: "Rating changes after each rated round (rank-ups celebrated, in #contest-announcements)",
  tournaments: "Tournaments (registration open, bracket locked, rounds live, and champions)",
} as const;
export type DiscordEvent = keyof typeof DISCORD_EVENTS;

/** Posts that can mention the @Arena role (the noisy ones never do). */
export const DISCORD_PINGS = {
  announcements: "Announcements",
  daily: "Daily Gud drop (a daily reminder not to slack)",
  results: "Weekly and monthly winners",
  contests: "Today's rounds (the morning digest)",
  contestHour: "A round starts in 1 hour",
  ratings: "Rating changes after a round",
  minidivs: "A new Mini Div is open, and 1 hour before it starts (a call to join)",
  tournaments: "Tournament registration open and champion announcements",
} as const;
export type DiscordPing = keyof typeof DISCORD_PINGS;

export type DiscordConfig = {
  guildId: string | null;
  guildName: string | null;
  arenaChannelId: string | null;
  announceChannelId: string | null;
  // #contest-announcements: rounds, Mini Divs and rating changes.
  contestsChannelId: string | null;
  arenaRoleId: string | null;
  // #arena-commands, where the pinned commands guide lives (its message ids, to edit them later).
  guideChannelId: string | null;
  guideMessageIds: string[];
  welcomeMessageId: string | null;
  // Private channel where /ops, /issue and the ops control panel are allowed (overridden by DISCORD_OPS_CHANNEL_ID).
  opsChannelId: string | null;
  events: Record<DiscordEvent, boolean>;
  pings: Record<DiscordPing, boolean>;
};

const DEFAULT_CONFIG: DiscordConfig = {
  guildId: null,
  guildName: null,
  arenaChannelId: null,
  announceChannelId: null,
  contestsChannelId: null,
  arenaRoleId: null,
  guideChannelId: null,
  guideMessageIds: [],
  welcomeMessageId: null,
  opsChannelId: null,
  events: { daily: true, firstBlood: true, results: true, duels: true, minidivs: true, contests: true, ratings: true, tournaments: true },
  pings: { announcements: true, daily: true, results: true, contests: true, contestHour: true, ratings: false, minidivs: true, tournaments: true },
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
    readonly retryAfter?: number,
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
  const data = (await res.json().catch(() => ({}))) as { message?: string; code?: number; retry_after?: number };
  if (!res.ok) {
    const headerRetry = Number(res.headers.get("retry-after"));
    const retryAfter =
      typeof data.retry_after === "number" && Number.isFinite(data.retry_after)
        ? data.retry_after
        : Number.isFinite(headerRetry) && headerRetry > 0
          ? headerRetry
          : undefined;
    throw new DiscordError(data.message ?? `Discord answered ${res.status}`, res.status, data.code, retryAfter);
  }
  return data as T;
}

/** Discord answered 404: the message, event or endpoint isn't there (any other error is real). */
const isNotFound = (e: unknown) => e instanceof DiscordError && e.status === 404;
/** Discord answered 404 Unknown Member (user is not in the server). */
const isUnknownMember = (e: unknown) => e instanceof DiscordError && e.status === 404 && e.code === 10007;
const SNOWFLAKE = /^\d{5,25}$/;

// ---------------------------------------------------------------------------
// Permissions (Discord sends them as bit strings)
// ---------------------------------------------------------------------------

// (tsconfig targets ES2017, so no 1n literals.)
const bit = (n: number) => BigInt(2) ** BigInt(n);
const P = {
  CREATE_INSTANT_INVITE: bit(0),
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
  MANAGE_EVENTS: bit(33),
  USE_APPLICATION_COMMANDS: bit(31),
  MANAGE_THREADS: bit(34),
  CREATE_PUBLIC_THREADS: bit(35),
  CREATE_PRIVATE_THREADS: bit(36),
  SEND_MESSAGES_IN_THREADS: bit(38),
  CREATE_EVENTS: bit(44),
};
const bits = (...ps: bigint[]) => ps.reduce((a, b) => a | b, BigInt(0)).toString();

/**
 * What the bot needs when it's invited: create the channels and set their
 * permissions (it can only grant or deny permissions it has itself), post, and
 * list contest rounds under the server's Events.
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

/** The server's text and announcement channels, for picking where a training track posts. */
export async function guildTextChannels(guildId: string) {
  const all = await api<Channel[]>(`/guilds/${guildId}/channels`);
  return all.filter((c) => c.type === 0 || c.type === 5).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A new lecture, in its training track's channel. Nobody is pinged. False when
 * Discord isn't set up or the bot can't write there.
 */
export async function postLecture(channelId: string, lecture: { track: string; title: string; when: Date | null; body: string | null; links: { label: string; url: string }[]; url: string }) {
  if (!discordConfigured()) return false;
  const when = lecture.when ? `${stamp(lecture.when.getTime(), "F")} (${stamp(lecture.when.getTime(), "R")})` : "";
  const embed: Embed = {
    title: `📚 ${lecture.track} · ${lecture.title}`.slice(0, 256),
    url: lecture.url,
    color: COLOR.acm,
    description: [when, lecture.body ? lecture.body.slice(0, 1500) : ""].filter(Boolean).join("\n\n") || undefined,
    fields: lecture.links.length ? [{ name: "Links", value: lecture.links.map((l) => `[${md(l.label)}](${l.url})`).join("\n").slice(0, 1024) }] : undefined,
    footer: { text: "All of this track's lectures and resources are on the Arena → Training." },
  };
  try {
    await api(`/channels/${channelId}/messages`, { method: "POST", body: withArenaButton({ embeds: [embed], allowed_mentions: { parse: [] } }) });
    return true;
  } catch (e) {
    console.error("[discord] lecture post failed", (e as Error).message);
    return false;
  }
}

/** A track announcement, posted to that track's Discord channel when the trainer opts in. */
export async function postTrackAnnouncement(
  channelId: string,
  announcement: { track: string; title: string; body: string | null; links: { label: string; url: string }[]; url: string },
) {
  if (!discordConfigured()) return false;
  const embed: Embed = {
    title: `📣 ${announcement.track} · ${announcement.title}`.slice(0, 256),
    url: announcement.url,
    color: COLOR.amber,
    description: announcement.body ? announcement.body.slice(0, 1500) : undefined,
    fields: announcement.links.length
      ? [{ name: "Links", value: announcement.links.map((l) => `[${md(l.label)}](${l.url})`).join("\n").slice(0, 1024) }]
      : undefined,
    footer: { text: "Posted from Arena → Training." },
  };
  try {
    await api(`/channels/${channelId}/messages`, { method: "POST", body: withArenaButton({ embeds: [embed], allowed_mentions: { parse: [] } }) });
    return true;
  } catch (e) {
    console.error("[discord] track announcement post failed", (e as Error).message);
    return false;
  }
}

/**
 * Create (or repair) the @Arena role and the PXL ARENA category with
 * #arena-announcements, #contest-announcements, #arena and #arena-commands,
 * and set their permissions:
 *  - #arena-announcements, #contest-announcements and #arena-commands are
 *    read-and-react only for members (only the bot and server admins can post);
 *  - in #arena everyone can talk, react, open threads and use the bot's slash
 *    commands (Discord also requires SEND_MESSAGES for slash commands);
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
      allow: bits(P.VIEW_CHANNEL, P.SEND_MESSAGES, P.READ_MESSAGE_HISTORY, P.ADD_REACTIONS, P.CREATE_PUBLIC_THREADS, P.SEND_MESSAGES_IN_THREADS, P.USE_APPLICATION_COMMANDS),
      deny: bits(P.CREATE_PRIVATE_THREADS, P.MENTION_EVERYONE),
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
  const contestsChannelId = await upsert(
    config.contestsChannelId,
    "contest-announcements",
    `Codeforces and AtCoder rounds, PSUT Mini Divs and rating changes · ${SITE}/contests`,
    announceOverwrites,
    true,
  );
  const arenaChannelId = await upsert(
    config.arenaChannelId,
    "arena",
    `Live from PXL Arena: Daily Gud drops, first bloods, winners and duels. Chat and run PXL slash commands here · ${SITE}`,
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
  return saveDiscordConfig({ announceChannelId, contestsChannelId, arenaChannelId, guideChannelId, arenaRoleId: role.id });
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

/** A button that opens `url` (Discord's link button: component type 2, style 5). */
export const linkButton = (label: string, url: string, emoji?: string) => ({ type: 2, style: 5, label, url, ...(emoji && { emoji: { name: emoji } }) });

/**
 * A Discord timestamp: each reader sees it in their own time zone. Styles:
 * F full date and time, f the same without the weekday, D date, T time with seconds, t time, R "in 2 hours".
 */
export const stamp = (ms: number, style: "F" | "f" | "D" | "T" | "t" | "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

const MEDALS = ["🥇", "🥈", "🥉"];

/**
 * Every message the bot sends ends with an "Open PXL Arena" link button: at
 * the end of its last row of buttons if there's room (5 per row), otherwise
 * in a row of its own. Skipped if the message already links to the Arena's home.
 */
export function withArenaButton<T extends object>(message: T & { components?: unknown[] }): T {
  const rows = [...((message.components ?? []) as Component[])];
  const hasIt = rows.some((r) => r.components?.some((c) => c.url === SITE || c.url === `${SITE}/`));
  if (hasIt) return message;
  const button = linkButton("Open PXL Arena", SITE, "👾");
  const last = rows.at(-1);
  if (last?.type === 1 && (last.components?.length ?? 0) < 5 && last.components?.every((c) => c.type === 2)) {
    rows[rows.length - 1] = { ...last, components: [...last.components!, button] };
  } else if (rows.length < 5) {
    rows.push({ type: 1, components: [button] });
  }
  return { ...message, components: rows };
}

/**
 * Post to #arena, #arena-announcements or #contest-announcements (which
 * falls back to #arena-announcements until /admin → DISCORD creates it). With `ping`, the message mentions
 * @Arena (if that ping is switched on in /admin). Nothing else can ever be
 * pinged: no @everyone, no users, no other roles, whatever the text says.
 */
export async function postToDiscord(where: "arena" | "announce" | "contests", message: { content?: string; embeds?: Embed[]; components?: unknown[] }, ping?: DiscordPing) {
  if (!discordConfigured()) return false;
  const config = await getDiscordConfig();
  const channel = where === "arena" ? config.arenaChannelId : where === "contests" ? (config.contestsChannelId ?? config.announceChannelId) : config.announceChannelId;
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
    if (where !== "arena") await api(`/channels/${channel}/messages/${msg.id}/crosspost`, { method: "POST" }).catch(() => {});
    return true;
  } catch (e) {
    console.error("[discord] post failed", (e as Error).message);
    return false;
  }
}

/** DM a member who linked Discord, distinguishing permanent refusal (50007 = DMs closed) from transient errors/429s. */
export async function sendDmResult(discordId: string, content: string, components?: unknown[]): Promise<{ ok: boolean; permanent?: boolean }> {
  if (!discordConfigured()) return { ok: false };
  try {
    const channel = await api<{ id: string }>("/users/@me/channels", { method: "POST", body: { recipient_id: discordId } });
    await api(`/channels/${channel.id}/messages`, { method: "POST", body: withArenaButton({ content, components, allowed_mentions: { parse: [] } }) });
    return { ok: true };
  } catch (e) {
    console.error("[discord] dm failed", (e as Error).message);
    const permanent = e instanceof DiscordError && e.code === 50007;
    return { ok: false, permanent };
  }
}

/** DM a member who linked Discord (with optional button rows). Never throws: a failed DM is logged and skipped, never retried. */
export async function sendDm(discordId: string, content: string, components?: unknown[]) {
  return (await sendDmResult(discordId, content, components)).ok;
}

/**
 * Give a linked member the @Arena ping role in the configured server (PUT is
 * idempotent). Never throws: returns false when Discord or the role isn't set
 * up, the user isn't in the server (404), or Discord errors. Members can still
 * opt out anytime via /pings.
 */
export async function grantArenaRole(discordId: string): Promise<boolean> {
  if (!discordConfigured() || !SNOWFLAKE.test(discordId)) return false;
  const config = await getDiscordConfig();
  if (!config.guildId || !config.arenaRoleId) return false;
  try {
    await api(`/guilds/${config.guildId}/members/${discordId}/roles/${config.arenaRoleId}`, { method: "PUT" });
    return true;
  } catch (e) {
    if (!isUnknownMember(e)) console.error("[discord] grant @Arena role failed", (e as Error).message);
    return false;
  }
}

export type ArenaRoleSyncResult = {
  total: number;
  granted: number;
  notInServer: number;
  failed: number;
  remaining: number;
};

let arenaRoleSyncRunning = false;
const ARENA_ROLE_SYNC_BUDGET_MS = 75_000;

const isFatalRoleSyncError = (e: unknown) =>
  e instanceof DiscordError &&
  (e.status === 401 || e.status === 403 || (e.status === 404 && (e.code === 10011 || e.code === 10004)));

/**
 * Grant the @Arena role to every non-banned, non-test member who has linked
 * Discord. Fails fast on auth/permission/missing-role errors, retries 429s,
 * guards against concurrent runs, and stops cleanly before request timeouts.
 */
export async function syncArenaRoleForLinkedMembers(): Promise<ArenaRoleSyncResult> {
  if (!discordConfigured()) throw new Error("DISCORD_BOT_TOKEN is not set.");
  const config = await getDiscordConfig();
  if (!config.guildId || !config.arenaRoleId) throw new Error("Create the Discord channels and @Arena role first (step 4).");
  if (arenaRoleSyncRunning) throw new Error("An @Arena role sync is already running.");

  arenaRoleSyncRunning = true;
  try {
    const rows = await db
      .select({ discordId: users.discordId })
      .from(users)
      .where(and(isNotNull(users.discordId), eq(users.banned, false), isNull(users.testExpiresAt)));

    const ids = [...new Set(rows.map((r) => r.discordId).filter((id): id is string => Boolean(id && SNOWFLAKE.test(id))))];
    let granted = 0;
    let notInServer = 0;
    let failed = 0;
    let processed = 0;
    const deadline = Date.now() + ARENA_ROLE_SYNC_BUDGET_MS;

    for (const discordId of ids) {
      if (Date.now() >= deadline) break;
      const path = `/guilds/${config.guildId}/members/${discordId}/roles/${config.arenaRoleId}`;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await api(path, { method: "PUT" });
          granted++;
          processed++;
          break;
        } catch (e) {
          if (isFatalRoleSyncError(e)) throw e;
          if (e instanceof DiscordError && e.status === 429 && attempt < 2) {
            const retrySec = typeof e.retryAfter === "number" && Number.isFinite(e.retryAfter) && e.retryAfter > 0 ? e.retryAfter : 1;
            const waitMs = Math.min(Math.max(Math.ceil(retrySec * 1000) + 100, 200), 30_000);
            if (Date.now() + waitMs >= deadline) break;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          if (isUnknownMember(e)) {
            notInServer++;
          } else {
            failed++;
            console.error("[discord] sync @Arena role failed", discordId, (e as Error).message);
          }
          processed++;
          break;
        }
      }
    }

    return { total: ids.length, granted, notInServer, failed, remaining: ids.length - processed };
  } finally {
    arenaRoleSyncRunning = false;
  }
}

const NAME_TTL_MS = 86400_000;

/**
 * A linked member's Discord username, for their profile (so others can
 * message them). Asked from Discord at most once a day per member and kept in
 * kv; null when Discord isn't set up or doesn't answer and nothing is cached.
 */
export async function discordName(discordId: string) {
  const key = `discord:name:${discordId}`;
  let existing: { name: string; at: number } | null = null;
  try {
    existing = JSON.parse((await getKv(key)) ?? "null");
  } catch {
    // A broken entry: ask again.
  }
  if (existing && Date.now() - existing.at < NAME_TTL_MS) return existing.name;
  if (!discordConfigured()) return existing?.name ?? null;
  const refresh = async () => {
    try {
      const u = await api<{ username: string }>(`/users/${discordId}`);
      await setKv(key, JSON.stringify({ name: u.username, at: Date.now() }));
      return u.username;
    } catch {
      return existing?.name ?? null;
    }
  };
  if (existing) {
    try {
      after(async () => {
        await refresh();
      });
      return existing.name;
    } catch {
      // Outside a Next.js request context — refresh inline.
    }
  }
  return refresh();
}

/**
 * Fill in the Discord usernames of linked members nobody has looked up yet,
 * a few per sync, so FIND A PLAYER (/u) can search by Discord name.
 */
export async function warmDiscordNames(limit = 25) {
  if (!discordConfigured()) return 0;
  const missing = await db
    .select({ id: users.discordId })
    .from(users)
    .where(and(isNotNull(users.discordId), isNull(users.testExpiresAt), sql`not exists (select 1 from ${kv} where ${kv.key} = 'discord:name:' || ${users.discordId})`))
    .limit(limit);
  for (const m of missing) await discordName(m.id!);
  return missing.length;
}

/** Pin a message (Discord's newer pins endpoint first, then the older one). False if the bot isn't allowed. */
export async function pinMessage(channelId: string, messageId: string) {
  for (const path of [`/channels/${channelId}/messages/pins/${messageId}`, `/channels/${channelId}/pins/${messageId}`]) {
    try {
      await api(path, { method: "PUT" });
      return true;
    } catch (e) {
      if (!isNotFound(e)) return false;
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
      if (!isNotFound(e)) throw e;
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

/** True exactly once per key, even when two ticks run at the same time (an insert that conflicts claims nothing). */
async function claim(key: string) {
  const rows = await db.insert(kv).values({ key: `discord:done:${key}`, value: new Date().toISOString() }).onConflictDoNothing().returning({ key: kv.key });
  return rows.length > 0;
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
  const jobs: Promise<unknown>[] = [checkHiitDiscordDrops()];
  if (config.arenaChannelId) {
    const on = config.events;
    if (on.daily || on.firstBlood) jobs.push(dailyEvents(on.daily, on.firstBlood));
    if (on.results) jobs.push(resultEvents(), dailyGitgudders());
    if (on.duels) jobs.push(duelEvents());
    if (on.minidivs) jobs.push(minidivEvents());
    if (on.contests) jobs.push(contestEvents(config.guildId));
  }
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") console.error("[discord] tick", r.reason);
}

/**
 * Post a one-time HIIT campaign launch embed to the edition's explicitly configured
 * `discord_channel_id`. Atomic `claim()` guarantees it fires at most once per edition
 * across create & draft→active transitions.
 */
export async function postHiitLaunch(edition: {
  id: string;
  slug: string;
  name: string;
  subtitle: string;
  description: string | null;
  startsOn: string;
  endsOn: string;
  unlockTime: string;
  discordChannelId: string | null;
}): Promise<boolean> {
  if (!discordConfigured()) return false;
  const targetChannelId = edition.discordChannelId;
  if (!targetChannelId || !SNOWFLAKE.test(targetChannelId)) return false;
  if (!(await policyForUser(null)).feature("hiit").visible) return false;
  if (!(await claim(`hiit:launch:${edition.id}`))) return false;

  const url = `${SITE}/hiit?edition=${encodeURIComponent(edition.slug)}`;
  const embed: Embed = {
    title: `🌙 ${md(edition.name)} is LIVE!`.slice(0, 256),
    url,
    color: COLOR.acm,
    description: [
      edition.description ? edition.description.slice(0, 1200) : md(edition.subtitle),
      `📅 **Schedule:** ${edition.startsOn} → ${edition.endsOn} · Daily unlock at **${edition.unlockTime} Amman**`,
      "Solve each day within its 24-hour on-time window to build your streak and earn bonus Shop GP!",
    ]
      .filter(Boolean)
      .join("\n\n"),
    footer: { text: "PSUT ACM · HIIT Question a Day · Open on PXL Arena" },
  };

  try {
    await api(`/channels/${targetChannelId}/messages`, {
      method: "POST",
      body: withArenaButton({
        embeds: [embed],
        components: [{ type: 1, components: [linkButton("Open HIIT", url, "🌙")] }],
        allowed_mentions: { parse: [] },
      }),
    });
    return true;
  } catch (e) {
    console.error("[discord] hiit launch post failed", (e as Error).message);
    return false;
  }
}

const HIIT_DROP_MAX_AGE_MS = 36 * 3_600_000;

/**
 * Automatic HIIT daily drop (and optional yesterday recap) to each active edition's
 * explicitly configured `discord_channel_id`.
 * Called by both the 5-minute `/api/cron/reminders` scheduler (for custom unlock times)
 * and `/api/cron/sync`; read-only `kv` precheck + atomic `claim()` prevents write churn & duplicates.
 */
export async function checkHiitDiscordDrops(now = new Date()): Promise<number> {
  if (!discordConfigured()) return 0;
  if (!(await policyForUser(null)).feature("hiit").visible) return 0;

  const editions = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.status, "active"), isNull(hiitEditions.deletedAt), isNotNull(hiitEditions.discordChannelId)));

  const eligible = editions.filter((ed) => Boolean(ed.discordChannelId && SNOWFLAKE.test(ed.discordChannelId)));
  if (!eligible.length) return 0;

  const edIds = eligible.map((ed) => ed.id);
  const allDays = await db
    .select()
    .from(hiitDays)
    .where(and(inArray(hiitDays.editionId, edIds), isNull(hiitDays.deletedAt)))
    .orderBy(asc(hiitDays.dayNumber));

  const daysByEdition = new Map<string, (typeof allDays)[number][]>();
  for (const d of allDays) {
    const arr = daysByEdition.get(d.editionId) ?? [];
    arr.push(d);
    daysByEdition.set(d.editionId, arr);
  }

  // Pick fresh candidate drops (unlocked within the last 36h) first, then batch-check kv read-only.
  const candidates: Array<{ ed: (typeof eligible)[number]; days: (typeof allDays)[number][]; current: (typeof allDays)[number] }> = [];
  for (const ed of eligible) {
    const days = daysByEdition.get(ed.id) ?? [];
    const unlocked = days.filter((d) => isHiitDayUnlockedAt(now, d.day, ed.unlockTime, d.unlockAtOverride));
    const current = unlocked.at(-1);
    if (!current) continue;
    const unlockAt = hiitDayUnlockAt(current.day, ed.unlockTime, current.unlockAtOverride);
    if (now.getTime() - unlockAt.getTime() > HIIT_DROP_MAX_AGE_MS) continue;
    candidates.push({ ed, days, current });
  }
  if (!candidates.length) return 0;

  const doneKeys = candidates.map((c) => `discord:done:hiit:day:${c.current.id}`);
  const existingDone = await db.select({ key: kv.key }).from(kv).where(inArray(kv.key, doneKeys));
  const doneSet = new Set(existingDone.map((r) => r.key));

  let posted = 0;
  for (const { ed, days, current } of candidates) {
    const channelId = ed.discordChannelId!;
    if (doneSet.has(`discord:done:hiit:day:${current.id}`)) continue;

    // Build yesterday recap BEFORE claiming so a transient DB error never silently burns the post.
    const fields: NonNullable<Embed["fields"]> = [];
    if (ed.dailyRecapEnabled && current.dayNumber > 1) {
      const prevDay = days.find((d) => d.dayNumber === current.dayNumber - 1);
      if (prevDay) {
        const allowCheck = isHiitManualCheckEligible(prevDay);
        const countRes = await db.execute<{ n: number }>(sql`
          select count(distinct uid)::int as n from (
            ${prevDay.problemKey ? sql`select ${solves.userId} as uid from ${solves} inner join ${users} on ${users.id} = ${solves.userId} where ${solves.problemKey} = ${prevDay.problemKey} and ${visibleMember}` : sql`select null::uuid as uid where false`}
            ${allowCheck ? sql`union select ${hiitChecks.userId} as uid from ${hiitChecks} inner join ${users} on ${users.id} = ${hiitChecks.userId} where ${hiitChecks.hiitDayId} = ${prevDay.id} and ${visibleMember}` : sql``}
          ) t
        `);
        const prevSolvers = Number(countRes[0]?.n ?? 0);
        const edUnlocked = isHiitEditorialUnlockedAt(now, prevDay.day, ed.unlockTime, prevDay.unlockAtOverride);
        const recapParts = [
          `**${prevSolvers}** member${prevSolvers === 1 ? "" : "s"} solved **${md(prevDay.title)}**`,
          edUnlocked && prevDay.editorial ? "Editorial is now unlocked on `/hiit`!" : null,
        ].filter(Boolean);
        fields.push({
          name: `Yesterday · Day #${prevDay.dayNumber}`,
          value: recapParts.join(" · "),
        });
      }
    }

    if (!(await claim(`hiit:day:${current.id}`))) continue;

    const deadlineAt = hiitDayDeadlineAt(current.day, ed.unlockTime, current.unlockAtOverride);
    const metaBits = [
      current.rating
        ? current.groupCode || (current.contestId && current.contestId >= 100_000)
          ? `Rating ~${current.rating}`
          : `Rating ${current.rating}`
        : null,
      // Spoiler-tag topic so members using Blind Solve aren't spoiled in Discord.
      current.topic ? `Topic: ||#${md(current.topic)}||` : null,
    ].filter(Boolean);

    const url = `${SITE}/hiit?edition=${encodeURIComponent(ed.slug)}`;
    const embed: Embed = {
      title: `🌙 ${md(ed.name)} · Day #${current.dayNumber}: ${md(current.title)}`.slice(0, 256),
      url,
      color: COLOR.acm,
      description: [
        metaBits.length ? metaBits.join(" · ") : null,
        `Today's HIIT question just unlocked! Solve before ${stamp(deadlineAt.getTime(), "f")} (${stamp(deadlineAt.getTime(), "R")}) for the **on-time streak & bonus GP**.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      fields: fields.length ? fields : undefined,
      footer: { text: "Hints stay hidden until you open them · Open in PXL Arena or PXL IDE" },
    };

    try {
      await api(`/channels/${channelId}/messages`, {
        method: "POST",
        body: withArenaButton({
          embeds: [embed],
          components: [{ type: 1, components: [linkButton("Open HIIT", url, "🌙")] }],
          allowed_mentions: { parse: [] },
        }),
      });
      posted++;
    } catch (e) {
      console.error("[discord] hiit daily drop failed", (e as Error).message);
    }
  }
  return posted;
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

/**
 * Contest rounds, in #contest-announcements: 📣 when a round is announced (registration links), a ☀
 * morning digest of the day's rounds, 🚨 1 hour before (both can ping @Arena), and a Discord
 * scheduled event per round, so members who mark "Interested" get Discord's own
 * reminder when it starts. The first run only remembers what's already
 * announced, so turning this on doesn't flood the channel.
 */
async function contestEvents(guildId: string | null) {
  const rounds = await upcomingRounds();
  const jobs = await Promise.allSettled([announceRounds(rounds), contestDigest(rounds), sendDueReminders(rounds), guildId ? syncRoundEvents(guildId, rounds) : null]);
  for (const r of jobs) if (r.status === "rejected") console.error("[discord] contests", r.reason);
}

const roundButtons = (rounds: Round[]) => rounds.slice(0, 5).map((r) => linkButton(rounds.length > 1 ? `Register · ${r.name.slice(0, 40)}` : "Register", r.registerUrl));

/** "Watch PSUT live" when one of the rounds is on Codeforces (the only site /live follows). */
const liveButton = (rounds: Round[]) => (rounds.some((r) => r.site === "Codeforces") ? [linkButton("Watch PSUT live", `${SITE}/live`, "📡")] : []);

async function announceRounds(rounds: Round[]) {
  if (!rounds.length) return;
  const doneKey = (k: string) => `discord:done:contest:new:${k}`;
  if (!(await getKv("discord:contests-primed"))) {
    await Promise.all(rounds.map((r) => setKv(doneKey(r.key), "1")));
    await setKv("discord:contests-primed", "1");
  }
  const rows = await db.select({ key: kv.key }).from(kv).where(inArray(kv.key, rounds.map((r) => doneKey(r.key))));
  const announced = new Set(rows.map((r) => r.key.slice(doneKey("").length)));
  for (const group of newRounds(rounds, Date.now(), announced)) {
    // Remember first, so a failed post is skipped rather than repeated.
    await Promise.all(group.rounds.map((r) => setKv(doneKey(r.key), "1")));
    const sites = [...new Set(group.rounds.map((r) => r.site))].join(" & ");
    const embed: Embed = {
      title: `📣 New ${sites} round`,
      url: group.rounds.length === 1 ? group.rounds[0].url : `${SITE}/contests`,
      color: COLOR.acm,
      description: [
        ...group.rounds.map((r) => `**[${md(r.name)}](${r.url})** · ${length(r.durationSec)}`),
        "",
        // Discord shows these in each reader's own time zone.
        `Starts ${stamp(group.start, "F")} (${stamp(group.start, "R")})`,
      ].join("\n"),
      footer: { text: `Register on ${sites} before it starts. Mark it "Interested" under the server's Events for a reminder.` },
    };
    const buttons = [...roundButtons(group.rounds).slice(0, 4), linkButton("Add to my calendar", `${SITE}/contests`, "📅")];
    await postToDiscord("contests", { embeds: [embed], components: [{ type: 1, components: buttons }] });
  }
}

/** Once per Amman day, from 03:00 (the daily job runs at 04:00): the rounds in the next 24 hours. */
async function contestDigest(rounds: Round[]) {
  const now = Date.now();
  const { day, hour } = ammanClock(now);
  if (hour < DIGEST_HOUR) return;
  const today = todaysRounds(rounds, now);
  if (!today.length) return;
  const embed: Embed = {
    title: "☀ Today's rounds",
    url: `${SITE}/contests`,
    color: COLOR.amber,
    description: today
      .map((r) => `**[${md(r.name)}](${r.url})** · ${r.site} · ${length(r.durationSec)}\n${stamp(r.start, "t")} (${stamp(r.start, "R")})`)
      .join("\n\n"),
    footer: { text: 'Register now. Mark a round "Interested" under the server\'s Events and Discord reminds you when it starts.' },
  };
  const live = liveButton(today);
  const buttons = [...roundButtons(today).slice(0, 5 - live.length), ...live];
  await once(`contest-digest:${day}`, () =>
    postToDiscord("contests", { content: `${today.length === 1 ? "A round" : `${today.length} rounds`} today. Good luck!`, embeds: [embed], components: [{ type: 1, components: buttons }] }, "contests"),
  );
}

/** Post the 1-hour reminder for any upcoming round currently in its reminder window. */
async function sendDueReminders(rounds: Round[]) {
  const now = Date.now();
  const due = rounds.filter((r) => reminderPlan(r, now).kind === "post");
  for (const r of due) await remindRound(r.key, rounds);
  return due.length;
}

/** Lightweight cron entry point (/api/cron/reminders): check for rounds starting within 1 hour. */
export async function checkRoundReminders(): Promise<number> {
  if (!discordConfigured()) return 0;
  const config = await getDiscordConfig();
  if (!config.events.contests) return 0;
  const rounds = await upcomingRounds();
  return sendDueReminders(rounds);
}

/**
 * Post "starting in 1 hour" for a round (once per start time, so Div. 1 and
 * Div. 2 share it). Uses atomic claim() so overlapping cron ticks never double-post.
 */
export async function remindRound(key: string, preloaded?: Round[]): Promise<boolean> {
  if (!discordConfigured()) return false;
  const config = await getDiscordConfig();
  if (!config.events.contests) return false;
  const rounds = preloaded ?? (await upcomingRounds());
  const now = Date.now();
  const plan = reminderPlan(rounds.find((r) => r.key === key), now);
  if (plan.kind !== "post") return false;
  const round = rounds.find((r) => r.key === key)!;
  const together = rounds.filter((r) => r.start === round.start);
  if (!(await claim(`contest:hour:${round.start}`))) return false;
  const startKeys = together.map((r) => `discord:contest:reminded-start:${r.key}`);
  const prevRows = await db.select().from(kv).where(inArray(kv.key, startKeys));
  const prevByKey = new Map(prevRows.map((row) => [row.key, row.value]));
  const prevStarts = startKeys.map((k) => {
    const raw = prevByKey.get(k);
    if (raw == null || raw === "") return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed !== round.start ? parsed : null;
  });
  const firstPrev = prevStarts[0] ?? null;
  const previousStart = firstPrev !== null && prevStarts.every((s) => s === firstPrev) ? firstPrev : null;
  for (const k of startKeys) await setKv(k, String(round.start));
  const sites = [...new Set(together.map((r) => r.site))].join(" & ");
  const copy = reminderCopy({ sites, start: round.start, now, previousStart, plural: together.length > 1 });
  const embed: Embed = {
    title: copy.title,
    url: together.length === 1 ? round.url : `${SITE}/contests`,
    color: copy.kind === "initial" ? COLOR.signal : COLOR.amber,
    description: [...together.map((r) => `**[${md(r.name)}](${r.url})** · ${length(r.durationSec)}`), "", `Starts ${stamp(round.start, "t")} (${stamp(round.start, "R")})`].join("\n"),
    footer: { text: "Not registered yet? There's still time. Good luck!" },
  };
  const live = liveButton(together);
  const buttons = [...roundButtons(together).slice(0, 4 - live.length), ...live];
  await postToDiscord("contests", { content: copy.content, embeds: [embed], components: [{ type: 1, components: buttons }] }, copy.ping ? "contestHour" : undefined);
  return true;
}

const EVENTS_KEY = "discord:round-events";
export const EVENTS_ERROR_KEY = "discord:round-events-error";
/** Only rounds this close get an event (keeps the server's Events list short). */
const EVENT_HORIZON = 14 * 86400_000;

/**
 * One Discord scheduled event per upcoming round: created when it appears,
 * moved when its time changes, removed if the round is cancelled. Needs the
 * bot's Manage Events permission; a refusal is saved for the admin page.
 */
async function syncRoundEvents(guildId: string, rounds: Round[]) {
  const now = Date.now();
  const known: Record<string, { id: string; start: number; end: number }> = JSON.parse((await getKv(EVENTS_KEY)) ?? "{}");
  const wanted = rounds.filter((r) => r.start > now && r.start - now <= EVENT_HORIZON);
  const next: typeof known = {};
  let error: string | null = null;
  const tryEvent = async (fn: () => Promise<unknown>) => {
    if (error) return; // one refusal is enough; try again next time
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof DiscordError)) throw e;
      error = e.status === 403 ? "The bot can't manage events: re-invite it (step 2) or give its role Manage Events." : e.message;
    }
  };
  for (const r of wanted) {
    const body = roundEvent(r);
    const end = Date.parse(body.scheduled_end_time);
    const had = known[r.key];
    if (had && had.start === r.start) {
      next[r.key] = had;
      continue;
    }
    await tryEvent(async () => {
      if (had) {
        try {
          await api(`/guilds/${guildId}/scheduled-events/${had.id}`, { method: "PATCH", body });
          next[r.key] = { ...had, start: r.start, end };
          return;
        } catch (e) {
          if (!isNotFound(e)) throw e;
        }
      }
      const made = await api<{ id: string }>(`/guilds/${guildId}/scheduled-events`, { method: "POST", body });
      next[r.key] = { id: made.id, start: r.start, end };
    });
    if (error) next[r.key] ??= had;
  }
  for (const [key, had] of Object.entries(known)) {
    if (next[key]) continue;
    if (had.start > now && !rounds.some((r) => r.key === key)) {
      // Cancelled (or moved past the horizon): take it off the Events list.
      await tryEvent(() => api(`/guilds/${guildId}/scheduled-events/${had.id}`, { method: "DELETE" }).catch((e) => (isNotFound(e) ? undefined : Promise.reject(e))));
    } else if (had.end > now) {
      next[key] = had; // running now (Discord ends it on time)
    }
  }
  for (const k of Object.keys(next)) if (!next[k]) delete next[k];
  await setKv(EVENTS_KEY, JSON.stringify(next));
  await setKv(EVENTS_ERROR_KEY, error ?? "");
}

/** Why the bot couldn't create the round events last time (empty when fine). */
export async function roundEventsError() {
  return (await getKv(EVENTS_ERROR_KEY)) || null;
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
        name: `${DAILY_TIER_NAMES[p.tier] ?? p.tier} · ${p.tier}`,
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
      .where(and(eq(dailySolves.day, day), notHidden))
      .orderBy(asc(dailySolves.seconds));
    for (const p of problems) {
      const first = solves.find((s) => s.tier === p.tier);
      if (!first?.handle) continue;
      await once(`fb:${day}:${p.tier}`, () =>
        postToDiscord("arena", {
          embeds: [
            {
              title: `🩸 FIRST BLOOD · ${DAILY_TIER_NAMES[p.tier] ?? p.tier} ${p.tier}`,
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
  for (const [key, top] of periods) {
    const weekly = top[0].scope === "gg-week";
    await once(`results:${key}`, () =>
      postToDiscord("arena", {
        embeds: [
          {
            title: weekly ? "🏆 This week's top gitgudders" : "👑 This month's top gitgudders",
            url: weekly ? `${SITE}/wrapup` : `${SITE}/leaderboard?view=gp&period=month`,
            color: COLOR.phosphor,
            description: top.map((r, i) => `${MEDALS[i] ?? `${i + 1}.`} **${md(r.handle ?? "?")}** · ${r.points} GP`).join("\n"),
            footer: { text: weekly ? "Read the full weekly wrap-up on the Arena." : "A new month of GIT GUD starts now." },
          },
        ],
      }, "results"),
    );
  }
}

/**
 * Yesterday's top gitgudders (the TLE bot's midnight ;dgg post), in #arena
 * once the day is over. No ping: it's daily. Nothing if nobody earned GP.
 */
async function dailyGitgudders() {
  const today = dayKey(new Date());
  const yesterday = addDaysKey(today, -1);
  const top = (await gitGudBoard(ammanMidnight(yesterday), ammanMidnight(today))).slice(0, 3);
  if (!top.length) return;
  await once(`dgg:${yesterday}`, () =>
    postToDiscord("arena", {
      embeds: [
        {
          title: "☀ Yesterday's top gitgudders",
          url: `${SITE}/leaderboard?view=gp&period=day`,
          color: COLOR.amber,
          description: top.map((r, i) => `${MEDALS[i]} **${md(r.handle)}** · ${r.value} GP (${r.detail})`).join("\n"),
          footer: { text: "A new day of GIT GUD started at midnight." },
        },
      ],
    }),
  );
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

/**
 * A Mini Div's start and end in Discord timestamps, shown in each reader's own
 * time zone with seconds: "Starts Sunday, 8 November 2026 at 21:00:00 (in 2
 * hours) · Ends 23:00:00".
 */
function minidivTimes(startsAt: Date, durationMin: number) {
  const s = Math.floor(startsAt.getTime() / 1000);
  const e = s + durationMin * 60;
  return `🕒 Starts <t:${s}:D> at <t:${s}:T> (<t:${s}:R>)\n🏁 Ends <t:${e}:D> at <t:${e}:T>`;
}

async function minidivEvents() {
  const now = new Date();
  // New Mini Divs: posted once each (a kv claim per Mini Div). A time cursor
  // re-announced the newest one every tick: Postgres keeps created_at in
  // microseconds, the cursor only in milliseconds, so it never moved past it.
  // Only ones still waiting for players: the tick can run up to 30 minutes
  // late, and by then one may have started (still "lobby" until opened).
  // Everything up to the old cursor (+1 ms for the lost microseconds) was
  // already announced before this change; on a fresh setup it starts "now".
  const legacy = await cursor("minidivs:new");
  const after = new Date(Math.max(legacy.since.getTime() + 1, now.getTime() - 2 * 86400_000));
  const fresh = await db
    .select()
    .from(minidivs)
    .where(and(eq(minidivs.status, "lobby"), gt(minidivs.startsAt, now), gt(minidivs.createdAt, after)))
    .orderBy(asc(minidivs.createdAt))
    .limit(5);
  for (const m of fresh) {
    if (!(await claim(`minidiv-new:${m.id}`))) continue;
    // Pings @Arena (if that ping is on in /admin → Discord): a new Mini Div is a call to join.
    await postToDiscord(
      "contests",
      {
        content: "A new Mini Div is open. Join!",
        embeds: [
          {
            title: `◷ New Mini Div: ${m.title}`,
            url: `${SITE}/minidiv/${m.id}`,
            color: COLOR.navy,
            description: `${m.problemCount} problems · ${m.durationMin} min\n${minidivTimes(m.startsAt!, m.durationMin)}\nEveryone can join on the Arena ▶`,
          },
        ],
      },
      "minidivs",
    );
  }

  // 1 hour before the start: a reminder for Mini Divs still in the lobby.
  // Skipped for ones made less than 90 minutes ahead (their "new" post is
  // reminder enough). The tick runs every 30 minutes, so it lands 30–60
  // minutes before; a kv row per Mini Div makes sure it's posted once.
  const soon = await db
    .select({ m: minidivs, players: sql<number>`(select count(*)::int from minidiv_players p where p.minidiv_id = ${minidivs.id})` })
    .from(minidivs)
    .where(
      and(
        eq(minidivs.status, "lobby"),
        gt(minidivs.startsAt, now),
        sql`${minidivs.startsAt} <= ${new Date(now.getTime() + 60 * 60_000).toISOString()}::timestamptz`,
        sql`${minidivs.createdAt} <= ${minidivs.startsAt} - interval '90 minutes'`,
      ),
    )
    .orderBy(asc(minidivs.startsAt))
    .limit(5);
  for (const { m, players } of soon) {
    // Old key name kept, so reminders already sent aren't sent again.
    const claimed = await db.insert(kv).values({ key: `discord:minidiv-reminded:${m.id}`, value: now.toISOString() }).onConflictDoNothing().returning({ key: kv.key });
    if (!claimed.length) continue;
    const at = Math.floor(m.startsAt!.getTime() / 1000);
    await postToDiscord(
      "contests",
      {
        content: `Mini Div **${md(m.title)}** starts <t:${at}:R>. Join now!`,
        embeds: [
          {
            title: `⏰ Starting soon: ${m.title}`,
            url: `${SITE}/minidiv/${m.id}`,
            color: COLOR.navy,
            description: `${m.problemCount} problems · ${m.durationMin} min\n${minidivTimes(m.startsAt!, m.durationMin)}\n${players} player${players === 1 ? "" : "s"} in so far. Join on the Arena ▶`,
          },
        ],
      },
      "minidivs",
    );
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
      if (!(await claim(`minidiv-done:${m.id}`))) continue;
      await postToDiscord("contests", {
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

// ---------------------------------------------------------------------------
// Rating changes after a rated round (called by the cron through newRatedRounds)
// ---------------------------------------------------------------------------

/** Lines packed into embed fields (1024 characters each), with "…and N more" when they don't all fit. */
function fieldsOf(name: string, lines: string[], maxFields: number) {
  const fields: { name: string; value: string }[] = [];
  let value = "";
  let used = 0;
  for (const line of lines) {
    if (value.length + line.length + 1 > 1000) {
      if (fields.length + 1 === maxFields) break;
      fields.push({ name: fields.length ? "\u200b" : name, value });
      value = "";
    }
    value += (value ? "\n" : "") + line;
    used++;
  }
  if (value) fields.push({ name: fields.length ? "\u200b" : name, value: used < lines.length ? `${value}\n…and ${lines.length - used} more on the Arena` : value });
  return fields;
}

/**
 * The round's post in #contest-announcements: rank-ups celebrated first, then
 * rank drops, then everyone's delta. Members with a linked Discord are shown
 * as mentions (allowed_mentions keeps them from being pinged).
 */
export async function postRatedRound(r: RoundResult) {
  const config = await getDiscordConfig();
  if (!config.events.ratings) return;
  const who = (m: RankMove) => `**${md(m.handle)}**${r.discord.get(m.handle) ? ` <@${r.discord.get(m.handle)}>` : ""}`;
  const move = (m: RankMove) => `${m.from} → **${m.to}** · ${m.oldRating} → ${m.newRating} (${signed(m.delta)})`;
  const ups = r.promotions.map((m) => `🎉 ${who(m)} ${move(m)}`);
  const downs = r.drops.map((m) => `📉 ${who(m)} ${move(m)}`);
  const all = r.deltas.map((m) => `\`${signed(m.delta).padStart(5)}\` ${md(m.handle)} · ${m.oldRating} → ${m.newRating} · #${m.rank}`);
  const top = r.deltas[0];
  const embed: Embed = {
    title: `${r.promotions.length ? "🎉" : "📊"} Rating changes · ${r.contestName}`,
    url: `${SITE}/ratings?round=${r.contestId}`,
    color: r.promotions.length ? COLOR.phosphor : COLOR.acm,
    description: [
      `${r.deltas.length} PSUT member${r.deltas.length === 1 ? "" : "s"} played: **${r.gained}** gained, **${r.lost}** lost.`,
      top && top.delta > 0 ? `Biggest climb: **${md(top.handle)}** (${signed(top.delta)}).` : "",
    ].filter(Boolean).join("\n"),
    fields: [
      ...(ups.length ? fieldsOf(`🎉 RANK UP! (${ups.length})`, ups, 2) : []),
      ...(downs.length ? fieldsOf(`📉 Rank down (${downs.length}): the comeback starts now`, downs, 1) : []),
      // Five full fields at most: an embed holds 6000 characters in all.
      ...fieldsOf("Everyone", all, 2),
    ],
    image: { url: `${SITE}/api/graph/visualrank?contest=${r.contestId}` },
    footer: { text: "Upsolve the round on the Arena: GIT GUD → UPSOLVE." },
  };
  const content = r.promotions.length
    ? `🎉 Congratulations ${r.promotions.map((m) => md(m.handle)).join(", ")} on the new rank${r.promotions.length === 1 ? "" : "s"}!`
    : undefined;
  await postToDiscord("contests", { content, embeds: [embed] }, "ratings");
}

/**
 * Post PXL Arena Rating changes to #arena-announcements when a Solo ICPC contest
 * or Tournament is published. Guarded atomically in `kv` (`claim`) so recalculating
 * the same event never duplicates the Discord post.
 */
export async function postArenaRatingPublished(
  input: Omit<ArenaRatingPublishNotice, "url"> & { path?: string },
): Promise<boolean> {
  if (!discordConfigured()) return false;
  const config = await getDiscordConfig();
  if (!config.events.ratings) return false;
  if (!config.announceChannelId) return false;

  const safePath =
    input.path && input.path.startsWith("/") && !input.path.startsWith("//") && !input.path.includes("\\")
      ? input.path
      : "/ratings";
  const url = `${SITE}${safePath}`;
  const msg = buildArenaRatingPublishMessage({ ...input, url });
  if (!msg) return false;

  const key = `arena-rating:${input.sourceType}:${input.sourceId}`;
  if (!(await claim(key))) return false;
  try {
    const ok = await postToDiscord("announce", msg, "ratings");
    if (!ok) {
      await db.delete(kv).where(eq(kv.key, `discord:done:${key}`)).catch(() => {});
    }
    return ok;
  } catch (err) {
    await db.delete(kv).where(eq(kv.key, `discord:done:${key}`)).catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Tournaments (registration open, bracket locked, rounds live, champion)
// ---------------------------------------------------------------------------

export async function notifyTournamentOpen(t: {
  id: string;
  title: string;
  format: string;
  maxPlayers: number;
  maxRating: number | null;
  minRating: number | null;
  regClosesAt: Date | null;
  startsAt: Date | null;
  seedBy?: "cf" | "arena";
}) {
  const config = await getDiscordConfig();
  if (!config.events.tournaments) return;
  const gate =
    t.maxRating != null && t.minRating != null
      ? `Rating ${t.minRating}–${t.maxRating}`
      : t.maxRating != null
        ? `Rating ≤ ${t.maxRating}`
        : t.minRating != null
          ? `Rating ≥ ${t.minRating}`
          : "Open to all ratings";
  const lines = [
    `**${t.format === "swiss" ? "Swiss" : "Knockout"}** · up to **${t.maxPlayers}** players · ${gate}`,
    t.regClosesAt ? `Registration closes <t:${Math.floor(t.regClosesAt.getTime() / 1000)}:R>.` : "",
    t.startsAt ? `Matches kick off <t:${Math.floor(t.startsAt.getTime() / 1000)}:F>.` : "",
  ].filter(Boolean);
  await postToDiscord(
    "contests",
    {
      content: `🏆 Tournament registration is open: **${md(t.title)}**!`,
      embeds: [
        {
          title: `🏆 ${t.title}`,
          url: `${SITE}/tournaments/${t.id}`,
          color: COLOR.acm,
          description: lines.join("\n"),
          footer: {
            text:
              t.seedBy === "arena"
                ? "Auto-seeded by Arena rating (CF fallback) · register on the Arena."
                : "Auto-seeded by Codeforces rating · register on the Arena.",
          },
        },
      ],
    },
    "tournaments",
  );
}

export async function notifyTournamentStarted(t: {
  id: string;
  title: string;
  format: string;
  playerCount: number;
  matchups: string[];
}) {
  const config = await getDiscordConfig();
  if (!config.events.tournaments) return;
  const embed: Embed = {
    title: `⚔️ Bracket locked: ${t.title}`,
    url: `${SITE}/tournaments/${t.id}`,
    color: COLOR.navy,
    description: `${t.playerCount} players seeded (${t.format === "swiss" ? "Swiss" : "Knockout"}).`,
    fields: t.matchups.length ? fieldsOf("Round 1 matchups", t.matchups, 2) : undefined,
  };
  await postToDiscord("contests", { embeds: [embed] });
}

export async function notifyTournamentRoundLive(t: {
  id: string;
  title: string;
  roundLabel: string;
  duelLines: string[];
}) {
  const config = await getDiscordConfig();
  if (!config.events.tournaments || !t.duelLines.length) return;
  await postToDiscord("arena", {
    embeds: [
      {
        title: `🔥 ${t.title} — ${t.roundLabel} is LIVE!`,
        url: `${SITE}/tournaments/${t.id}`,
        color: COLOR.amber,
        description: "Match duels have spawned on the Arena. Good luck!",
        fields: fieldsOf("Live matches", t.duelLines, 2),
      },
    ],
  });
}

export async function notifyTournamentFinished(t: {
  id: string;
  title: string;
  winnerHandle: string | null;
  runnerUpHandle: string | null;
  playerCount: number;
}) {
  const config = await getDiscordConfig();
  if (!config.events.tournaments) return;
  const desc = [
    t.winnerHandle ? `🥇 **Champion:** **${md(t.winnerHandle)}**` : "Tournament concluded.",
    t.runnerUpHandle ? `🥈 **Runner-up:** ${md(t.runnerUpHandle)}` : "",
    `${t.playerCount} players competed.`,
  ]
    .filter(Boolean)
    .join("\n");
  await postToDiscord(
    "contests",
    {
      content: t.winnerHandle ? `🏆 **${md(t.winnerHandle)}** wins **${md(t.title)}**!` : undefined,
      embeds: [
        {
          title: `🏁 Tournament finished: ${t.title}`,
          url: `${SITE}/tournaments/${t.id}`,
          color: COLOR.phosphor,
          description: desc,
        },
      ],
    },
    "tournaments",
  );
}

// ---------------------------------------------------------------------------
// Bot-generated Tracked Discord Invites (used in Comms & Notification Emails)
// ---------------------------------------------------------------------------

const TRACKED_INVITES_KEY = "discord:tracked-invites";

export type TrackedDiscordInvite = {
  code: string;
  url: string;
  label: string;
  channelId: string;
  channelName: string | null;
  uses: number;
  maxUses: number;
  maxAgeSeconds: number;
  createdBy: string | null;
  createdAt: string;
  lastSyncedAt: string | null;
  /** Set true when Discord no longer returns this invite in GET /guilds/{id}/invites. */
  expired?: boolean;
};

const VALID_INVITE_CODE = /^[A-Za-z0-9-]{2,64}$/;

export async function listTrackedDiscordInvites(): Promise<TrackedDiscordInvite[]> {
  const raw = await getKv(TRACKED_INVITES_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TrackedDiscordInvite[]) : [];
  } catch {
    return [];
  }
}

async function updateTrackedDiscordInvites<T>(
  mutator: (current: TrackedDiscordInvite[]) => { next: TrackedDiscordInvite[]; result: T },
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${TRACKED_INVITES_KEY}))`);
    const [row] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, TRACKED_INVITES_KEY)).limit(1);
    let current: TrackedDiscordInvite[] = [];
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value);
        if (Array.isArray(parsed)) current = parsed as TrackedDiscordInvite[];
      } catch {
        current = [];
      }
    }
    const { next, result } = mutator(current);
    const serialized = JSON.stringify(next.slice(0, 50));
    await tx
      .insert(kv)
      .values({ key: TRACKED_INVITES_KEY, value: serialized, updatedAt: new Date() })
      .onConflictDoUpdate({ target: kv.key, set: { value: serialized, updatedAt: new Date() } });
    return result;
  });
}

/**
 * Generate a unique tracked Discord invite via the PXL bot (`POST /channels/{id}/invites`)
 * so committee members can track how many students joined from notifications, emails, or socials.
 */
export async function createTrackedDiscordInvite(opts: {
  label: string;
  maxAgeSeconds?: number;
  maxUses?: number;
  createdBy?: string | null;
}): Promise<{ ok: true; invite: TrackedDiscordInvite } | { ok: false; error: string }> {
  if (!discordConfigured()) {
    return { ok: false, error: "Discord bot is not configured (DISCORD_BOT_TOKEN missing)." };
  }
  const existingCount = (await listTrackedDiscordInvites()).length;
  if (existingCount >= 50) {
    return { ok: false, error: "Maximum of 50 tracked invites reached. Remove an old invite first." };
  }
  const cfg = await getDiscordConfig();
  const channelId = cfg.arenaChannelId ?? cfg.announceChannelId ?? cfg.guideChannelId ?? cfg.contestsChannelId;
  if (!channelId) {
    return {
      ok: false,
      error: "No Discord channel is linked yet. Configure a server & channel under Admin → Discord first.",
    };
  }

  const maxAge = Math.max(0, Math.min(604800, Math.floor(opts.maxAgeSeconds ?? 0)));
  const maxUses = Math.max(0, Math.min(100, Math.floor(opts.maxUses ?? 0)));
  const label = opts.label.trim().slice(0, 80) || "Arena Invite";

  try {
    const created = await api<{
      code: string;
      uses?: number;
      max_uses?: number;
      max_age?: number;
      channel?: { id: string; name?: string | null };
    }>(`/channels/${channelId}/invites`, {
      method: "POST",
      body: {
        max_age: maxAge,
        max_uses: maxUses,
        temporary: false,
        unique: true,
      },
    });

    const nowIso = new Date().toISOString();
    const invite: TrackedDiscordInvite = {
      code: created.code,
      url: `https://discord.gg/${created.code}`,
      label,
      channelId: created.channel?.id ?? channelId,
      channelName: created.channel?.name ?? null,
      uses: created.uses ?? 0,
      maxUses: created.max_uses ?? maxUses,
      maxAgeSeconds: created.max_age ?? maxAge,
      createdBy: opts.createdBy ?? null,
      createdAt: nowIso,
      lastSyncedAt: nowIso,
      expired: false,
    };

    await updateTrackedDiscordInvites((current) => ({
      next: [invite, ...current.filter((i) => i.code !== invite.code)],
      result: undefined,
    }));
    return { ok: true, invite };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to create Discord invite.";
    return { ok: false, error: msg };
  }
}

/** Sync live join counts (`uses`) for all tracked invites from Discord (`GET /guilds/{id}/invites`). */
export async function syncTrackedDiscordInvites(): Promise<
  { ok: true; invites: TrackedDiscordInvite[]; updated: number } | { ok: false; error: string }
> {
  if (!discordConfigured()) {
    return { ok: false, error: "Discord bot is not configured (DISCORD_BOT_TOKEN missing)." };
  }
  const cfg = await getDiscordConfig();
  if (!cfg.guildId) {
    return { ok: false, error: "No Discord server linked yet. Set up your server under Admin → Discord first." };
  }
  const initial = await listTrackedDiscordInvites();
  if (initial.length === 0) return { ok: true, invites: [], updated: 0 };

  try {
    const fetchStartedMs = Date.now();
    const guildInvites = await api<Array<{ code: string; uses?: number }>>(`/guilds/${cfg.guildId}/invites`);
    const usesByCode = new Map<string, number>();
    for (const gi of guildInvites) {
      if (gi.code) usesByCode.set(gi.code, gi.uses ?? 0);
    }

    const nowIso = new Date().toISOString();
    const { invites, updated } = await updateTrackedDiscordInvites((current) => {
      let changed = 0;
      const next = current.map((inv) => {
        const liveUses = usesByCode.get(inv.code);
        if (liveUses !== undefined) {
          if (liveUses !== inv.uses || inv.expired) changed++;
          return { ...inv, uses: liveUses, expired: false, lastSyncedAt: nowIso };
        }
        // Avoid falsely marking invites created while the Discord fetch was in flight as expired.
        const createdMs = Date.parse(inv.createdAt);
        if (Number.isFinite(createdMs) && createdMs >= fetchStartedMs) {
          return inv;
        }
        if (!inv.expired) changed++;
        return { ...inv, expired: true, lastSyncedAt: nowIso };
      });
      return { next, result: { invites: next, updated: changed } };
    });

    return { ok: true, invites, updated };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not fetch invite stats from Discord.";
    return { ok: false, error: msg };
  }
}

/**
 * Remove a tracked invite from Arena (and optionally revoke it on Discord).
 * Only revokes on Discord if `code` was actually tracked by Arena (prevents revoking arbitrary guild invites).
 */
export async function removeTrackedDiscordInvite(
  code: string,
  revokeOnDiscord = false,
): Promise<{ removedUrl: string | null; revokedOnDiscord: boolean }> {
  const cleanCode = code.trim();
  if (!VALID_INVITE_CODE.test(cleanCode)) return { removedUrl: null, revokedOnDiscord: false };

  const removed = await updateTrackedDiscordInvites((current) => {
    const found = current.find((i) => i.code === cleanCode) ?? null;
    return {
      next: current.filter((i) => i.code !== cleanCode),
      result: found,
    };
  });

  let revoked = false;
  if (removed && revokeOnDiscord && discordConfigured()) {
    try {
      await api(`/invites/${encodeURIComponent(cleanCode)}`, { method: "DELETE" });
      revoked = true;
    } catch {
      revoked = false;
    }
  }
  return { removedUrl: removed?.url ?? null, revokedOnDiscord: revoked };
}



