"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { PushToggle } from "@/components/PushToggle";
import { IcpcNotificationPrompt } from "@/components/IcpcNotificationPrompt";
import type { EnrichedBalloon } from "@/lib/icpc-balloons";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import { formatDeskLabel } from "@/lib/icpc-ops-alerts";
import {
  getActiveBlueprintSeats,
  normalizeSeatKey,
  type LabBlueprint,
} from "@/lib/icpc-seat-map";
import {
  adminCreateManualBalloonAction,
  adminUpdateBalloonAction,
  claimBalloonAction,
  deliverBalloonAction,
  releaseBalloonAction,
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
                  ? "z-10 border-line px-1.5 py-0.5 text-white shadow ring-2 ring-line animate-pulse"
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
                  ? "border-line text-white ring-2 ring-line animate-pulse"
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
  currentUserId,
  canManage,
  canAdminStudio,
  pushPublicKey,
  initialBalloons,
  initialHeldForFreeze = false,
  teams,
  problems,
  labBlueprints = [],
  allLabs = [],
}: {
  contest: { slug: string; title: string };
  currentUserId: string;
  canManage: boolean;
  canAdminStudio: boolean;
  pushPublicKey: string | null;
  initialBalloons: EnrichedBalloon[];
  initialHeldForFreeze?: boolean;
  teams: Array<{ id: string; name: string; lab: string | null; seat: string | null }>;
  problems: Array<{ id: string; letter: string; title: string; balloonLabel: string }>;
  labBlueprints?: LabBlueprint[];
  allLabs?: string[];
}) {
  const [balloons, setBalloons] = useState<EnrichedBalloon[]>(initialBalloons);
  const [heldForFreeze, setHeldForFreeze] = useState(initialHeldForFreeze);
  const [liveStatus, setLiveStatus] = useState<"live" | "syncing" | "error">("live");
  const [tab, setTab] = useState<"queue" | "mine" | "done">("queue");
  const [selectedLab, setSelectedLab] = useState<string>("ALL");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedMapId, setExpandedMapId] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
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
      const d = (await res.json()) as { ok?: boolean; balloons?: EnrichedBalloon[]; heldForFreeze?: boolean };
      if (seq !== pollSeqRef.current || !d?.ok) return;

      const next = Array.isArray(d.balloons) ? d.balloons : [];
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
  }, [contest.slug]);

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
        schedule(document.hidden ? 12_000 : 4_000, gen);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(0, ++loopGen);
      }
    };

    schedule(4_000, ++loopGen);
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

  const grabSummary = useMemo(() => {
    const mine = claimedItems.filter((b) => b.claimedBy === currentUserId);
    const source = mine.length > 0 ? mine : claimedItems;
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
      isMineOnly: mine.length > 0,
      items: Array.from(byKey.values()),
    };
  }, [claimedItems, currentUserId]);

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

  const visible = tab === "queue" ? queueItems : tab === "mine" ? claimedItems : doneItems;

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Done.") : (res.error ?? "Failed.") });
  }

  function runBalloonAction(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>, onOk?: () => void) {
    start(async () => {
      try {
        const res = await fn();
        notify(res);
        if (res.ok) onOk?.();
        await fetchLive();
      } catch (err) {
        notify({ ok: false, error: err instanceof Error ? err.message : "Network error — please retry." });
      }
    });
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-10">
      {/* Calm, Mobile-First Runner Header */}
      <header className="space-y-2 border-b-2 border-line/30 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/65">BALLOON RUNNER</p>
              <span
                className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  liveStatus === "error"
                    ? "border-signal bg-signal/15 text-signal"
                    : "border-acm/60 bg-acm/10 text-acm-dark"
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
              className="btn btn-ghost text-xs px-2"
            >
              {soundEnabled ? "🔊" : "🔇"}
            </button>
            {wakeLockSupported && (
              <button
                type="button"
                onClick={() => setWakeLockEnabled((v) => !v)}
                aria-pressed={wakeLockEnabled}
                title={wakeLockEnabled ? "Screen Wake Lock ON — phone stays awake" : "Keep screen awake while running balloons"}
                className={`btn text-xs px-2 ${wakeLockEnabled ? "btn-primary" : "btn-ghost"}`}
              >
                {wakeLockEnabled ? "☀️ Awake" : "🌙 Awake"}
              </button>
            )}
            {pushPublicKey && (
              <button
                type="button"
                onClick={() => setShowPushSettings((v) => !v)}
                className="btn btn-ghost text-xs px-2"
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
              className="btn btn-ghost text-xs"
            >
              ⟳ Sync
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowManualForm((v) => !v)}
                className="btn btn-primary text-xs"
              >
                + Manual
              </button>
            )}
          </div>
        </div>

        {/* Subtle Ops Cross-Nav Strip */}
        <nav aria-label="Contest operations" className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink/65">
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}/seat-map`} className="hover:text-ink hover:underline">
            Seat Map
          </Link>
          <span aria-hidden="true">·</span>
          <Link href={`/icpc/${encodeURIComponent(contest.slug)}/print-queue`} className="hover:text-ink hover:underline">
            Print Queue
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

      {showPushSettings && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}
      {!showPushSettings && (
        <IcpcNotificationPrompt
          role="balloon_runner"
          contestSlug={contest.slug}
          pushPublicKey={pushPublicKey}
          persistent
        />
      )}

      {/* Blind Hour Hold Banner */}
      {heldForFreeze && (
        <div
          role="status"
          className="border-2 border-sky bg-sky/15 px-4 py-2.5 font-mono text-xs text-ink"
        >
          <p className="font-bold uppercase">❄ BLIND HOUR ACTIVE — NEW BALLOONS HELD</p>
          <p className="mt-0.5 text-ink/80">
            New solves are paused until the scoreboard unfreezes so runners don&apos;t spoil final standings. Deliver any previously queued balloons only.
          </p>
        </div>
      )}

      {/* Persistent Unclaimed Balloons Alert */}
      {queueItems.length > 0 && tab !== "queue" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 px-4 py-2.5 shadow-hard"
        >
          <span className="font-mono text-xs font-black text-title">
            🎈 {queueItems.length} UNCLAIMED BALLOON{queueItems.length === 1 ? "" : "S"} WAITING IN QUEUE
          </span>
          <button type="button" onClick={() => setTab("queue")} className="btn btn-primary text-xs">
            OPEN QUEUE
          </button>
        </div>
      )}

      {/* Flash toast */}
      {flash && (
        <div
          className={`flex items-center justify-between border-2 px-3 py-2 font-term text-base ${
            flash.ok ? "border-acm bg-acm/10 text-acm-dark" : "border-signal bg-signal/10 text-signal"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="font-mono text-xs underline">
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
          className="border-2 border-amber bg-amber/10 p-4 space-y-3"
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
            onClick={() => setSelectedLab("ALL")}
            className={`border-2 px-3 py-1 font-semibold ${
              effectiveLab === "ALL" ? "border-line bg-acm text-white" : "border-line/40 bg-panel"
            }`}
          >
            All Labs
          </button>
          {labs.map((lab) => (
            <button
              key={lab}
              type="button"
              onClick={() => setSelectedLab(lab)}
              className={`border-2 px-3 py-1 font-semibold ${
                effectiveLab === lab ? "border-line bg-acm text-white" : "border-line/40 bg-panel"
              }`}
            >
              {lab}
            </button>
          ))}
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
            onClick={() => setTab(id)}
            className={`border-2 py-3 font-mono text-xs font-bold sm:text-sm ${
              tab === id
                ? "border-line bg-acm text-white shadow-hard"
                : id === "queue" && queueItems.length > 0
                  ? "border-amber bg-amber/20 text-ink animate-pulse"
                  : "border-line/40 bg-panel text-ink hover:bg-surface"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Runner Grab Summary on Claimed Tab */}
      {tab === "mine" && grabSummary.items.length > 0 && (
        <div className="border-2 border-acm/70 bg-acm/10 p-3 space-y-2">
          <p className="font-mono text-[11px] font-bold uppercase text-title">
            🎈 {grabSummary.isMineOnly ? "YOUR GRAB LIST (SORTED BY SEAT)" : "CLAIMED GRAB SUMMARY"}
          </p>
          <div className="flex flex-wrap gap-2">
            {grabSummary.items.map((item) => (
              <span
                key={`${item.letter ?? "star"}-${item.color}-${item.label}`}
                className="inline-flex items-center gap-1.5 border border-line/50 bg-surface px-2.5 py-1 font-mono text-xs font-bold"
              >
                <span
                  className="inline-block h-3 w-3 rounded-full border border-black/30"
                  style={{ backgroundColor: item.color }}
                />
                ×{item.count} {item.label}
                {item.letter ? ` (${item.letter})` : ""}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Balloon Cards */}
      {visible.length === 0 ? (
        <div className="border-2 border-line bg-panel p-8 text-center font-term text-lg text-ink/70">
          {tab === "queue"
            ? "No unclaimed balloons waiting right now."
            : tab === "mine"
              ? "No balloons are currently claimed by any runner."
              : "No delivered balloons yet."}
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((b) => {
            const isMine = b.claimedBy === currentUserId;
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
            return (
              <div
                key={b.id}
                className="border-2 border-line bg-panel p-4 shadow-hard space-y-3"
              >
                {/* Top row: Color swatch + Giant Lab/Seat + Quantity/Prize Badge */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border-2 border-line text-white shadow"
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
                      <p className="font-term text-lg font-semibold leading-snug">{b.teamName}</p>
                      <p className="font-term text-sm text-ink/70">
                        {b.balloonLabel}
                        {b.problemLetter ? ` · Problem ${b.problemLetter}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    {b.isFirstEverSolve && (
                      <span className="border-2 border-line bg-amber px-2 py-0.5 font-mono text-xs font-black text-console">
                        👑 {b.prizeLabel || "FIRST BLOOD"} (×{b.balloonCount})
                      </span>
                    )}
                    {!b.isFirstEverSolve && (b.isFirstSolve || b.prizeLabel) && (
                      <span className="border border-line bg-phosphor px-2 py-0.5 font-mono text-xs font-bold text-console">
                        ★ {b.prizeLabel || "FIRST TO SOLVE"} (×{b.balloonCount})
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      {canShowMiniMap && (
                        <button
                          type="button"
                          onClick={() => setExpandedMapId(isMapOpen ? null : b.id)}
                          className="border border-line/50 bg-surface px-2 py-0.5 font-mono text-[11px] font-bold hover:border-acm"
                        >
                          {isMapOpen ? "Hide Map" : "📍 Map"}
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => setEditingId(editingId === b.id ? null : b.id)}
                          className="font-mono text-xs underline text-ink/65 hover:text-ink"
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
                  <div className="border border-line/40 bg-surface px-3 py-2 font-term text-sm space-y-0.5">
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
                    onClick={() => runBalloonAction(() => claimBalloonAction(contest.slug, b.id))}
                    className="btn btn-primary w-full py-3 text-base"
                  >
                    TAKE BALLOON (×{b.balloonCount} {b.balloonLabel.toUpperCase()})
                  </button>
                )}

                {b.status === "claimed" && (
                  <div className="space-y-2">
                    <p className="font-mono text-xs text-ink/75">
                      👤 Handling:{" "}
                      <strong>{isMine ? "You" : (b.claimedByName ?? "Another runner")}</strong>
                    </p>
                    {(isMine || canManage) && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => runBalloonAction(() => deliverBalloonAction(contest.slug, b.id))}
                          className="btn btn-primary py-2.5 text-sm"
                        >
                          ✓ DELIVERED
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => runBalloonAction(() => releaseBalloonAction(contest.slug, b.id))}
                          className="btn btn-ghost py-2.5 text-sm"
                        >
                          ↩ RELEASE
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {b.status === "delivered" && (
                  <p className="font-mono text-xs text-ink/65">
                    ✓ Delivered by <strong>{b.deliveredByName ?? "Runner"}</strong>
                  </p>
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
