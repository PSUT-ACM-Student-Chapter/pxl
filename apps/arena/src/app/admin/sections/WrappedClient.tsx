"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import type { GuildChannelOption, GuildOption } from "@/lib/wrapped-discord";
import type { WrappedEditionStatus } from "@/lib/wrapped-types";
import {
  announceWrappedLaunchAction,
  importRosterAction,
  rebuildClubWrappedAction,
  rebuildClubWrappedStepAction,
  resetCfErrorsAction,
  saveWrappedDiscordConfigAction,
  saveWrappedEditionAction,
  seedMembersRosterAction,
  seedMembersRosterStepAction,
  syncCfBatchAction,
  syncDiscordBatchAction,
} from "../wrapped-actions";

type FullSyncStage = "idle" | "queue" | "cf" | "discord" | "rebuild";

export function ResyncEverythingPanel({ year, isArchived }: { year: number; isArchived: boolean }) {
  const router = useRouter();
  const [ui, setUi] = useState<{
    running: boolean;
    stopping: boolean;
    stage: FullSyncStage;
    detail: string;
    pct: number;
    result?: { ok?: string; error?: string };
  }>({
    running: false,
    stopping: false,
    stage: "idle",
    detail: "",
    pct: 0,
  });
  const cancelRef = useRef(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRef.current = true;
    };
  }, []);

  async function runFullResync() {
    if (runningRef.current || isArchived) return;
    runningRef.current = true;
    cancelRef.current = false;

    const targetYear = year;
    let queuedCount = 0;
    let cfSynced = 0;
    let cfFailed = 0;
    let cfTotal = 0;
    const cfErrors: string[] = [];
    let discordMsgs = 0;
    let discordDone = 0;
    let discordTotal = 0;
    let discordSkippedReason: string | null = null;

    setUi({
      running: true,
      stopping: false,
      stage: "queue",
      detail: "Step 1/4: Queuing all verified Arena members…",
      pct: 3,
      result: undefined,
    });

    try {
      // Step 1: Queue all verified Arena members into wrapped_cf_roster
      const seedRes = await seedMembersRosterStepAction(targetYear);
      if (!mountedRef.current) return;
      if (seedRes.error) {
        setUi({ running: false, stopping: false, stage: "idle", detail: "", pct: 0, result: { error: `Step 1 (Queue Arena members) failed: ${seedRes.error}` } });
        return;
      }
      queuedCount = seedRes.count;

      if (cancelRef.current) {
        setUi({ running: false, stopping: false, stage: "idle", detail: "", pct: 0, result: { ok: `Stopped after queuing ${queuedCount} Arena member(s).` } });
        router.refresh();
        return;
      }

      // Step 2: Fresh resync of all Codeforces handles (resets syncedAt inside the lock on batch #1)
      setUi({
        running: true,
        stopping: false,
        stage: "cf",
        detail: `Step 2/4: Resyncing all Codeforces handles (${queuedCount} Arena members queued)…`,
        pct: 8,
        result: undefined,
      });

      let cfFirst = true;
      while (!cancelRef.current) {
        const res = await syncCfBatchAction(targetYear, { limit: 8, resetAll: cfFirst });
        cfFirst = false;
        cfSynced += res.synced;
        cfFailed += res.failed;
        if (res.total > 0) cfTotal = res.total;
        if (res.errors.length) cfErrors.push(...res.errors);

        if (!mountedRef.current) return;
        if (res.error) {
          setUi({ running: false, stopping: false, stage: "idle", detail: "", pct: 0, result: { error: `Step 2 (Codeforces) failed: ${res.error}` } });
          router.refresh();
          return;
        }

        const doneCount = cfTotal > 0 ? Math.max(0, cfTotal - res.remaining) : cfSynced + cfFailed;
        const cfRatio = cfTotal > 0 ? doneCount / cfTotal : 1;
        const pct = Math.min(50, Math.round(8 + cfRatio * 42));

        if (res.remaining === 0 || (res.synced === 0 && res.failed === 0)) {
          break;
        }

        setUi({
          running: true,
          stopping: cancelRef.current,
          stage: "cf",
          detail: cancelRef.current
            ? "Finishing current Codeforces batch before stopping…"
            : `Step 2/4: Syncing Codeforces (${doneCount}/${cfTotal || doneCount} · ${cfSynced} ok${cfFailed ? `, ${cfFailed} failed` : ""})…`,
          pct,
          result: undefined,
        });
      }

      if (cancelRef.current) {
        if (!mountedRef.current) return;
        setUi({
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          pct: 0,
          result: { ok: `Stopped during Codeforces sync (${cfSynced} synced${cfFailed ? `, ${cfFailed} failed` : ""}).` },
        });
        router.refresh();
        return;
      }

      // Step 3: Fresh rescan of Discord messages
      setUi({
        running: true,
        stopping: false,
        stage: "discord",
        detail: "Step 3/4: Rescanning Discord messages…",
        pct: 52,
        result: undefined,
      });

      let discordFirst = true;
      let discordBatches = 0;
      while (!cancelRef.current) {
        const res = await syncDiscordBatchAction(targetYear, { reset: discordFirst });
        discordFirst = false;
        discordBatches++;
        discordMsgs += res.scannedMessages;
        if (res.channelsTotal > 0) {
          discordDone = res.channelsCompleted;
          discordTotal = res.channelsTotal;
        }

        if (!mountedRef.current) return;
        if (res.error) {
          if (res.unconfigured && discordBatches === 1) {
            // Discord not configured yet — record note and still rebuild Club Wrapped with CF data.
            discordSkippedReason = res.error;
            break;
          }
          // Runtime or lock failure: abort so we don't overwrite Club Wrapped with partial/wiped Discord stats.
          setUi({ running: false, stopping: false, stage: "idle", detail: "", pct: 0, result: { error: `Step 3 (Discord) failed: ${res.error}` } });
          router.refresh();
          return;
        }

        const chRatio = discordTotal > 0 ? discordDone / discordTotal : 0.2;
        const pct = Math.min(90, Math.round(52 + chRatio * 38));

        if (res.done) break;

        setUi({
          running: true,
          stopping: cancelRef.current,
          stage: "discord",
          detail: cancelRef.current
            ? "Finishing current Discord batch before stopping…"
            : `Step 3/4: Scanning Discord (batch #${discordBatches} · ${discordDone}/${discordTotal || "?"} channels · ${discordMsgs.toLocaleString()} msgs)…`,
          pct,
          result: undefined,
        });
      }

      if (cancelRef.current) {
        if (!mountedRef.current) return;
        setUi({
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          pct: 0,
          result: { ok: `Stopped during Discord scan (${cfSynced} CF synced, ${discordMsgs.toLocaleString()} Discord msgs scanned).` },
        });
        router.refresh();
        return;
      }

      // Step 4: Rebuild Club Wrapped & Champions
      setUi({
        running: true,
        stopping: false,
        stage: "rebuild",
        detail: "Step 4/4: Rebuilding Club Wrapped & PXL Champions…",
        pct: 94,
        result: undefined,
      });

      const buildRes = await rebuildClubWrappedStepAction(targetYear);
      if (!mountedRef.current) return;
      if (buildRes.error) {
        setUi({ running: false, stopping: false, stage: "idle", detail: "", pct: 0, result: { error: `Step 4 (Rebuild Wrapped) failed: ${buildRes.error}` } });
        router.refresh();
        return;
      }

      const parts = [
        `Queued ${queuedCount} Arena member(s)`,
        `synced ${cfSynced}/${cfTotal || cfSynced} CF handle(s)${cfFailed ? ` (${cfFailed} failed)` : ""}`,
        discordSkippedReason
          ? `Discord skipped (${discordSkippedReason})`
          : `scanned ${discordMsgs.toLocaleString()} Discord msg(s) across ${discordDone}/${discordTotal} channel(s)`,
        buildRes.totals
          ? `rebuilt Club Wrapped (${buildRes.totals.totalCoders} coders, ${buildRes.totals.totalSolves.toLocaleString()} solves, ${buildRes.totals.champions} Champion categories)`
          : "rebuilt Club Wrapped",
      ];
      if (cfErrors.length > 0) {
        parts.push(`CF errors: ${cfErrors.slice(0, 3).join("; ")}`);
      }

      setUi({
        running: false,
        stopping: false,
        stage: "idle",
        detail: "",
        pct: 100,
        result: { ok: `Full resync complete! ${parts.join(" · ")}.` },
      });
      router.refresh();
    } catch (err) {
      if (!mountedRef.current) return;
      setUi({
        running: false,
        stopping: false,
        stage: "idle",
        detail: "",
        pct: 0,
        result: { error: err instanceof Error ? err.message : "Full resync failed." },
      });
      router.refresh();
    } finally {
      runningRef.current = false;
    }
  }

  return (
    <div className="space-y-3 border-t-2 border-ink/10 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-48 flex-1">
          <div className="font-pixel text-[9px] text-title">ONE-CLICK FULL RESYNC</div>
          <p className="mt-1 text-xs text-ink/80">
            {isArchived
              ? "Archived editions are frozen read-only archives. Switch visibility to DRAFT or LIVE above to run a full resync."
              : "Queues all Arena members, resyncs every Codeforces handle, rescans Discord messages, and rebuilds Club Wrapped & Champions in one go. New Arena joiners are also synced automatically when they verify their handle or link Discord."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={ui.running || isArchived}
            onClick={() => void runFullResync()}
            className="btn bg-phosphor text-ink disabled:opacity-50"
          >
            {ui.running ? `RESYNCING (${ui.pct}%)…` : "RESYNC EVERYTHING"}
          </button>
          {ui.running && (
            <button
              type="button"
              disabled={ui.stopping}
              onClick={() => {
                cancelRef.current = true;
                setUi((prev) => ({ ...prev, stopping: true }));
              }}
              className="btn border-signal text-signal disabled:opacity-60"
            >
              {ui.stopping ? "STOPPING AFTER BATCH…" : "STOP"}
            </button>
          )}
        </div>
      </div>
      {ui.running && (
        <div className="space-y-1">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span>{ui.detail}</span>
            <span className="font-pixel text-[9px]">{ui.pct}%</span>
          </div>
          <div className="h-3 w-full border-2 border-line bg-surface">
            <div className="h-full bg-phosphor transition-all" style={{ width: `${ui.pct}%` }} />
          </div>
        </div>
      )}
      <FormResult state={ui.result} />
    </div>
  );
}

export function EditionStatusForm({ year, status }: { year: number; status: WrappedEditionStatus }) {
  const [state, action] = useActionState(saveWrappedEditionAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="year" value={year} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs font-bold uppercase tracking-wider text-ink/75">
          Visibility
          <select name="status" defaultValue={status} className="field ml-2">
            <option value="draft">DRAFT (hidden — admins &amp; devs preview only)</option>
            <option value="live">LIVE (public for all members &amp; visitors)</option>
            <option value="archived">ARCHIVED (public read-only archive)</option>
          </select>
        </label>
        <SubmitButton className="btn bg-acm text-white" pendingText="SAVING…">SAVE STATUS</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

export function CfRosterImportForm({ year }: { year: number }) {
  const router = useRouter();
  const [importState, importAction] = useActionState(importRosterAction, undefined);
  const [seedState, seedAction] = useActionState(seedMembersRosterAction, undefined);
  const [resetState, resetAction] = useActionState(resetCfErrorsAction, undefined);

  const [cfSyncUi, setCfSyncUi] = useState<{
    running: boolean;
    stopping: boolean;
    resetting: boolean;
    synced: number;
    failed: number;
    remaining: number;
    total: number;
    result?: { ok?: string; error?: string };
  }>({
    running: false,
    stopping: false,
    resetting: false,
    synced: 0,
    failed: 0,
    remaining: 0,
    total: 0,
  });
  const cancelRef = useRef(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRef.current = true;
    };
  }, []);

  async function runCfSync(resetAll: boolean) {
    if (runningRef.current) return;
    runningRef.current = true;
    cancelRef.current = false;

    const targetYear = year;
    let totalSynced = 0;
    let totalFailed = 0;
    let remaining = 0;
    let total = 0;
    const allErrors: string[] = [];
    let isFirst = true;

    setCfSyncUi({
      running: true,
      stopping: false,
      resetting: resetAll,
      synced: 0,
      failed: 0,
      remaining: 0,
      total: 0,
      result: undefined,
    });

    try {
      while (!cancelRef.current) {
        const res = await syncCfBatchAction(targetYear, { limit: 8, resetAll: isFirst && resetAll });
        isFirst = false;
        totalSynced += res.synced;
        totalFailed += res.failed;
        remaining = res.remaining;
        if (res.total > 0) total = res.total;
        if (res.errors.length) allErrors.push(...res.errors);

        if (!mountedRef.current) return;

        if (res.error) {
          setCfSyncUi({
            running: false,
            stopping: false,
            resetting: false,
            synced: totalSynced,
            failed: totalFailed,
            remaining,
            total,
            result: { error: res.error },
          });
          if (totalSynced > 0 || totalFailed > 0) router.refresh();
          return;
        }

        if (res.remaining === 0 || (res.synced === 0 && res.failed === 0)) {
          const summary =
            total > 0
              ? `CF sync complete! Synced ${totalSynced} handle(s)${totalFailed ? `, ${totalFailed} failed` : ""} (${total} total in roster).`
              : (res.ok ?? "CF sync complete!");
          setCfSyncUi({
            running: false,
            stopping: false,
            resetting: false,
            synced: totalSynced,
            failed: totalFailed,
            remaining: 0,
            total,
            result:
              allErrors.length > 0
                ? { error: `${summary} Errors: ${allErrors.slice(0, 3).join("; ")}` }
                : { ok: summary },
          });
          return;
        }

        setCfSyncUi({
          running: true,
          stopping: cancelRef.current,
          resetting: false,
          synced: totalSynced,
          failed: totalFailed,
          remaining,
          total,
          result: undefined,
        });
      }

      if (!mountedRef.current) return;
      setCfSyncUi({
        running: false,
        stopping: false,
        resetting: false,
        synced: totalSynced,
        failed: totalFailed,
        remaining,
        total,
        result: {
          ok: `Paused CF sync (${totalSynced} synced${totalFailed ? `, ${totalFailed} failed` : ""}, ${remaining} remaining). Click "SYNC ALL CF HANDLES" to resume.`,
        },
      });
      if (totalSynced > 0 || totalFailed > 0) router.refresh();
    } catch (err) {
      if (!mountedRef.current) return;
      setCfSyncUi({
        running: false,
        stopping: false,
        resetting: false,
        synced: totalSynced,
        failed: totalFailed,
        remaining,
        total,
        result: { error: err instanceof Error ? err.message : "Codeforces sync failed." },
      });
      if (totalSynced > 0 || totalFailed > 0) router.refresh();
    } finally {
      runningRef.current = false;
    }
  }

  const cfDoneCount = cfSyncUi.total > 0 ? Math.max(0, cfSyncUi.total - cfSyncUi.remaining) : cfSyncUi.synced + cfSyncUi.failed;
  const cfPct = cfSyncUi.total > 0 ? Math.round((cfDoneCount / cfSyncUi.total) * 100) : 5;

  return (
    <div className="space-y-4">
      <form action={importAction} className="space-y-2">
        <input type="hidden" name="year" value={year} />
        <label className="block text-xs font-bold uppercase tracking-wider text-ink/75">
          Bulk add extra PSUT Codeforces handles (one per line: <code>handle</code> or <code>handle, 2024</code> or <code>handle, 2024, ICPC</code>)
        </label>
        <textarea
          name="handles"
          rows={5}
          placeholder={"tourist, 2024\nbenq, 2025, ICPC Squad\npsut_coder"}
          className="field w-full font-mono text-xs"
        />
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton className="btn bg-acm text-white" pendingText="IMPORTING…">IMPORT HANDLES</SubmitButton>
        </div>
        <FormResult state={importState} />
      </form>

      <div className="flex flex-wrap items-center gap-2 border-t-2 border-ink/10 pt-3">
        <form action={seedAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton pendingText="QUEUING…">QUEUE ALL ARENA MEMBERS</SubmitButton>
        </form>
        <button
          type="button"
          disabled={cfSyncUi.running}
          onClick={() => void runCfSync(false)}
          className="btn bg-phosphor text-ink disabled:opacity-60"
        >
          {cfSyncUi.running && !cfSyncUi.resetting
            ? cfSyncUi.total > 0
              ? `SYNCING CF (${cfDoneCount}/${cfSyncUi.total})…`
              : "SYNCING CF…"
            : "SYNC ALL CF HANDLES"}
        </button>
        <button
          type="button"
          disabled={cfSyncUi.running}
          onClick={() => void runCfSync(true)}
          className="btn disabled:opacity-60"
        >
          {cfSyncUi.running && cfSyncUi.resetting ? "RESTARTING…" : "RESYNC ALL"}
        </button>
        {cfSyncUi.running && (
          <button
            type="button"
            disabled={cfSyncUi.stopping}
            onClick={() => {
              cancelRef.current = true;
              setCfSyncUi((prev) => ({ ...prev, stopping: true }));
            }}
            className="btn border-signal text-signal disabled:opacity-60"
          >
            {cfSyncUi.stopping ? "STOPPING AFTER BATCH…" : "STOP"}
          </button>
        )}
        <form action={resetAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton pendingText="RESETTING…">RETRY FAILED</SubmitButton>
        </form>
      </div>
      {cfSyncUi.running && (
        <div className="space-y-1">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span>
              {cfSyncUi.stopping
                ? "Finishing current batch of 8 handles before pausing…"
                : `Syncing Codeforces handles… ${cfSyncUi.synced} synced${cfSyncUi.failed ? `, ${cfSyncUi.failed} failed` : ""}${cfSyncUi.remaining ? `, ${cfSyncUi.remaining} remaining` : ""}`}
            </span>
            {cfSyncUi.total > 0 && (
              <span className="font-pixel text-[9px]">
                {cfPct}% ({cfDoneCount}/{cfSyncUi.total})
              </span>
            )}
          </div>
          <div className="h-3 w-full border-2 border-line bg-surface">
            <div className="h-full bg-phosphor transition-all" style={{ width: `${cfPct}%` }} />
          </div>
        </div>
      )}
      <FormResult state={seedState} />
      <FormResult state={cfSyncUi.result} />
      <FormResult state={resetState} />
    </div>
  );
}

export function DiscordWrappedConfigForm({
  year,
  connectedGuildName,
  connectedGuildId,
  guilds,
  selectedGuildId,
  scanAll,
  channels,
  selectedPublic,
  selectedLegacy,
  legacyBotId,
  legacyBotPrefix,
  petsChannelId,
}: {
  year: number;
  connectedGuildName: string | null;
  connectedGuildId: string | null;
  guilds: GuildOption[];
  selectedGuildId: string | null;
  scanAll: boolean;
  channels: GuildChannelOption[];
  selectedPublic: string[];
  selectedLegacy: string[];
  legacyBotId: string | null;
  legacyBotPrefix: string;
  petsChannelId: string | null;
}) {
  const router = useRouter();
  const [cfgState, cfgAction] = useActionState(saveWrappedDiscordConfigAction, undefined);
  const [syncUi, setSyncUi] = useState<{
    running: boolean;
    stopping: boolean;
    resetting: boolean;
    batchCount: number;
    totalScanned: number;
    channelsCompleted: number;
    channelsTotal: number;
    result?: { ok?: string; error?: string };
  }>({
    running: false,
    stopping: false,
    resetting: false,
    batchCount: 0,
    totalScanned: 0,
    channelsCompleted: 0,
    channelsTotal: 0,
  });
  const cancelRef = useRef(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRef.current = true;
    };
  }, []);

  async function runDiscordSync(resetFirst: boolean) {
    if (runningRef.current) return;
    runningRef.current = true;
    cancelRef.current = false;

    const targetYear = year;
    let totalScanned = 0;
    let batchCount = 0;
    let channelsCompleted = 0;
    let channelsTotal = 0;
    let isFirst = true;

    setSyncUi({
      running: true,
      stopping: false,
      resetting: resetFirst,
      batchCount: 0,
      totalScanned: 0,
      channelsCompleted: 0,
      channelsTotal: 0,
      result: undefined,
    });

    try {
      while (!cancelRef.current) {
        const res = await syncDiscordBatchAction(targetYear, { reset: isFirst && resetFirst });
        isFirst = false;
        batchCount++;
        totalScanned += res.scannedMessages;
        if (res.channelsTotal > 0) {
          channelsCompleted = res.channelsCompleted;
          channelsTotal = res.channelsTotal;
        }

        if (!mountedRef.current) return;

        if (res.error) {
          setSyncUi({
            running: false,
            stopping: false,
            resetting: false,
            batchCount,
            totalScanned,
            channelsCompleted,
            channelsTotal,
            result: { error: res.error },
          });
          if (totalScanned > 0) router.refresh();
          return;
        }

        if (res.done) {
          setSyncUi({
            running: false,
            stopping: false,
            resetting: false,
            batchCount,
            totalScanned,
            channelsCompleted,
            channelsTotal,
            result: {
              ok:
                channelsTotal > 0
                  ? `Discord sync complete! Scanned ${totalScanned.toLocaleString()} messages across ${channelsCompleted}/${channelsTotal} channels in ${batchCount} batch${batchCount === 1 ? "" : "es"}.`
                  : (res.ok ?? "Discord sync complete!"),
            },
          });
          return;
        }

        setSyncUi({
          running: true,
          stopping: cancelRef.current,
          resetting: false,
          batchCount,
          totalScanned,
          channelsCompleted,
          channelsTotal,
          result: undefined,
        });
      }

      if (!mountedRef.current) return;
      setSyncUi({
        running: false,
        stopping: false,
        resetting: false,
        batchCount,
        totalScanned,
        channelsCompleted,
        channelsTotal,
        result: {
          ok: `Paused after ${batchCount} batch${batchCount === 1 ? "" : "es"} (${totalScanned.toLocaleString()} messages scanned, ${channelsCompleted}/${channelsTotal} channels done). Click "SYNC DISCORD" to resume.`,
        },
      });
      if (batchCount > 0) router.refresh();
    } catch (err) {
      if (!mountedRef.current) return;
      setSyncUi({
        running: false,
        stopping: false,
        resetting: false,
        batchCount,
        totalScanned,
        channelsCompleted,
        channelsTotal,
        result: { error: err instanceof Error ? err.message : "Discord sync failed." },
      });
      if (totalScanned > 0) router.refresh();
    } finally {
      runningRef.current = false;
    }
  }

  const pubSet = new Set(selectedPublic);
  const legSet = new Set(selectedLegacy);

  return (
    <div className="space-y-4">
      <form action={cfgAction} className="space-y-4">
        <input type="hidden" name="year" value={year} />

        {/* Server picker (automatically uses Arena's connected Discord server!) */}
        <div className="space-y-2 border-2 border-line bg-surface p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-ink/75">
            1. Discord Server (automatically linked from Arena&apos;s Discord bot)
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {connectedGuildId ? (
              <span className="border-2 border-phosphor bg-phosphor/15 px-2.5 py-1 font-bold text-ink">
                ✔ Connected to: {connectedGuildName ?? connectedGuildId}
              </span>
            ) : (
              <span className="border-2 border-amber bg-amber/20 px-2.5 py-1 text-ink">
                ⚠ No default Discord server connected yet — configure in <code>/admin?section=comms&amp;tab=discord</code> (or select/paste below).
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {guilds.length > 0 ? (
              <select name="discordGuildId" defaultValue={selectedGuildId ?? ""} className="field min-w-56 flex-1 text-xs">
                <option value="">
                  Use Arena&apos;s connected server{connectedGuildName ? ` (${connectedGuildName})` : ""}
                </option>
                {guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.id})
                  </option>
                ))}
              </select>
            ) : (
              <input
                name="discordGuildId"
                defaultValue={selectedGuildId ?? ""}
                placeholder={
                  connectedGuildName
                    ? `Using connected server: ${connectedGuildName} (leave blank)`
                    : "Optional override Guild ID (leave blank to use Arena's connected server)"
                }
                className="field min-w-56 flex-1 text-xs"
              />
            )}
            <label className="inline-flex cursor-pointer items-center gap-2 border-2 border-line bg-phosphor/25 px-3 py-2 text-xs font-bold">
              <input type="checkbox" name="discordScanAll" value="1" defaultChecked={scanAll} />
              Scan ENTIRE server (all public channels &amp; VC chats)
            </label>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
            2. Or pick specific public channels &amp; VC text chats (ignored when &ldquo;Scan ENTIRE server&rdquo; is checked)
          </p>
          {channels.length === 0 ? (
            <p className="text-xs text-ink/70">No guild channels loaded yet. Ensure DISCORD_BOT_TOKEN is set and save your Discord server above.</p>
          ) : (
            <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto border-2 border-line bg-surface p-2 sm:grid-cols-2 md:grid-cols-3">
              {channels.map((ch) => (
                <label key={ch.id} className="flex cursor-pointer items-center gap-2 px-1.5 py-1 text-xs hover:bg-sky/30">
                  <input type="checkbox" name="discordChannelId" value={ch.id} defaultChecked={pubSet.has(ch.id)} />
                  <span className="truncate">
                    {ch.kindLabel === "vc-chat" ? "🔊 " : "#"}
                    {ch.name}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="border-t-2 border-ink/10 pt-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
            3. Legacy TLE / previous bot channel(s) (optional)
          </p>
          {channels.length > 0 && (
            <div className="mb-3 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto border-2 border-line bg-surface p-2 sm:grid-cols-2 md:grid-cols-3">
              {channels.map((ch) => (
                <label key={`leg-${ch.id}`} className="flex cursor-pointer items-center gap-2 px-1.5 py-1 text-xs hover:bg-amber/20">
                  <input type="checkbox" name="legacyBotChannelId" value={ch.id} defaultChecked={legSet.has(ch.id)} />
                  <span className="truncate">📼 #{ch.name}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <label className="text-xs">
              <span className="block font-bold text-ink/75">Command prefix</span>
              <input name="legacyBotPrefix" defaultValue={legacyBotPrefix} className="field mt-1 w-24" placeholder=";" />
            </label>
            <label className="min-w-48 flex-1 text-xs">
              <span className="block font-bold text-ink/75">Legacy Bot User ID (optional, helps count replies without Message Content Intent)</span>
              <input name="legacyBotId" defaultValue={legacyBotId ?? ""} className="field mt-1 w-full" placeholder="e.g. 511786918783090688" />
            </label>
          </div>
        </div>

        <div className="border-t-2 border-ink/10 pt-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
            4. Pets channel (optional) 🐾
          </p>
          <p className="mb-2 text-xs text-ink/75">
            Pick your server&apos;s pets channel to compute Pet Tax Paid, Total Awws, Petfluencer of the Year, and Top 3 Most-Loved Pet Posts. Changing #pets or prefix after a sync requires <strong>FRESH RESCAN</strong>.
          </p>
          {channels.length === 0 && <input type="hidden" name="petsChannelId" value={petsChannelId ?? ""} />}
          <select name="petsChannelId" defaultValue={petsChannelId ?? ""} className="field min-w-56 text-xs" disabled={channels.length === 0}>
            <option value="">None</option>
            {channels.map((ch) => (
              <option key={`pet-${ch.id}`} value={ch.id}>
                🐾 #{ch.name}
              </option>
            ))}
            {petsChannelId && channels.length > 0 && !channels.some((c) => c.id === petsChannelId) && (
              <option value={petsChannelId}>(channel {petsChannelId} — no longer visible)</option>
            )}
          </select>
        </div>

        <SubmitButton className="btn bg-acm text-white" pendingText="SAVING…">SAVE DISCORD CHANNELS</SubmitButton>
        <FormResult state={cfgState} />
      </form>

      <div className="flex flex-wrap items-center gap-2 border-t-2 border-ink/10 pt-3">
        <button
          type="button"
          disabled={syncUi.running}
          onClick={() => void runDiscordSync(false)}
          className="btn bg-phosphor text-ink disabled:opacity-60"
        >
          {syncUi.running && !syncUi.resetting
            ? syncUi.channelsTotal > 0
              ? `SYNCING DISCORD (${syncUi.channelsCompleted}/${syncUi.channelsTotal})…`
              : "SYNCING DISCORD…"
            : "SYNC DISCORD"}
        </button>
        <button
          type="button"
          disabled={syncUi.running}
          onClick={() => void runDiscordSync(true)}
          className="btn disabled:opacity-60"
        >
          {syncUi.running && syncUi.resetting ? "RESTARTING…" : "FRESH RESCAN"}
        </button>
        {syncUi.running && (
          <button
            type="button"
            disabled={syncUi.stopping}
            onClick={() => {
              cancelRef.current = true;
              setSyncUi((prev) => ({ ...prev, stopping: true }));
            }}
            className="btn border-signal text-signal disabled:opacity-60"
          >
            {syncUi.stopping ? "STOPPING AFTER BATCH…" : "STOP"}
          </button>
        )}
      </div>
      {syncUi.running && (
        <div className="space-y-1">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span>
              {syncUi.stopping
                ? "Finishing current batch before pausing…"
                : `Scanning batch #${syncUi.batchCount + 1} · ${syncUi.totalScanned.toLocaleString()} messages scanned so far`}
            </span>
            {syncUi.channelsTotal > 0 && (
              <span className="font-pixel text-[9px]">
                {Math.round((syncUi.channelsCompleted / syncUi.channelsTotal) * 100)}% ({syncUi.channelsCompleted}/{syncUi.channelsTotal} channels)
              </span>
            )}
          </div>
          <div className="h-3 w-full border-2 border-line bg-surface">
            <div
              className="h-full bg-phosphor transition-all"
              style={{
                width: `${syncUi.channelsTotal > 0 ? Math.round((syncUi.channelsCompleted / syncUi.channelsTotal) * 100) : 5}%`,
              }}
            />
          </div>
        </div>
      )}
      <FormResult state={syncUi.result} />
    </div>
  );
}

export function ClubBuildAndLaunchForm({ year, isLive }: { year: number; isLive: boolean }) {
  const [buildState, buildAction] = useActionState(rebuildClubWrappedAction, undefined);
  const [annState, annAction] = useActionState(announceWrappedLaunchAction, undefined);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <form action={buildAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton className="btn bg-acm text-white" pendingText="BUILDING CLUB WRAPPED…">REBUILD CLUB WRAPPED &amp; CHAMPIONS</SubmitButton>
        </form>

        <form
          action={annAction}
          onSubmit={(e) => {
            if (!isLive) e.preventDefault();
          }}
          className="inline-flex items-center gap-2"
        >
          <input type="hidden" name="year" value={year} />
          <label className={`inline-flex items-center gap-1.5 text-xs ${!isLive ? "opacity-50" : ""}`}>
            <input type="checkbox" name="ping" value="1" disabled={!isLive} /> Ping @Arena
          </label>
          {isLive ? (
            <SubmitButton className="btn bg-phosphor text-ink" pendingText="POSTING…">
              ANNOUNCE LAUNCH IN DISCORD
            </SubmitButton>
          ) : (
            <button type="button" disabled className="btn opacity-40">
              ANNOUNCE LAUNCH IN DISCORD
            </button>
          )}
        </form>
      </div>
      {!isLive && <p className="text-xs text-ink/70">Set status to LIVE above to enable the Discord launch announcement.</p>}
      <FormResult state={buildState} />
      <FormResult state={annState} />
    </div>
  );
}
