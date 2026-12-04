import "server-only";
import { eq } from "drizzle-orm";
import { db, wrappedDiscordStats, wrappedEditions } from "@/db";
import { api, botGuilds, discordConfigured, getDiscordConfig } from "./discord";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { dayKey, longestStreak, TIME_ZONE } from "./scoring";
import { yearBounds } from "./wrapped-cf-stats";
import type { DiscordReplyPartner } from "./wrapped-types";

// Metadata-only Discord REST scanner for PXL Rewind.
// Supports scanning an entire Discord server (all readable public text channels,
// announcement channels, and VC text chats) plus optional legacy TLE bot channels.
// NEVER stores message content — only aggregated counters, emoji tallies, reply
// partners, and deep-link URLs.

const ammanHourFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

const ammanWeekdayFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "short",
});

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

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
  error?: string;
};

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
    return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, error: "DISCORD_BOT_TOKEN is not configured." };
  }
  const cfg = await getDiscordConfig();

  const lockKey = `wrapped:discord-sync:${year}`;
  if (!(await tryLock(lockKey, 180))) {
    return { locked: true, scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: false, usersUpdated: 0, error: "A Discord sync is already running." };
  }

  try {
    const [edition] = await db.select().from(wrappedEditions).where(eq(wrappedEditions.year, year)).limit(1);
    if (!edition) {
      return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, error: `Edition ${year} not found.` };
    }

    const targetGuildId = edition.discordGuildId?.trim() || cfg.guildId;
    if (!targetGuildId) {
      return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, error: "Pick a Discord server first (or configure one in /admin?section=comms)." };
    }

    const channelsMeta = await listWrappedDiscordChannels(targetGuildId);
    const channelNameById = new Map(channelsMeta.map((c) => [c.id, c.name]));

    const legacySet = new Set(edition.legacyBotChannelIds ?? []);
    const publicIds = edition.discordScanAll ? channelsMeta.map((c) => c.id) : (edition.discordChannelIds ?? []);
    const allChannelIds = [...new Set([...publicIds, ...legacySet])];
    if (allChannelIds.length === 0) {
      return { scannedMessages: 0, channelsCompleted: 0, channelsTotal: 0, done: true, usersUpdated: 0, error: "Enable 'Scan entire server' or pick at least one Discord channel first." };
    }

    const stateKey = `wrapped:discord-state:${year}`;
    type CursorState = { cursors: Record<string, string | "done"> };
    let state: CursorState = { cursors: {} };

    if (opts.reset) {
      await db.delete(wrappedDiscordStats).where(eq(wrappedDiscordStats.year, year));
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
    }

    const { startMs, endMs } = yearBounds(year);
    const endSnowflake = msToSnowflake(endMs);
    const maxPages = Math.min(40, Math.max(5, opts.maxPages ?? 20));
    const prefix = (edition.legacyBotPrefix || ";").trim();
    const legacyBotId = edition.legacyBotId?.trim() || null;

    let pagesUsed = 0;
    let scannedMessages = 0;

    for (const channelId of allChannelIds) {
      if (state.cursors[channelId] === "done") continue;
      if (pagesUsed >= maxPages) break;

      let before = state.cursors[channelId] ?? endSnowflake;
      const chName = channelNameById.get(channelId) ?? channelId;
      const isHelp = isHelpChannelName(chName);
      const isLegacyChannel = legacySet.has(channelId);

      while (pagesUsed < maxPages) {
        pagesUsed++;
        let msgs: RawDiscordMessage[];
        try {
          msgs = await api<RawDiscordMessage[]>(`/channels/${channelId}/messages?limit=100&before=${before}`);
        } catch {
          // Missing permission on this channel — mark done so we don't spin forever.
          state.cursors[channelId] = "done";
          break;
        }

        if (!msgs.length) {
          state.cursors[channelId] = "done";
          break;
        }

        let reachedBeforeYear = false;
        for (const m of msgs) {
          const ts = Date.parse(m.timestamp);
          if (Number.isNaN(ts)) continue;
          if (ts < startMs) {
            reachedBeforeYear = true;
            break;
          }
          if (ts >= endMs) continue;

          scannedMessages++;

          // If this message is FROM the legacy bot replying to a human, credit the human even without MESSAGE_CONTENT!
          if (m.author.bot) {
            if (isLegacyChannel && (!legacyBotId || m.author.id === legacyBotId)) {
              const targetUser = m.referenced_message?.author ?? m.interaction_metadata?.user;
              if (targetUser && !("bot" in targetUser && targetUser.bot)) {
                const gn = "global_name" in targetUser && typeof targetUser.global_name === "string" ? targetUser.global_name : null;
                const targetName = gn ?? targetUser.username ?? targetUser.id;
                const acc = getOrCreateAcc(accMap, targetUser.id, targetName);
                // Only add if we didn't already count via prefix content
                if (!m.content) {
                  acc.legacyBotCommands++;
                }
              }
            }
            continue;
          }

          const displayName = m.author.global_name || m.author.username || m.author.id;
          const acc = getOrCreateAcc(accMap, m.author.id, displayName);

          const d = new Date(ts);
          const dk = dayKey(d);
          const hour = Number(ammanHourFmt.format(d)) % 24;
          const wd = WEEKDAY_INDEX[ammanWeekdayFmt.format(d)] ?? 0;

          acc.messageCount++;
          acc.attachmentCount += m.attachments?.length ?? 0;
          acc.channelCounts[chName] = (acc.channelCounts[chName] ?? 0) + 1;
          acc.hourCounts[hour]++;
          acc.weekdayCounts[wd]++;
          acc.dayCounts[dk] = (acc.dayCounts[dk] ?? 0) + 1;
          if (isHelp) acc.helpChannelMessages++;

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
          if (isLegacyChannel) {
            const cmd = parseLegacyCommand(m.content, prefix);
            if (cmd) {
              acc.legacyBotCommands++;
              acc.legacyCmdMap.set(cmd, (acc.legacyCmdMap.get(cmd) ?? 0) + 1);
              if (cmd.endsWith("nogud")) acc.legacyBotNogudCount++;
            }
          }
        }

        if (reachedBeforeYear || msgs.length < 100) {
          state.cursors[channelId] = "done";
          break;
        }
        before = msgs[msgs.length - 1].id;
        state.cursors[channelId] = before;
      }
    }

    // Persist aggregated per-user rows
    let usersUpdated = 0;
    for (const acc of accMap.values()) {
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

      await db
        .insert(wrappedDiscordStats)
        .values({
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
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [wrappedDiscordStats.year, wrappedDiscordStats.discordId],
          set: {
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
            updatedAt: new Date(),
          },
        });
      usersUpdated++;
    }

    await setKv(stateKey, JSON.stringify(state));

    const channelsCompleted = allChannelIds.filter((id) => state.cursors[id] === "done").length;
    const done = channelsCompleted === allChannelIds.length;
    if (done) {
      await db
        .update(wrappedEditions)
        .set({ discordSyncedAt: new Date() })
        .where(eq(wrappedEditions.year, year));
    }

    return {
      scannedMessages,
      channelsCompleted,
      channelsTotal: allChannelIds.length,
      done,
      usersUpdated,
    };
  } finally {
    await unlock(lockKey);
  }
}
