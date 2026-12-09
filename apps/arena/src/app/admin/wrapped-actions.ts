"use server";

import { revalidatePath } from "next/cache";
import { logAdmin } from "@/lib/admin";
import { isTestUser } from "@/lib/auth";
import { getDiscordConfig, postToDiscord, SITE } from "@/lib/discord";
import { requireCapability } from "@/lib/policy";
import { recordTestReaction } from "@/lib/test-accounts";
import {
  importWrappedRosterHandles,
  removeRosterHandle,
  resetWrappedCfSync,
  seedArenaMembersIntoRoster,
  syncWrappedCfBatch,
} from "@/lib/wrapped-cf";
import { syncWrappedDiscordBatch } from "@/lib/wrapped-discord";
import { getWrappedEdition, rebuildClubWrappedDebounced, upsertWrappedEdition } from "@/lib/wrapped";
import type { WrappedEditionStatus } from "@/lib/wrapped-types";

export type WrappedAdminState = { error?: string; ok?: string } | undefined;

function parseYear(raw: FormDataEntryValue | null): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 2020 || n > 2040) return new Date().getFullYear();
  return n;
}

const VALID_STATUSES = new Set<WrappedEditionStatus>(["draft", "live", "archived"]);

export async function saveWrappedEditionAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(fd.get("year"));
  const statusRaw = String(fd.get("status") ?? "draft") as WrappedEditionStatus;
  const status: WrappedEditionStatus = VALID_STATUSES.has(statusRaw) ? statusRaw : "draft";

  if (isTestUser(me)) {
    await recordTestReaction(me, "admin", "wrapped.edition", `Set PXL Rewind ${year} to ${status}`, { year, status });
    return { ok: `[TEST] Saved ${year} edition as ${status}.` };
  }

  try {
    await upsertWrappedEdition(year, { status });
    await logAdmin(me, "wrapped.edition", String(year), `status=${status}`);
    revalidatePath("/admin");
    revalidatePath(`/wrapped/${year}`);
    revalidatePath("/wrapped");
    return {
      ok:
        status === "live"
          ? `PXL Rewind ${year} is now LIVE for everyone!`
          : status === "archived"
            ? `PXL Rewind ${year} is ARCHIVED (public read-only).`
            : `PXL Rewind ${year} is in DRAFT (hidden from regular members; admins & devs can preview).`,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to save edition status." };
  }
}

export async function saveWrappedDiscordConfigAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(fd.get("year"));
  const discordGuildId = String(fd.get("discordGuildId") ?? "").trim() || null;
  const discordScanAll = fd.get("discordScanAll") === "1";
  const discordChannelIds = fd.getAll("discordChannelId").map(String).filter(Boolean);
  const legacyBotChannelIds = fd.getAll("legacyBotChannelId").map(String).filter(Boolean);
  const legacyBotId = String(fd.get("legacyBotId") ?? "").trim() || null;
  const legacyBotPrefix = String(fd.get("legacyBotPrefix") ?? ";").trim().slice(0, 5) || ";";
  const petsRaw = String(fd.get("petsChannelId") ?? "").trim();
  const petsChannelId = petsRaw && /^\d{5,25}$/.test(petsRaw) ? petsRaw : null;

  if (isTestUser(me)) {
    await recordTestReaction(me, "admin", "wrapped.discord-config", `Saved Discord server config for ${year}`, {
      discordGuildId,
      discordScanAll,
      discordChannelIds,
      legacyBotChannelIds,
      petsChannelId,
    });
    return { ok: `[TEST] Saved Discord server config for ${year}.` };
  }

  try {
    await upsertWrappedEdition(year, { discordGuildId, discordScanAll, discordChannelIds, legacyBotChannelIds, legacyBotId, legacyBotPrefix, petsChannelId });
    await logAdmin(
      me,
      "wrapped.discord-config",
      String(year),
      `guild=${discordGuildId ?? "default"}, scanAll=${discordScanAll}, channels=${discordChannelIds.length}, legacy=${legacyBotChannelIds.length}, pets=${petsChannelId ?? "none"}`,
    );
    revalidatePath("/admin");
    return {
      ok: discordScanAll
        ? `Saved Discord server (${discordGuildId ?? "default"}) — SCAN ENTIRE SERVER (${legacyBotChannelIds.length} legacy TLE channel(s), prefix "${legacyBotPrefix}"${petsChannelId ? ", + #pets" : ""}).`
        : `Saved Discord server (${discordGuildId ?? "default"}): ${discordChannelIds.length} public channel(s), ${legacyBotChannelIds.length} legacy bot channel(s)${petsChannelId ? ", + #pets" : ""}.`,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to save Discord configuration." };
  }
}

export async function importRosterAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(fd.get("year"));
  const raw = String(fd.get("handles") ?? "");
  if (!raw.trim()) return { error: "Paste at least one Codeforces handle." };

  if (isTestUser(me)) {
    await recordTestReaction(me, "admin", "wrapped.roster-import", `Imported CF handles for ${year}`, { lines: raw.split("\n").length });
    return { ok: `[TEST] Imported handles for ${year}.` };
  }

  try {
    await upsertWrappedEdition(year);
    const res = await importWrappedRosterHandles(year, raw, me.id);
    await logAdmin(me, "wrapped.roster-import", String(year), `added=${res.added}, invalid=${res.skippedInvalid.length}`);
    revalidatePath("/admin");

    if (res.added === 0 && res.skippedInvalid.length > 0) {
      return { error: `No valid Codeforces handles found (skipped: ${res.skippedInvalid.slice(0, 5).join(", ")}).` };
    }
    const parts = [`Added/updated ${res.added} handle(s)`];
    if (res.alreadyMembers) parts.push(`${res.alreadyMembers} matched existing Arena members (auto-deduped)`);
    if (res.skippedInvalid.length) parts.push(`skipped invalid: ${res.skippedInvalid.slice(0, 5).join(", ")}`);
    return { ok: parts.join(" · ") };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to import Codeforces handles." };
  }
}

export type SeedMembersStepResult = { ok?: string; error?: string; count: number };

export async function seedMembersRosterStepAction(yearInput: number): Promise<SeedMembersStepResult> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(String(yearInput));
  if (isTestUser(me)) return { ok: `[TEST] Queued Arena members for ${year}.`, count: 0 };

  try {
    await upsertWrappedEdition(year);
    const count = await seedArenaMembersIntoRoster(year);
    await logAdmin(me, "wrapped.seed-members", String(year), `seeded=${count}`);
    return {
      ok: `Queued ${count} verified Arena member(s) for deep ${year} Codeforces sync (teams, verdicts, persistence, heartbreak).`,
      count,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to queue Arena members.", count: 0 };
  }
}

export async function seedMembersRosterAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const res = await seedMembersRosterStepAction(parseYear(fd.get("year")));
  if (res.ok) revalidatePath("/admin");
  return res.error ? { error: res.error } : { ok: res.ok };
}

export type CfBatchStepResult = {
  ok?: string;
  error?: string;
  locked?: boolean;
  synced: number;
  failed: number;
  remaining: number;
  total: number;
  errors: string[];
};

export async function syncCfBatchAction(
  yearInput: number,
  opts?: { limit?: number; resetAll?: boolean },
): Promise<CfBatchStepResult> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(String(yearInput));
  const limit = Math.min(15, Math.max(1, Number(opts?.limit) || 8));
  if (isTestUser(me)) {
    return {
      ok: `[TEST] Synced CF handles for ${year}.`,
      synced: 0,
      failed: 0,
      remaining: 0,
      total: 0,
      errors: [],
    };
  }

  try {
    const res = await syncWrappedCfBatch(year, { limit, resetAll: Boolean(opts?.resetAll) });
    if (res.remaining === 0 || res.locked) revalidatePath("/admin");
    if (res.locked) {
      return {
        error: res.errors[0] ?? "Sync already in progress.",
        locked: true,
        synced: res.synced,
        failed: res.failed,
        remaining: res.remaining,
        total: res.total,
        errors: res.errors,
      };
    }
    const msg = `Synced ${res.synced} handle(s)${res.failed ? `, ${res.failed} failed` : ""}. ${res.remaining} of ${res.total} remaining.`;
    return {
      ok: msg,
      synced: res.synced,
      failed: res.failed,
      remaining: res.remaining,
      total: res.total,
      errors: res.errors,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Codeforces sync failed.",
      synced: 0,
      failed: 0,
      remaining: 0,
      total: 0,
      errors: [err instanceof Error ? err.message : "Codeforces sync failed."],
    };
  }
}

export async function resetCfErrorsAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(fd.get("year"));
  const all = fd.get("all") === "1";
  if (isTestUser(me)) return { ok: `[TEST] Reset CF sync queue.` };

  try {
    await resetWrappedCfSync(year, !all);
    revalidatePath("/admin");
    return { ok: all ? `Reset all ${year} CF handles to re-sync.` : `Reset failed ${year} CF handles for retry.` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to reset CF sync queue." };
  }
}

export async function removeRosterAction(fd: FormData) {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(fd.get("year"));
  const handleLower = String(fd.get("handleLower") ?? "");
  if (!handleLower || isTestUser(me)) return;
  await removeRosterHandle(year, handleLower);
  revalidatePath("/admin");
}

export type DiscordBatchStepResult = {
  ok?: string;
  error?: string;
  done: boolean;
  locked?: boolean;
  unconfigured?: boolean;
  scannedMessages: number;
  channelsCompleted: number;
  channelsTotal: number;
  usersUpdated: number;
  sawHumanContent?: boolean;
};

export async function syncDiscordBatchAction(
  yearInput: number,
  opts?: { reset?: boolean },
): Promise<DiscordBatchStepResult> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(String(yearInput));
  const reset = Boolean(opts?.reset);
  if (isTestUser(me)) {
    return {
      ok: `[TEST] Synced Discord for ${year}.`,
      done: true,
      scannedMessages: 0,
      channelsCompleted: 0,
      channelsTotal: 0,
      usersUpdated: 0,
    };
  }

  try {
    const res = await syncWrappedDiscordBatch(year, { maxPages: 25, reset });
    if (res.done || res.error) revalidatePath("/admin");
    if (res.error) {
      return {
        error: res.error,
        done: res.done,
        locked: res.locked,
        unconfigured: res.unconfigured,
        scannedMessages: res.scannedMessages,
        channelsCompleted: res.channelsCompleted,
        channelsTotal: res.channelsTotal,
        usersUpdated: res.usersUpdated,
        sawHumanContent: res.sawHumanContent,
      };
    }
    return {
      ok: res.done
        ? `Discord sync complete! Scanned ${res.scannedMessages.toLocaleString()} messages across ${res.channelsCompleted}/${res.channelsTotal} channels (${res.usersUpdated} chatters updated).`
        : `Scanned ${res.scannedMessages.toLocaleString()} messages (${res.channelsCompleted}/${res.channelsTotal} channels done)…`,
      done: res.done,
      scannedMessages: res.scannedMessages,
      channelsCompleted: res.channelsCompleted,
      channelsTotal: res.channelsTotal,
      usersUpdated: res.usersUpdated,
      sawHumanContent: res.sawHumanContent,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Discord sync failed.",
      done: true,
      scannedMessages: 0,
      channelsCompleted: 0,
      channelsTotal: 0,
      usersUpdated: 0,
    };
  }
}

export type RebuildClubStepResult = {
  ok?: string;
  error?: string;
  totals?: { totalCoders: number; totalSolves: number; discordMessages: number; champions: number };
};

export async function rebuildClubWrappedStepAction(yearInput: number): Promise<RebuildClubStepResult> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(String(yearInput));
  if (isTestUser(me)) {
    return { ok: `[TEST] Rebuilt Club Wrapped for ${year}.`, totals: { totalCoders: 0, totalSolves: 0, discordMessages: 0, champions: 0 } };
  }

  try {
    const club = await rebuildClubWrappedDebounced(year);
    if (!club) {
      return { error: "A Club Wrapped rebuild is already in progress — try again in a few seconds." };
    }
    await logAdmin(
      me,
      "wrapped.rebuild-club",
      String(year),
      `coders=${club.totals.totalCoders}, solves=${club.totals.totalSolves}, msgs=${club.totals.discordMessages}`,
    );
    revalidatePath("/admin");
    revalidatePath(`/wrapped/${year}`);
    return {
      ok: `Rebuilt PSUT Club Wrapped ${year}: ${club.totals.totalCoders} coders, ${club.totals.totalSolves.toLocaleString()} solves, ${club.totals.discordMessages.toLocaleString()} Discord msgs, ${club.champions.length} Champion categories!`,
      totals: {
        totalCoders: club.totals.totalCoders,
        totalSolves: club.totals.totalSolves,
        discordMessages: club.totals.discordMessages,
        champions: club.champions.length,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to rebuild Club Wrapped." };
  }
}

export async function rebuildClubWrappedAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const res = await rebuildClubWrappedStepAction(parseYear(fd.get("year")));
  return res.error ? { error: res.error } : { ok: res.ok };
}

export async function announceWrappedLaunchAction(_prev: WrappedAdminState, fd: FormData): Promise<WrappedAdminState> {
  const { user: me } = await requireCapability("club.wrapped");
  const year = parseYear(fd.get("year"));
  const ping = fd.get("ping") === "1";

  try {
    const edition = await getWrappedEdition(year);
    if (!edition || edition.status !== "live") {
      return { error: `Set ${year} edition to LIVE before announcing in Discord.` };
    }

    if (isTestUser(me)) {
      await recordTestReaction(me, "discord", "wrapped.announce", `Announced PXL Rewind ${year}`, { year, ping });
      return { ok: `[TEST] Announced PXL Rewind ${year} in Discord.` };
    }

    const cfg = await getDiscordConfig();
    if (!cfg.announceChannelId) {
      return { error: "No #arena-announcements channel configured in /admin?section=comms&tab=discord." };
    }

    const totals = edition.clubSnapshot?.totals;
    const statsLine = totals
      ? `**${totals.totalCoders ?? 0}** PSUT coders · **${(totals.totalSolves ?? 0).toLocaleString()}** problems solved · **${(totals.discordMessages ?? 0).toLocaleString()}** Discord messages!`
      : `See PSUT's year in code, duels, ICPC teams, and Discord!`;

    const posted = await postToDiscord(
      "announce",
      {
        embeds: [
          {
            title: `✨ PXL REWIND ${year} IS LIVE!`,
            description: `${statsLine}\n\nOpen your personal 16-bit save file, unlock your **REWIND '${String(year).slice(-2)}** badge, check the **PXL Champions of ${year}**, or run \`/wrapped\` right here in Discord!\n\n👉 **${SITE}/wrapped/${year}**`,
            color: 0x0085ca,
          },
        ],
      },
      ping ? "announcements" : undefined,
    );
    if (!posted) {
      return { error: "Failed to post to Discord — check DISCORD_BOT_TOKEN and #arena-announcements in /admin?section=comms&tab=discord." };
    }

    await logAdmin(me, "wrapped.announce", String(year), `ping=${ping}`);
    return { ok: `Posted PXL Rewind ${year} launch announcement to #arena-announcements!` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to post Discord announcement." };
  }
}
