import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, kv, wrappedDiscordStats, wrappedEditions } from "@/db";
import { api, botGuilds, discordConfigured, getDiscordConfig } from "./discord";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { dayKey, longestStreak } from "./scoring";
import { ammanHour, ammanWeekday, yearBounds } from "./wrapped-cf-stats";
import {
  cloneBotDetails,
  createEmptyBotDetails,
  type DiscordBotAndPetsDetails,
  isPetMediaAttachment,
  parseTleCommand,
  recordMessageContentVibes,
  recordPetMessageContent,
  recordPetPost,
  recordTleCommand,
} from "./wrapped-bot-parse";
import type { DiscordReplyPartner } from "./wrapped-types";

// Metadata-only Discord REST scanner for PXL Rewind.
// Supports scanning an entire Discord server (all readable public text channels,
// announcement channels, and VC text chats) plus optional legacy TLE bot channels.
// NEVER stores message content — only aggregated counters, emoji tallies, reply
// partners, and deep-link URLs.

const DISCORD_EPOCH = BigInt(1420070400000);
const SHIFT_22 = BigInt(22);

/** Convert a Unix timestamp in ms into a Discord snowflake ID (for `before=` pagination). */
function msToSnowflake(ms: number): string {
  return ((BigInt(ms) - DISCORD_EPOCH) << SHIFT_22).toString();
}

export type GuildOption = { id: string; name: string };

export type GuildChannelOption = {
  id: string;
  name: string;
  type: number; // 0 = text, 2 = voice (VC text chat), 5 = announcement
  kindLabel: "text" | "vc-chat" | "news";
};

type RawDiscordChannel = {
  id: string;
  name?: string;
  type: number;
  position?: number;
};

/** List every Discord server (guild) the PXL bot is currently a member of. */
export async function listWrappedDiscordGuilds(): Promise<GuildOption[]> {
  if (!discordConfigured()) return [];
  try {
    const guilds = await botGuilds();
    return guilds.map((g) => ({ id: g.id, name: g.name }));
  } catch {
    return [];
  }
}

/** List public text, announcement, and VC text channels on the target Discord guild. */
export async function listWrappedDiscordChannels(overrideGuildId?: string | null): Promise<GuildChannelOption[]> {
  if (!discordConfigured()) return [];
  const cfg = await getDiscordConfig();
  const guildId = overrideGuildId?.trim() || cfg.guildId;
  if (!guildId) return [];
  try {
    const raw = await api<RawDiscordChannel[]>(`/guilds/${guildId}/channels`);
    return raw
      .filter((c) => c.type === 0 || c.type === 2 || c.type === 5)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((c) => ({
        id: c.id,
        name: c.name ?? c.id,
        type: c.type,
        kindLabel: c.type === 2 ? "vc-chat" : c.type === 5 ? "news" : "text",
      }));
  } catch {
    return [];
  }
}

type RawDiscordMessage = {
  id: string;
  channel_id: string;
  timestamp: string;
  content?: string;
  author: {
    id: string;
    username: string;
    global_name?: string | null;
    bot?: boolean;
  };
  attachments?: unknown[];
  mentions?: { id: string; username: string; global_name?: string | null; bot?: boolean }[];
  reactions?: { count: number; emoji: { id?: string | null; name?: string | null } }[];
  referenced_message?: {
    id: string;
    author?: { id: string; username: string; global_name?: string | null; bot?: boolean };
  } | null;
  interaction_metadata?: { user?: { id: string; username?: string } } | null;
};

type UserAcc = {
  discordId: string;
  username: string;
  messageCount: number;
  attachmentCount: number;
  reactionsReceived: number;
  repliesReceived: number;
  helpChannelMessages: number;
  emojis: Map<string, number>;
  channelCounts: Record<string, number>;
  hourCounts: number[];
  weekdayCounts: number[];
  dayCounts: Record<string, number>;
  partnerCounts: Map<string, { username: string; count: number }>;
  topMessageUrl: string | null;
  topMessageReactions: number;
  topMessageChannel: string | null;
  legacyBotCommands: number;
  legacyCmdMap: Map<string, number>;
  legacyBotNogudCount: number;
  botDetails: DiscordBotAndPetsDetails;
};

function getOrCreateAcc(map: Map<string, UserAcc>, id: string, username: string): UserAcc {
  let acc = map.get(id);
  if (!acc) {
    acc = {
      discordId: id,
      username,
      messageCount: 0,
      attachmentCount: 0,
      reactionsReceived: 0,
      repliesReceived: 0,
      helpChannelMessages: 0,
      emojis: new Map(),
      channelCounts: {},
      hourCounts: Array<number>(24).fill(0),
      weekdayCounts: Array<number>(7).fill(0),
      dayCounts: {},
      partnerCounts: new Map(),
      topMessageUrl: null,
      topMessageReactions: 0,
      topMessageChannel: null,
      legacyBotCommands: 0,
      legacyCmdMap: new Map(),
      legacyBotNogudCount: 0,
      botDetails: createEmptyBotDetails(),
    };
    map.set(id, acc);
  } else if (username && acc.username === id) {
    acc.username = username;
  }
  return acc;
}

function isHelpChannelName(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("help") || n.includes("question") || n.includes("training") || n.includes("beginner") || n.includes("doubt");
}

function parseLegacyCommand(content: string | undefined, prefix: string): string | null {
  if (!content || !prefix) return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith(prefix)) return null;
  const rest = trimmed.slice(prefix.length).trim();
  const token = rest.split(/\s+/)[0]?.toLowerCase();
  if (!token || !/^[a-z0-9_-]{2,24}$/.test(token)) return null;
  return `${prefix}${token}`;
}

export type DiscordSyncResult = {
  locked?: boolean;
  scannedMessages: number;
  channelsCompleted: number;
  channelsTotal: number;
  done: boolean;
  usersUpdated: number;
  sawHumanContent?: boolean;
  unconfigured?: boolean;
  error?: string;
};

const DISCORD_API_BASE = "https://discord.com/api/v10";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type PageFetchResult =
  | { kind: "ok"; msgs: RawDiscordMessage[]; pauseMs: number }
  | { kind: "permanent" } // 400 / 403 / 404 — unreadable or invalid channel
  | { kind: "fatal"; message: string } // 401 — invalid/revoked bot token
  | { kind: "transient" }; // 429 / 5xx / timeout — keep cursor and resume on next batch

/**
 * Fetch one 100-message page from Discord with full bucket rate-limit awareness.
 * Retries 429 Too Many Requests (honoring Retry-After) and transient 5xx errors
 * within `deadlineMs` instead of falsely marking a busy channel "done".
 */
async function fetchChannelMessagesPage(channelId: string, before: string, deadlineMs: number): Promise<PageFetchResult> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return { kind: "fatal", message: "DISCORD_BOT_TOKEN is not configured." };
  const url = `${DISCORD_API_BASE}/channels/${channelId}/messages?limit=100&before=${encodeURIComponent(before)}`;

  for (let attempt = 0; attempt < 4; attempt++) {
    const remainingBudget = deadlineMs - Date.now();
    if (remainingBudget < 800) return { kind: "transient" };
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bot ${token}`,
          "User-Agent": "PXL Arena (https://arena.psutacm.com, 1)",
        },
        signal: AbortSignal.timeout(Math.min(10_000, Math.max(1_000, remainingBudget))),
        cache: "no-store",
      });

      if (res.ok) {
        const msgs = (await res.json()) as RawDiscordMessage[];
        const remaining = Number(res.headers.get("x-ratelimit-remaining"));
        const resetAfterSec = Number(res.headers.get("x-ratelimit-reset-after"));
        const pauseMs =
          Number.isFinite(remaining) && remaining <= 0 && Number.isFinite(resetAfterSec) && resetAfterSec > 0
            ? Math.min(5000, Math.ceil(resetAfterSec * 1000) + 120)
            : 0;
        return { kind: "ok", msgs, pauseMs };
      }

      if (res.status === 401) {
        return { kind: "fatal", message: "Discord bot token was rejected (401 Unauthorized)." };
      }

      if (res.status === 400 || res.status === 403 || res.status === 404) {
        return { kind: "permanent" };
      }

      if (res.status === 429) {
        const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
        const headerRetry = Number(res.headers.get("retry-after"));
        const waitSec =
          typeof body.retry_after === "number" && Number.isFinite(body.retry_after)
            ? body.retry_after
            : Number.isFinite(headerRetry) && headerRetry > 0
              ? headerRetry
              : 1.5;
        const waitMs = Math.min(5000, Math.ceil(waitSec * 1000) + 150);
        if (attempt < 3 && Date.now() + waitMs + 1000 < deadlineMs) {
          await sleep(waitMs);
          continue;
        }
        return { kind: "transient" };
      }

      const retryWait = 600 * (attempt + 1);
      if (res.status >= 500 && attempt < 2 && Date.now() + retryWait + 1000 < deadlineMs) {
        await sleep(retryWait);
        continue;
      }
      return { kind: "transient" };
    } catch {
      const retryWait = 600 * (attempt + 1);
      if (attempt < 2 && Date.now() + retryWait + 1000 < deadlineMs) {
        await sleep(retryWait);
        continue;
      }
      return { kind: "transient" };
    }
  }
  return { kind: "transient" };
}

/**
 * Resumable metadata-only Discord REST sync for `year`.
 * Scans up to `maxPages` (100 msgs/page) per invocation so it stays fast and
 * respects Discord rate limits. Call repeatedly from /admin until `done === true`.
 */
export async function syncWrappedDiscordBatch(
  year: number,
  opts: { maxPages?: number; reset?: boolean } = {},
): Promise<DiscordSyncResult> {
  if (!discordConfigured()) {
    return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, unconfigured: true, error: "DISCORD_BOT_TOKEN is not configured." };
  }
  const cfg = await getDiscordConfig();

  const lockKey = `wrapped:discord-sync:${year}`;
  if (!(await tryLock(lockKey, 180_000))) {
    return { locked: true, scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: false, usersUpdated: 0, error: "A Discord sync is already running." };
  }

  try {
    const [edition] = await db.select().from(wrappedEditions).where(eq(wrappedEditions.year, year)).limit(1);
    if (!edition) {
      return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, error: `Edition ${year} not found.` };
    }

    const targetGuildId = edition.discordGuildId?.trim() || cfg.guildId;
    if (!targetGuildId) {
      return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, unconfigured: true, error: "Pick a Discord server first (or configure one in /admin?section=comms)." };
    }

    const channelsMeta = await listWrappedDiscordChannels(targetGuildId);
    const channelNameById = new Map(channelsMeta.map((c) => [c.id, c.name]));

    const stateKey = `wrapped:discord-state:${year}`;
    type CursorState = {
      cursors: Record<string, string | "done">;
      sawHumanContent?: boolean;
      threadParents?: Record<string, { parentId: string; name: string }>;
    };
    let state: CursorState = { cursors: {} };

    if (opts.reset) {
      await db.delete(wrappedDiscordStats).where(eq(wrappedDiscordStats.year, year));
      await setKv(stateKey, JSON.stringify({ cursors: {} }));
      await db.update(wrappedEditions).set({ discordSyncedAt: null }).where(eq(wrappedEditions.year, year));
    } else {
      const raw = await getKv(stateKey);
      if (raw) {
        try {
          state = JSON.parse(raw) as CursorState;
        } catch {
          state = { cursors: {} };
        }
      }
    }

    const legacySet = new Set(edition.legacyBotChannelIds ?? []);
    const petsChannelId = edition.petsChannelId?.trim() || null;
    const publicIds = edition.discordScanAll ? channelsMeta.map((c) => c.id) : (edition.discordChannelIds ?? []);
    const baseChannelSet = new Set([...publicIds, ...legacySet, ...(petsChannelId ? [petsChannelId] : [])]);

    // Merge previously discovered threads (persisted in CursorState) with live active public threads
    // so a thread that archives mid-sync or a transient /threads/active blip never drops half-scanned threads.
    const parentByChannelId = new Map<string, string>();
    const persistedThreads = { ...(state.threadParents ?? {}) };
    for (const [tid, meta] of Object.entries(persistedThreads)) {
      if (baseChannelSet.has(meta.parentId)) {
        parentByChannelId.set(tid, meta.parentId);
        channelNameById.set(tid, channelNameById.get(meta.parentId) ?? meta.name);
      }
    }
    try {
      const active = await api<{ threads?: { id: string; name?: string; type: number; parent_id?: string | null }[] }>(
        `/guilds/${targetGuildId}/threads/active`,
      );
      for (const th of active.threads ?? []) {
        if (th.type !== 10 && th.type !== 11) continue; // public / news threads only
        const parentId = th.parent_id ?? null;
        if (!parentId || !baseChannelSet.has(parentId)) continue;
        const resolvedName = channelNameById.get(parentId) ?? th.name ?? th.id;
        parentByChannelId.set(th.id, parentId);
        channelNameById.set(th.id, resolvedName);
        persistedThreads[th.id] = { parentId, name: resolvedName };
      }
    } catch {
      // Best-effort: persisted threads remain intact even if /threads/active hiccups.
    }
    if (Object.keys(persistedThreads).length > 0) {
      state.threadParents = persistedThreads;
    }

    const allChannelIds = [...new Set([...baseChannelSet, ...parentByChannelId.keys()])];
    if (allChannelIds.length === 0) {
      return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, unconfigured: true, error: "Enable 'Scan entire server' or pick at least one Discord channel first." };
    }

    // Load existing accumulated rows into memory so incremental batches merge cleanly.
    const existingRows = await db.select().from(wrappedDiscordStats).where(eq(wrappedDiscordStats.year, year));
    const accMap = new Map<string, UserAcc>();
    for (const r of existingRows) {
      const acc = getOrCreateAcc(accMap, r.discordId, r.username);
      acc.messageCount = r.messageCount;
      acc.attachmentCount = r.attachmentCount;
      acc.reactionsReceived = r.reactionsReceived;
      acc.repliesReceived = r.repliesReceived;
      acc.helpChannelMessages = r.helpChannelMessages;
      if (r.topEmoji && r.topEmojiCount > 0) acc.emojis.set(r.topEmoji, r.topEmojiCount);
      acc.channelCounts = { ...(r.channelCounts ?? {}) };
      acc.hourCounts = r.hourCounts?.length === 24 ? [...r.hourCounts] : Array<number>(24).fill(0);
      acc.weekdayCounts = r.weekdayCounts?.length === 7 ? [...r.weekdayCounts] : Array<number>(7).fill(0);
      acc.dayCounts = { ...(r.dayCounts ?? {}) };
      for (const p of r.replyPartners ?? []) {
        acc.partnerCounts.set(p.discordId, { username: p.username, count: p.count });
      }
      acc.topMessageUrl = r.topMessageUrl;
      acc.topMessageReactions = r.topMessageReactions;
      acc.topMessageChannel = r.topMessageChannel;
      acc.legacyBotCommands = r.legacyBotCommands;
      for (const c of r.legacyBotTopCommands ?? []) acc.legacyCmdMap.set(c.cmd, c.count);
      acc.legacyBotNogudCount = r.legacyBotNogudCount;
      acc.botDetails = cloneBotDetails(r.botDetails);
    }

    const { startMs, endMs } = yearBounds(year);
    const endSnowflake = msToSnowflake(endMs);
    const maxPages = Math.min(40, Math.max(5, opts.maxPages ?? 24));
    const deadlineMs = Date.now() + 18_000;
    const prefix = (edition.legacyBotPrefix || ";").trim();
    const legacyBotId = edition.legacyBotId?.trim() || null;

    let pagesUsed = 0;
    let scannedMessages = 0;
    let fatalError: string | null = null;
    const dirtyIds = new Set<string>();
    const countedLegacyMsgIds = new Set<string>();
    const pendingBotReplyCredits: { userId: string; userName: string; refId?: string }[] = [];
    let sawHumanContent = Boolean(state.sawHumanContent);

    const pendingChannels = allChannelIds.filter((id) => state.cursors[id] !== "done");
    let queueIdx = 0;
    const concurrency = Math.min(4, Math.max(1, pendingChannels.length));

    const runChannelWorker = async () => {
      while (pagesUsed < maxPages && Date.now() < deadlineMs && !fatalError) {
        const channelId = pendingChannels[queueIdx++];
        if (!channelId) break;

        let before = state.cursors[channelId] ?? endSnowflake;
        const parentId = parentByChannelId.get(channelId);
        const chName = channelNameById.get(channelId) ?? channelId;
        const isHelp = isHelpChannelName(chName);
        const isLegacyChannel = legacySet.has(channelId) || (parentId != null && legacySet.has(parentId));
        const isPetsChannel = petsChannelId === channelId || (parentId != null && petsChannelId === parentId);

        while (pagesUsed < maxPages && Date.now() < deadlineMs && !fatalError) {
          pagesUsed++;
          const fetched = await fetchChannelMessagesPage(channelId, before, deadlineMs);
          if (fetched.kind === "fatal") {
            fatalError = fetched.message;
            break;
          }
          if (fetched.kind === "permanent") {
            // 400 / 403 / 404 — permanently unreadable channel.
            state.cursors[channelId] = "done";
            break;
          }
          if (fetched.kind === "transient") {
            // 429 / 5xx / timeout — preserve exact cursor and resume on next batch!
            state.cursors[channelId] = before;
            break;
          }
          const { msgs, pauseMs } = fetched;

          if (!msgs.length) {
            state.cursors[channelId] = "done";
            break;
          }

          if (!sawHumanContent && msgs.some((m) => !m.author.bot && Boolean(m.content?.trim()))) {
            sawHumanContent = true;
            state.sawHumanContent = true;
          }

        let reachedBeforeYear = false;
        // Scan chronologically (oldest -> newest within each page) so human commands are seen before bot replies.
        for (let idx = msgs.length - 1; idx >= 0; idx--) {
          const m = msgs[idx];
          const ts = Date.parse(m.timestamp);
          if (Number.isNaN(ts)) continue;
          if (ts < startMs) {
            reachedBeforeYear = true;
            continue;
          }
          if (ts >= endMs) continue;

          // Defer bot-reply fallback credits until all parallel workers finish so a race
          // on Batch 1 never double-counts legacy commands when Message Content Intent IS active.
          if (m.author.bot) {
            if (isLegacyChannel && (!legacyBotId || m.author.id === legacyBotId)) {
              const refId = m.referenced_message?.id;
              const targetUser = m.referenced_message?.author ?? m.interaction_metadata?.user;
              if (targetUser && !("bot" in targetUser && targetUser.bot) && !sawHumanContent) {
                const gn = "global_name" in targetUser && typeof targetUser.global_name === "string" ? targetUser.global_name : null;
                pendingBotReplyCredits.push({
                  userId: targetUser.id,
                  userName: gn ?? targetUser.username ?? targetUser.id,
                  refId,
                });
              }
            }
            continue;
          }

          scannedMessages++;

          const displayName = m.author.global_name || m.author.username || m.author.id;
          const acc = getOrCreateAcc(accMap, m.author.id, displayName);
          dirtyIds.add(m.author.id);

          const d = new Date(ts);
          const dk = dayKey(d);
          const hour = ammanHour(d);
          const wd = ammanWeekday(d);

          acc.messageCount++;
          acc.attachmentCount += m.attachments?.length ?? 0;
          acc.channelCounts[chName] = (acc.channelCounts[chName] ?? 0) + 1;
          acc.hourCounts[hour]++;
          acc.weekdayCounts[wd]++;
          acc.dayCounts[dk] = (acc.dayCounts[dk] ?? 0) + 1;
          if (isHelp) acc.helpChannelMessages++;

          // In-memory chat vibes (word counts, laughs, code blocks, WA/AC energy — never stores raw text)
          recordMessageContentVibes(acc.botDetails, m.content);

          // Reactions received + Banger of the Year
          let msgReactions = 0;
          for (const rx of m.reactions ?? []) {
            const cnt = rx.count ?? 0;
            msgReactions += cnt;
            const eName = rx.emoji?.name ? (rx.emoji.id ? `:${rx.emoji.name}:` : rx.emoji.name) : null;
            if (eName && cnt > 0) {
              acc.emojis.set(eName, (acc.emojis.get(eName) ?? 0) + cnt);
            }
          }
          acc.reactionsReceived += msgReactions;
          if (msgReactions >= 3 && msgReactions > acc.topMessageReactions) {
            acc.topMessageReactions = msgReactions;
            acc.topMessageChannel = chName;
            acc.topMessageUrl = `https://discord.com/channels/${targetGuildId}/${channelId}/${m.id}`;
          }

          // Reply & Mention social graph
          const refAuthor = m.referenced_message?.author;
          if (refAuthor && !refAuthor.bot && refAuthor.id !== m.author.id) {
            const refName = refAuthor.global_name || refAuthor.username || refAuthor.id;
            const p = acc.partnerCounts.get(refAuthor.id) ?? { username: refName, count: 0 };
            p.count++;
            acc.partnerCounts.set(refAuthor.id, p);

            const targetAcc = getOrCreateAcc(accMap, refAuthor.id, refName);
            targetAcc.repliesReceived++;
            const tp = targetAcc.partnerCounts.get(m.author.id) ?? { username: displayName, count: 0 };
            tp.count++;
            targetAcc.partnerCounts.set(m.author.id, tp);
            dirtyIds.add(refAuthor.id);
          }

          for (const mention of m.mentions ?? []) {
            if (mention.bot || mention.id === m.author.id) continue;
            if (refAuthor && mention.id === refAuthor.id) continue; // avoid double counting reply mention
            const mName = mention.global_name || mention.username || mention.id;
            const p = acc.partnerCounts.get(mention.id) ?? { username: mName, count: 0 };
            p.count++;
            acc.partnerCounts.set(mention.id, p);
          }

          // Legacy TLE / previous bot command parsing (in-memory only; text is never persisted!)
          const parsedTle = parseTleCommand(m.content, prefix);
          if (parsedTle) {
            countedLegacyMsgIds.add(m.id);
            acc.legacyBotCommands++;
            const normalizedCmd = `${prefix}${parsedTle.name}`;
            acc.legacyCmdMap.set(normalizedCmd, (acc.legacyCmdMap.get(normalizedCmd) ?? 0) + 1);
            if (parsedTle.name === "nogud") acc.legacyBotNogudCount++;
            const mentionNames =
              parsedTle.stalkTarget?.startsWith("user:") && m.mentions?.length
                ? new Map(m.mentions.map((u) => [u.id, u.global_name || u.username || u.id]))
                : undefined;
            recordTleCommand(acc.botDetails, m.author.id, parsedTle, mentionNames);
          } else if (isLegacyChannel) {
            const fallbackCmd = parseLegacyCommand(m.content, prefix);
            if (fallbackCmd) {
              countedLegacyMsgIds.add(m.id);
              acc.legacyBotCommands++;
              acc.legacyCmdMap.set(fallbackCmd, (acc.legacyCmdMap.get(fallbackCmd) ?? 0) + 1);
              if (fallbackCmd.endsWith("nogud")) acc.legacyBotNogudCount++;
            }
          }

          // #pets channel analytics (image/video attachments + reactions + in-memory species/mood/hype counters)
          if (isPetsChannel) {
            const mediaCount = (m.attachments ?? []).filter(isPetMediaAttachment).length;
            const rxList: { emoji: string; count: number }[] = [];
            for (const rx of m.reactions ?? []) {
              const cnt = rx.count ?? 0;
              const eName = rx.emoji?.name ? (rx.emoji.id ? `:${rx.emoji.name}:` : rx.emoji.name) : null;
              if (eName && cnt > 0) rxList.push({ emoji: eName, count: cnt });
            }
            if (mediaCount > 0) {
              const monthIdx = Math.max(0, Math.min(11, Number(dk.slice(5, 7)) - 1));
              recordPetPost(acc.botDetails, {
                messageId: m.id,
                channelId,
                authorId: m.author.id,
                authorName: displayName,
                at: m.timestamp,
                month: monthIdx,
                mediaCount,
                reactions: rxList,
                url: `https://discord.com/channels/${targetGuildId}/${channelId}/${m.id}`,
              });
            }
            recordPetMessageContent(acc.botDetails, m.content, rxList, mediaCount > 0);
          }
        }

        if (reachedBeforeYear || msgs.length < 100) {
          state.cursors[channelId] = "done";
          break;
        }
        before = msgs[msgs.length - 1].id;
        state.cursors[channelId] = before;
        if (pauseMs > 0 && pagesUsed < maxPages) {
          if (Date.now() + pauseMs >= deadlineMs) break;
          await sleep(pauseMs);
        }
      }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => runChannelWorker()));

    if (fatalError) {
      return {
        scannedMessages,
        channelsCompleted: allChannelIds.filter((id) => state.cursors[id] === "done").length,
        channelsTotal: allChannelIds.length,
        done: false,
        usersUpdated: 0,
        sawHumanContent,
        error: fatalError,
      };
    }

    if (!sawHumanContent && pendingBotReplyCredits.length > 0) {
      for (const c of pendingBotReplyCredits) {
        if (c.refId && countedLegacyMsgIds.has(c.refId)) continue;
        const acc = getOrCreateAcc(accMap, c.userId, c.userName);
        acc.legacyBotCommands++;
        dirtyIds.add(c.userId);
      }
    }

    // Batch-upsert only users touched in this batch (avoids O(batches × allUsers) DB writes).
    const now = new Date();
    const rowsToUpsert = [...dirtyIds].map((id) => {
      const acc = accMap.get(id)!;
      const days = new Set(Object.keys(acc.dayCounts));
      let busiestDay: string | null = null;
      let busiestDayCount = 0;
      for (const [d, c] of Object.entries(acc.dayCounts)) {
        if (c > busiestDayCount) {
          busiestDay = d;
          busiestDayCount = c;
        }
      }

      let topEmoji: string | null = null;
      let topEmojiCount = 0;
      for (const [e, c] of acc.emojis) {
        if (c > topEmojiCount) {
          topEmoji = e;
          topEmojiCount = c;
        }
      }

      const replyPartners: DiscordReplyPartner[] = [...acc.partnerCounts.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 5)
        .map(([discordId, info]) => ({ discordId, username: info.username, count: info.count }));

      const legacyBotTopCommands = [...acc.legacyCmdMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([cmd, count]) => ({ cmd, count }));

      return {
        year,
        discordId: acc.discordId,
        username: acc.username,
        messageCount: acc.messageCount,
        attachmentCount: acc.attachmentCount,
        reactionsReceived: acc.reactionsReceived,
        repliesReceived: acc.repliesReceived,
        activeDays: days.size,
        longestStreak: longestStreak(days),
        helpChannelMessages: acc.helpChannelMessages,
        topEmoji,
        topEmojiCount,
        channelCounts: acc.channelCounts,
        hourCounts: acc.hourCounts,
        weekdayCounts: acc.weekdayCounts,
        dayCounts: acc.dayCounts,
        replyPartners,
        topMessageUrl: acc.topMessageUrl,
        topMessageReactions: acc.topMessageReactions,
        topMessageChannel: acc.topMessageChannel,
        busiestDay,
        busiestDayCount,
        legacyBotCommands: acc.legacyBotCommands,
        legacyBotTopCommands,
        legacyBotNogudCount: acc.legacyBotNogudCount,
        botDetails: acc.botDetails,
        updatedAt: now,
      };
    });

    await db.transaction(async (tx) => {
      for (let i = 0; i < rowsToUpsert.length; i += 50) {
        await tx
          .insert(wrappedDiscordStats)
          .values(rowsToUpsert.slice(i, i + 50))
          .onConflictDoUpdate({
            target: [wrappedDiscordStats.year, wrappedDiscordStats.discordId],
            set: {
              username: sql`excluded.username`,
              messageCount: sql`excluded.message_count`,
              attachmentCount: sql`excluded.attachment_count`,
              reactionsReceived: sql`excluded.reactions_received`,
              repliesReceived: sql`excluded.replies_received`,
              activeDays: sql`excluded.active_days`,
              longestStreak: sql`excluded.longest_streak`,
              helpChannelMessages: sql`excluded.help_channel_messages`,
              topEmoji: sql`excluded.top_emoji`,
              topEmojiCount: sql`excluded.top_emoji_count`,
              channelCounts: sql`excluded.channel_counts`,
              hourCounts: sql`excluded.hour_counts`,
              weekdayCounts: sql`excluded.weekday_counts`,
              dayCounts: sql`excluded.day_counts`,
              replyPartners: sql`excluded.reply_partners`,
              topMessageUrl: sql`excluded.top_message_url`,
              topMessageReactions: sql`excluded.top_message_reactions`,
              topMessageChannel: sql`excluded.top_message_channel`,
              busiestDay: sql`excluded.busiest_day`,
              busiestDayCount: sql`excluded.busiest_day_count`,
              legacyBotCommands: sql`excluded.legacy_bot_commands`,
              legacyBotTopCommands: sql`excluded.legacy_bot_top_commands`,
              legacyBotNogudCount: sql`excluded.legacy_bot_nogud_count`,
              botDetails: sql`excluded.bot_details`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
      await tx
        .insert(kv)
        .values({ key: stateKey, value: JSON.stringify(state), updatedAt: now })
        .onConflictDoUpdate({
          target: kv.key,
          set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` },
        });
    });

    const usersUpdated = rowsToUpsert.length;

    const channelsCompleted = allChannelIds.filter((id) => state.cursors[id] === "done").length;
    const done = channelsCompleted === allChannelIds.length;
    if (done) {
      await db
        .update(wrappedEditions)
        .set({ discordSyncedAt: new Date() })
        .where(eq(wrappedEditions.year, year));
      await setKv(`wrapped:club-dirty:${year}`, String(Date.now()));
    }

    return {
      scannedMessages,
      channelsCompleted,
      channelsTotal: allChannelIds.length,
      done,
      usersUpdated,
      sawHumanContent,
    };
  } finally {
    await unlock(lockKey);
  }
}
