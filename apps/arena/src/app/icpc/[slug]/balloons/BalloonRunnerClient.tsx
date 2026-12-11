"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { PushToggle } from "@/components/PushToggle";
import type { EnrichedBalloon } from "@/lib/icpc-balloons";
import { playHubChime, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import {
  adminCreateManualBalloonAction,
  adminUpdateBalloonAction,
  claimBalloonAction,
  deliverBalloonAction,
  releaseBalloonAction,
  syncBalloonsAction,
} from "./actions";

const BALLOON_SOUND_KEY = "pxl-arena:icpc-balloon-sound";

function sendBalloonOsNotification(title: string, body: string, tag: string) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, { body, tag, requireInteraction: true });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      n.close();
    };
  } catch {
    // ignore
  }
}

export function BalloonRunnerClient({
  contest,
  currentUserId,
  canManage,
  canAdminStudio,
  pushPublicKey,
  initialBalloons,
  teams,
  problems,
}: {
  contest: { slug: string; title: string };
  currentUserId: string;
  canManage: boolean;
  canAdminStudio: boolean;
  pushPublicKey: string | null;
  initialBalloons: EnrichedBalloon[];
  teams: Array<{ id: string; name: string; lab: string | null; seat: string | null }>;
  problems: Array<{ id: string; letter: string; title: string; balloonLabel: string }>;
}) {
  const [balloons, setBalloons] = useState<EnrichedBalloon[]>(initialBalloons);
  const [liveStatus, setLiveStatus] = useState<"live" | "syncing" | "error">("live");
  const [tab, setTab] = useState<"queue" | "mine" | "done">("queue");
  const [selectedLab, setSelectedLab] = useState<string>("ALL");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [showPushSettings, setShowPushSettings] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  const pollSeqRef = useRef(0);
  const seenUnclaimedIdsRef = useRef<Set<string> | null>(null);
  const visualFlashCleanupRef = useRef<(() => void) | null>(null);
  const baseTitleRef = useRef<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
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
      const d = (await res.json()) as { ok?: boolean; balloons?: EnrichedBalloon[] };
      if (seq !== pollSeqRef.current || !d?.ok) return;

      const next = Array.isArray(d.balloons) ? d.balloons : [];
      const nextUnclaimed = next.filter((b) => b.status === "unclaimed");

      if (seenUnclaimedIdsRef.current === null) {
        seenUnclaimedIdsRef.current = new Set(nextUnclaimed.map((b) => b.id));
      } else {
        const newlyUnclaimed = nextUnclaimed.filter((b) => !seenUnclaimedIdsRef.current!.has(b.id));
        seenUnclaimedIdsRef.current = new Set(nextUnclaimed.map((b) => b.id));
        if (newlyUnclaimed.length > 0) {
          visualFlashCleanupRef.current?.();
          visualFlashCleanupRef.current = triggerHubVisualFlash("ac", newlyUnclaimed[0].balloonColor);
          if (soundEnabledRef.current) playHubChime("ac");
          const first = newlyUnclaimed[0];
          sendBalloonOsNotification(
            newlyUnclaimed.length === 1
              ? `🎈 Balloon Ready: ${first.teamName}`
              : `🎈 ${newlyUnclaimed.length} New Balloons Waiting`,
            `${first.lab ?? "Unassigned"} · ${first.seat ?? "No Seat"} · ×${first.balloonCount} ${first.balloonLabel}`,
            `icpc-balloon-${first.id}`,
          );
        }
      }

      setBalloons(next);
      setLiveStatus("live");
    } catch {
      if (seq === pollSeqRef.current) setLiveStatus("error");
    }
  }, [contest.slug]);

  // Continuous live JSON polling (4s active, 12s hidden) — never loses form input!
  useEffect(() => {
    seenUnclaimedIdsRef.current = new Set(
      initialBalloons.filter((b) => b.status === "unclaimed").map((b) => b.id),
    );
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        await fetchLive();
        if (cancelled) return;
        schedule(document.hidden ? 12_000 : 4_000);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        if (timerId !== undefined) clearTimeout(timerId);
        schedule(0);
      }
    };

    schedule(4_000);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      pollSeqRef.current++;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [fetchLive, initialBalloons]);

  const labs = useMemo(
    () => Array.from(new Set(balloons.map((b) => b.lab).filter((x): x is string => Boolean(x)))).sort(),
    [balloons],
  );

  const effectiveLab = selectedLab === "ALL" || labs.includes(selectedLab) ? selectedLab : "ALL";

  const labFiltered = useMemo(
    () => (effectiveLab === "ALL" ? balloons : balloons.filter((b) => b.lab === effectiveLab)),
    [balloons, effectiveLab],
  );

  const queueItems = useMemo(() => labFiltered.filter((b) => b.status === "unclaimed"), [labFiltered]);
  const claimedItems = useMemo(() => labFiltered.filter((b) => b.status === "claimed"), [labFiltered]);
  const doneItems = useMemo(() => labFiltered.filter((b) => b.status === "delivered"), [labFiltered]);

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
    <div className="mx-auto max-w-2xl space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-line/30 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-term text-xs uppercase tracking-wider text-acm-dark">BALLOON &amp; PRIZE RUNNER QUEUE</p>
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
          <h1 className="font-pixel text-base text-title sm:text-lg">{contest.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            title={soundEnabled ? "Mute chime" : "Enable chime"}
            className="btn btn-ghost text-xs px-2"
          >
            {soundEnabled ? "🔊" : "🔇"}
          </button>
          {pushPublicKey && (
            <button
              type="button"
              onClick={() => setShowPushSettings((v) => !v)}
              className="btn btn-ghost text-xs"
            >
              🔔 PUSH
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => runBalloonAction(() => syncBalloonsAction(contest.slug))}
            className="btn btn-ghost text-xs"
          >
            ⟳ SYNC NOW
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="btn btn-primary text-xs"
            >
              + SPECIAL PRIZE / MANUAL
            </button>
          )}
          {canAdminStudio && (
            <Link href={`/icpc/${contest.slug}/admin`} className="btn btn-ghost text-xs">
              STUDIO
            </Link>
          )}
        </div>
      </div>

      {showPushSettings && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}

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
                      <p className="font-mono text-xl font-black leading-tight text-title">
                        {b.lab ?? "Unassigned"} · {b.seat ?? "No Seat"}
                      </p>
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
