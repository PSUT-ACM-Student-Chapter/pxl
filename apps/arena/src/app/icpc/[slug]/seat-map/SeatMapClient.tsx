"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  generateGridSeats,
  getActiveBlueprintSeats,
  matchTeamsToBlueprint,
  MAX_FLOORPLAN_DATA_URL_CHARS,
  MAX_GRID_DIM,
  normalizeSeatKey,
  planAutoFillSeats,
  type BlueprintSeat,
  type LabBlueprint,
  type SeatMapTeam,
} from "@/lib/icpc-seat-map";
import { claimBalloonAction, deliverBalloonAction } from "../balloons/actions";
import {
  assignTeamToSeatAction,
  bulkAssignSeatsAction,
  saveLabBlueprintsAction,
} from "./actions";

type LiveBalloon = {
  id: string;
  teamId: string;
  status: "unclaimed" | "claimed";
  claimedBy: string | null;
  balloonCount: number;
  isFirstSolve: boolean;
  isFirstEverSolve: boolean;
  prizeLabel: string | null;
  problemLetter: string;
  balloonColor: string;
  balloonLabel: string;
};

type SeatMapLiveResponse = {
  ok: boolean;
  serverNowMs?: number;
  teams?: SeatMapTeam[];
  balloons?: LiveBalloon[];
  printCountsByTeam?: Record<string, number>;
};

function nextUniqueSeatLabel(seats: BlueprintSeat[]): string {
  const used = new Set(
    seats.filter((s) => s.kind === "seat").map((s) => normalizeSeatKey(s.label)),
  );
  let n = 1;
  while (used.has(normalizeSeatKey(`PC-${String(n).padStart(2, "0")}`))) n++;
  return `PC-${String(n).padStart(2, "0")}`;
}

function nextUniqueLabName(labs: LabBlueprint[]): string {
  const used = new Set(labs.map((l) => normalizeSeatKey(l.name)));
  let n = 1;
  while (used.has(normalizeSeatKey(`Lab ${n}`))) n++;
  return `Lab ${n}`;
}

async function resizeFloorPlanImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image."));
      el.src = objectUrl;
    });
    const steps: Array<[number, number]> = [
      [1280, 0.82],
      [1024, 0.72],
      [800, 0.6],
    ];
    for (const [maxDim, quality] of steps) {
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable.");
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL("image/webp", quality);
      const dataUrl = webp.startsWith("data:image/webp;base64,")
        ? webp
        : canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= MAX_FLOORPLAN_DATA_URL_CHARS) return dataUrl;
    }
    throw new Error("Floor plan image exceeds 330 KB even after compression. Use a simpler image.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function SeatMapClient({
  contest,
  currentUserId,
  canManage,
  canRunBalloons,
  canManageBalloons,
  initialServerNowMs,
  initialBlueprints,
  initialTeams,
}: {
  contest: { slug: string; title: string };
  currentUserId: string;
  canManage: boolean;
  canRunBalloons: boolean;
  canManageBalloons: boolean;
  initialServerNowMs: number;
  initialBlueprints: LabBlueprint[];
  initialTeams: SeatMapTeam[];
}) {
  const [blueprints, setBlueprints] = useState<LabBlueprint[]>(initialBlueprints);
  const [activeLabId, setActiveLabId] = useState<string>(initialBlueprints[0]?.id ?? "");
  const [mode, setMode] = useState<"live" | "edit">("live");
  const [dirty, setDirty] = useState(false);

  const [teams, setTeams] = useState<SeatMapTeam[]>(initialTeams);
  const [balloons, setBalloons] = useState<LiveBalloon[]>([]);
  const [printCounts, setPrintCounts] = useState<Record<string, number>>({});
  const [serverNowMs, setServerNowMs] = useState<number>(initialServerNowMs);

  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [selectedTeamForTap, setSelectedTeamForTap] = useState<string | null>(null);
  const [draggingTeamId, setDraggingTeamId] = useState<string | null>(null);
  const [teamSearch, setTeamSearch] = useState("");
  const [placingPinMode, setPlacingPinMode] = useState(false);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const editVersionRef = useRef(0);
  const pollSeqRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeLab = useMemo(
    () => blueprints.find((b) => b.id === activeLabId) ?? blueprints[0] ?? null,
    [blueprints, activeLabId],
  );

  const loadLive = useCallback(async () => {
    const seq = ++pollSeqRef.current;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/seat-map/live`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok || seq !== pollSeqRef.current) return;
      const data = (await res.json()) as SeatMapLiveResponse;
      if (!data.ok || seq !== pollSeqRef.current) return;
      if (data.teams) setTeams(data.teams);
      if (data.balloons) setBalloons(data.balloons);
      if (data.printCountsByTeam) setPrintCounts(data.printCountsByTeam);
      if (typeof data.serverNowMs === "number") setServerNowMs(data.serverNowMs);
    } catch {
      // ignore transient network errors
    }
  }, [contest.slug]);

  useEffect(() => {
    let active = true;
    const schedule = (delayMs: number) => {
      if (!active) return;
      pollTimerRef.current = setTimeout(async () => {
        if (!document.hidden) await loadLive();
        if (active) schedule(8_000);
      }, delayMs);
    };
    const onVisibility = () => {
      if (!document.hidden) void loadLive();
    };
    document.addEventListener("visibilitychange", onVisibility);
    schedule(0);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      pollAbortRef.current?.abort();
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, [loadLive]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const balloonsByTeamId = useMemo(() => {
    const map = new Map<string, LiveBalloon[]>();
    for (const b of balloons) {
      const list = map.get(b.teamId) ?? [];
      list.push(b);
      map.set(b.teamId, list);
    }
    return map;
  }, [balloons]);

  const matched = useMemo(() => {
    if (!activeLab) {
      return { teamBySeatId: new Map<string, SeatMapTeam>(), unseatedTeams: teams, otherLabTeams: [] };
    }
    return matchTeamsToBlueprint(activeLab, teams, blueprints);
  }, [activeLab, teams, blueprints]);

  const filteredUnseated = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return matched.unseatedTeams;
    return matched.unseatedTeams.filter((t) => t.name.toLowerCase().includes(q));
  }, [matched.unseatedTeams, teamSearch]);

  const seatByRowCol = useMemo(() => {
    const map = new Map<string, BlueprintSeat>();
    if (!activeLab) return map;
    for (const s of getActiveBlueprintSeats(activeLab)) {
      map.set(`${s.row}:${s.col}`, s);
    }
    return map;
  }, [activeLab]);

  const selectedSeat = useMemo(
    () => (activeLab ? getActiveBlueprintSeats(activeLab).find((s) => s.id === selectedSeatId) ?? null : null),
    [activeLab, selectedSeatId],
  );
  const selectedSeatTeam = selectedSeat ? matched.teamBySeatId.get(selectedSeat.id) ?? null : null;

  function updateActiveLab(updater: (lab: LabBlueprint) => LabBlueprint) {
    if (!activeLab) return;
    editVersionRef.current += 1;
    setBlueprints((prev) => prev.map((b) => (b.id === activeLab.id ? updater(b) : b)));
    setDirty(true);
  }

  function addLab() {
    editVersionRef.current += 1;
    const newLab: LabBlueprint = {
      id: `lab-${Date.now().toString(36)}`,
      name: nextUniqueLabName(blueprints),
      mode: "grid",
      rows: 4,
      cols: 6,
      floorPlanDataUrl: null,
      seats: generateGridSeats(4, 6, "PC-"),
    };
    setBlueprints((prev) => [...prev, newLab]);
    setActiveLabId(newLab.id);
    setSelectedSeatId(null);
    setDirty(true);
  }

  function deleteActiveLab() {
    if (!activeLab || blueprints.length <= 1) return;
    editVersionRef.current += 1;
    const remaining = blueprints.filter((b) => b.id !== activeLab.id);
    setBlueprints(remaining);
    setActiveLabId(remaining[0]?.id ?? "");
    setSelectedSeatId(null);
    setDirty(true);
  }

  async function persistBlueprintsNow(): Promise<boolean> {
    const savedVersion = editVersionRef.current;
    const res = await saveLabBlueprintsAction(contest.slug, blueprints);
    if (res.ok) {
      if (editVersionRef.current === savedVersion) setDirty(false);
      return true;
    }
    setFlash({ kind: "err", text: res.error });
    return false;
  }

  function handleSaveBlueprints() {
    startTransition(async () => {
      try {
        const ok = await persistBlueprintsNow();
        if (ok) {
          setFlash({ kind: "ok", text: "Lab blueprints saved." });
          await loadLive();
        }
      } catch {
        setFlash({ kind: "err", text: "Network error saving lab blueprints." });
      }
    });
  }

  function assignTeam(teamId: string, labName: string | null, seatLabel: string | null) {
    startTransition(async () => {
      try {
        if (dirty && labName && seatLabel) {
          const saved = await persistBlueprintsNow();
          if (!saved) return;
        }
        const res = await assignTeamToSeatAction(contest.slug, teamId, labName, seatLabel);
        if (res.ok) {
          setFlash({ kind: "ok", text: res.message });
          setSelectedTeamForTap(null);
          await loadLive();
        } else {
          setFlash({ kind: "err", text: res.error });
        }
      } catch {
        setFlash({ kind: "err", text: "Network error assigning seat." });
      }
    });
  }

  function handleAutoFill() {
    if (!activeLab) return;
    const plan = planAutoFillSeats(activeLab, teams, blueprints);
    if (plan.length === 0) {
      setFlash({ kind: "err", text: "No empty seats or unseated teams available in this lab." });
      return;
    }
    startTransition(async () => {
      try {
        if (dirty) {
          const saved = await persistBlueprintsNow();
          if (!saved) return;
        }
        const res = await bulkAssignSeatsAction(contest.slug, plan);
        if (res.ok) {
          setFlash({ kind: "ok", text: res.message });
          await loadLive();
        } else {
          setFlash({ kind: "err", text: res.error });
        }
      } catch {
        setFlash({ kind: "err", text: "Network error auto-filling seats." });
      }
    });
  }

  function handleBalloonAction(kind: "claim" | "deliver", balloonId: string) {
    startTransition(async () => {
      try {
        const res =
          kind === "claim"
            ? await claimBalloonAction(contest.slug, balloonId)
            : await deliverBalloonAction(contest.slug, balloonId);
        if (res.ok) {
          setFlash({ kind: "ok", text: res.message ?? "Updated balloon." });
          await loadLive();
        } else {
          setFlash({ kind: "err", text: res.error });
        }
      } catch {
        setFlash({ kind: "err", text: "Network error updating balloon." });
      }
    });
  }

  function seatOnlineStatus(team: SeatMapTeam | null): "online" | "seen" | "offline" {
    if (!team?.lastSeenAt || !serverNowMs) return "offline";
    const seenMs = Date.parse(team.lastSeenAt);
    if (!Number.isFinite(seenMs)) return "offline";
    if (serverNowMs - seenMs <= 5 * 60_000) return "online";
    return "seen";
  }

  function handleSeatClick(seat: BlueprintSeat) {
    if (mode === "edit" && canManage && selectedTeamForTap && seat.kind === "seat" && activeLab) {
      assignTeam(selectedTeamForTap, activeLab.name, seat.label);
      return;
    }
    setSelectedSeatId(seat.id);
  }

  function handleFloorPlanClick(e: React.MouseEvent<HTMLDivElement>) {
    if (mode !== "edit" || !canManage || !placingPinMode || !activeLab) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.max(2, Math.min(98, Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10));
    const yPct = Math.max(2, Math.min(98, Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10));
    const newSeat: BlueprintSeat = {
      id: `pin-${Date.now().toString(36)}`,
      label: nextUniqueSeatLabel(activeLab.seats),
      kind: "seat",
      row: 0,
      col: 0,
      xPct,
      yPct,
    };
    updateActiveLab((lab) => ({ ...lab, seats: [...lab.seats, newSeat] }));
    setSelectedSeatId(newSeat.id);
  }

  const totalPendingBalloonsInLab = useMemo(() => {
    let count = 0;
    for (const team of matched.teamBySeatId.values()) {
      count += (balloonsByTeamId.get(team.id) ?? []).length;
    }
    return count;
  }, [matched.teamBySeatId, balloonsByTeamId]);

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line pb-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-wider text-ink/60">
            {contest.title} · Physical Seating &amp; Runner Map
          </p>
          <h1 className="font-pixel text-lg text-title">VISUAL LAB SEAT MAP</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {canManage && (
            <div className="inline-flex border-2 border-line">
              <button
                type="button"
                onClick={() => setMode("live")}
                className={`px-3 py-1.5 font-bold ${
                  mode === "live" ? "bg-ink text-paper" : "bg-surface text-ink/75"
                }`}
              >
                🗺 LIVE RUNNER MAP
              </button>
              <button
                type="button"
                onClick={() => setMode("edit")}
                className={`px-3 py-1.5 font-bold ${
                  mode === "edit" ? "bg-acm text-paper" : "bg-surface text-ink/75"
                }`}
              >
                🛠 EDIT &amp; SEAT TEAMS
              </button>
            </div>
          )}
          {canRunBalloons && (
            <Link
              href={`/icpc/${encodeURIComponent(contest.slug)}/balloons`}
              className="btn btn-ghost text-xs"
            >
              🎈 BALLOON QUEUE
            </Link>
          )}
          <Link
            href={`/icpc/${encodeURIComponent(contest.slug)}/print-queue`}
            className="btn btn-ghost text-xs"
          >
            🖨 PRINT QUEUE
          </Link>
          {canManage && (
            <Link
              href={`/icpc/${encodeURIComponent(contest.slug)}/admin`}
              className="btn btn-ghost text-xs"
            >
              ← ADMIN STUDIO
            </Link>
          )}
        </div>
      </header>

      {/* Lab Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/50 bg-panel px-4 py-2.5 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {blueprints.map((lab) => {
            const isActive = lab.id === activeLab?.id;
            return (
              <button
                key={lab.id}
                type="button"
                onClick={() => {
                  setActiveLabId(lab.id);
                  setSelectedSeatId(null);
                }}
                className={`border px-3 py-1.5 font-bold ${
                  isActive
                    ? "border-line bg-ink text-paper"
                    : "border-line/40 bg-surface text-ink/80 hover:border-line"
                }`}
              >
                {lab.name} ({getActiveBlueprintSeats(lab).filter((s) => s.kind === "seat").length})
              </button>
            );
          })}
          {mode === "edit" && canManage && (
            <button type="button" onClick={addLab} className="btn btn-ghost text-xs">
              + ADD LAB
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink/75">
          <span>
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500 mr-1" />
            Online
          </span>
          <span>
            <span className="inline-block h-2 w-2 rounded-full bg-amber-400 mr-1" />
            Checked in
          </span>
          <span>🎈 {totalPendingBalloonsInLab} pending in lab</span>
          {mode === "edit" && canManage && (
            <button
              type="button"
              disabled={pending || !dirty}
              onClick={handleSaveBlueprints}
              className="btn btn-primary text-xs disabled:opacity-45"
            >
              {dirty ? "💾 SAVE BLUEPRINT*" : "✓ SAVED"}
            </button>
          )}
        </div>
      </div>

      {flash && (
        <div
          className={`flex items-center justify-between border-2 px-4 py-2 font-mono text-xs ${
            flash.kind === "ok"
              ? "border-emerald-600 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-600 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="opacity-70 hover:opacity-100">
            ✕
          </button>
        </div>
      )}

      {/* Admin Blueprint Controls Bar */}
      {mode === "edit" && canManage && activeLab && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-acm/60 bg-panel p-4 font-mono text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span className="font-bold text-ink/70">Lab Name:</span>
              <input
                type="text"
                value={activeLab.name}
                maxLength={60}
                onChange={(e) => updateActiveLab((lab) => ({ ...lab, name: e.target.value }))}
                className="w-36 border border-line/60 bg-surface px-2 py-1 text-xs text-ink"
              />
            </label>
            <div className="inline-flex border border-line/60">
              <button
                type="button"
                onClick={() => updateActiveLab((lab) => ({ ...lab, mode: "grid" }))}
                className={`px-2.5 py-1 ${activeLab.mode === "grid" ? "bg-ink text-paper font-bold" : "bg-surface"}`}
              >
                GRID
              </button>
              <button
                type="button"
                onClick={() => updateActiveLab((lab) => ({ ...lab, mode: "floorplan" }))}
                className={`px-2.5 py-1 ${activeLab.mode === "floorplan" ? "bg-ink text-paper font-bold" : "bg-surface"}`}
              >
                FLOOR PLAN
              </button>
            </div>

            {activeLab.mode === "grid" ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1">
                  Rows
                  <input
                    type="number"
                    min={1}
                    max={MAX_GRID_DIM}
                    value={activeLab.rows}
                    onChange={(e) => {
                      const nextRows = Math.max(1, Math.min(MAX_GRID_DIM, Number(e.target.value) || 1));
                      updateActiveLab((lab) => ({ ...lab, rows: nextRows }));
                    }}
                    className="w-14 border border-line/60 bg-surface px-1.5 py-1 text-center text-xs"
                  />
                </label>
                <label className="flex items-center gap-1">
                  Cols
                  <input
                    type="number"
                    min={1}
                    max={MAX_GRID_DIM}
                    value={activeLab.cols}
                    onChange={(e) => {
                      const nextCols = Math.max(1, Math.min(MAX_GRID_DIM, Number(e.target.value) || 1));
                      updateActiveLab((lab) => ({ ...lab, cols: nextCols }));
                    }}
                    className="w-14 border border-line/60 bg-surface px-1.5 py-1 text-center text-xs"
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    updateActiveLab((lab) => ({
                      ...lab,
                      seats: generateGridSeats(lab.rows, lab.cols, "PC-"),
                    }))
                  }
                  className="btn btn-ghost text-xs"
                >
                  REGENERATE GRID
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn btn-ghost cursor-pointer text-xs">
                  📤 UPLOAD FLOOR PLAN
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      try {
                        const dataUrl = await resizeFloorPlanImage(f);
                        updateActiveLab((lab) => ({ ...lab, floorPlanDataUrl: dataUrl }));
                        setFlash({ kind: "ok", text: "Floor plan image loaded — click Save Blueprint to persist." });
                      } catch (err) {
                        setFlash({
                          kind: "err",
                          text:
                            err instanceof Error
                              ? err.message
                              : "Could not read floor plan image. Use PNG, JPEG, or WebP.",
                        });
                      }
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setPlacingPinMode((v) => !v)}
                  className={`border px-2.5 py-1 font-bold ${
                    placingPinMode
                      ? "border-acm bg-acm text-paper"
                      : "border-line/60 bg-surface text-ink"
                  }`}
                >
                  {placingPinMode ? "📍 CLICK MAP TO PLACE SEAT (ON)" : "📍 PLACE SEAT PINS"}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={handleAutoFill}
              className="btn btn-ghost text-xs"
            >
              ⚡ AUTO-FILL EMPTY SEATS
            </button>
            {blueprints.length > 1 && (
              <button
                type="button"
                onClick={deleteActiveLab}
                className="font-mono text-xs text-signal underline"
              >
                Delete Lab
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Layout: Map Canvas + Sidebar (Unseated Teams / Seat Inspector) */}
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        {/* Interactive Map Canvas */}
        <section className="border-2 border-line bg-panel p-4">
          {!activeLab ? (
            <p className="py-12 text-center font-mono text-xs text-ink/60">No lab blueprint configured.</p>
          ) : activeLab.mode === "grid" ? (
            <div className="overflow-x-auto">
              <div
                className="grid gap-2"
                style={{
                  gridTemplateColumns: `repeat(${activeLab.cols}, minmax(96px, 1fr))`,
                }}
              >
                {Array.from({ length: activeLab.rows * activeLab.cols }, (_, idx) => {
                  const r = Math.floor(idx / activeLab.cols);
                  const c = idx % activeLab.cols;
                  const seat = seatByRowCol.get(`${r}:${c}`) ?? null;

                  if (!seat) {
                    return (
                      <div
                        key={`empty-${r}-${c}`}
                        className="flex min-h-[78px] items-center justify-center border border-dashed border-line/20 bg-surface/30 font-mono text-[10px] text-ink/35"
                      >
                        {mode === "edit" && canManage ? (
                          <button
                            type="button"
                            onClick={() => {
                              const created: BlueprintSeat = {
                                id: `s-${r}-${c}-${Date.now().toString(36)}`,
                                label: nextUniqueSeatLabel(activeLab.seats),
                                kind: "seat",
                                row: r,
                                col: c,
                                xPct: Math.round(((c + 0.5) / activeLab.cols) * 1000) / 10,
                                yPct: Math.round(((r + 0.5) / activeLab.rows) * 1000) / 10,
                              };
                              updateActiveLab((lab) => ({ ...lab, seats: [...lab.seats, created] }));
                            }}
                            className="hover:text-ink"
                          >
                            + Seat
                          </button>
                        ) : (
                          <span>Aisle</span>
                        )}
                      </div>
                    );
                  }

                  if (seat.kind === "landmark") {
                    const isSelected = seat.id === selectedSeatId;
                    return (
                      <button
                        key={seat.id}
                        type="button"
                        onClick={() => setSelectedSeatId(seat.id)}
                        className={`flex min-h-[78px] flex-col items-center justify-center border-2 border-dashed p-2 font-mono text-xs ${
                          isSelected
                            ? "border-acm bg-acm/15 text-title"
                            : "border-line/40 bg-console/10 text-ink/70"
                        }`}
                      >
                        <span className="font-bold uppercase">{seat.label}</span>
                        <span className="text-[10px] opacity-60">Landmark</span>
                      </button>
                    );
                  }

                  const team = matched.teamBySeatId.get(seat.id) ?? null;
                  const teamBalloons = team ? balloonsByTeamId.get(team.id) ?? [] : [];
                  const teamPrints = team ? printCounts[team.id] ?? 0 : 0;
                  const online = seatOnlineStatus(team);
                  const isSelected = seat.id === selectedSeatId;

                  return (
                    <div
                      key={seat.id}
                      draggable={mode === "edit" && canManage && Boolean(team)}
                      onDragStart={() => {
                        if (team) setDraggingTeamId(team.id);
                      }}
                      onDragEnd={() => setDraggingTeamId(null)}
                      onDragOver={(e) => {
                        if (mode === "edit" && canManage) e.preventDefault();
                      }}
                      onDrop={(e) => {
                        if (mode !== "edit" || !canManage) return;
                        e.preventDefault();
                        const droppedId = draggingTeamId;
                        setDraggingTeamId(null);
                        if (droppedId) assignTeam(droppedId, activeLab.name, seat.label);
                      }}
                      onClick={() => handleSeatClick(seat)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSeatClick(seat);
                        }
                      }}
                      className={`relative flex min-h-[78px] cursor-pointer flex-col justify-between border-2 p-2 text-left transition-all ${
                        isSelected
                          ? "border-acm bg-acm/15 ring-2 ring-acm/40"
                          : teamBalloons.length > 0
                            ? "border-amber-500 bg-amber-500/10"
                            : team
                              ? "border-line bg-surface hover:border-acm"
                              : "border-line/35 bg-surface/60 hover:border-line"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 font-mono text-[11px]">
                        <span className="font-bold text-ink/80">{seat.label}</span>
                        <div className="flex items-center gap-1">
                          {teamPrints > 0 && <span title="Active print job">🖨</span>}
                          {team && (
                            <span
                              title={
                                online === "online"
                                  ? "Online now"
                                  : online === "seen"
                                    ? "Checked in earlier"
                                    : "Not logged in yet"
                              }
                              className={`inline-block h-2 w-2 rounded-full ${
                                online === "online"
                                  ? "bg-emerald-500"
                                  : online === "seen"
                                    ? "bg-amber-400"
                                    : "bg-ink/25"
                              }`}
                            />
                          )}
                        </div>
                      </div>

                      <p className="truncate font-sans text-xs font-semibold text-title">
                        {team ? team.name : <span className="text-ink/40 font-mono">Empty</span>}
                      </p>

                      {teamBalloons.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {teamBalloons.slice(0, 4).map((b) => (
                            <span
                              key={b.id}
                              title={`Problem ${b.problemLetter} (${b.balloonLabel}) · ${b.status}`}
                              className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-black/30 font-mono text-[9px] font-bold text-white shadow-sm"
                              style={{ backgroundColor: b.balloonColor }}
                            >
                              {b.problemLetter}
                            </span>
                          ))}
                          {teamBalloons.length > 4 && (
                            <span className="font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400">
                              +{teamBalloons.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Floor Plan Image Canvas */
            <div
              onClick={handleFloorPlanClick}
              className={`relative min-h-[420px] w-full overflow-hidden border-2 border-line/60 bg-console/5 ${
                placingPinMode && mode === "edit" ? "cursor-crosshair" : ""
              }`}
            >
              {activeLab.floorPlanDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={activeLab.floorPlanDataUrl}
                  alt={`${activeLab.name} floor plan`}
                  className="block h-auto w-full select-none"
                  draggable={false}
                />
              ) : (
                <div className="flex h-[420px] items-center justify-center font-mono text-xs text-ink/60">
                  {mode === "edit"
                    ? "Upload a PNG, JPEG, or WebP lab floor plan image above, then click anywhere to place seat pins."
                    : "No floor plan image uploaded for this lab yet."}
                </div>
              )}

              {activeLab.seats.map((seat) => {
                const team = seat.kind === "seat" ? matched.teamBySeatId.get(seat.id) ?? null : null;
                const teamBalloons = team ? balloonsByTeamId.get(team.id) ?? [] : [];
                const online = seatOnlineStatus(team);
                const isSelected = seat.id === selectedSeatId;

                return (
                  <div
                    key={seat.id}
                    style={{ left: `${seat.xPct}%`, top: `${seat.yPct}%` }}
                    draggable={mode === "edit" && canManage && Boolean(team)}
                    onDragStart={() => {
                      if (team) setDraggingTeamId(team.id);
                    }}
                    onDragEnd={() => setDraggingTeamId(null)}
                    onDragOver={(e) => {
                      if (mode === "edit" && canManage && seat.kind === "seat") e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (mode !== "edit" || !canManage || seat.kind !== "seat") return;
                      e.preventDefault();
                      const droppedId = draggingTeamId;
                      setDraggingTeamId(null);
                      if (droppedId) assignTeam(droppedId, activeLab.name, seat.label);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSeatClick(seat);
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        handleSeatClick(seat);
                      }
                    }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded border-2 px-2 py-1 font-mono text-[11px] shadow-md transition-transform hover:scale-105 ${
                      isSelected
                        ? "z-20 border-acm bg-acm text-paper"
                        : teamBalloons.length > 0
                          ? "z-10 border-amber-500 bg-amber-400 text-console font-bold"
                          : team
                            ? "border-line bg-panel text-ink"
                            : "border-line/60 bg-surface/90 text-ink/70"
                    }`}
                    title={team ? `${seat.label} — ${team.name}` : seat.label}
                  >
                    <div className="flex items-center gap-1">
                      {team && (
                        <span
                          className={`inline-block h-2 w-2 rounded-full ${
                            online === "online"
                              ? "bg-emerald-500"
                              : online === "seen"
                                ? "bg-amber-400"
                                : "bg-ink/30"
                          }`}
                        />
                      )}
                      <span className="font-bold">{seat.label}</span>
                      {teamBalloons.length > 0 && <span>🎈{teamBalloons.length}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Sidebar: Seat Inspector + Unseated Teams (Edit Mode) */}
        <aside className="space-y-4">
          {/* Selected Seat Card */}
          <div className="border-2 border-line bg-panel p-4 space-y-3">
            <h2 className="font-pixel text-xs text-title">
              {selectedSeat ? `SEAT ${selectedSeat.label}` : "TAP ANY SEAT"}
            </h2>
            {!selectedSeat ? (
              <p className="font-mono text-xs text-ink/60">
                {mode === "live"
                  ? "Tap a seat on the map to inspect the team and claim/deliver balloons directly."
                  : "Drag a team from below onto any seat, or click a seat to edit its label/type."}
              </p>
            ) : (
              <div className="space-y-3 font-mono text-xs">
                {mode === "edit" && canManage && activeLab && (
                  <div className="space-y-2 border-b border-line/25 pb-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink/70">Seat / Landmark Label</span>
                      <input
                        type="text"
                        value={selectedSeat.label}
                        maxLength={32}
                        onChange={(e) =>
                          updateActiveLab((lab) => ({
                            ...lab,
                            seats: lab.seats.map((s) =>
                              s.id === selectedSeat.id ? { ...s, label: e.target.value } : s,
                            ),
                          }))
                        }
                        className="w-full border border-line/60 bg-surface px-2 py-1 text-xs"
                      />
                    </label>
                    {activeLab.mode === "floorplan" && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink/70">Pin X (%)</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            value={selectedSeat.xPct}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              if (!Number.isFinite(raw)) return;
                              const nextX = Math.max(0, Math.min(100, Math.round(raw * 10) / 10));
                              updateActiveLab((lab) => ({
                                ...lab,
                                seats: lab.seats.map((s) =>
                                  s.id === selectedSeat.id ? { ...s, xPct: nextX } : s,
                                ),
                              }));
                            }}
                            className="w-full border border-line/60 bg-surface px-2 py-1 text-xs"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink/70">Pin Y (%)</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            value={selectedSeat.yPct}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              if (!Number.isFinite(raw)) return;
                              const nextY = Math.max(0, Math.min(100, Math.round(raw * 10) / 10));
                              updateActiveLab((lab) => ({
                                ...lab,
                                seats: lab.seats.map((s) =>
                                  s.id === selectedSeat.id ? { ...s, yPct: nextY } : s,
                                ),
                              }));
                            }}
                            className="w-full border border-line/60 bg-surface px-2 py-1 text-xs"
                          />
                        </label>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveLab((lab) => ({
                            ...lab,
                            seats: lab.seats.map((s) =>
                              s.id === selectedSeat.id
                                ? { ...s, kind: s.kind === "seat" ? "landmark" : "seat" }
                                : s,
                            ),
                          }))
                        }
                        className="btn btn-ghost text-[11px]"
                      >
                        {selectedSeat.kind === "seat" ? "Convert to Landmark" : "Convert to Seat"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateActiveLab((lab) => ({
                            ...lab,
                            seats: lab.seats.filter((s) => s.id !== selectedSeat.id),
                          }));
                          setSelectedSeatId(null);
                        }}
                        className="text-[11px] text-signal underline"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}

                {selectedSeat.kind === "seat" && (
                  <>
                    {selectedSeatTeam ? (
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-sans text-base font-bold text-title">
                              {selectedSeatTeam.name}
                            </p>
                            <p className="text-[11px] text-ink/60">
                              {activeLab?.name} · {selectedSeat.label} ·{" "}
                              {seatOnlineStatus(selectedSeatTeam) === "online"
                                ? "🟢 Online"
                                : seatOnlineStatus(selectedSeatTeam) === "seen"
                                  ? "🟡 Checked in"
                                  : "⚪ Not logged in"}
                            </p>
                          </div>
                          {mode === "edit" && canManage && (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => assignTeam(selectedSeatTeam.id, null, null)}
                              className="text-xs text-signal underline"
                            >
                              Unseat
                            </button>
                          )}
                        </div>

                        {/* Pending Balloons for this Seat */}
                        {(() => {
                          const list = balloonsByTeamId.get(selectedSeatTeam.id) ?? [];
                          if (list.length === 0) {
                            return <p className="text-ink/55">No pending balloons for this seat.</p>;
                          }
                          return (
                            <div className="space-y-2 border-t border-line/25 pt-2">
                              <p className="font-bold text-title">PENDING BALLOONS ({list.length})</p>
                              {list.map((b) => (
                                <div
                                  key={b.id}
                                  className="flex items-center justify-between gap-2 border border-line/40 bg-surface p-2"
                                >
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="inline-block h-4 w-4 shrink-0 rounded-full border border-black/30"
                                      style={{ backgroundColor: b.balloonColor }}
                                    />
                                    <div>
                                      <p className="font-bold">
                                        {b.problemLetter} · {b.balloonLabel} ×{b.balloonCount}
                                      </p>
                                      <p className="text-[10px] text-ink/60 uppercase">
                                        {b.status}
                                        {b.isFirstEverSolve
                                          ? " · FIRST BLOOD"
                                          : b.isFirstSolve
                                            ? " · 1ST SOLVE"
                                            : ""}
                                      </p>
                                    </div>
                                  </div>
                                  {canRunBalloons && (
                                    <div className="flex items-center gap-1">
                                      {b.status === "unclaimed" ? (
                                        <button
                                          type="button"
                                          disabled={pending}
                                          onClick={() => handleBalloonAction("claim", b.id)}
                                          className="btn btn-primary px-2 py-1 text-[11px]"
                                        >
                                          CLAIM
                                        </button>
                                      ) : (
                                        (b.claimedBy === currentUserId || canManageBalloons) && (
                                          <button
                                            type="button"
                                            disabled={pending}
                                            onClick={() => handleBalloonAction("deliver", b.id)}
                                            className="btn btn-primary px-2 py-1 text-[11px]"
                                          >
                                            ✓ DELIVER
                                          </button>
                                        )
                                      )}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          );
                        })()}

                        {(printCounts[selectedSeatTeam.id] ?? 0) > 0 && (
                          <Link
                            href={`/icpc/${encodeURIComponent(contest.slug)}/print-queue`}
                            className="block border border-sky-500/60 bg-sky-500/10 px-2.5 py-1.5 text-center font-bold text-sky-700 dark:text-sky-300"
                          >
                            🖨 {printCounts[selectedSeatTeam.id]} Print Job Waiting →
                          </Link>
                        )}
                      </div>
                    ) : (
                      <p className="text-ink/60">Seat is currently empty.</p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Unseated Teams Drawer (Edit Mode) */}
          {mode === "edit" && canManage && (
            <div className="border-2 border-line bg-panel p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-pixel text-xs text-title">
                  UNSEATED TEAMS ({matched.unseatedTeams.length})
                </h2>
                {selectedTeamForTap && (
                  <button
                    type="button"
                    onClick={() => setSelectedTeamForTap(null)}
                    className="font-mono text-[11px] text-signal underline"
                  >
                    Cancel tap
                  </button>
                )}
              </div>
              <input
                type="search"
                value={teamSearch}
                onChange={(e) => setTeamSearch(e.target.value)}
                placeholder="Search teams…"
                className="w-full border border-line/50 bg-surface px-2.5 py-1.5 font-mono text-xs"
              />
              <p className="font-mono text-[10px] text-ink/60">
                Drag a team onto any seat — or click a team below, then click a seat.
              </p>
              <div className="max-h-72 space-y-1.5 overflow-y-auto">
                {filteredUnseated.map((t) => {
                  const isPicked = selectedTeamForTap === t.id;
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDraggingTeamId(t.id)}
                      onDragEnd={() => setDraggingTeamId(null)}
                      onClick={() => setSelectedTeamForTap(isPicked ? null : t.id)}
                      className={`cursor-grab border px-2.5 py-1.5 font-sans text-xs font-semibold transition-colors ${
                        isPicked
                          ? "border-acm bg-acm/20 text-title"
                          : "border-line/40 bg-surface text-ink hover:border-line"
                      }`}
                    >
                      {t.name}
                    </div>
                  );
                })}
                {filteredUnseated.length === 0 && (
                  <p className="py-4 text-center font-mono text-xs text-ink/50">
                    All matching teams are seated!
                  </p>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
