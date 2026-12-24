"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  manageIcpcWorkerAction,
  mintIcpcWorkerTokenAction,
  runCasGarbageCollectionAction,
  triggerIcpcPrewarmAction,
} from "@/app/icpc/actions";
import type { CasGcReport, ContestPrewarmStatus } from "@/lib/cas-packfile";
import {
  buildWorkerJoinCommands,
  type WorkerPool,
  type WorkerStatus,
} from "@/lib/icpc-worker-policy";
import type { WorkerFleetSummary } from "@/lib/icpc-worker-scheduler";

type JoinTab = "linux" | "usbLinux" | "windowsUsb" | "usbEnv" | "wsl2" | "docker";

const JOIN_TAB_LABELS: Record<JoinTab, string> = {
  linux: "Linux",
  usbLinux: "Linux USB",
  windowsUsb: "Windows USB (.exe)",
  usbEnv: "USB / Live .env",
  wsl2: "Windows WSL2",
  docker: "Docker",
};

const POOL_META: Record<WorkerPool, { label: string; badgeClass: string; help: string }> = {
  reference: {
    label: "Reference",
    badgeClass: "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
    help: "Canonical hardware used to settle borderline timing runs.",
  },
  official: {
    label: "Official",
    badgeClass: "border-sky-600/60 bg-sky-500/15 text-sky-800 dark:text-sky-300",
    help: "Standard Linux isolated contest worker.",
  },
  ide: {
    label: "IDE / Burst",
    badgeClass: "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200",
    help: "Runs IDE sample tests (laptops, WSL2, or ARM machines).",
  },
  emergency: {
    label: "Emergency",
    badgeClass: "border-rose-600/60 bg-rose-500/15 text-rose-800 dark:text-rose-300",
    help: "Fallback pool used only when no Official/Reference workers are online.",
  },
};

const STATUS_BADGE: Record<WorkerStatus, { label: string; cls: string }> = {
  online: {
    label: "ONLINE",
    cls: "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
  draining: {
    label: "DRAINING",
    cls: "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200",
  },
  quarantined: {
    label: "QUARANTINED",
    cls: "border-rose-600/60 bg-rose-500/15 text-rose-800 dark:text-rose-300",
  },
  offline: {
    label: "OFFLINE",
    cls: "border-control/70 bg-panel text-ink/80",
  },
  revoked: {
    label: "REVOKED",
    cls: "border-control/70 bg-panel text-ink/70 line-through",
  },
};

function formatHeartbeatAge(iso: string, refNowMs: number): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts <= 1000) return "Never connected";
  const sec = Math.max(0, Math.floor((refNowMs - ts) / 1000));
  if (sec < 5) return "Just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

function formatIsolationLabel(mode: string): string {
  if (mode === "linux_isolate" || mode === "wsl2_isolate" || mode === "docker_isolate") {
    return "Linux sandbox";
  }
  if (mode === "process_dev") return "Dev process";
  return mode;
}

function formatBytesMb(bytes: number): string {
  if (bytes <= 0) return "0.00 MB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkersPanel({
  slug,
  origin,
  fleet,
  prewarmStatus: initialPrewarmStatus = null,
  serverNowMs,
  canManageGlobal,
  onNotify,
}: {
  slug: string;
  origin: string;
  fleet: WorkerFleetSummary;
  prewarmStatus?: ContestPrewarmStatus | null;
  serverNowMs: number;
  canManageGlobal: boolean;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPool, setNewPool] = useState<WorkerPool>("official");
  const [newSlotsText, setNewSlotsText] = useState("2");
  const [scopeContestOnly, setScopeContestOnly] = useState(!canManageGlobal);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [prewarmOverride, setPrewarmOverride] = useState<{
    base: ContestPrewarmStatus | null;
    value: ContestPrewarmStatus;
  } | null>(null);
  const prewarmStatus =
    prewarmOverride && prewarmOverride.base === initialPrewarmStatus
      ? prewarmOverride.value
      : initialPrewarmStatus;
  const [gcGraceDays, setGcGraceDays] = useState<number>(14);
  const [gcReport, setGcReport] = useState<CasGcReport | null>(null);
  const [confirmGcSweep, setConfirmGcSweep] = useState(false);

  const [minted, setMinted] = useState<{
    name: string;
    pool: WorkerPool;
    token: string;
    slots: number;
  } | null>(null);
  const [joinTab, setJoinTab] = useState<JoinTab>("linux");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sweepTriggerRef = useRef<HTMLButtonElement | null>(null);
  const gcCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const restoreSweepFocusRef = useRef(false);

  const busy = busyKey !== null;

  useEffect(() => {
    if (confirmGcSweep) {
      gcCancelBtnRef.current?.focus();
    } else if (restoreSweepFocusRef.current) {
      restoreSweepFocusRef.current = false;
      sweepTriggerRef.current?.focus();
    }
  }, [confirmGcSweep]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Allow Escape to cancel open inline confirmation dialogs when idle.
  useEffect(() => {
    if (!confirmRevokeId && !confirmGcSweep) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        setConfirmRevokeId(null);
        if (confirmGcSweep) {
          restoreSweepFocusRef.current = true;
          setConfirmGcSweep(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmRevokeId, confirmGcSweep, busy]);

  const report = (res: { ok: boolean; message?: string; error?: string }) => {
    setFeedback({
      ok: res.ok,
      text: res.ok ? (res.message ?? "Updated.") : (res.error ?? "Action failed."),
    });
    onNotify?.(res);
  };

  const parsedSlots = Math.max(1, Math.min(32, Number.parseInt(newSlotsText, 10) || 2));

  const handleMint = () => {
    if (busy) return;
    const cleanName = newName.trim() || `Lab Worker ${fleet.workers.length + 1}`;
    const slotsToUse = parsedSlots;
    setNewSlotsText(String(slotsToUse));
    setBusyKey("mint");
    startTransition(async () => {
      try {
        const res = await mintIcpcWorkerTokenAction(slug, {
          name: cleanName,
          pool: newPool,
          contestScoped: scopeContestOnly,
        });
        report(res);
        if (res.ok && res.data) {
          setMinted({
            name: res.data.name,
            pool: res.data.pool,
            token: res.data.token,
            slots: slotsToUse,
          });
          setCopiedCmd(false);
          setNewName("");
          router.refresh();
        }
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleAction = (workerId: string, action: "drain" | "online" | "quarantine" | "revoke") => {
    if (busy) return;
    setConfirmRevokeId(null);
    setBusyKey(`${workerId}:${action}`);
    startTransition(async () => {
      try {
        const res = await manageIcpcWorkerAction(slug, workerId, action);
        report(res);
        if (res.ok) router.refresh();
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleRefresh = () => {
    if (busy) return;
    setBusyKey("refresh");
    startTransition(() => {
      router.refresh();
      setBusyKey(null);
    });
  };

  const handlePrewarm = () => {
    if (busy) return;
    setBusyKey("prewarm");
    startTransition(async () => {
      try {
        const res = await triggerIcpcPrewarmAction(slug);
        report(res);
        if (res.ok && res.data) {
          setPrewarmOverride({ base: initialPrewarmStatus, value: res.data });
          router.refresh();
        }
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleCasGc = (dryRun: boolean) => {
    if (busy) return;
    restoreSweepFocusRef.current = false;
    if (dryRun) setConfirmGcSweep(false);
    setBusyKey(dryRun ? "gc-scan" : "gc-sweep");
    startTransition(async () => {
      try {
        const graceDaysToUse =
          !dryRun && gcReport
            ? Math.max(1, Math.round(gcReport.gracePeriodMs / 86_400_000))
            : gcGraceDays;
        const res = await runCasGarbageCollectionAction(slug, {
          dryRun,
          graceDays: graceDaysToUse,
        });
        report(res);
        if (res.ok && res.data) {
          setGcReport(res.data);
          if (!dryRun) router.refresh();
        }
      } finally {
        if (!dryRun) setConfirmGcSweep(false);
        setBusyKey(null);
      }
    });
  };

  const dismissMintedToken = () => {
    setMinted(null);
    setCopiedCmd(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  };

  const joinCommands = minted
    ? buildWorkerJoinCommands({
        arenaUrl: origin,
        token: minted.token,
        name: minted.name,
        pool: minted.pool,
        slots: minted.slots,
      })
    : null;

  const activeCommand = joinCommands ? joinCommands[joinTab] : "";

  const copyCommand = () => {
    if (!activeCommand) return;
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      report({ ok: false, error: "Clipboard access is unavailable in this browser context. Select and copy the command manually." });
      return;
    }
    void navigator.clipboard
      .writeText(activeCommand)
      .then(() => {
        setCopiedCmd(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedCmd(false), 1800);
      })
      .catch(() => {
        report({ ok: false, error: "Could not copy automatically. Select and copy the command manually." });
      });
  };

  const totalQueued = fleet.queue.p0 + fleet.queue.p1 + fleet.queue.p2 + fleet.queue.p3;

  return (
    <section
      aria-label="Judge Workers and Queue"
      className="border-2 border-line bg-panel p-5 sm:p-6 shadow-pixel-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-pixel text-sm text-title">JUDGE WORKERS &amp; QUEUE</h2>
            <span
              className={`border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                fleet.onlineCount > 0
                  ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                  : "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200"
              }`}
            >
              {fleet.onlineCount} ONLINE
            </span>
            {fleet.referenceOnlineCount === 0 && fleet.onlineCount > 0 && (
              <span className="border border-amber-600/60 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                No Reference Worker
              </span>
            )}
          </div>
          <p className="font-term text-base text-ink/80">
            Add bare-metal Linux, Windows WSL2, or Docker workers with a single join command — no VPN or restart required.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleRefresh}
            className="min-h-8 border-2 border-control/70 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink hover:border-acm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50 transition-colors"
          >
            {busyKey === "refresh" ? "Refreshing…" : "Refresh"}
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            aria-expanded={showAdd}
            aria-controls="workers-add-drawer"
            className="min-h-8 border-2 border-control/70 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-title hover:border-acm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm transition-colors"
          >
            {showAdd ? "Hide Add Worker" : "+ Add Worker"}
          </button>
        </div>
      </div>

      {/* Summary metrics strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="border border-control/70 bg-surface p-3">
          <div className="font-mono text-[11px] uppercase text-ink/80">Active Slots</div>
          <div className="mt-1 font-pixel text-sm text-title tabular-nums">
            {fleet.activeSlots} / {fleet.totalOnlineSlots}
          </div>
          <div className="mt-0.5 font-term text-xs text-ink/75 tabular-nums">
            Ref {fleet.referenceOnlineCount} · Official {fleet.officialOnlineCount} · IDE {fleet.ideOnlineCount}
          </div>
        </div>
        <div className="border border-control/70 bg-surface p-3">
          <div className="font-mono text-[11px] uppercase text-ink/80">Live Submissions</div>
          <div className="mt-1 font-pixel text-sm text-title tabular-nums">{fleet.queue.p0}</div>
          <div className="mt-0.5 font-term text-xs text-ink/75 tabular-nums">
            {fleet.queue.running} running now
          </div>
        </div>
        <div className="border border-control/70 bg-surface p-3">
          <div className="font-mono text-[11px] uppercase text-ink/80">Rejudge Backlog</div>
          <div className="mt-1 font-pixel text-sm text-title tabular-nums">{fleet.queue.p1}</div>
          <div className="mt-0.5 font-term text-xs text-ink/75">Rejudges &amp; mode switches</div>
        </div>
        <div className="border border-control/70 bg-surface p-3">
          <div className="font-mono text-[11px] uppercase text-ink/80">IDE &amp; Previews</div>
          <div className="mt-1 font-pixel text-sm text-title tabular-nums">
            {fleet.queue.p2 + fleet.queue.p3}
          </div>
          <div className="mt-0.5 font-term text-xs text-ink/75 tabular-nums">
            {totalQueued} total queued
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          aria-live={feedback.ok ? "polite" : "assertive"}
          className={`border-2 px-3 py-2 font-mono text-xs ${
            feedback.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* One-time join token card (rendered outside collapsible drawer so user explicitly clears it) */}
      {minted && joinCommands && (
        <div
          role="region"
          aria-label="One-time worker join command"
          className="border-2 border-amber-500/80 bg-surface p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="font-pixel text-xs text-title">
                JOIN COMMAND FOR &ldquo;{minted.name}&rdquo;
              </div>
              <p className="border border-amber-500/60 bg-amber-500/10 px-2.5 py-1.5 font-term text-xs text-amber-950 dark:text-amber-200">
                Shown once only. This secret grants worker access — clear this card after pasting, and revoke the worker if the token is ever exposed.
              </p>
            </div>
            <button
              type="button"
              onClick={dismissMintedToken}
              className="min-h-8 border-2 border-control/70 bg-panel px-3 py-1 font-mono text-xs font-bold text-ink hover:border-acm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
            >
              Clear &amp; Hide Token
            </button>
          </div>

          <div
            role="group"
            aria-label="Join command platform"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(["linux", "usbLinux", "windowsUsb", "usbEnv", "wsl2", "docker"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={joinTab === tab}
                onClick={() => {
                  setJoinTab(tab);
                  setCopiedCmd(false);
                }}
                className={`min-h-8 border-2 px-2.5 py-1 font-mono text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm ${
                  joinTab === tab
                    ? "border-acm bg-acm/12 text-title"
                    : "border-control/70 bg-panel text-ink/80 hover:border-acm"
                }`}
              >
                {JOIN_TAB_LABELS[tab]}
              </button>
            ))}
          </div>

          {joinTab === "usbEnv" && (
            <p className="font-term text-xs text-ink/80">
              Save as <code className="font-mono">pxl-worker.env</code> inside the unzipped USB kit (or Live Linux USB data partition) for plug-and-run lab onboarding.
            </p>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <pre
              tabIndex={0}
              aria-label="Worker join command"
              className="min-w-0 flex-1 overflow-x-auto border border-control/70 bg-panel p-2.5 font-mono text-xs text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
            >
              <code>{activeCommand}</code>
            </pre>
            <button
              type="button"
              onClick={copyCommand}
              className="min-h-8 shrink-0 border-2 border-acm bg-acm px-3.5 py-1.5 font-mono text-xs font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
            >
              {copiedCmd ? "Copied!" : joinTab === "usbEnv" ? "Copy .env" : "Copy Command"}
            </button>
          </div>
        </div>
      )}

      {/* Add worker / token generator drawer */}
      {showAdd && (
        <form
          id="workers-add-drawer"
          onSubmit={(e) => {
            e.preventDefault();
            handleMint();
          }}
          className="border-2 border-control/70 bg-surface p-4 space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block space-y-1">
              <span className="font-mono text-[11px] uppercase text-ink/80">Worker Name</span>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Lab 301 PC-01"
                maxLength={64}
                className="w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-term text-sm text-ink focus:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-mono text-[11px] uppercase text-ink/80">Pool</span>
              <select
                value={newPool}
                onChange={(e) => setNewPool(e.target.value as WorkerPool)}
                className="w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink focus:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm"
              >
                <option value="reference">Reference (Canonical tie-breaker)</option>
                <option value="official">Official (Contest Linux sandbox)</option>
                <option value="ide">IDE / Burst (Laptops / WSL2 / ARM)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-mono text-[11px] uppercase text-ink/80">Parallel Slots</span>
              <input
                type="number"
                min={1}
                max={32}
                value={newSlotsText}
                onChange={(e) => setNewSlotsText(e.target.value)}
                onBlur={() => setNewSlotsText(String(parsedSlots))}
                className="w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink tabular-nums focus:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm"
              />
            </label>

            <div className="flex flex-col justify-end gap-2">
              {canManageGlobal && (
                <label className="flex min-h-8 items-center gap-2 font-term text-xs text-ink/85 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scopeContestOnly}
                    onChange={(e) => setScopeContestOnly(e.target.checked)}
                    className="h-4 w-4 accent-acm"
                  />
                  Restrict to this contest only
                </label>
              )}
              <button
                type="submit"
                disabled={busy}
                className="min-h-8 border-2 border-acm bg-acm px-3 py-1.5 font-mono text-xs font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
              >
                {busyKey === "mint" ? "Generating…" : "Generate Join Token"}
              </button>
            </div>
          </div>

          <p className="font-term text-xs text-ink/80">{POOL_META[newPool].help}</p>
        </form>
      )}

      {/* Worker fleet list */}
      {fleet.workers.length === 0 ? (
        <div className="border border-dashed border-control/70 bg-surface/60 p-5 text-center space-y-1.5">
          <p className="font-pixel text-xs text-title">NO WORKERS CONNECTED YET</p>
          <p className="font-term text-sm text-ink/80">
            Click <span className="font-semibold text-title">+ Add Worker</span> above to generate a join command for any Linux PC, VPS, or Windows WSL2 machine.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {fleet.workers.map((w) => {
            const statusMeta = STATUS_BADGE[w.status] ?? STATUS_BADGE.offline;
            const poolMeta = POOL_META[w.pool] ?? POOL_META.official;
            const speedFactor = (w.cpuScaleMilli / 1000).toFixed(2);
            const canControl = canManageGlobal || Boolean(w.scopedContestId);
            const isConfirmingRevoke = canControl && w.status !== "revoked" && confirmRevokeId === w.id;

            return (
              <div
                key={w.id}
                className="border border-control/70 bg-surface px-3.5 py-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="max-w-full truncate font-pixel text-xs text-title">{w.name}</span>
                      <span className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${statusMeta.cls}`}>
                        {statusMeta.label}
                      </span>
                      <span className={`border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${poolMeta.badgeClass}`}>
                        {poolMeta.label}
                      </span>
                      <span className="border border-control/70 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/80">
                        {w.scopedContestId ? "This contest" : "Global fleet"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-ink/80 tabular-nums">
                      <span>Slots {w.activeSlots}/{w.slots}</span>
                      <span>Speed {speedFactor}×</span>
                      <span>{w.arch} · {formatIsolationLabel(w.isolationMode)}</span>
                      <span>{w.warmProblemCount} cached problem{w.warmProblemCount === 1 ? "" : "s"}</span>
                      <span>Seen {formatHeartbeatAge(w.lastSeenAtIso, serverNowMs)}</span>
                      {w.consecutiveFailures > 0 && (
                        <span className="text-rose-800 dark:text-rose-300 font-bold">
                          {w.consecutiveFailures} failure{w.consecutiveFailures === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                  </div>

                  {canControl ? (
                    <div
                      role="group"
                      aria-label={`Actions for ${w.name}`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {w.status === "online" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAction(w.id, "drain")}
                          aria-label={`Drain ${w.name}`}
                          className="min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
                        >
                          {busyKey === `${w.id}:drain` ? "Draining…" : "Drain"}
                        </button>
                      )}
                      {(w.status === "draining" || w.status === "quarantined") && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAction(w.id, "online")}
                          aria-label={`Resume ${w.name}`}
                          className="min-h-8 border border-emerald-600/60 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
                        >
                          {busyKey === `${w.id}:online` ? "Resuming…" : "Resume"}
                        </button>
                      )}
                      {w.status !== "quarantined" && w.status !== "revoked" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAction(w.id, "quarantine")}
                          aria-label={`Quarantine ${w.name}`}
                          className="min-h-8 border border-amber-600/60 bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-900 dark:text-amber-200 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
                        >
                          {busyKey === `${w.id}:quarantine` ? "Quarantining…" : "Quarantine"}
                        </button>
                      )}
                      {w.status !== "revoked" && !isConfirmingRevoke && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmRevokeId(w.id)}
                          aria-label={`Revoke ${w.name}`}
                          className="min-h-8 border border-rose-600/60 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-rose-800 dark:text-rose-300 hover:border-rose-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="border border-control/70 bg-panel px-2.5 py-1 font-mono text-[11px] text-ink/75">
                      Global fleet · read-only
                    </span>
                  )}
                </div>

                {isConfirmingRevoke && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/10 px-3 py-2"
                  >
                    <p className="font-term text-xs text-signal">
                      Permanently revoke <span className="font-bold">{w.name}</span>? Its token will stop working immediately and the machine will need a fresh join token to reconnect.
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleAction(w.id, "revoke")}
                        className="min-h-8 border-2 border-signal bg-signal px-2.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50"
                      >
                        {busyKey === `${w.id}:revoke` ? "Revoking…" : "Confirm Revoke"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRevokeId(null)}
                        className="min-h-8 border border-control/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* CAS Storage Pre-Warm & Safe Garbage Collection */}
      <div className="border-t border-control/60 pt-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-pixel text-xs text-title">CAS PRE-WARM &amp; STORAGE</h3>
              {prewarmStatus ? (
                <span
                  className={`border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                    prewarmStatus.totalProblems > 0 &&
                    prewarmStatus.onlineWorkers > 0 &&
                    prewarmStatus.warmWorkers >= prewarmStatus.onlineWorkers
                      ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                      : "border-control bg-surface text-ink"
                  }`}
                >
                  {prewarmStatus.warmWorkers}/{prewarmStatus.onlineWorkers} WORKERS WARM ·{" "}
                  {prewarmStatus.totalProblems} PROBLEM{prewarmStatus.totalProblems === 1 ? "" : "S"}
                </span>
              ) : null}
            </div>
            <p className="font-term text-sm text-ink/80">
              Prefetch missing testcases to every connected contest worker before minute 0:00.
              {prewarmStatus?.triggeredAtIso
                ? ` Last signal: ${formatHeartbeatAge(prewarmStatus.triggeredAtIso, serverNowMs)}.`
                : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handlePrewarm}
              className="min-h-8 border-2 border-acm-dark bg-acm-dark px-3 py-1.5 font-mono text-xs font-bold text-white dark:text-console hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed transition-opacity"
            >
              {busyKey === "prewarm" ? "Signaling…" : "Pre-Warm Workers"}
            </button>

            {canManageGlobal && (
              <div className="flex flex-wrap items-center gap-2 border-l border-control pl-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/80">
                  Global CAS
                </span>
                <label className="flex items-center">
                  <span className="sr-only">Global CAS GC grace period</span>
                  <select
                    value={gcGraceDays}
                    disabled={busy}
                    onChange={(e) => {
                      setGcGraceDays(Number(e.target.value));
                      setConfirmGcSweep(false);
                      setGcReport(null);
                    }}
                    className="min-h-8 border-2 border-control bg-surface px-2 py-1 font-mono text-xs text-ink focus:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value={7}>7d grace</option>
                    <option value={14}>14d grace</option>
                    <option value={30}>30d grace</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCasGc(true)}
                  className="min-h-8 border-2 border-control bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink hover:border-acm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {busyKey === "gc-scan" ? "Scanning…" : "Scan CAS GC"}
                </button>
              </div>
            )}
          </div>
        </div>

        {canManageGlobal && gcReport && (() => {
          const reportGraceDays = Math.max(1, Math.round(gcReport.gracePeriodMs / 86_400_000));
          const hasReclaimable = gcReport.eligibleObjects > 0 || gcReport.cleanedTmpFiles > 0;
          const objectCount = gcReport.dryRun ? gcReport.eligibleObjects : gcReport.deletedObjects;
          const sweepButtonLabel =
            gcReport.eligibleObjects > 0
              ? "Sweep Unreferenced Blobs…"
              : "Clean Stale Temp Files…";

          return (
            <div
              role="region"
              aria-label="Global CAS garbage collection report"
              className="border border-control bg-surface p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-ink tabular-nums">
                  <span className="border border-control bg-panel px-1.5 py-0.5 text-[10px] font-bold uppercase text-ink">
                    Global CAS · {reportGraceDays}d grace
                  </span>
                  <span>
                    <strong className="text-title">{gcReport.scannedObjects}</strong> scanned
                  </span>
                  <span>
                    <strong className="text-title">{gcReport.referencedObjects}</strong> live refs
                  </span>
                  <span>
                    <strong className="text-title">{objectCount}</strong>{" "}
                    {gcReport.dryRun ? "reclaimable" : "swept"} ({formatBytesMb(gcReport.reclaimedBytes)})
                  </span>
                  <span>
                    <strong className="text-title">{gcReport.skippedRecentObjects}</strong> recent protected
                  </span>
                  {gcReport.cleanedTmpFiles > 0 && (
                    <span>
                      <strong className="text-title">{gcReport.cleanedTmpFiles}</strong>{" "}
                      {gcReport.dryRun ? "stale tmp" : "stale tmp cleaned"}
                    </span>
                  )}
                </div>

                {gcReport.dryRun && !hasReclaimable && (
                  <span className="border border-emerald-600/60 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                    STORAGE CLEAN
                  </span>
                )}

                {gcReport.dryRun && hasReclaimable && !confirmGcSweep && (
                  <button
                    ref={sweepTriggerRef}
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmGcSweep(true)}
                    className="min-h-8 border-2 border-rose-600/70 bg-panel px-2.5 py-1 font-mono text-xs font-bold text-rose-800 dark:text-rose-300 hover:border-rose-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {sweepButtonLabel}
                  </button>
                )}
              </div>

              {confirmGcSweep && gcReport.dryRun && hasReclaimable && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/10 px-3 py-2"
                >
                  <p className="font-mono text-xs text-signal">
                    {gcReport.eligibleObjects > 0 ? (
                      <>
                        Permanently delete <strong className="font-bold">{gcReport.eligibleObjects}</strong>{" "}
                        unreferenced blob(s) ({formatBytesMb(gcReport.reclaimedBytes)}) older than {reportGraceDays}{" "}
                        day(s)
                        {gcReport.cleanedTmpFiles > 0
                          ? ` and ${gcReport.cleanedTmpFiles} stale temp file(s)`
                          : ""}{" "}
                        from the global CAS store? Live contests, revisions, previews, and submissions remain untouched.
                      </>
                    ) : (
                      <>
                        Permanently delete <strong className="font-bold">{gcReport.cleanedTmpFiles}</strong> orphaned
                        temp staging file(s) older than 1 hour from the global CAS store?
                      </>
                    )}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleCasGc(false)}
                      className="min-h-8 border-2 border-signal bg-signal px-2.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {busyKey === "gc-sweep" ? "Sweeping…" : "Confirm Sweep"}
                    </button>
                    <button
                      ref={gcCancelBtnRef}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        restoreSweepFocusRef.current = true;
                        setConfirmGcSweep(false);
                      }}
                      className="min-h-8 border-2 border-control bg-panel px-2.5 py-1 font-mono text-xs font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </section>
  );
}
