"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmButton, ConfirmModal } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { confirmWrappedStatus } from "@/lib/state-confirm";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@pxl/ui/stale-action";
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

type FullSyncStage = "idle" | "queue" | "sync" | "rebuild";

type TrackUi = {
  status: "idle" | "running" | "done" | "skipped" | "error";
  pct: number;
  detail: string;
};

export function ResyncEverythingPanel({ year, isArchived }: { year: number; isArchived: boolean }) {
  const router = useRouter();
  const [ui, setUi] = useState<{
    running: boolean;
    stopping: boolean;
    stage: FullSyncStage;
    detail: string;
    pct: number;
    cfTrack: TrackUi;
    discordTrack: TrackUi;
    result?: { ok?: string; error?: string };
  }>({
    running: false,
    stopping: false,
    stage: "idle",
    detail: "",
    pct: 0,
    cfTrack: { status: "idle", pct: 0, detail: "" },
    discordTrack: { status: "idle", pct: 0, detail: "" },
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
    let discordSawContent = false;
    let discordSkippedReason: string | null = null;

    let cfTrackState: TrackUi = { status: "idle", pct: 0, detail: "Waiting for queue…" };
    let discordTrackState: TrackUi = { status: "idle", pct: 0, detail: "Waiting for queue…" };

    const pushSyncProgress = () => {
      if (!mountedRef.current) return;
      const combinedRatio = (cfTrackState.pct + discordTrackState.pct) / 200;
      const pct = Math.min(92, Math.round(8 + combinedRatio * 84));
      setUi((prev) => ({
        ...prev,
        running: true,
        stopping: cancelRef.current,
        stage: "sync",
        detail: cancelRef.current
          ? "Finishing current Codeforces & Discord batches before stopping…"
          : "Step 2/3: Syncing Codeforces & Discord in parallel…",
        pct,
        cfTrack: { ...cfTrackState },
        discordTrack: { ...discordTrackState },
      }));
    };

    setUi({
      running: true,
      stopping: false,
      stage: "queue",
      detail: "Step 1/3: Queuing all verified Arena members…",
      pct: 3,
      cfTrack: { status: "idle", pct: 0, detail: "Queued next" },
      discordTrack: { status: "idle", pct: 0, detail: "Queued next" },
      result: undefined,
    });

    try {
      // Step 1: Queue all verified Arena members into wrapped_cf_roster
      const seedRes = await seedMembersRosterStepAction(targetYear);
      if (!mountedRef.current) return;
      if (seedRes.error) {
        setUi((prev) => ({
          ...prev,
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          pct: 0,
          result: { error: `Step 1 (Queue Arena members) failed: ${seedRes.error}` },
        }));
        return;
      }
      queuedCount = seedRes.count;

      if (cancelRef.current) {
        setUi((prev) => ({
          ...prev,
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          pct: 0,
          result: { ok: `Stopped after queuing ${queuedCount} Arena member(s).` },
        }));
        router.refresh();
        return;
      }

      // Step 2: Run Codeforces sync and Discord scan IN PARALLEL (independent APIs, locks & tables)
      cfTrackState = { status: "running", pct: 5, detail: `Starting CF sync (${queuedCount} Arena members queued)…` };
      discordTrackState = { status: "running", pct: 5, detail: "Starting Discord channel scan…" };
      pushSyncProgress();

      const callWithRetry = async <T extends { locked?: boolean }>(
        fn: () => Promise<T>,
        allowErrorRetry = true,
      ): Promise<T> => {
        for (let attempt = 0; ; attempt++) {
          try {
            const res = await fn();
            if (res.locked && attempt < 2 && !cancelRef.current) {
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
              continue;
            }
            return res;
          } catch (err) {
            if (isStaleDeploymentError(err)) throw err;
            if (allowErrorRetry && attempt < 2 && !cancelRef.current) {
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
      };

      const runCfTrack = async (): Promise<{ error?: string }> => {
        let cfFirst = true;
        while (!cancelRef.current) {
          const resetNow = cfFirst;
          const res = await callWithRetry(() => syncCfBatchAction(targetYear, { limit: 8, resetAll: resetNow }), !resetNow);
          cfFirst = false;
          cfSynced += res.synced;
          cfFailed += res.failed;
          if (res.total > 0) cfTotal = res.total;
          if (res.errors.length) cfErrors.push(...res.errors);

          if (!mountedRef.current) return {};
          if (res.error) {
            cancelRef.current = true;
            cfTrackState = { status: "error", pct: cfTrackState.pct, detail: res.error };
            pushSyncProgress();
            return { error: res.error };
          }

          const doneCount = cfTotal > 0 ? Math.max(0, cfTotal - res.remaining) : cfSynced + cfFailed;
          const cfRatio = cfTotal > 0 ? doneCount / cfTotal : 1;

          if (res.remaining === 0 || (res.synced === 0 && res.failed === 0)) {
            cfTrackState = {
              status: "done",
              pct: 100,
              detail: `Done · ${cfSynced}/${cfTotal || cfSynced} ok${cfFailed ? `, ${cfFailed} failed` : ""}`,
            };
            pushSyncProgress();
            return {};
          }

          cfTrackState = {
            status: "running",
            pct: Math.max(8, Math.min(98, Math.round(cfRatio * 100))),
            detail: `${doneCount}/${cfTotal || doneCount} handles (${cfSynced} ok${cfFailed ? `, ${cfFailed} failed` : ""})`,
          };
          pushSyncProgress();
        }
        return {};
      };

      const runDiscordTrack = async (): Promise<{ error?: string }> => {
        let discordFirst = true;
        let discordBatches = 0;
        let zeroProgressStalls = 0;
        while (!cancelRef.current) {
          const resetNow = discordFirst;
          const prevDone = discordDone;
          const res = await callWithRetry(() => syncDiscordBatchAction(targetYear, { reset: resetNow }), !resetNow);
          discordFirst = false;
          discordBatches++;
          discordMsgs += res.scannedMessages;
          if (res.sawHumanContent) discordSawContent = true;
          if (res.channelsTotal > 0) {
            discordDone = res.channelsCompleted;
            discordTotal = res.channelsTotal;
          }

          if (!mountedRef.current) return {};
          if (res.error) {
            if (res.unconfigured && discordBatches === 1) {
              discordSkippedReason = res.error;
              discordTrackState = { status: "skipped", pct: 100, detail: `Skipped (${res.error})` };
              pushSyncProgress();
              return {};
            }
            cancelRef.current = true;
            discordTrackState = { status: "error", pct: discordTrackState.pct, detail: res.error };
            pushSyncProgress();
            return { error: res.error };
          }

          if (!res.done && res.scannedMessages === 0 && res.channelsCompleted === prevDone) {
            zeroProgressStalls++;
            if (zeroProgressStalls >= 3) {
              const stallMsg = "Discord sync stalled after 3 consecutive rate-limited/empty batches. Try resuming shortly.";
              cancelRef.current = true;
              discordTrackState = { status: "error", pct: discordTrackState.pct, detail: stallMsg };
              pushSyncProgress();
              return { error: stallMsg };
            }
          } else {
            zeroProgressStalls = 0;
          }

          const chRatio = discordTotal > 0 ? discordDone / discordTotal : 0.2;

          if (res.done) {
            discordTrackState = {
              status: "done",
              pct: 100,
              detail: `Done · ${discordMsgs.toLocaleString()} msgs across ${discordDone}/${discordTotal} ch`,
            };
            pushSyncProgress();
            return {};
          }

          discordTrackState = {
            status: "running",
            pct: Math.max(8, Math.min(98, Math.round(chRatio * 100))),
            detail: `Batch #${discordBatches} · ${discordDone}/${discordTotal || "?"} ch · ${discordMsgs.toLocaleString()} msgs`,
          };
          pushSyncProgress();
        }
        return {};
      };

      const [cfOutcome, discordOutcome] = await Promise.all([runCfTrack(), runDiscordTrack()]);
      if (!mountedRef.current) return;

      if (cfOutcome.error || discordOutcome.error) {
        const errs = [
          cfOutcome.error ? `Codeforces: ${cfOutcome.error}` : null,
          discordOutcome.error ? `Discord: ${discordOutcome.error}` : null,
        ].filter(Boolean);
        setUi((prev) => ({
          ...prev,
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          result: { error: `Parallel sync stopped — ${errs.join(" · ")}` },
        }));
        router.refresh();
        return;
      }

      if (cancelRef.current) {
        setUi((prev) => ({
          ...prev,
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          pct: 0,
          result: {
            ok: `Stopped during parallel sync (${cfSynced} CF synced${cfFailed ? `, ${cfFailed} failed` : ""}, ${discordMsgs.toLocaleString()} Discord msgs scanned).`,
          },
        }));
        router.refresh();
        return;
      }

      // Step 3: Rebuild Club Wrapped & Champions
      setUi((prev) => ({
        ...prev,
        running: true,
        stopping: false,
        stage: "rebuild",
        detail: "Step 3/3: Rebuilding Club Wrapped & PXL Champions…",
        pct: 95,
        result: undefined,
      }));

      const buildRes = await rebuildClubWrappedStepAction(targetYear);
      if (!mountedRef.current) return;
      if (buildRes.error) {
        setUi((prev) => ({
          ...prev,
          running: false,
          stopping: false,
          stage: "idle",
          detail: "",
          pct: 0,
          result: { error: `Step 3 (Rebuild Wrapped) failed: ${buildRes.error}` },
        }));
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
      if (!discordSkippedReason && discordMsgs > 20 && !discordSawContent) {
        parts.push("⚠ Discord returned empty message content — verify Message Content Intent is enabled on the bot");
      }
      if (cfErrors.length > 0) {
        parts.push(`CF errors: ${cfErrors.slice(0, 3).join("; ")}`);
      }

      setUi((prev) => ({
        ...prev,
        running: false,
        stopping: false,
        stage: "idle",
        detail: "",
        pct: 100,
        result: { ok: `Full parallel resync complete! ${parts.join(" · ")}.` },
      }));
      router.refresh();
    } catch (err) {
      if (!mountedRef.current) return;
      const stale = isStaleDeploymentError(err);
      if (stale && tryReloadForStaleDeployment()) return;
      setUi((prev) => ({
        ...prev,
        running: false,
        stopping: false,
        stage: "idle",
        detail: "",
        pct: 0,
        result: {
          error: stale
            ? "A new version of PXL Arena was just deployed — reload the page to continue."
            : err instanceof Error
              ? err.message
              : "Full resync failed.",
        },
      }));
      router.refresh();
    } finally {
      runningRef.current = false;
    }
  }

  return (
    <div className="space-y-3 border-t-2 border-ink/10 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-48 flex-1">
          <div className="font-pixel text-[9px] text-title">ONE-CLICK PARALLEL FULL RESYNC</div>
          <p className="mt-1 text-xs text-ink/80">
            {isArchived
              ? "Archived editions are frozen read-only archives. Switch visibility to DRAFT or LIVE above to run a full resync."
              : "Queues all Arena members, runs Codeforces handle sync & Discord message scan simultaneously, then rebuilds Club Wrapped & Champions. New Arena joiners are also synced automatically when they verify their handle or link Discord."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={ui.running || isArchived}
            onClick={() => void runFullResync()}
            className="btn bg-phosphor text-ink disabled:opacity-50"
          >
            {ui.running ? `RESYNCING (${ui.pct}%)…` : "⚡ RESYNC EVERYTHING"}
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
        <div className="space-y-2.5 border-2 border-line bg-surface p-3">
          <div className="space-y-1">
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              <span className="font-semibold">{ui.detail}</span>
              <span className="font-pixel text-[9px]">{ui.pct}%</span>
            </div>
            <div className="h-3 w-full border-2 border-line bg-panel">
              <div className="h-full bg-phosphor transition-all" style={{ width: `${ui.pct}%` }} />
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1 border border-line/60 bg-panel p-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-pixel text-[8px] text-acm-dark">⚡ CODEFORCES</span>
                <span className="font-pixel text-[8px]">{ui.cfTrack.pct}%</span>
              </div>
              <div className="h-2 w-full border border-line bg-surface">
                <div
                  className={`h-full transition-all ${ui.cfTrack.status === "error" ? "bg-signal" : "bg-acm"}`}
                  style={{ width: `${ui.cfTrack.pct}%` }}
                />
              </div>
              <div className="truncate text-ink/75">{ui.cfTrack.detail}</div>
            </div>
            <div className="space-y-1 border border-line/60 bg-panel p-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-pixel text-[8px] text-grape">💬 DISCORD</span>
                <span className="font-pixel text-[8px]">{ui.discordTrack.pct}%</span>
              </div>
              <div className="h-2 w-full border border-line bg-surface">
                <div
                  className={`h-full transition-all ${
                    ui.discordTrack.status === "error"
                      ? "bg-signal"
                      : ui.discordTrack.status === "skipped"
                        ? "bg-amber"
                        : "bg-grape"
                  }`}
                  style={{ width: `${ui.discordTrack.pct}%` }}
                />
              </div>
              <div className="truncate text-ink/75">{ui.discordTrack.detail}</div>
            </div>
          </div>
        </div>
      )}
      <FormResult state={ui.result} />
    </div>
  );
}

export function EditionStatusForm({ year, status }: { year: number; status: WrappedEditionStatus }) {
  const [state, action, isPending] = useActionState(saveWrappedEditionAction, undefined);
  const [prevStatus, setPrevStatus] = useState<WrappedEditionStatus>(status);
  const [selected, setSelected] = useState<WrappedEditionStatus>(status);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  if (status !== prevStatus) {
    setPrevStatus(status);
    setSelected(status);
    setConfirmOpen(false);
  }

  const changed = selected !== status;
  const copy = confirmWrappedStatus(year, selected);

  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="year" value={year} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs font-bold uppercase tracking-wider text-ink/75">
          Visibility
          <select
            name="status"
            value={selected}
            disabled={isPending}
            onChange={(e) => setSelected(e.target.value as WrappedEditionStatus)}
            className="field ml-2"
          >
            <option value="draft">DRAFT (hidden — admins &amp; devs preview only)</option>
            <option value="live">LIVE (public for all members &amp; visitors)</option>
            <option value="archived">ARCHIVED (public read-only archive)</option>
          </select>
        </label>
        <button
          type="button"
          disabled={!changed || isPending}
          aria-haspopup="dialog"
          onClick={() => {
            if (changed && !isPending) setConfirmOpen(true);
          }}
          className="btn bg-acm text-white disabled:opacity-50"
        >
          {isPending ? "SAVING…" : "SAVE STATUS"}
        </button>
      </div>
      <ConfirmModal
        open={confirmOpen}
        title={copy.title}
        message={copy.message}
        confirmLabel={copy.confirmLabel}
        danger={copy.danger}
        confirmDisabled={!changed || isPending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (!changed || isPending) return;
          setConfirmOpen(false);
          formRef.current?.requestSubmit();
        }}
      />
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
      const stale = isStaleDeploymentError(err);
      if (stale && tryReloadForStaleDeployment()) return;
      setCfSyncUi({
        running: false,
        stopping: false,
        resetting: false,
        synced: totalSynced,
        failed: totalFailed,
        remaining,
        total,
        result: {
          error: stale
            ? "A new version of PXL Arena was just deployed — reload the page to continue."
            : err instanceof Error
              ? err.message
              : "Codeforces sync failed.",
        },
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
    let sawContent = false;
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
        if (res.sawHumanContent) sawContent = true;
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
          const baseOk =
            channelsTotal > 0
              ? `Discord sync complete! Scanned ${totalScanned.toLocaleString()} messages across ${channelsCompleted}/${channelsTotal} channels in ${batchCount} batch${batchCount === 1 ? "" : "es"}.`
              : (res.ok ?? "Discord sync complete!");
          const intentWarn =
            totalScanned > 20 && !sawContent
              ? " ⚠ Message content came back empty — verify Message Content Intent is enabled on the bot."
              : "";
          setSyncUi({
            running: false,
            stopping: false,
            resetting: false,
            batchCount,
            totalScanned,
            channelsCompleted,
            channelsTotal,
            result: { ok: `${baseOk}${intentWarn}` },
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
      const stale = isStaleDeploymentError(err);
      if (stale && tryReloadForStaleDeployment()) return;
      setSyncUi({
        running: false,
        stopping: false,
        resetting: false,
        batchCount,
        totalScanned,
        channelsCompleted,
        channelsTotal,
        result: {
          error: stale
            ? "A new version of PXL Arena was just deployed — reload the page to continue."
            : err instanceof Error
              ? err.message
              : "Discord sync failed.",
        },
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
  const [pingArena, setPingArena] = useState(false);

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
            <input
              type="checkbox"
              name="ping"
              value="1"
              checked={pingArena}
              onChange={(e) => setPingArena(e.target.checked)}
              disabled={!isLive}
            />{" "}
            Ping @Arena
          </label>
          {isLive ? (
            <ConfirmButton
              title={pingArena ? `ANNOUNCE WRAPPED ${year} & PING @ARENA?` : `ANNOUNCE WRAPPED ${year} IN DISCORD?`}
              message={
                pingArena
                  ? `Post the PXL Wrapped ${year} launch announcement to Discord right now? This will ping @Arena for all members.`
                  : `Post the PXL Wrapped ${year} launch announcement to Discord right now?`
              }
              confirmLabel={pingArena ? "ANNOUNCE & PING @ARENA" : "ANNOUNCE IN DISCORD"}
              danger={pingArena}
              pendingText="POSTING…"
              className="btn bg-phosphor text-navy"
            >
              ANNOUNCE LAUNCH IN DISCORD
            </ConfirmButton>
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
