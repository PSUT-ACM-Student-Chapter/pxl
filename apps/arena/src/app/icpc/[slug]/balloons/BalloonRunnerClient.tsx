"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { PushToggle } from "@/components/PushToggle";
import { RunnerInviteQrCard } from "@/components/RunnerInviteQrCard";
import type { EnrichedBalloon } from "@/lib/icpc-balloons";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import {
  enqueueRunnerAction,
  generateClientDedupKey,
  readRunnerQueue,
  removeRunnerAction,
  withCrossTabLock,
} from "@/lib/icpc-offline-client";
import { formatDeskLabel } from "@/lib/icpc-ops-alerts";
import {
  computeWaitUrgency,
  getRunnerQrCapabilities,
  partitionDeskBalloons,
  selectBatchClaimIds,
  type IcpcRunnerInviteConfig,
} from "@/lib/icpc-runner-utils";
import {
  getActiveBlueprintSeats,
  normalizeSeatKey,
  type LabBlueprint,
} from "@/lib/icpc-seat-map";
import {
  adminCreateManualBalloonAction,
  adminUpdateBalloonAction,
  claimAndDeliverBalloonAction,
  claimBalloonAction,
  claimBalloonsBatchAction,
  deliverBalloonAction,
  releaseBalloonAction,
  requestReplacementBalloonAction,
  syncBalloonsAction,
} from "./actions";

const BALLOON_SOUND_KEY = "pxl-arena:icpc-balloon-sound";

function MiniLabLocationPreview({
  lab,
  targetSeatLabel,
  balloonColor,
}: {
  lab: LabBlueprint;
  targetSeatLabel: string;
  balloonColor: string;
}) {
  const activeSeats = getActiveBlueprintSeats(lab);
  const normTarget = normalizeSeatKey(targetSeatLabel);
  const targetSeat = activeSeats.find(
    (s) => s.kind === "seat" && normalizeSeatKey(s.label) === normTarget,
  );
  if (!targetSeat) return null;

  if (lab.mode === "floorplan") {
    return (
      <div className="relative h-44 w-full overflow-hidden border border-line/50 bg-surface">
        {lab.floorPlanDataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={lab.floorPlanDataUrl}
            alt={`${lab.name} floor plan`}
            className="h-full w-full object-contain opacity-80"
          />
        )}
        {activeSeats.map((s) => {
          const isTarget = s.id === targetSeat.id;
          if (s.kind === "landmark") {
            return (
              <span
                key={s.id}
                style={{ left: `${s.xPct}%`, top: `${s.yPct}%` }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 border border-line/50 bg-panel/90 px-1 py-0.5 font-mono text-[9px] font-bold uppercase"
              >
                📍 {s.label}
              </span>
            );
          }
          if (s.kind !== "seat") return null;
          return (
            <span
              key={s.id}
              style={{
                left: `${s.xPct}%`,
                top: `${s.yPct}%`,
                ...(isTarget ? { backgroundColor: balloonColor } : {}),
              }}
              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border font-mono text-[9px] font-bold ${
                isTarget
                  ? "z-10 border-line px-1.5 py-0.5 text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] shadow ring-2 ring-line animate-pulse motion-reduce:animate-none"
                  : "h-2.5 w-2.5 border-line/40 bg-panel/80"
              }`}
            >
              {isTarget ? s.label : ""}
            </span>
          );
        })}
      </div>
    );
  }

  const byRowCol = new Map(activeSeats.map((s) => [`${s.row}:${s.col}`, s]));
  return (
    <div className="overflow-x-auto border border-line/50 bg-surface p-2">
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${lab.cols}, minmax(22px, 1fr))` }}
      >
        {Array.from({ length: lab.rows * lab.cols }, (_, idx) => {
          const r = Math.floor(idx / lab.cols);
          const c = idx % lab.cols;
          const item = byRowCol.get(`${r}:${c}`);
          if (!item) {
            return <div key={`${r}:${c}`} className="h-6 rounded-sm bg-transparent" />;
          }
          if (item.kind === "separator") {
            return (
              <div
                key={item.id}
                className="flex h-6 items-center justify-center"
                title={item.label}
              >
                <div className="h-4 w-1 rounded bg-sky-500/50" />
              </div>
            );
          }
          if (item.kind === "landmark") {
            return (
              <div
                key={item.id}
                title={item.label}
                className="flex h-6 items-center justify-center truncate border border-dashed border-line/50 bg-panel px-0.5 font-mono text-[8px] font-bold uppercase text-ink/75"
              >
                {item.label}
              </div>
            );
          }
          if (item.kind === "desk") {
            return (
              <div
                key={item.id}
                title={item.label}
                className="h-6 border border-amber-700/40 bg-amber-500/15"
              />
            );
          }
          const isTarget = item.id === targetSeat.id;
          return (
            <div
              key={item.id}
              title={item.label}
              style={isTarget ? { backgroundColor: balloonColor } : undefined}
              className={`flex h-6 items-center justify-center truncate border px-0.5 font-mono text-[8px] font-bold ${
                isTarget
                  ? "border-line text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] ring-2 ring-line animate-pulse motion-reduce:animate-none"
                  : item.blocked
                    ? "border-dashed border-line/30 bg-ink/5 text-ink/30"
                    : "border-line/35 bg-panel text-ink/60"
              }`}
            >
              {isTarget ? item.label : lab.cols <= 10 ? item.label : ""}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function BalloonRunnerClient({
  contest,
  baseUrl,
  currentUserId,
  canManage,
  canManageQr = canManage,
  canRun = true,
  canAdminStudio,
  pushPublicKey,
  initialBalloons,
  initialHeldForFreeze = false,
  initialServerNowMs,
  initialPendingPrintCount = 0,
  initialPendingPrintsByLab = {},
  initialLab = null,
  initialDeskTeam = null,
  initialRunnerInvite = null,
  initialRunnerShareRef = null,
  teams,
  problems,
  labBlueprints = [],
  allLabs = [],
}: {
  contest: { slug: string; title: string };
  baseUrl: string;
  currentUserId: string;
  canManage: boolean;
  canManageQr?: boolean;
  canRun?: boolean;
  canAdminStudio: boolean;
  pushPublicKey: string | null;
  initialBalloons: EnrichedBalloon[];
  initialHeldForFreeze?: boolean;
  initialServerNowMs: number;
  initialPendingPrintCount?: number;
  initialPendingPrintsByLab?: Record<string, number>;
  initialLab?: string | null;
  initialDeskTeam?: { id: string; name: string; lab: string | null; seat: string | null } | null;
  initialRunnerInvite?: IcpcRunnerInviteConfig | null;
  initialRunnerShareRef?: string | null;
  teams: Array<{ id: string; name: string; lab: string | null; seat: string | null }>;
  problems: Array<{ id: string; letter: string; title: string; balloonLabel: string }>;
  labBlueprints?: LabBlueprint[];
  allLabs?: string[];
}) {
  const [balloons, setBalloons] = useState<EnrichedBalloon[]>(initialBalloons);
  const [heldForFreeze, setHeldForFreeze] = useState(initialHeldForFreeze);
  const [serverNowMs, setServerNowMs] = useState<number>(initialServerNowMs);
  const serverNowMsRef = useRef<number>(initialServerNowMs);
  const [pendingPrintCount, setPendingPrintCount] = useState<number>(initialPendingPrintCount);
  const [pendingPrintsByLab, setPendingPrintsByLab] = useState<Record<string, number>>(
    initialPendingPrintsByLab,
  );
  const [liveStatus, setLiveStatus] = useState<"live" | "syncing" | "error">("live");
  const [tab, setTab] = useState<"queue" | "mine" | "done">("queue");
  const [claimedMineOnly, setClaimedMineOnly] = useState(false);
  const [selectedLab, setSelectedLab] = useState<string>(initialLab || "ALL");
  const [activeDeskTeam, setActiveDeskTeam] = useState(initialDeskTeam);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmReplaceId, setConfirmReplaceId] = useState<string | null>(null);
  const [confirmDeliverId, setConfirmDeliverId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedMapId, setExpandedMapId] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [showRunnerQr, setShowRunnerQr] = useState(false);
  const showRunnerQrRef = useRef(false);
  const [runnerInvite, setRunnerInvite] = useState<IcpcRunnerInviteConfig | null>(initialRunnerInvite);
  const [runnerShareRef, setRunnerShareRef] = useState<string | null>(initialRunnerShareRef);
  const [showPushSettings, setShowPushSettings] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [wakeLockSupported, setWakeLockSupported] = useState(false);
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);
  const wakeLockSentinelRef = useRef<{ release: () => Promise<void> } | null>(null);
  const soundEnabledRef = useRef(true);
  const pollSeqRef = useRef(0);
  const seenUnclaimedIdsRef = useRef<Set<string>>(
    new Set(initialBalloons.filter((b) => b.status === "unclaimed").map((b) => b.id)),
  );
  const visualFlashCleanupRef = useRef<(() => void) | null>(null);
  const baseTitleRef = useRef<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const qrCaps = useMemo(
    () => getRunnerQrCapabilities(runnerInvite, { canManage: canManageQr, canRun }, serverNowMs),
    [runnerInvite, canManageQr, canRun, serverNowMs],
  );

  useEffect(() => {
    showRunnerQrRef.current = showRunnerQr;
  }, [showRunnerQr]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
        setWakeLockSupported(true);
      }
      try {
        const pref = localStorage.getItem(BALLOON_SOUND_KEY) !== "0";
        soundEnabledRef.current = pref;
        setSoundEnabled(pref);
      } catch {
        // ignore
      }
    }, 0);
    return () => {
      clearTimeout(t);
      visualFlashCleanupRef.current?.();
      visualFlashCleanupRef.current = null;
    };
  }, []);

  // Manage Screen Wake Lock so balloon runners' phones stay awake during rush hour
  useEffect(() => {
    if (!wakeLockEnabled) {
      void wakeLockSentinelRef.current?.release().catch(() => {});
      wakeLockSentinelRef.current = null;
      return;
    }

    let cancelled = false;
    const acquire = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        if (!nav.wakeLock) return;
        const sentinel = await nav.wakeLock.request("screen");
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        wakeLockSentinelRef.current = sentinel;
      } catch {
        if (!cancelled) setWakeLockEnabled(false);
      }
    };

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void wakeLockSentinelRef.current?.release().catch(() => {});
      wakeLockSentinelRef.current = null;
    };
  }, [wakeLockEnabled]);

  const fetchLive = useCallback(async () => {
    const seq = ++pollSeqRef.current;
    setLiveStatus("syncing");
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/balloons/live`, {
        cache: "no-store",
      });
      if (seq !== pollSeqRef.current) return;
      if (!res.ok) {
        setLiveStatus("error");
        return;
      }
      const d = (await res.json()) as {
        ok?: boolean;
        serverNowMs?: number;
        balloons?: EnrichedBalloon[];
        heldForFreeze?: boolean;
        pendingPrintCount?: number;
        pendingPrintsByLab?: Record<string, number>;
        runnerInvite?: IcpcRunnerInviteConfig | null;
        runnerShareRef?: string | null;
      };
      if (seq !== pollSeqRef.current || !d?.ok) return;

      const next = Array.isArray(d.balloons) ? d.balloons : [];
      const nextNowMs = typeof d.serverNowMs === "number" ? d.serverNowMs : serverNowMsRef.current;
      if (typeof d.serverNowMs === "number") {
        serverNowMsRef.current = d.serverNowMs;
        setServerNowMs(d.serverNowMs);
      }
      if (typeof d.pendingPrintCount === "number") setPendingPrintCount(d.pendingPrintCount);
      if (d.pendingPrintsByLab && typeof d.pendingPrintsByLab === "object") {
        setPendingPrintsByLab(d.pendingPrintsByLab);
      }
      if ("runnerInvite" in d) {
        const nextInvite = d.runnerInvite ?? null;
        setRunnerInvite(nextInvite);
        const nextCaps = getRunnerQrCapabilities(
          nextInvite,
          { canManage: canManageQr, canRun },
          nextNowMs,
        );
        if (showRunnerQrRef.current && !nextCaps.canViewCard) {
          setShowRunnerQr(false);
          setFlash({
            ok: false,
            text: "Runner QR sharing was turned off or expired by an organizer.",
          });
        }
      }
      if ("runnerShareRef" in d) {
        setRunnerShareRef(d.runnerShareRef ?? null);
      }
      setHeldForFreeze(Boolean(d.heldForFreeze));
      const nextUnclaimed = next.filter((b) => b.status === "unclaimed");

      const newlyUnclaimed = nextUnclaimed.filter((b) => !seenUnclaimedIdsRef.current.has(b.id));
      seenUnclaimedIdsRef.current = new Set(nextUnclaimed.map((b) => b.id));
      if (newlyUnclaimed.length > 0) {
        visualFlashCleanupRef.current?.();
        visualFlashCleanupRef.current = triggerHubVisualFlash("ac", newlyUnclaimed[0].balloonColor);
        if (soundEnabledRef.current) playHubChime("ac");
        try {
          if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate([180, 80, 180]);
          }
        } catch {
          // ignore vibration errors
        }
        const first = newlyUnclaimed[0];
        sendStaffOsNotification(
          newlyUnclaimed.length === 1
            ? `🎈 Balloon Ready: ${first.teamName}`
            : `🎈 ${newlyUnclaimed.length} New Balloons Waiting`,
          `${first.lab ?? "Unassigned"} · ${first.seat ?? "No Seat"} · ×${first.balloonCount} ${first.balloonLabel}`,
          `icpc-balloons-${contest.slug}`,
        );
      }

      setBalloons(next);
      setLiveStatus("live");
    } catch {
      if (seq === pollSeqRef.current) setLiveStatus("error");
    }
  }, [contest.slug, canManageQr, canRun]);

  // Continuous live JSON polling (4s active, 12s hidden) — never loses form input!
  useEffect(() => {
    const seqRef = pollSeqRef;
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        await fetchLive();
        if (cancelled || gen !== loopGen) return;
        const base = document.hidden ? 12_000 : 4_000;
        schedule(Math.round(base * (0.85 + Math.random() * 0.3)), gen);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(Math.round(Math.random() * 350), ++loopGen);
      }
    };

    schedule(3_500 + Math.round(Math.random() * 1_000), ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      loopGen++;
      seqRef.current++;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [fetchLive]);

  const labs = useMemo(
    () =>
      Array.from(
        new Set([
          ...allLabs,
          ...balloons.map((b) => b.lab).filter((x): x is string => Boolean(x)),
        ]),
      ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [allLabs, balloons],
  );

  const blueprintByNormName = useMemo(() => {
    const map = new Map<string, LabBlueprint>();
    for (const bp of labBlueprints) {
      map.set(normalizeSeatKey(bp.name), bp);
    }
    return map;
  }, [labBlueprints]);

  const effectiveLab = selectedLab === "ALL" || labs.includes(selectedLab) ? selectedLab : "ALL";

  const labFiltered = useMemo(
    () => (effectiveLab === "ALL" ? balloons : balloons.filter((b) => b.lab === effectiveLab)),
    [balloons, effectiveLab],
  );

  const queueItems = useMemo(() => labFiltered.filter((b) => b.status === "unclaimed"), [labFiltered]);
  const claimedItems = useMemo(
    () =>
      labFiltered
        .filter((b) => b.status === "claimed")
        .sort((a, b) => {
          const labCmp = (a.lab ?? "").localeCompare(b.lab ?? "", undefined, { numeric: true });
          if (labCmp !== 0) return labCmp;
          return (a.seat ?? "").localeCompare(b.seat ?? "", undefined, { numeric: true });
        }),
    [labFiltered],
  );
  const doneItems = useMemo(() => labFiltered.filter((b) => b.status === "delivered"), [labFiltered]);

  const visiblePrintBadgeCount =
    effectiveLab === "ALL" ? pendingPrintCount : (pendingPrintsByLab[effectiveLab] ?? 0);

  // Selected IDs pruned to currently visible unclaimed items
  const validSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return [] as string[];
    const unclaimedSet = new Set(queueItems.map((b) => b.id));
    return Array.from(selectedIds).filter((id) => unclaimedSet.has(id));
  }, [selectedIds, queueItems]);

  const deskPartition = useMemo(() => {
    if (!activeDeskTeam) return null;
    return partitionDeskBalloons(balloons, activeDeskTeam.id, currentUserId, canManage);
  }, [activeDeskTeam, balloons, currentUserId, canManage]);

  const grabSummary = useMemo(() => {
    const mine = claimedItems.filter((b) => b.claimedBy === currentUserId);
    const source = claimedMineOnly ? mine : mine.length > 0 ? mine : claimedItems;
    const byKey = new Map<string, { label: string; letter: string | null; color: string; count: number }>();
    for (const b of source) {
      const key = `${b.problemLetter ?? "★"}:${b.balloonColor}:${b.balloonLabel}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.count += b.balloonCount;
      } else {
        byKey.set(key, {
          label: b.balloonLabel,
          letter: b.problemLetter,
          color: b.balloonColor,
          count: b.balloonCount,
        });
      }
    }
    return {
      isMineOnly: claimedMineOnly || mine.length > 0,
      items: Array.from(byKey.values()),
    };
  }, [claimedItems, currentUserId, claimedMineOnly]);

  // Persistent tab title alert while unclaimed balloons exist
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (baseTitleRef.current === null) baseTitleRef.current = document.title;
    const base = baseTitleRef.current;
    if (queueItems.length === 0) {
      document.title = base;
      return;
    }
    let toggle = false;
    const alertTitle = `🎈 (${queueItems.length}) WAITING · Balloon Queue`;
    document.title = alertTitle;
    const id = setInterval(() => {
      toggle = !toggle;
      document.title = toggle ? base : alertTitle;
    }, 1_500);
    return () => {
      clearInterval(id);
      document.title = base;
    };
  }, [queueItems.length]);

  const myClaimedCount = useMemo(
    () => claimedItems.filter((b) => b.claimedBy === currentUserId).length,
    [claimedItems, currentUserId],
  );
  const visibleClaimedItems = useMemo(
    () => (claimedMineOnly ? claimedItems.filter((b) => b.claimedBy === currentUserId) : claimedItems),
    [claimedItems, claimedMineOnly, currentUserId],
  );

  useEffect(() => {
    if (!confirmDeliverId && !confirmReplaceId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmDeliverId(null);
        setConfirmReplaceId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDeliverId, confirmReplaceId]);

  const visible = tab === "queue" ? queueItems : tab === "mine" ? visibleClaimedItems : doneItems;

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Done.") : (res.error ?? "Failed.") });
  }

  useEffect(() => {
    const scopeKey = `balloons:${contest.slug}`;
    let cancelled = false;
    const flush = async () => {
      if (cancelled || readRunnerQueue(scopeKey).length === 0) return;
      await withCrossTabLock(`runner:${scopeKey}`, 15_000, async () => {
        const queued = readRunnerQueue(scopeKey);
        if (queued.length === 0 || cancelled) return;
        let synced = 0;
        let failed = 0;
        for (const act of queued) {
          if (cancelled) break;
          if (act.kind !== "balloon_claim" && act.kind !== "balloon_deliver") {
            removeRunnerAction(scopeKey, act.id);
            continue;
          }
          try {
            const res =
              act.kind === "balloon_claim"
                ? await claimBalloonAction(contest.slug, act.targetId)
                : await deliverBalloonAction(contest.slug, act.targetId);
            removeRunnerAction(scopeKey, act.id);
            if (res.ok) synced += 1;
            else failed += 1;
          } catch {
            break;
          }
        }
        if (cancelled) return;
        if (synced > 0) {
          setFlash({
            ok: true,
            text: `Reconnected! Synced ${synced} queued balloon update${synced === 1 ? "" : "s"}${failed > 0 ? ` (${failed} already handled)` : ""}.`,
          });
          await fetchLive();
        } else if (failed > 0) {
          setFlash({
            ok: false,
            text: `${failed} queued offline balloon update${failed === 1 ? "" : "s"} could not be applied (already handled or changed).`,
          });
          await fetchLive();
        }
      });
    };
    void flush();
    const onOnline = () => {
      void flush();
    };
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => {
      if (typeof navigator === "undefined" || navigator.onLine) void flush();
    }, 15_000);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [contest.slug, fetchLive]);

  function runBalloonAction(
    fn: () => Promise<{ ok: boolean; message?: string; error?: string }>,
    onOk?: () => void,
    offlineMeta?: { kind: "balloon_claim" | "balloon_deliver"; targetId: string },
  ) {
    start(async () => {
      try {
        const res = await fn();
        notify(res);
        if (res.ok) onOk?.();
        await fetchLive();
      } catch (err) {
        if (offlineMeta) {
          const saved = enqueueRunnerAction(`balloons:${contest.slug}`, {
            id: generateClientDedupKey(),
            kind: offlineMeta.kind,
            targetId: offlineMeta.targetId,
            queuedAtMs: Date.now(),
          });
          if (saved.ok) {
            if (offlineMeta.kind === "balloon_deliver") onOk?.();
            notify({
              ok: true,
              message: "Offline — action saved locally and will sync automatically when Wi-Fi returns.",
            });
            return;
          }
        }
        notify({ ok: false, error: err instanceof Error ? err.message : "Network error — please retry." });
      }
    });
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 10) next.add(id);
      return next;
    });
  }

  function dismissDeskBanner() {
    setActiveDeskTeam(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("desk");
      window.history.replaceState({}, "", url.toString());
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-10">
      {/* Calm, Mobile-First Runner Header */}
      <header className="space-y-2.5 border-b-2 border-line/30 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/65">BALLOON RUNNER</p>
              <span
                className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  liveStatus === "error"
                    ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
                    : "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                }`}
              >
                {liveStatus === "error" ? "● RETRYING" : "● LIVE"}
              </span>
            </div>
            <h1 className="font-pixel text-base text-title truncate">{contest.title}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                soundEnabledRef.current = next;
                setSoundEnabled(next);
                if (next) playHubChime("test");
                try {
                  localStorage.setItem(BALLOON_SOUND_KEY, next ? "1" : "0");
                } catch {
                  // ignore
                }
              }}
              aria-label={soundEnabled ? "Mute chime" : "Enable chime"}
              aria-pressed={soundEnabled}
              title={soundEnabled ? "Mute chime" : "Enable chime"}
              className="inline-flex min-h-11 min-w-11 items-center justify-center border-2 border-line/50 bg-panel px-2.5 py-2 font-mono text-xs font-bold text-ink hover:border-line"
            >
              {soundEnabled ? "🔊" : "🔇"}
            </button>
            {wakeLockSupported && (
              <button
                type="button"
                onClick={() => setWakeLockEnabled((v) => !v)}
                aria-pressed={wakeLockEnabled}
                title={wakeLockEnabled ? "Screen Wake Lock ON — phone stays awake" : "Keep screen awake while running balloons"}
                className={`inline-flex min-h-11 items-center justify-center border-2 px-2.5 py-2 font-mono text-xs font-bold ${
                  wakeLockEnabled
                    ? "border-line bg-acm text-white"
                    : "border-line/50 bg-panel text-ink hover:border-line"
                }`}
              >
                {wakeLockEnabled ? "☀️ Awake" : "🌙 Awake"}
              </button>
            )}
            {pushPublicKey && (
              <button
                type="button"
                onClick={() => setShowPushSettings((v) => !v)}
                className={`inline-flex min-h-11 min-w-11 items-center justify-center border-2 px-2.5 py-2 font-mono text-xs font-bold ${
                  showPushSettings
                    ? "border-line bg-acm text-white"
                    : "border-line/50 bg-panel text-ink hover:border-line"
                }`}
                aria-label="Push notifications"
                aria-expanded={showPushSettings}
                title="Push notifications"
              >
                🔔
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => runBalloonAction(() => syncBalloonsAction(contest.slug))}
              className="inline-flex min-h-11 items-center justify-center border-2 border-line/50 bg-panel px-3 py-2 font-mono text-xs font-bold text-ink hover:border-line disabled:opacity-50"
            >
              ⟳ Sync
            </button>
            {qrCaps.canViewCard && (
              <button
                type="button"
                onClick={() => setShowRunnerQr((v) => !v)}
                aria-expanded={showRunnerQr}
                className={`inline-flex min-h-11 items-center justify-center border-2 px-3 py-2 font-mono text-xs font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                  showRunnerQr
                    ? "border-control bg-acm text-white"
                    : "border-control/70 bg-panel text-ink hover:border-control"
                }`}
              >
                {qrCaps.isReadOnlyShare ? "📱 Share QR" : "📱 Runner QR"}
              </button>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => setShowManualForm((v) => !v)}
                className="inline-flex min-h-11 items-center justify-center border-2 border-line bg-acm px-3 py-2 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
              >
                + Manual
              </button>
            )}
          </div>
        </div>

        {/* Subtle Ops Cross-Nav Strip with live Print Queue badge */}
        <nav aria-label="Contest operations" className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink/70">
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}/seat-map`} className="hover:text-ink hover:underline">
            Seat Map
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            href={`/icpc/${encodeURIComponent(contest.slug)}/print-queue`}
            className="inline-flex items-center gap-1.5 hover:text-ink hover:underline"
          >
            <span>Print Queue</span>
            {visiblePrintBadgeCount > 0 && (
              <span className="border border-amber-500/80 bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] font-black leading-none text-slate-950 animate-pulse motion-reduce:animate-none">
                {visiblePrintBadgeCount}
              </span>
            )}
          </Link>
          {canAdminStudio && (
            <>
              <span aria-hidden="true">·</span>
              <Link href={`/icpc/${encodeURIComponent(contest.slug)}/admin`} className="hover:text-ink hover:underline">
                Admin Studio
              </Link>
            </>
          )}
        </nav>
      </header>

      {/* Push Notifications Banner (uses exact PushToggle from Notification Settings: hidden if already ON, dismissible after turning ON) */}
      {showPushSettings && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}
      {!showPushSettings && pushPublicKey && (
        <PushToggle
          publicKey={pushPublicKey}
          variant="banner"
          bannerTitle="📱 Enable Balloon & Print Push Notifications"
          bannerDescription="Get instant phone alerts when a team solves a problem or sends a print job — even with your screen locked."
        />
      )}

      {/* Volunteer Runner QR Drawer (Managers + authorized Runners) */}
      {qrCaps.canViewCard && showRunnerQr && (
        <RunnerInviteQrCard
          contestSlug={contest.slug}
          contestTitle={contest.title}
          baseUrl={baseUrl}
          labs={labs}
          invite={runnerInvite}
          shareRefToken={runnerShareRef}
          onInviteChange={(next, nextNowMs, nextRef) => {
            pollSeqRef.current += 1;
            setRunnerInvite(next);
            if (typeof nextNowMs === "number") {
              serverNowMsRef.current = nextNowMs;
              setServerNowMs(nextNowMs);
            }
            if (nextRef !== undefined) setRunnerShareRef(nextRef);
          }}
          canManage={canManageQr}
          canRun={canRun}
          serverNowMs={serverNowMs}
          isFrozen={heldForFreeze}
          compact
        />
      )}

      {/* Scanned Desk Sheet QR Banner (?desk=<teamId>) */}
      {activeDeskTeam && deskPartition && (
        <section
          aria-label="Scanned desk delivery confirmation"
          className="border-2 border-acm bg-panel p-4 shadow-pixel space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line/25 pb-2.5">
            <div>
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-acm-dark">
                📷 DESK QR SCANNED
              </p>
              <h2 className="font-mono text-lg font-black text-title">
                {formatDeskLabel(activeDeskTeam.lab, activeDeskTeam.seat) ?? "Unassigned Desk"} · {activeDeskTeam.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={dismissDeskBanner}
              className="min-h-11 border border-line/50 bg-surface px-3 py-2 font-mono text-xs font-bold text-ink hover:border-line"
            >
              DISMISS ✕
            </button>
          </div>

          {deskPartition.readyToDeliver.length === 0 && deskPartition.unclaimed.length === 0 ? (
            <div className="space-y-1 font-term text-base text-ink/85">
              {deskPartition.claimedByOther.length > 0 ? (
                <p>
                  {deskPartition.claimedByOther.length} balloon(s) for this desk are currently claimed by another runner.
                </p>
              ) : (
                <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                  ✓ No pending balloons for this desk ({deskPartition.deliveredCount} delivered).
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {deskPartition.readyToDeliver.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-2 border-emerald-600/60 bg-emerald-500/10 px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-line font-pixel text-xs text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
                      style={{ backgroundColor: b.balloonColor }}
                    >
                      {b.problemLetter ?? "★"}
                    </span>
                    <div>
                      <p className="font-mono text-xs font-bold text-title">
                        ×{b.balloonCount} {b.balloonLabel} {b.problemLetter ? `(Problem ${b.problemLetter})` : ""}
                      </p>
                      <p className="font-mono text-[11px] text-ink/70">Claimed — ready to hand to team</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      runBalloonAction(
                        () => deliverBalloonAction(contest.slug, b.id),
                        undefined,
                        { kind: "balloon_deliver", targetId: b.id },
                      )
                    }
                    className="inline-flex min-h-11 items-center border-2 border-line bg-acm px-3.5 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
                  >
                    ✓ CONFIRM DELIVERY
                  </button>
                </div>
              ))}

              {deskPartition.unclaimed.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/70 bg-amber-500/10 px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-line font-pixel text-xs text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
                      style={{ backgroundColor: b.balloonColor }}
                    >
                      {b.problemLetter ?? "★"}
                    </span>
                    <div>
                      <p className="font-mono text-xs font-bold text-title">
                        ×{b.balloonCount} {b.balloonLabel} {b.problemLetter ? `(Problem ${b.problemLetter})` : ""}
                      </p>
                      <p className="font-mono text-[11px] text-ink/70">Unclaimed in queue</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => runBalloonAction(() => claimAndDeliverBalloonAction(contest.slug, b.id))}
                    className="inline-flex min-h-11 items-center border-2 border-line bg-acm px-3.5 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
                  >
                    ✓ TAKE &amp; DELIVER
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Blind Hour Hold Banner */}
      {heldForFreeze && (
        <div
          role="status"
          className="border-2 border-sky-500/70 bg-sky-500/15 px-4 py-2.5 font-mono text-xs text-sky-950 dark:text-sky-100"
        >
          <p className="font-bold uppercase">❄ BLIND HOUR ACTIVE — NEW BALLOONS HELD</p>
          <p className="mt-0.5 opacity-90">
            New solves are paused until the scoreboard unfreezes so runners don&apos;t spoil final standings. Deliver any previously queued balloons only.
          </p>
        </div>
      )}

      {/* Persistent Unclaimed Balloons Alert */}
      {queueItems.length > 0 && tab !== "queue" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/80 bg-amber-500/15 px-4 py-2.5 shadow-pixel"
        >
          <span className="font-mono text-xs font-black text-title">
            🎈 {queueItems.length} UNCLAIMED BALLOON{queueItems.length === 1 ? "" : "S"} WAITING IN QUEUE
          </span>
          <button
            type="button"
            onClick={() => setTab("queue")}
            className="inline-flex min-h-11 items-center border-2 border-line bg-acm px-3 py-2 font-mono text-xs font-bold uppercase text-white"
          >
            OPEN QUEUE
          </button>
        </div>
      )}

      {/* Flash toast */}
      {flash && (
        <div
          role={flash.ok ? "status" : "alert"}
          className={`flex items-center justify-between border-2 px-3 py-2 font-term text-base ${
            flash.ok
              ? "border-emerald-600/70 bg-emerald-500/10 text-ink"
              : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="min-h-11 px-3 font-mono text-xs font-bold underline">
            OK
          </button>
        </div>
      )}

      {/* Admin Manual / Special Prize Creator */}
      {canManage && showManualForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            runBalloonAction(
              () => adminCreateManualBalloonAction(contest.slug, fd),
              () => {
                form.reset();
                setShowManualForm(false);
              },
            );
          }}
          className="border-2 border-amber-500/80 bg-amber-500/10 p-4 space-y-3"
        >
          <h2 className="font-pixel text-xs text-title">ISSUE MANUAL BALLOON / SPECIAL PRIZE</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <select name="teamId" required className="border-2 border-line bg-surface px-3 py-2 font-term text-base">
              <option value="">Select Team…</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.lab ? `(${t.lab}${t.seat ? ` / ${t.seat}` : ""})` : ""}
                </option>
              ))}
            </select>
            <select name="problemId" className="border-2 border-line bg-surface px-3 py-2 font-term text-base">
              <option value="">Standalone Prize (no problem)</option>
              {problems.map((p) => (
                <option key={p.id} value={p.id}>
                  Problem {p.letter} · {p.balloonLabel}
                </option>
              ))}
            </select>
            <input
              name="balloonCount"
              type="number"
              min={1}
              max={20}
              defaultValue={1}
              placeholder="Balloon count"
              className="border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
            />
            <input
              name="prizeLabel"
              placeholder="Badge (e.g. Special Prize, Replacement)"
              className="border-2 border-line bg-surface px-3 py-2 font-term text-base"
            />
            <input
              name="extraItems"
              placeholder="Extra items (e.g. Star Foil Balloon, Trophy)"
              className="border-2 border-line bg-surface px-3 py-2 font-term text-base sm:col-span-2"
            />
            <input
              name="runnerNote"
              placeholder="Note for runner (optional)"
              className="border-2 border-line bg-surface px-3 py-2 font-term text-base sm:col-span-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowManualForm(false)} className="btn btn-ghost text-xs">
              CANCEL
            </button>
            <button type="submit" disabled={pending} className="btn btn-primary text-xs">
              ADD TO QUEUE
            </button>
          </div>
        </form>
      )}

      {/* Lab Filter Pills */}
      {labs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 font-term text-sm">
          <button
            type="button"
            onClick={() => {
              setSelectedLab("ALL");
              setConfirmDeliverId(null);
            }}
            className={`min-h-11 border-2 px-3 py-2 font-semibold ${
              effectiveLab === "ALL" ? "border-line bg-acm text-white" : "border-line/40 bg-panel text-ink"
            }`}
          >
            All Labs
          </button>
          {labs.map((lab) => {
            const labWaiting = balloons.filter((b) => b.status === "unclaimed" && b.lab === lab).length;
            return (
              <button
                key={lab}
                type="button"
                onClick={() => {
                  setSelectedLab(lab);
                  setConfirmDeliverId(null);
                }}
                className={`inline-flex min-h-11 items-center gap-1.5 border-2 px-3 py-2 font-semibold ${
                  effectiveLab === lab ? "border-line bg-acm text-white" : "border-line/40 bg-panel text-ink"
                }`}
              >
                <span>{lab}</span>
                {labWaiting > 0 && (
                  <span
                    className={`rounded-sm px-1 font-mono text-[10px] font-bold ${
                      effectiveLab === lab ? "bg-white/25 text-white" : "bg-amber-400 text-slate-950"
                    }`}
                  >
                    {labWaiting}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 3 Big Thumb-Friendly Mobile Tabs */}
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            ["queue", `QUEUE (${queueItems.length})`],
            ["mine", `CLAIMED (${claimedItems.length})`],
            ["done", `DONE (${doneItems.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setConfirmDeliverId(null);
            }}
            className={`min-h-12 border-2 py-3 font-mono text-xs font-bold sm:text-sm ${
              tab === id
                ? "border-line bg-acm text-white shadow-pixel"
                : id === "queue" && queueItems.length > 0
                  ? "border-amber-500 bg-amber-500/20 text-title animate-pulse motion-reduce:animate-none"
                  : "border-line/40 bg-panel text-ink hover:bg-surface"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Batch Claim Bar on Queue Tab */}
      {tab === "queue" && queueItems.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/50 bg-surface px-3 py-2">
          <div className="font-mono text-xs text-ink/80">
            {validSelectedIds.length > 0 ? (
              <strong>{validSelectedIds.length} selected</strong>
            ) : (
              <span>Grab multiple balloons in one trip</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {validSelectedIds.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="min-h-11 border border-line/50 bg-panel px-3 py-2 font-mono text-xs font-bold text-ink hover:border-line"
                >
                  CLEAR
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    runBalloonAction(
                      () => claimBalloonsBatchAction(contest.slug, validSelectedIds),
                      () => {
                        setSelectedIds(new Set());
                        setTab("mine");
                      },
                    )
                  }
                  className="min-h-11 border-2 border-line bg-acm px-3 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-50"
                >
                  TAKE SELECTED ({validSelectedIds.length})
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  const batchIds = selectBatchClaimIds(queueItems, Math.min(3, queueItems.length));
                  runBalloonAction(
                    () => claimBalloonsBatchAction(contest.slug, batchIds),
                    () => setTab("mine"),
                  );
                }}
                className="min-h-11 border-2 border-line bg-acm px-3 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
              >
                TAKE NEXT {Math.min(3, queueItems.length)} {effectiveLab === "ALL" ? "" : `IN ${effectiveLab}`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mine-Only Filter + Runner Grab Summary on Claimed Tab */}
      {tab === "mine" && claimedItems.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/40 bg-panel px-3 py-2 font-mono text-xs">
            <span className="text-ink/75">
              Showing <strong>{visibleClaimedItems.length}</strong> of {claimedItems.length} claimed
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={!claimedMineOnly}
                onClick={() => setClaimedMineOnly(false)}
                className={`min-h-11 border px-3 py-1.5 font-bold ${
                  !claimedMineOnly ? "border-line bg-acm text-white" : "border-line/40 bg-surface text-ink"
                }`}
              >
                All Runners ({claimedItems.length})
              </button>
              <button
                type="button"
                aria-pressed={claimedMineOnly}
                onClick={() => setClaimedMineOnly(true)}
                className={`min-h-11 border px-3 py-1.5 font-bold ${
                  claimedMineOnly ? "border-line bg-acm text-white" : "border-line/40 bg-surface text-ink"
                }`}
              >
                Mine Only ({myClaimedCount})
              </button>
            </div>
          </div>
          {grabSummary.items.length > 0 && (
            <div className="border-2 border-acm/70 bg-acm/10 p-3 space-y-2">
              <p className="font-mono text-[11px] font-bold uppercase text-title">
                🎈 {grabSummary.isMineOnly ? "YOUR GRAB LIST (SORTED BY SEAT)" : "CLAIMED GRAB SUMMARY"}
              </p>
              <div className="flex flex-wrap gap-2">
                {grabSummary.items.map((item) => (
                  <span
                    key={`${item.letter ?? "star"}-${item.color}-${item.label}`}
                    className="inline-flex items-center gap-1.5 border border-line/50 bg-surface px-2.5 py-1 font-mono text-xs font-bold text-ink"
                  >
                    <span
                      className="inline-block h-3 w-3 rounded-full border border-line/60"
                      style={{ backgroundColor: item.color }}
                    />
                    ×{item.count} {item.label}
                    {item.letter ? ` (${item.letter})` : ""}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Balloon Cards */}
      {visible.length === 0 ? (
        <div className="border-2 border-line bg-panel p-8 text-center font-term text-lg text-ink/70">
          {tab === "queue"
            ? "No unclaimed balloons waiting right now."
            : tab === "mine"
              ? claimedMineOnly
                ? "You have not claimed any balloons yet. Switch to All Runners or Queue."
                : "No balloons are currently claimed by any runner."
              : "No delivered balloons yet."}
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((b) => {
            const isMine = b.claimedBy === currentUserId;
            const isSelected = selectedIds.has(b.id);
            const wait = computeWaitUrgency(b.solvedAt, serverNowMs);
            const labBp = b.lab ? blueprintByNormName.get(normalizeSeatKey(b.lab)) ?? null : null;
            const canShowMiniMap = Boolean(
              labBp &&
                b.seat &&
                getActiveBlueprintSeats(labBp).some(
                  (s) => s.kind === "seat" && normalizeSeatKey(s.label) === normalizeSeatKey(b.seat),
                ),
            );
            const isMapOpen = expandedMapId === b.id;
            const deskHeader = formatDeskLabel(b.lab, b.seat) ?? "Unassigned · No Seat";
            const waitBadgeClass =
              wait.level === "urgent"
                ? "border-rose-600/80 bg-rose-500/15 text-rose-900 dark:text-rose-200"
                : wait.level === "warn"
                  ? "border-amber-600/80 bg-amber-500/15 text-amber-950 dark:text-amber-200"
                  : "border-line/40 bg-surface text-ink/75";

            return (
              <div
                key={b.id}
                className={`border-2 bg-panel p-4 shadow-pixel space-y-3 ${
                  isSelected ? "border-acm ring-2 ring-acm/40" : "border-line"
                }`}
              >
                {/* Top row: Optional batch checkbox + Color swatch + Giant Lab/Seat + Urgency & Prize Badges */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {b.status === "unclaimed" && queueItems.length > 1 && (
                      <label className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(b.id)}
                          aria-label={`Select balloon for ${b.teamName}`}
                          className="h-6 w-6 cursor-pointer accent-[var(--color-acm)]"
                        />
                      </label>
                    )}
                    <div
                      className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border-2 border-line text-white shadow [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
                      style={{ backgroundColor: b.balloonColor }}
                    >
                      <span className="font-pixel text-sm leading-none">{b.problemLetter ?? "★"}</span>
                      <span className="mt-0.5 font-mono text-[10px] font-bold">×{b.balloonCount}</span>
                    </div>
                    <div>
                      {canShowMiniMap ? (
                        <button
                          type="button"
                          onClick={() => setExpandedMapId(isMapOpen ? null : b.id)}
                          className="text-left font-mono text-xl font-black leading-tight text-title hover:text-acm hover:underline"
                          title="Tap to show/hide desk location on map"
                        >
                          {deskHeader} <span className="text-sm font-normal">📍</span>
                        </button>
                      ) : (
                        <Link
                          href={`/icpc/${encodeURIComponent(contest.slug)}/seat-map`}
                          className="font-mono text-xl font-black leading-tight text-title hover:text-acm hover:underline"
                          title="Open full Lab Seat Map"
                        >
                          {deskHeader}
                        </Link>
                      )}
                      <p className="font-term text-lg font-semibold leading-snug text-ink">{b.teamName}</p>
                      <p className="font-term text-sm text-ink/70">
                        {b.balloonLabel}
                        {b.problemLetter ? ` · Problem ${b.problemLetter}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    {b.status !== "delivered" && (
                      <span
                        title={`Waiting ${wait.label} since AC`}
                        className={`border px-1.5 py-0.5 font-mono text-[11px] font-bold ${waitBadgeClass}`}
                      >
                        ⏱ {wait.label}
                      </span>
                    )}
                    {b.isFirstEverSolve && (
                      <span className="border-2 border-line bg-amber-400 px-2 py-0.5 font-mono text-xs font-black text-slate-950">
                        👑 {b.prizeLabel || "FIRST BLOOD"} (×{b.balloonCount})
                      </span>
                    )}
                    {!b.isFirstEverSolve && (b.isFirstSolve || b.prizeLabel) && (
                      <span className="border border-line bg-emerald-400 px-2 py-0.5 font-mono text-xs font-bold text-slate-950">
                        ★ {b.prizeLabel || "FIRST TO SOLVE"} (×{b.balloonCount})
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      {canShowMiniMap && (
                        <button
                          type="button"
                          onClick={() => setExpandedMapId(isMapOpen ? null : b.id)}
                          className="min-h-11 border border-line/50 bg-surface px-2.5 py-1 font-mono text-[11px] font-bold text-ink hover:border-acm"
                        >
                          {isMapOpen ? "Hide Map" : "📍 Map"}
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => setEditingId(editingId === b.id ? null : b.id)}
                          className="min-h-11 px-2 font-mono text-xs underline text-ink/65 hover:text-ink"
                        >
                          {editingId === b.id ? "Close Edit" : "Edit"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {isMapOpen && labBp && b.seat && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between font-mono text-[10px] text-ink/70">
                      <span>
                        📍 {labBp.name} — pulsing seat: <strong>{b.seat}</strong>
                      </span>
                      <Link
                        href={`/icpc/${encodeURIComponent(contest.slug)}/seat-map`}
                        className="underline hover:text-ink"
                      >
                        Full Seat Map →
                      </Link>
                    </div>
                    <MiniLabLocationPreview
                      lab={labBp}
                      targetSeatLabel={b.seat}
                      balloonColor={b.balloonColor}
                    />
                  </div>
                )}

                {(b.extraItems || b.runnerNote) && (
                  <div className="border border-line/40 bg-surface px-3 py-2 font-term text-sm text-ink space-y-0.5">
                    {b.extraItems && (
                      <p>
                        <strong>Extra Items:</strong> {b.extraItems}
                      </p>
                    )}
                    {b.runnerNote && (
                      <p>
                        <strong>Note:</strong> {b.runnerNote}
                      </p>
                    )}
                  </div>
                )}

                {/* Action buttons */}
                {b.status === "unclaimed" && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      runBalloonAction(
                        () => claimBalloonAction(contest.slug, b.id),
                        () => setTab("mine"),
                        { kind: "balloon_claim", targetId: b.id },
                      )
                    }
                    className="btn btn-primary min-h-12 w-full py-3 text-base"
                  >
                    TAKE BALLOON (×{b.balloonCount} {b.balloonLabel.toUpperCase()})
                  </button>
                )}

                {b.status === "claimed" && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-mono text-xs text-ink/75">
                        👤 Handling:{" "}
                        <strong>{isMine ? "You" : (b.claimedByName ?? "Another runner")}</strong>
                      </p>
                      {confirmReplaceId === b.id ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              runBalloonAction(
                                () => requestReplacementBalloonAction(contest.slug, b.id),
                                () => setConfirmReplaceId(null),
                              )
                            }
                            className="min-h-11 border border-amber-600 bg-amber-400 px-3 py-1 font-mono text-[11px] font-bold text-slate-950 disabled:opacity-50"
                          >
                            Confirm Replacement
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmReplaceId(null)}
                            className="min-h-11 px-2.5 font-mono text-[11px] underline text-ink/70"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmReplaceId(b.id)}
                          className="min-h-11 px-2 font-mono text-[11px] font-semibold text-ink/70 underline hover:text-ink"
                        >
                          💥 Popped / Replace
                        </button>
                      )}
                    </div>
                    {(isMine || canManage) &&
                      (confirmDeliverId === b.id ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-emerald-600 bg-emerald-500/15 px-3 py-2 font-mono text-xs">
                          <span className="font-bold text-emerald-950 dark:text-emerald-100">
                            Delivered to {deskHeader}?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() =>
                                runBalloonAction(
                                  () => deliverBalloonAction(contest.slug, b.id),
                                  () => setConfirmDeliverId(null),
                                  { kind: "balloon_deliver", targetId: b.id },
                                )
                              }
                              className="min-h-11 border-2 border-line bg-emerald-700 px-3 py-2 font-bold text-white hover:brightness-110 disabled:opacity-50"
                            >
                              ✓ CONFIRM DELIVERED
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeliverId(null)}
                              className="min-h-11 border border-line/50 bg-surface px-3 py-2 text-ink hover:border-line"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => setConfirmDeliverId(b.id)}
                            className="btn btn-primary min-h-12 py-2.5 text-sm"
                          >
                            ✓ DELIVERED
                          </button>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => runBalloonAction(() => releaseBalloonAction(contest.slug, b.id))}
                            className="btn btn-ghost min-h-12 py-2.5 text-sm"
                          >
                            ↩ RELEASE
                          </button>
                        </div>
                      ))}
                  </div>
                )}

                {b.status === "delivered" && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-xs text-ink/65">
                      ✓ Delivered by <strong>{b.deliveredByName ?? "Runner"}</strong>
                    </p>
                    {confirmReplaceId === b.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            runBalloonAction(
                              () => requestReplacementBalloonAction(contest.slug, b.id),
                              () => setConfirmReplaceId(null),
                            )
                          }
                          className="border border-amber-600 bg-amber-400 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-950 disabled:opacity-50"
                        >
                          Confirm Replacement
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReplaceId(null)}
                          className="font-mono text-[11px] underline text-ink/70"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmReplaceId(b.id)}
                        className="font-mono text-[11px] font-semibold text-ink/70 underline hover:text-ink"
                      >
                        💥 Popped / Replace
                      </button>
                    )}
                  </div>
                )}

                {/* Admin inline override editor */}
                {canManage && editingId === b.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      runBalloonAction(() => adminUpdateBalloonAction(contest.slug, fd), () => setEditingId(null));
                    }}
                    className="border-t-2 border-line/30 pt-3 grid gap-2 sm:grid-cols-2"
                  >
                    <input type="hidden" name="balloonId" value={b.id} />
                    <input
                      name="balloonCount"
                      type="number"
                      min={1}
                      max={20}
                      defaultValue={b.balloonCount}
                      className="border border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                    />
                    <select name="status" defaultValue={b.status} className="border border-line bg-surface px-2.5 py-1.5 font-mono text-xs">
                      <option value="unclaimed">unclaimed</option>
                      <option value="claimed">claimed</option>
                      <option value="delivered">delivered</option>
                    </select>
                    <input
                      name="prizeLabel"
                      defaultValue={b.prizeLabel ?? ""}
                      placeholder="Prize badge label"
                      className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                    />
                    <input
                      name="extraItems"
                      defaultValue={b.extraItems ?? ""}
                      placeholder="Extra items"
                      className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                    />
                    <input
                      name="runnerNote"
                      defaultValue={b.runnerNote ?? ""}
                      placeholder="Runner note"
                      className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm sm:col-span-2"
                    />
                    <button type="submit" disabled={pending} className="btn btn-primary text-xs sm:col-span-2">
                      SAVE OVERRIDE
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
