"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  evaluateTeamSeatFit,
  extractLabCode,
  generateGridSeats,
  generatePresetGridSeats,
  getActiveBlueprintSeats,
  getSeatChairCount,
  matchTeamsToBlueprint,
  MAX_BLUEPRINT_LABS,
  MAX_FLOORPLAN_DATA_URL_CHARS,
  MAX_GRID_DIM,
  MAX_SEAT_CHAIRS,
  MAX_SEATS_PER_LAB,
  moveFreeformSeat,
  moveOrSwapGridSeat,
  nextUniqueSeatLabel,
  normalizeLabForGridMode,
  normalizeSeatKey,
  planAutoFillSeats,
  renumberLabSeats,
  summarizeLabBlueprint,
  type BlueprintSeat,
  type BlueprintSeatKind,
  type LabBlueprint,
  type LabLayoutPreset,
  type SeatMapTeam,
  type SeatMapTemplateMeta,
  type SeatNumberingDirection,
  type SeatNumberingScheme,
} from "@/lib/icpc-seat-map";
import { formatDeskLabel, formatSeatWithTeam } from "@/lib/icpc-ops-alerts";
import { saveSeatMapTemplateAction } from "../../seat-maps/actions";
import { claimBalloonAction, deliverBalloonAction } from "../balloons/actions";
import {
  applySeatMapTemplateToContestAction,
  assignTeamToSeatAction,
  bulkAssignSeatsAction,
  saveContestMapAsTemplateAction,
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

type LayoutBrush = "seat" | "blocked" | "desk" | "separator" | "landmark" | "erase";
type GridDensity = "normal" | "compact" | "fit";

const BRUSH_OPTIONS: Array<{ id: LayoutBrush; icon: string; label: string }> = [
  { id: "seat", icon: "🖥", label: "PC" },
  { id: "blocked", icon: "🚫", label: "Buffer PC" },
  { id: "desk", icon: "🪵", label: "Desk" },
  { id: "separator", icon: "║", label: "Divider" },
  { id: "landmark", icon: "📍", label: "Landmark" },
  { id: "erase", icon: "🗑", label: "Eraser" },
];

function nextUniqueLabName(labs: LabBlueprint[]): string {
  const used = new Set(labs.map((l) => normalizeSeatKey(l.name)));
  let n = 1;
  while (used.has(normalizeSeatKey(`Lab ${n}`))) n++;
  return `Lab ${n}`;
}

function createItemFromBrush(
  brush: Exclude<LayoutBrush, "erase">,
  existingSeats: BlueprintSeat[],
  coords: { row: number; col: number; xPct: number; yPct: number },
  defaultChairs: number,
  seatPrefix?: string,
): BlueprintSeat {
  const randBytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const uid = `${Date.now().toString(36)}-${randHex}`;
  if (brush === "seat" || brush === "blocked") {
    return {
      id: `s-${uid}`,
      label: nextUniqueSeatLabel(existingSeats, brush === "blocked" ? "BUF-" : seatPrefix ?? "PC-"),
      kind: "seat",
      row: coords.row,
      col: coords.col,
      xPct: coords.xPct,
      yPct: coords.yPct,
      seatCount: defaultChairs,
      ...(brush === "blocked" ? { blocked: true } : {}),
    };
  }
  if (brush === "desk") {
    return {
      id: `d-${uid}`,
      label: "Desk",
      kind: "desk",
      row: coords.row,
      col: coords.col,
      xPct: coords.xPct,
      yPct: coords.yPct,
    };
  }
  if (brush === "separator") {
    return {
      id: `sep-${uid}`,
      label: "Divider",
      kind: "separator",
      orientation: "vertical",
      row: coords.row,
      col: coords.col,
      xPct: coords.xPct,
      yPct: coords.yPct,
    };
  }
  return {
    id: `lm-${uid}`,
    label: "Door",
    kind: "landmark",
    row: coords.row,
    col: coords.col,
    xPct: coords.xPct,
    yPct: coords.yPct,
  };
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
  templateMode,
  currentUserId,
  canManage,
  canManageGlobalTemplates = false,
  canRunBalloons,
  canManageBalloons,
  initialServerNowMs,
  initialBlueprints,
  initialTeams,
  initialTemplates = [],
}: {
  contest: { slug: string; title: string };
  templateMode?: { id: string; name: string; description: string };
  currentUserId: string;
  canManage: boolean;
  canManageGlobalTemplates?: boolean;
  canRunBalloons: boolean;
  canManageBalloons: boolean;
  initialServerNowMs: number;
  initialBlueprints: LabBlueprint[];
  initialTeams: SeatMapTeam[];
  initialTemplates?: SeatMapTemplateMeta[];
}) {
  const isTemplateMode = Boolean(templateMode);
  const [templateName, setTemplateName] = useState(templateMode?.name ?? "");
  const [templateDescription, setTemplateDescription] = useState(templateMode?.description ?? "");
  const [templates, setTemplates] = useState<SeatMapTemplateMeta[]>(initialTemplates);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(initialTemplates[0]?.id ?? "");
  const [confirmApplyTemplate, setConfirmApplyTemplate] = useState(false);
  const [saveAsTemplateOpen, setSaveAsTemplateOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const [saveAsDesc, setSaveAsDesc] = useState("");

  const [blueprints, setBlueprints] = useState<LabBlueprint[]>(initialBlueprints);
  const [activeLabId, setActiveLabId] = useState<string>(initialBlueprints[0]?.id ?? "");
  const [mode, setMode] = useState<"live" | "edit">(isTemplateMode ? "edit" : "live");
  const [editToolMode, setEditToolMode] = useState<"layout" | "teams">("layout");
  const [brush, setBrush] = useState<LayoutBrush>("seat");
  const [defaultChairs, setDefaultChairs] = useState<number>(1);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [dirty, setDirty] = useState(false);

  const [teams, setTeams] = useState<SeatMapTeam[]>(initialTeams);
  const [balloons, setBalloons] = useState<LiveBalloon[]>([]);
  const [printCounts, setPrintCounts] = useState<Record<string, number>>({});
  const [serverNowMs, setServerNowMs] = useState<number>(initialServerNowMs);

  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [selectedTeamForTap, setSelectedTeamForTap] = useState<string | null>(null);
  const [draggingTeamId, setDraggingTeamId] = useState<string | null>(null);
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dragOverCellKey, setDragOverCellKey] = useState<string | null>(null);
  const [freeformDragPreview, setFreeformDragPreview] = useState<{
    id: string;
    xPct: number;
    yPct: number;
  } | null>(null);
  const [teamSearch, setTeamSearch] = useState("");
  const [mapSearch, setMapSearch] = useState("");
  const [gridDensity, setGridDensity] = useState<GridDensity>("normal");
  const [renumberOpen, setRenumberOpen] = useState(false);
  const [numScheme, setNumScheme] = useState<SeatNumberingScheme>("lab-num");
  const [numDir, setNumDir] = useState<SeatNumberingDirection>("row-ltr");
  const [numCustomPrefix, setNumCustomPrefix] = useState("");
  const [numSkipBlocked, setNumSkipBlocked] = useState(true);
  const [placingPinMode, setPlacingPinMode] = useState(false);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const editVersionRef = useRef(0);
  const pollSeqRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floorPlanCanvasRef = useRef<HTMLDivElement | null>(null);
  const isPaintingGridRef = useRef(false);
  const freeformDragRef = useRef<{
    seatId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    lastXPct: number;
    lastYPct: number;
  } | null>(null);

  const activeLab = useMemo(
    () => blueprints.find((b) => b.id === activeLabId) ?? blueprints[0] ?? null,
    [blueprints, activeLabId],
  );

  const activeLabSummary = useMemo(
    () => (activeLab ? summarizeLabBlueprint(activeLab) : null),
    [activeLab],
  );

  const loadLive = useCallback(async () => {
    if (isTemplateMode || !contest.slug) return;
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
  }, [contest.slug, isTemplateMode]);

  useEffect(() => {
    if (isTemplateMode) return;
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
  }, [loadLive, isTemplateMode]);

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

  useEffect(() => {
    const stopPainting = () => {
      isPaintingGridRef.current = false;
    };
    window.addEventListener("pointerup", stopPainting);
    window.addEventListener("pointercancel", stopPainting);
    return () => {
      window.removeEventListener("pointerup", stopPainting);
      window.removeEventListener("pointercancel", stopPainting);
    };
  }, []);

  const gridLayoutTracks = useMemo(() => {
    if (!activeLab || activeLab.mode !== "grid") {
      return { template: "", slimDividerCols: new Set<number>() };
    }
    const minSeatTrack =
      gridDensity === "fit"
        ? "minmax(48px, 1fr)"
        : gridDensity === "compact"
          ? "minmax(68px, 1fr)"
          : "minmax(96px, 1fr)";
    const emptyEditTrack =
      gridDensity === "fit"
        ? "minmax(36px, 0.6fr)"
        : gridDensity === "compact"
          ? "minmax(52px, 0.7fr)"
          : "minmax(74px, 0.7fr)";
    const emptyLiveTrack = gridDensity === "fit" ? "24px" : gridDensity === "compact" ? "32px" : "44px";

    const slimDividerCols = new Set<number>();
    const tracks: string[] = [];
    for (let c = 0; c < activeLab.cols; c++) {
      let hasAny = false;
      let allVerticalDividers = true;
      for (let r = 0; r < activeLab.rows; r++) {
        const item = seatByRowCol.get(`${r}:${c}`);
        if (!item) continue;
        hasAny = true;
        if (item.kind !== "separator" || item.orientation === "horizontal") {
          allVerticalDividers = false;
        }
      }
      if (hasAny && allVerticalDividers) {
        slimDividerCols.add(c);
        tracks.push(mode === "edit" ? (gridDensity === "fit" ? "26px" : "38px") : "22px");
      } else if (!hasAny) {
        tracks.push(mode === "edit" ? emptyEditTrack : emptyLiveTrack);
      } else {
        tracks.push(minSeatTrack);
      }
    }
    return { template: tracks.join(" "), slimDividerCols };
  }, [activeLab, seatByRowCol, mode, gridDensity]);

  const mapSearchNorm = mapSearch.trim().toLowerCase();
  const mapSearchMatchIds = useMemo(() => {
    if (!mapSearchNorm || !activeLab) return null;
    const ids = new Set<string>();
    for (const s of getActiveBlueprintSeats(activeLab)) {
      const team = matched.teamBySeatId.get(s.id);
      const hay = [
        s.label,
        team?.name ?? "",
        ...(team?.memberNames ?? []),
      ]
        .join(" ")
        .toLowerCase();
      if (hay.includes(mapSearchNorm)) {
        ids.add(s.id);
      }
    }
    return ids;
  }, [mapSearchNorm, activeLab, matched.teamBySeatId]);

  const selectedSeat = useMemo(
    () => (activeLab ? getActiveBlueprintSeats(activeLab).find((s) => s.id === selectedSeatId) ?? null : null),
    [activeLab, selectedSeatId],
  );
  const selectedSeatTeam = selectedSeat ? matched.teamBySeatId.get(selectedSeat.id) ?? null : null;
  const selectedSeatFit = useMemo(() => {
    if (!activeLab || !selectedSeat || !selectedSeatTeam) return null;
    return evaluateTeamSeatFit(activeLab, selectedSeat, selectedSeatTeam, matched.teamBySeatId);
  }, [activeLab, selectedSeat, selectedSeatTeam, matched.teamBySeatId]);

  function updateActiveLab(updater: (lab: LabBlueprint) => LabBlueprint) {
    if (!activeLab) return;
    editVersionRef.current += 1;
    setBlueprints((prev) => prev.map((b) => (b.id === activeLab.id ? updater(b) : b)));
    setDirty(true);
  }

  function addLab() {
    if (blueprints.length >= MAX_BLUEPRINT_LABS) {
      setFlash({
        kind: "err",
        text: `Maximum ${MAX_BLUEPRINT_LABS} labs per ${isTemplateMode ? "seat map" : "contest"}.`,
      });
      return;
    }
    editVersionRef.current += 1;
    const name = nextUniqueLabName(blueprints);
    const newLab: LabBlueprint = {
      id: `lab-${Date.now().toString(36)}`,
      name,
      mode: "grid",
      rows: 4,
      cols: 6,
      seatPrefix: `${extractLabCode(name)}-`,
      floorPlanDataUrl: null,
      seats: generateGridSeats(4, 6, `${extractLabCode(name)}-`, defaultChairs),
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

  function applyPreset(preset: LabLayoutPreset) {
    if (!activeLab) return;
    updateActiveLab((lab) => ({
      ...lab,
      seats: generatePresetGridSeats(
        lab.rows,
        lab.cols,
        preset,
        defaultChairs,
        lab.seatPrefix ?? "PC-",
      ),
    }));
    setSelectedSeatId(null);
    const label =
      preset === "aisle-dividers"
        ? "Aisle + Dividers"
        : preset === "checkerboard"
          ? "Checkerboard Spaced"
          : preset === "team-pods"
            ? "Team-of-3 Pods"
            : "Standard Grid";
    setFlash({
      kind: "ok",
      text: `Applied "${label}" layout — drag items to customize, then ${isTemplateMode ? "Save Seat Map" : "Save Blueprint"}.`,
    });
  }

  function handleApplyRenumber() {
    if (!activeLab) return;
    updateActiveLab((lab) =>
      renumberLabSeats(lab, {
        scheme: numScheme,
        direction: numDir,
        customPrefix: numCustomPrefix,
        skipBlocked: numSkipBlocked,
      }),
    );
    setFlash({
      kind: "ok",
      text: isTemplateMode
        ? `Renumbered PCs in ${activeLab.name} — click Save Seat Map to keep changes.`
        : `Renumbered PCs in ${activeLab.name} — click Save Blueprint to update seated teams automatically.`,
    });
  }

  function applyChairsToAllPcs(chairs: number) {
    if (!activeLab) return;
    const clamped = Math.max(1, Math.min(MAX_SEAT_CHAIRS, chairs));
    updateActiveLab((lab) => ({
      ...lab,
      seats: lab.seats.map((s) => (s.kind === "seat" ? { ...s, seatCount: clamped } : s)),
    }));
    setFlash({ kind: "ok", text: `Updated all PCs in ${activeLab.name} to ${clamped} seat${clamped === 1 ? "" : "s"}/chair${clamped === 1 ? "" : "s"}.` });
  }

  async function persistBlueprintsNow(): Promise<boolean> {
    const savedVersion = editVersionRef.current;
    const res = templateMode
      ? await saveSeatMapTemplateAction(templateMode.id, templateName, templateDescription, blueprints)
      : await saveLabBlueprintsAction(contest.slug, blueprints);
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
          setFlash({
            kind: "ok",
            text: templateMode ? `Seat map "${templateName.trim() || templateMode.name}" saved.` : "Lab blueprints saved.",
          });
          if (!templateMode) await loadLive();
        }
      } catch {
        setFlash({ kind: "err", text: "Network error saving seat map." });
      }
    });
  }

  function handleApplyTemplate() {
    if (!selectedTemplateId || isTemplateMode || pending) return;
    const startVersion = editVersionRef.current;
    startTransition(async () => {
      try {
        const res = await applySeatMapTemplateToContestAction(contest.slug, selectedTemplateId);
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        if (editVersionRef.current === startVersion) {
          editVersionRef.current += 1;
          setBlueprints(res.blueprints);
          setActiveLabId(res.blueprints[0]?.id ?? "");
          setSelectedSeatId(null);
          setDirty(false);
        }
        setConfirmApplyTemplate(false);
        setFlash({ kind: "ok", text: res.message });
        await loadLive();
      } catch {
        setFlash({ kind: "err", text: "Network error applying seat map template." });
      }
    });
  }

  function handleSaveAsTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (isTemplateMode) return;
    const trimmed = saveAsName.trim();
    if (!trimmed) {
      setFlash({ kind: "err", text: "Enter a name for the reusable seat map." });
      return;
    }
    startTransition(async () => {
      try {
        const res = await saveContestMapAsTemplateAction(
          contest.slug,
          trimmed,
          saveAsDesc.trim(),
          blueprints,
        );
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        setTemplates((prev) => [res.meta, ...prev]);
        setSelectedTemplateId(res.meta.id);
        setSaveAsTemplateOpen(false);
        setSaveAsName("");
        setSaveAsDesc("");
        setFlash({ kind: "ok", text: res.message });
      } catch {
        setFlash({ kind: "err", text: "Network error saving seat map template." });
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

  function tryAssignTeamToSeat(teamId: string, seat: BlueprintSeat) {
    if (!activeLab || seat.kind !== "seat") return;
    if (seat.blocked) {
      setFlash({
        kind: "err",
        text: `${seat.label} is marked as a Buffer / Blocked PC. Unblock it in the inspector first to seat a team.`,
      });
      return;
    }
    assignTeam(teamId, activeLab.name, seat.label);
  }

  function handleAutoFill(spaced: boolean) {
    if (!activeLab) return;
    const plan = planAutoFillSeats(activeLab, teams, blueprints, { spaced });
    if (plan.length === 0) {
      setFlash({
        kind: "err",
        text: spaced
          ? "No spaced non-adjacent empty PCs or unseated teams available in this lab."
          : "No open active PCs or unseated teams available in this lab.",
      });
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
          setFlash({
            kind: "ok",
            text: spaced ? `${res.message} (Spaced — skipping adjacent PCs)` : res.message,
          });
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
    if (mode === "edit" && canManage && editToolMode === "layout" && brush === "erase") {
      updateActiveLab((lab) => ({
        ...lab,
        seats: lab.seats.filter((s) => s.id !== seat.id),
      }));
      if (selectedSeatId === seat.id) setSelectedSeatId(null);
      return;
    }
    if (mode === "edit" && canManage && selectedTeamForTap && seat.kind === "seat" && activeLab) {
      tryAssignTeamToSeat(selectedTeamForTap, seat);
      return;
    }
    setSelectedSeatId(seat.id);
  }

  function handleGridCellDrop(targetRow: number, targetCol: number, targetSeat: BlueprintSeat | null) {
    setDragOverCellKey(null);
    if (mode !== "edit" || !canManage || !activeLab) return;

    if (draggingItemId) {
      const sourceId = draggingItemId;
      setDraggingItemId(null);
      updateActiveLab((lab) => ({
        ...lab,
        seats: moveOrSwapGridSeat(lab.seats, sourceId, targetRow, targetCol, lab.rows, lab.cols),
      }));
      return;
    }

    if (draggingTeamId && targetSeat && targetSeat.kind === "seat") {
      const teamId = draggingTeamId;
      setDraggingTeamId(null);
      tryAssignTeamToSeat(teamId, targetSeat);
    }
  }

  function handlePlaceOnEmptyGridCell(r: number, c: number) {
    if (mode !== "edit" || !canManage || !activeLab) return;
    if (brush === "erase") return;
    let createdId: string | null = null;
    updateActiveLab((lab) => {
      if (lab.seats.length >= MAX_SEATS_PER_LAB) return lab;
      if (lab.seats.some((s) => s.row === r && s.col === c)) return lab;
      const created = createItemFromBrush(
        brush,
        lab.seats,
        {
          row: r,
          col: c,
          xPct: Math.round(((c + 0.5) / lab.cols) * 1000) / 10,
          yPct: Math.round(((r + 0.5) / lab.rows) * 1000) / 10,
        },
        defaultChairs,
        lab.seatPrefix,
      );
      createdId = created.id;
      return { ...lab, seats: [...lab.seats, created] };
    });
    if (createdId) setSelectedSeatId(createdId);
  }

  function handleEraseGridSeat(seatId: string) {
    if (mode !== "edit" || !canManage || editToolMode !== "layout" || brush !== "erase") return;
    updateActiveLab((lab) => ({
      ...lab,
      seats: lab.seats.filter((s) => s.id !== seatId),
    }));
    if (selectedSeatId === seatId) setSelectedSeatId(null);
  }

  function handleFloorPlanClick(e: React.MouseEvent<HTMLDivElement>) {
    if (mode !== "edit" || !canManage || editToolMode !== "layout" || !placingPinMode || !activeLab) return;
    if (brush === "erase") return;
    if (activeLab.seats.length >= MAX_SEATS_PER_LAB) {
      setFlash({ kind: "err", text: `Lab "${activeLab.name}" reached the ${MAX_SEATS_PER_LAB}-item limit.` });
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    let xPct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
    let yPct = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));
    if (snapToGrid) {
      xPct = Math.round(xPct / 2) * 2;
      yPct = Math.round(yPct / 2) * 2;
    } else {
      xPct = Math.round(xPct * 10) / 10;
      yPct = Math.round(yPct * 10) / 10;
    }
    const created = createItemFromBrush(
      brush,
      activeLab.seats,
      { row: 0, col: 0, xPct, yPct },
      defaultChairs,
      activeLab.seatPrefix,
    );
    updateActiveLab((lab) => ({ ...lab, seats: [...lab.seats, created] }));
    setSelectedSeatId(created.id);
  }

  function handleFreeformPointerDown(e: React.PointerEvent<HTMLDivElement>, seat: BlueprintSeat) {
    if (mode !== "edit" || !canManage || editToolMode !== "layout") return;
    if (brush === "erase") return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    freeformDragRef.current = {
      seatId: seat.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      lastXPct: seat.xPct,
      lastYPct: seat.yPct,
    };
  }

  function handleFreeformPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = freeformDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !floorPlanCanvasRef.current) return;
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) < 4
    ) {
      return;
    }
    drag.moved = true;
    const rect = floorPlanCanvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    let xPct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
    let yPct = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));
    if (snapToGrid) {
      xPct = Math.round(xPct / 2) * 2;
      yPct = Math.round(yPct / 2) * 2;
    } else {
      xPct = Math.round(xPct * 10) / 10;
      yPct = Math.round(yPct * 10) / 10;
    }
    drag.lastXPct = xPct;
    drag.lastYPct = yPct;
    setFreeformDragPreview({ id: drag.seatId, xPct, yPct });
  }

  function handleFreeformPointerUp(e: React.PointerEvent<HTMLDivElement>, seat: BlueprintSeat) {
    const drag = freeformDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const { moved, seatId, lastXPct, lastYPct } = drag;
    freeformDragRef.current = null;
    setFreeformDragPreview(null);
    if (moved) {
      updateActiveLab((lab) => ({
        ...lab,
        seats: moveFreeformSeat(lab.seats, seatId, lastXPct, lastYPct),
      }));
      setSelectedSeatId(seat.id);
    }
  }

  function handleFreeformPointerCancel(e: React.PointerEvent<HTMLDivElement>) {
    const drag = freeformDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    freeformDragRef.current = null;
    setFreeformDragPreview(null);
  }

  function changeSelectedSeatKind(nextKind: BlueprintSeatKind) {
    if (!selectedSeat || !activeLab || selectedSeat.kind === nextKind) return;
    updateActiveLab((lab) => ({
      ...lab,
      seats: lab.seats.map((s) => {
        if (s.id !== selectedSeat.id) return s;
        if (nextKind === "seat") {
          const existingUsed = new Set(
            lab.seats
              .filter((o) => o.id !== s.id && o.kind === "seat")
              .map((o) => normalizeSeatKey(o.label)),
          );
          const keepLabel =
            s.label.trim() && !existingUsed.has(normalizeSeatKey(s.label))
              ? s.label
              : nextUniqueSeatLabel(lab.seats, lab.seatPrefix ?? "PC-");
          return {
            id: s.id,
            label: keepLabel,
            kind: "seat",
            row: s.row,
            col: s.col,
            xPct: s.xPct,
            yPct: s.yPct,
            seatCount: s.seatCount ?? defaultChairs,
          };
        }
        if (nextKind === "separator") {
          return {
            id: s.id,
            label: s.kind === "seat" ? "Divider" : s.label || "Divider",
            kind: "separator",
            orientation: s.orientation ?? "vertical",
            row: s.row,
            col: s.col,
            xPct: s.xPct,
            yPct: s.yPct,
          };
        }
        if (nextKind === "desk") {
          return {
            id: s.id,
            label: s.kind === "seat" ? "Desk" : s.label || "Desk",
            kind: "desk",
            row: s.row,
            col: s.col,
            xPct: s.xPct,
            yPct: s.yPct,
          };
        }
        return {
          id: s.id,
          label: s.kind === "seat" ? "Door" : s.label || "Landmark",
          kind: "landmark",
          row: s.row,
          col: s.col,
          xPct: s.xPct,
          yPct: s.yPct,
        };
      }),
    }));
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
      {/* Calm Ops Header */}
      <header className="space-y-3 border-b-2 border-line/30 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/65">
              {isTemplateMode
                ? "ICPC Reusable Seat Map · Pre-Contest Lab Configuration"
                : `${contest.title} · Physical Seating & Runner Map`}
            </p>
            <h1 className="font-pixel text-base text-title sm:text-lg">
              {isTemplateMode ? (templateName.trim() || "CONFIGURE SEAT MAP") : "VISUAL LAB SEAT MAP"}
            </h1>
          </div>
          {!isTemplateMode && canManage && (
            <div className="inline-flex border-2 border-line font-mono text-xs">
              <button
                type="button"
                onClick={() => setMode("live")}
                aria-pressed={mode === "live"}
                className={`px-3 py-1.5 font-bold ${
                  mode === "live" ? "bg-ink text-paper" : "bg-surface text-ink/75"
                }`}
              >
                🗺 LIVE RUNNER MAP
              </button>
              <button
                type="button"
                onClick={() => setMode("edit")}
                aria-pressed={mode === "edit"}
                className={`px-3 py-1.5 font-bold ${
                  mode === "edit" ? "bg-acm text-paper" : "bg-surface text-ink/75"
                }`}
              >
                🛠 EDIT &amp; SEAT TEAMS
              </button>
            </div>
          )}
        </div>

        {isTemplateMode ? (
          <div className="space-y-2.5">
            <nav aria-label="Seat map templates" className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink/65">
              <Link href="/icpc?tab=seat-maps" className="hover:text-ink hover:underline">
                ← All Reusable Seat Maps
              </Link>
              <span aria-hidden="true">·</span>
              <Link href="/icpc" className="hover:text-ink hover:underline">
                ICPC Contests
              </Link>
            </nav>
            <div className="grid gap-3 sm:grid-cols-2 border border-line/30 bg-panel/70 p-3 font-mono text-xs">
              <label className="space-y-1">
                <span className="block text-[11px] font-bold uppercase text-ink/70">Seat Map Name</span>
                <input
                  type="text"
                  value={templateName}
                  maxLength={80}
                  onChange={(e) => {
                    editVersionRef.current += 1;
                    setTemplateName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="e.g. PSUT CS Labs (301 + 302)"
                  className="w-full border border-line/60 bg-surface px-2.5 py-1.5 text-xs text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] font-bold uppercase text-ink/70">Notes / Description (optional)</span>
                <input
                  type="text"
                  value={templateDescription}
                  maxLength={240}
                  onChange={(e) => {
                    editVersionRef.current += 1;
                    setTemplateDescription(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="e.g. Spaced seating for 3-member teams"
                  className="w-full border border-line/60 bg-surface px-2.5 py-1.5 text-xs text-ink"
                />
              </label>
            </div>
          </div>
        ) : (
          <nav aria-label="Contest operations" className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink/65">
            {canRunBalloons && (
              <>
                <Link
                  href={`/icpc/${encodeURIComponent(contest.slug)}/balloons`}
                  className="hover:text-ink hover:underline"
                >
                  Balloon Queue
                </Link>
                <span aria-hidden="true">·</span>
              </>
            )}
            <Link
              href={`/icpc/${encodeURIComponent(contest.slug)}/print-queue`}
              className="hover:text-ink hover:underline"
            >
              Print Queue
            </Link>
            {canManage && (
              <>
                <span aria-hidden="true">·</span>
                <Link
                  href={`/icpc/${encodeURIComponent(contest.slug)}/admin`}
                  className="hover:text-ink hover:underline"
                >
                  Admin Studio
                </Link>
                {canManageGlobalTemplates && (
                  <>
                    <span aria-hidden="true">·</span>
                    <Link href="/icpc?tab=seat-maps" className="hover:text-ink hover:underline">
                      Seat Map Templates
                    </Link>
                  </>
                )}
              </>
            )}
          </nav>
        )}
      </header>

      {/* Lab Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/50 bg-panel px-4 py-2.5 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {blueprints.map((lab) => {
            const isActive = lab.id === activeLab?.id;
            const summary = summarizeLabBlueprint(lab);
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
                {lab.name} ({summary.activePcs} PCs)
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
          {activeLabSummary && (
            <span className="font-bold text-ink">
              🖥 {activeLabSummary.activePcs} PCs · 🪑 {activeLabSummary.totalChairs} seats
              {activeLabSummary.blockedPcs > 0 && ` · 🚫 ${activeLabSummary.blockedPcs} buffer`}
            </span>
          )}
          {!isTemplateMode && (
            <>
              <span>
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500 mr-1" />
                Online
              </span>
              <span>
                <span className="inline-block h-2 w-2 rounded-full bg-amber-400 mr-1" />
                Checked in
              </span>
              <span>🎈 {totalPendingBalloonsInLab} pending</span>
            </>
          )}
          {mode === "edit" && canManage && (
            <button
              type="button"
              disabled={pending || !dirty}
              onClick={handleSaveBlueprints}
              className="btn btn-primary text-xs disabled:opacity-45"
            >
              {dirty ? (isTemplateMode ? "💾 SAVE SEAT MAP*" : "💾 SAVE BLUEPRINT*") : "✓ SAVED"}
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

      {/* Contest Template Attach / Save-as-Template Bar */}
      {!isTemplateMode && mode === "edit" && canManage && (
        <div className="space-y-3 border-2 border-line/50 bg-panel/80 px-4 py-3 font-mono text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-ink/75">📥 Attach Seat Map Template:</span>
              {templates.length > 0 ? (
                <>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => {
                      setSelectedTemplateId(e.target.value);
                      setConfirmApplyTemplate(false);
                    }}
                    className="border border-line/60 bg-surface px-2.5 py-1 text-xs text-ink"
                  >
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name} ({tpl.labCount} {tpl.labCount === 1 ? "lab" : "labs"} · {tpl.totalPcs} PCs)
                      </option>
                    ))}
                  </select>
                  {confirmApplyTemplate ? (
                    <span className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={handleApplyTemplate}
                        className="border-2 border-acm bg-acm px-2.5 py-1 text-xs font-bold text-paper"
                      >
                        CONFIRM REPLACE LAYOUT
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => setConfirmApplyTemplate(false)}
                        className="text-xs text-ink/70 underline"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={pending || !selectedTemplateId}
                      onClick={() => setConfirmApplyTemplate(true)}
                      className="btn btn-ghost text-xs"
                    >
                      LOAD TEMPLATE
                    </button>
                  )}
                </>
              ) : (
                <span className="text-ink/60">
                  No saved templates yet.{" "}
                  {canManageGlobalTemplates && (
                    <Link href="/icpc?tab=seat-maps" className="underline text-ink">
                      Create one in Seat Maps →
                    </Link>
                  )}
                </span>
              )}
            </div>

            {canManageGlobalTemplates && (
              <button
                type="button"
                onClick={() => {
                  setSaveAsTemplateOpen((v) => !v);
                  if (!saveAsName) setSaveAsName(`${contest.title} Map`.slice(0, 80));
                }}
                className="btn btn-ghost text-xs"
              >
                {saveAsTemplateOpen ? "✕ Close" : "💾 Save Current Map as Template"}
              </button>
            )}
          </div>

          {confirmApplyTemplate && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              ⚠ Loading a template replaces this contest&apos;s current lab layout (existing teams remain in the contest and match any seats with the same lab &amp; seat label).
            </p>
          )}

          {saveAsTemplateOpen && canManageGlobalTemplates && (
            <form
              onSubmit={handleSaveAsTemplate}
              className="flex flex-wrap items-end gap-2 border-t border-line/20 pt-2.5"
            >
              <label className="flex-1 min-w-48 space-y-1">
                <span className="block text-[11px] text-ink/70">Template Name</span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={saveAsName}
                  onChange={(e) => setSaveAsName(e.target.value)}
                  placeholder="e.g. PSUT CS Labs (301 + 302)"
                  className="w-full border border-line/60 bg-surface px-2.5 py-1 text-xs text-ink"
                />
              </label>
              <label className="flex-1 min-w-48 space-y-1">
                <span className="block text-[11px] text-ink/70">Description (optional)</span>
                <input
                  type="text"
                  maxLength={240}
                  value={saveAsDesc}
                  onChange={(e) => setSaveAsDesc(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full border border-line/60 bg-surface px-2.5 py-1 text-xs text-ink"
                />
              </label>
              <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                {pending ? "SAVING…" : "SAVE TEMPLATE"}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Admin Blueprint Controls Bar */}
      {mode === "edit" && canManage && activeLab && (
        <div className="space-y-3 border-2 border-acm/60 bg-panel p-4 font-mono text-xs">
          {/* Row 1: Lab Identity, Canvas Mode, Edit Sub-Mode, Auto-Fill */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5">
                <span className="font-bold text-ink/70">Lab:</span>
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
                  onClick={() => updateActiveLab((lab) => normalizeLabForGridMode(lab))}
                  className={`px-2.5 py-1 ${activeLab.mode === "grid" ? "bg-ink text-paper font-bold" : "bg-surface"}`}
                >
                  GRID
                </button>
                <button
                  type="button"
                  onClick={() => updateActiveLab((lab) => ({ ...lab, mode: "floorplan" }))}
                  className={`px-2.5 py-1 ${activeLab.mode === "floorplan" ? "bg-ink text-paper font-bold" : "bg-surface"}`}
                >
                  FREEFORM / FLOOR PLAN
                </button>
              </div>

              {!isTemplateMode && (
                <div className="inline-flex border border-acm/70">
                  <button
                    type="button"
                    onClick={() => {
                      setEditToolMode("layout");
                      setSelectedTeamForTap(null);
                    }}
                    className={`px-2.5 py-1 ${
                      editToolMode === "layout" ? "bg-acm text-paper font-bold" : "bg-surface text-ink"
                    }`}
                  >
                    🧱 MOVE &amp; BUILD
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditToolMode("teams");
                      setPlacingPinMode(false);
                    }}
                    className={`px-2.5 py-1 ${
                      editToolMode === "teams" ? "bg-acm text-paper font-bold" : "bg-surface text-ink"
                    }`}
                  >
                    👥 SEAT TEAMS
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isTemplateMode && (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => handleAutoFill(false)}
                    className="btn btn-ghost text-xs"
                    title="Fill every open active (non-blocked) PC"
                  >
                    ⚡ AUTO-FILL ALL
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => handleAutoFill(true)}
                    className="btn btn-ghost text-xs"
                    title="Skip adjacent PCs so teams do not sit right next to each other"
                  >
                    ↔ AUTO-FILL SPACED
                  </button>
                </>
              )}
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

          {/* Row 2: Grid Dimensions / Presets OR Freeform Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/20 pt-3">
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
                <span className="text-ink/50 ml-1">Presets:</span>
                <button
                  type="button"
                  onClick={() => applyPreset("standard")}
                  className="btn btn-ghost text-[11px]"
                >
                  Full Grid
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("aisle-dividers")}
                  className="btn btn-ghost text-[11px]"
                  title="Center walkway aisle with vertical dividers between PCs"
                >
                  Aisle + Dividers
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("checkerboard")}
                  className="btn btn-ghost text-[11px]"
                  title="Alternates active PCs and empty Buffer PCs so nobody sits side-by-side"
                >
                  Checkerboard Spaced
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("team-pods")}
                  className="btn btn-ghost text-[11px]"
                  title="3-chair team PCs with 1–2 adjacent buffer seats so 1–3 person teams always sit next to each other"
                >
                  Team-of-3 Pods
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn btn-ghost cursor-pointer text-xs">
                  📤 {activeLab.floorPlanDataUrl ? "CHANGE FLOOR PLAN" : "UPLOAD FLOOR PLAN (OPTIONAL)"}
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
                {activeLab.floorPlanDataUrl && (
                  <button
                    type="button"
                    onClick={() => updateActiveLab((lab) => ({ ...lab, floorPlanDataUrl: null }))}
                    className="text-[11px] text-signal underline"
                  >
                    Remove Image
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPlacingPinMode((v) => !v)}
                  className={`border px-2.5 py-1 font-bold ${
                    placingPinMode
                      ? "border-acm bg-acm text-paper"
                      : "border-line/60 bg-surface text-ink"
                  }`}
                >
                  {placingPinMode ? "📍 CLICK CANVAS TO PLACE (ON)" : "📍 CLICK CANVAS TO PLACE"}
                </button>
                <button
                  type="button"
                  onClick={() => setSnapToGrid((v) => !v)}
                  className={`border px-2.5 py-1 ${
                    snapToGrid ? "border-line bg-ink text-paper font-bold" : "border-line/60 bg-surface text-ink/75"
                  }`}
                  title="Snap dragged items to 2% grid lines"
                >
                  ⊞ Snap {snapToGrid ? "ON" : "OFF"}
                </button>
              </div>
            )}

            {/* Chairs/Seats per PC + Renumber Quick Controls */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-ink/70">Chairs/PC:</span>
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setDefaultChairs(n)}
                  className={`border px-2 py-0.5 font-bold ${
                    defaultChairs === n
                      ? "border-line bg-ink text-paper"
                      : "border-line/50 bg-surface text-ink/75 hover:border-line"
                  }`}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                onClick={() => applyChairsToAllPcs(defaultChairs)}
                className="btn btn-ghost text-[11px]"
                title="Set every PC in this lab to this number of chairs"
              >
                Apply to all PCs
              </button>
              <button
                type="button"
                onClick={() => setRenumberOpen((v) => !v)}
                className={`border px-2.5 py-1 text-[11px] font-bold ${
                  renumberOpen
                    ? "border-acm bg-acm text-paper"
                    : "border-line/60 bg-surface text-ink hover:border-line"
                }`}
                title="Renumber all PCs using composite lab-number + seat-number patterns"
              >
                # Renumber PCs
              </button>
            </div>
          </div>

          {/* Collapsible Composite Seat Numbering Panel */}
          {renumberOpen && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-acm/35 bg-acm/5 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5">
                  <span className="font-bold text-ink/75">Format:</span>
                  <select
                    value={numScheme}
                    onChange={(e) => setNumScheme(e.target.value as SeatNumberingScheme)}
                    className="border border-line/60 bg-surface px-2 py-1 text-xs"
                  >
                    <option value="lab-num">Lab + Seat ({extractLabCode(activeLab.name)}-01)</option>
                    <option value="lab-row-col">Lab + Row + Seat ({extractLabCode(activeLab.name)}-A01)</option>
                    <option value="row-col">Row + Seat (A01, B01)</option>
                    <option value="pc">Standard (PC-01)</option>
                    <option value="custom">Custom Prefix…</option>
                  </select>
                </label>

                {numScheme === "custom" && (
                  <input
                    type="text"
                    value={numCustomPrefix}
                    maxLength={16}
                    onChange={(e) => setNumCustomPrefix(e.target.value)}
                    placeholder={`${extractLabCode(activeLab.name)}-`}
                    className="w-28 border border-line/60 bg-surface px-2 py-1 text-xs"
                  />
                )}

                <label className="flex items-center gap-1.5">
                  <span className="font-bold text-ink/75">Order:</span>
                  <select
                    value={numDir}
                    onChange={(e) => setNumDir(e.target.value as SeatNumberingDirection)}
                    className="border border-line/60 bg-surface px-2 py-1 text-xs"
                  >
                    <option value="row-ltr">Rows L→R</option>
                    <option value="row-rtl">Rows R→L</option>
                    <option value="col-ttb">Columns ↓ (Aisles)</option>
                    <option value="snake">Snake / Serpentine</option>
                  </select>
                </label>

                <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={numSkipBlocked}
                    onChange={(e) => setNumSkipBlocked(e.target.checked)}
                  />
                  <span>Skip buffer PCs</span>
                </label>
              </div>

              <button
                type="button"
                onClick={handleApplyRenumber}
                className="btn btn-primary text-[11px]"
              >
                APPLY RENUMBERING
              </button>
            </div>
          )}

          {/* Row 3: Object Brush Palette (Move & Build mode) */}
          {editToolMode === "layout" && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-ink/70 font-bold mr-1">Place tool:</span>
                {BRUSH_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBrush(opt.id)}
                    className={`border px-2.5 py-1 transition-colors ${
                      brush === opt.id
                        ? opt.id === "erase"
                          ? "border-signal bg-signal text-white font-bold"
                          : "border-acm bg-acm text-paper font-bold"
                        : "border-line/50 bg-surface text-ink/80 hover:border-line"
                    }`}
                  >
                    {opt.icon} {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-ink/65">
                {activeLab.mode === "grid"
                  ? "Drag items to move/swap, click or drag across empty cells to paint."
                  : "Drag any item directly on the canvas to reposition it. Toggle 'Click Canvas to Place' to add items."}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Map Utility Strip: Find Seat/Team + Large-Lab Density Toggle */}
      {activeLab && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line/40 bg-panel px-3 py-2 font-mono text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={mapSearch}
              onChange={(e) => setMapSearch(e.target.value)}
              placeholder="🔍 Find seat, team, or member on map…"
              className="w-64 max-w-full border border-line/50 bg-surface px-2.5 py-1 text-xs"
            />
            {mapSearchMatchIds && (
              <span className="text-[11px] text-ink/70">
                {mapSearchMatchIds.size} match{mapSearchMatchIds.size === 1 ? "" : "es"}
              </span>
            )}
          </div>

          {activeLab.mode === "grid" && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-ink/65">View:</span>
              {(
                [
                  ["normal", "Normal"],
                  ["compact", "Compact"],
                  ["fit", "Fit 50+"],
                ] as const
              ).map(([density, lbl]) => (
                <button
                  key={density}
                  type="button"
                  onClick={() => setGridDensity(density)}
                  className={`border px-2 py-0.5 text-[11px] ${
                    gridDensity === density
                      ? "border-line bg-ink text-paper font-bold"
                      : "border-line/40 bg-surface text-ink/75 hover:border-line"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}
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
                className={`grid ${gridDensity === "fit" ? "gap-1" : gridDensity === "compact" ? "gap-1.5" : "gap-2"}`}
                style={{
                  gridTemplateColumns:
                    gridLayoutTracks.template || `repeat(${activeLab.cols}, minmax(96px, 1fr))`,
                }}
              >
                {Array.from({ length: activeLab.rows * activeLab.cols }, (_, idx) => {
                  const r = Math.floor(idx / activeLab.cols);
                  const c = idx % activeLab.cols;
                  const cellKey = `${r}:${c}`;
                  const seat = seatByRowCol.get(cellKey) ?? null;
                  const isDragOver = dragOverCellKey === cellKey;
                  const canDragItem = mode === "edit" && canManage && editToolMode === "layout";
                  const isSlimCol = gridLayoutTracks.slimDividerCols.has(c);
                  const tileHeightClass =
                    gridDensity === "fit"
                      ? "min-h-[48px] p-1"
                      : gridDensity === "compact"
                        ? "min-h-[58px] p-1.5"
                        : "min-h-[82px] p-2";

                  if (!seat) {
                    const brushMeta = BRUSH_OPTIONS.find((b) => b.id === brush);
                    return (
                      <div
                        key={`empty-${r}-${c}`}
                        onDragOver={(e) => {
                          if (mode === "edit" && canManage && draggingItemId) {
                            e.preventDefault();
                            setDragOverCellKey(cellKey);
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverCellKey === cellKey) setDragOverCellKey(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleGridCellDrop(r, c, null);
                        }}
                        onPointerDown={(e) => {
                          if (e.button === 0 && canDragItem && brush !== "erase") {
                            e.preventDefault();
                            isPaintingGridRef.current = true;
                            handlePlaceOnEmptyGridCell(r, c);
                          }
                        }}
                        onPointerEnter={() => {
                          if (isPaintingGridRef.current && canDragItem && brush !== "erase") {
                            handlePlaceOnEmptyGridCell(r, c);
                          }
                        }}
                        className={`flex ${tileHeightClass} select-none items-center justify-center border border-dashed font-mono text-[10px] transition-colors ${
                          isDragOver
                            ? "border-acm bg-acm/15 text-acm ring-2 ring-acm/40"
                            : "border-line/20 bg-surface/30 text-ink/35"
                        }`}
                      >
                        {canDragItem && brush !== "erase" ? (
                          <button
                            type="button"
                            onClick={() => handlePlaceOnEmptyGridCell(r, c)}
                            title={`Click or drag to place ${brushMeta?.label ?? "PC"}`}
                            className="h-full w-full px-1 py-1 hover:bg-acm/10 hover:text-ink"
                          >
                            {isSlimCol || gridDensity === "fit" ? "+" : `+ ${brushMeta?.label ?? "PC"}`}
                          </button>
                        ) : (
                          <span>{isSlimCol || gridDensity === "fit" ? "" : "Aisle"}</span>
                        )}
                      </div>
                    );
                  }

                  const isSelected = seat.id === selectedSeatId;
                  const isSearchMatch = mapSearchMatchIds ? mapSearchMatchIds.has(seat.id) : false;
                  const isSearchDimmed = Boolean(mapSearchMatchIds && !isSearchMatch);

                  const nonPcGridHandlers = {
                    draggable: canDragItem && brush !== "erase",
                    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
                      if (e.button === 0 && canDragItem && brush === "erase") {
                        e.preventDefault();
                        isPaintingGridRef.current = true;
                        handleEraseGridSeat(seat.id);
                      }
                    },
                    onPointerEnter: () => {
                      if (isPaintingGridRef.current && canDragItem && brush === "erase") {
                        handleEraseGridSeat(seat.id);
                      }
                    },
                    onDragStart: (e: React.DragEvent<HTMLDivElement>) => {
                      if (!canDragItem || brush === "erase") return;
                      e.dataTransfer.setData("text/plain", seat.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDraggingItemId(seat.id);
                    },
                    onDragEnd: () => {
                      setDraggingItemId(null);
                      setDragOverCellKey(null);
                    },
                    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
                      if (canDragItem && draggingItemId) {
                        e.preventDefault();
                        setDragOverCellKey(cellKey);
                      }
                    },
                    onDragLeave: () => {
                      if (dragOverCellKey === cellKey) setDragOverCellKey(null);
                    },
                    onDrop: (e: React.DragEvent<HTMLDivElement>) => {
                      e.preventDefault();
                      handleGridCellDrop(r, c, seat);
                    },
                    onClick: () => handleSeatClick(seat),
                    role: "button" as const,
                    tabIndex: 0,
                    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSeatClick(seat);
                      }
                    },
                  };

                  if (seat.kind === "separator") {
                    const isHoriz = seat.orientation === "horizontal";
                    return (
                      <div
                        key={seat.id}
                        {...nonPcGridHandlers}
                        title={`Divider: ${seat.label}`}
                        className={`flex ${tileHeightClass} cursor-pointer flex-col items-center justify-center gap-1 border font-mono text-[10px] transition-all ${
                          isSlimCol ? "px-1 py-1" : ""
                        } ${isSearchDimmed ? "opacity-30" : ""} ${
                          isDragOver
                            ? "border-acm bg-acm/20 ring-2 ring-acm/50"
                            : isSelected || isSearchMatch
                              ? "border-acm bg-acm/15 text-title ring-2 ring-acm/40"
                              : "border-sky-500/30 bg-sky-500/5 text-ink/65 hover:border-sky-500/70"
                        }`}
                      >
                        <div
                          className={`rounded border border-sky-500/60 bg-sky-200/75 dark:bg-sky-400/35 shadow-sm ${
                            isHoriz ? "h-2.5 w-full" : isSlimCol ? "h-10 w-2" : "h-8 w-2"
                          }`}
                        />
                        {!isSlimCol && gridDensity !== "fit" && (
                          <span className="truncate max-w-full opacity-75">{seat.label}</span>
                        )}
                      </div>
                    );
                  }

                  if (seat.kind === "desk") {
                    return (
                      <div
                        key={seat.id}
                        {...nonPcGridHandlers}
                        className={`flex ${tileHeightClass} cursor-pointer flex-col items-center justify-center gap-0.5 border-2 font-mono text-xs transition-all ${
                          isSearchDimmed ? "opacity-30" : ""
                        } ${
                          isDragOver
                            ? "border-acm bg-acm/20 ring-2 ring-acm/50"
                            : isSelected || isSearchMatch
                              ? "border-acm bg-acm/15 text-title ring-2 ring-acm/40"
                              : "border-amber-700/45 bg-amber-500/10 text-ink/80 hover:border-amber-600"
                        }`}
                      >
                        <span className="text-sm">🪵</span>
                        <span className="truncate max-w-full font-bold text-[10px]">{seat.label}</span>
                      </div>
                    );
                  }

                  if (seat.kind === "landmark") {
                    return (
                      <div
                        key={seat.id}
                        {...nonPcGridHandlers}
                        className={`flex ${tileHeightClass} cursor-pointer flex-col items-center justify-center border-2 border-dashed font-mono text-xs transition-all ${
                          isSearchDimmed ? "opacity-30" : ""
                        } ${
                          isDragOver
                            ? "border-acm bg-acm/20 ring-2 ring-acm/50"
                            : isSelected || isSearchMatch
                              ? "border-acm bg-acm/15 text-title ring-2 ring-acm/40"
                              : "border-line/40 bg-console/10 text-ink/70 hover:border-line"
                        }`}
                      >
                        <span className="truncate max-w-full font-bold uppercase text-[10px]">{seat.label}</span>
                        {gridDensity === "normal" && <span className="text-[10px] opacity-60">Landmark</span>}
                      </div>
                    );
                  }

                  const team = matched.teamBySeatId.get(seat.id) ?? null;
                  const teamBalloons = team ? balloonsByTeamId.get(team.id) ?? [] : [];
                  const teamPrints = team ? printCounts[team.id] ?? 0 : 0;
                  const online = seatOnlineStatus(team);
                  const chairs = getSeatChairCount(seat);
                  const teamFit = team
                    ? evaluateTeamSeatFit(activeLab, seat, team, matched.teamBySeatId)
                    : null;
                  const canDragTeamHere =
                    mode === "edit" && canManage && editToolMode === "teams" && Boolean(team);

                  return (
                    <div
                      key={seat.id}
                      draggable={(canDragItem && brush !== "erase") || canDragTeamHere}
                      onPointerDown={(e) => {
                        if (e.button === 0 && canDragItem && brush === "erase") {
                          e.preventDefault();
                          isPaintingGridRef.current = true;
                          handleEraseGridSeat(seat.id);
                        }
                      }}
                      onPointerEnter={() => {
                        if (isPaintingGridRef.current && canDragItem && brush === "erase") {
                          handleEraseGridSeat(seat.id);
                        }
                      }}
                      onDragStart={(e) => {
                        if (canDragItem && brush !== "erase") {
                          e.dataTransfer.setData("text/plain", seat.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDraggingItemId(seat.id);
                        } else if (canDragTeamHere && team) {
                          e.dataTransfer.setData("text/plain", team.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDraggingTeamId(team.id);
                        }
                      }}
                      onDragEnd={() => {
                        setDraggingItemId(null);
                        setDraggingTeamId(null);
                        setDragOverCellKey(null);
                      }}
                      onDragOver={(e) => {
                        if (mode === "edit" && canManage && (draggingItemId || draggingTeamId)) {
                          e.preventDefault();
                          setDragOverCellKey(cellKey);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverCellKey === cellKey) setDragOverCellKey(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleGridCellDrop(r, c, seat);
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
                      className={`relative flex ${tileHeightClass} cursor-pointer flex-col justify-between border-2 text-left transition-all ${
                        isSearchDimmed ? "opacity-25" : ""
                      } ${
                        isDragOver
                          ? "border-acm bg-acm/20 ring-2 ring-acm/50"
                          : isSearchMatch
                            ? "border-acm bg-acm/15 ring-2 ring-acm"
                            : isSelected
                              ? "border-acm bg-acm/15 ring-2 ring-acm/40"
                              : seat.blocked
                                ? "border-dashed border-line/40 bg-ink/5 opacity-80 hover:border-line"
                                : teamBalloons.length > 0
                                  ? "border-amber-500 bg-amber-500/10"
                                  : teamFit?.status === "tight"
                                    ? "border-amber-500/80 bg-amber-500/5 hover:border-acm"
                                    : team
                                      ? "border-line bg-surface hover:border-acm"
                                      : "border-line/35 bg-surface/60 hover:border-line"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-0.5 font-mono text-[10px] sm:text-[11px]">
                        <span className="truncate font-bold text-ink/80">
                          {canDragItem && gridDensity === "normal" && <span className="mr-0.5 opacity-45">⠿</span>}
                          {seat.label}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {!seat.blocked && gridDensity !== "fit" && (chairs > 1 || mode === "edit") && (
                            <span
                              title={`${chairs} physical seat${chairs === 1 ? "" : "s"}/chair${chairs === 1 ? "" : "s"}`}
                              className="text-[10px] text-ink/60"
                            >
                              🪑{chairs}
                            </span>
                          )}
                          {teamFit && teamFit.memberCount > 1 && gridDensity !== "fit" && (
                            <span
                              title={
                                teamFit.status === "tight"
                                  ? `Tight fit: ${teamFit.memberCount} members at ${teamFit.pcChairs} chair(s) with no adjacent free seats`
                                  : teamFit.status === "adjacent"
                                    ? `${teamFit.memberCount} members seated together using ${teamFit.pcChairs} chair + ${teamFit.adjacentFreeSlots} adjacent slot(s)`
                                    : `${teamFit.memberCount} team members`
                              }
                              className={`text-[9px] font-bold ${
                                teamFit.status === "tight"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-ink/65"
                              }`}
                            >
                              {teamFit.status === "tight" ? `⚠${teamFit.memberCount}p` : `👥${teamFit.memberCount}`}
                            </span>
                          )}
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

                      {seat.blocked ? (
                        <div className="space-y-0.5">
                          <span className="inline-block border border-line/40 bg-surface/80 px-1 py-0.5 font-mono text-[9px] font-bold uppercase text-ink/65">
                            {gridDensity === "fit" ? "🚫" : "🚫 Buffer"}
                          </span>
                          {team && (
                            <p className="truncate font-sans text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              ⚠ {team.name}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className={`truncate font-sans font-semibold text-title ${gridDensity === "fit" ? "text-[10px]" : "text-xs"}`}>
                          {team ? team.name : <span className="text-ink/40 font-mono">{gridDensity === "fit" ? "—" : "Empty"}</span>}
                        </p>
                      )}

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
            /* Freeform / Floor Plan Canvas */
            <div
              ref={floorPlanCanvasRef}
              onClick={handleFloorPlanClick}
              className={`relative min-h-[480px] w-full overflow-hidden border-2 border-line/60 bg-console/5 ${
                !activeLab.floorPlanDataUrl
                  ? "bg-[radial-gradient(circle,rgba(128,128,128,0.22)_1px,transparent_1px)] [background-size:24px_24px]"
                  : ""
              } ${placingPinMode && mode === "edit" ? "cursor-crosshair" : ""}`}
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
                <div className="pointer-events-none flex h-[480px] items-start justify-between p-3 font-mono text-[11px] text-ink/50">
                  <span>FREEFORM BLUEPRINT CANVAS</span>
                  {mode === "edit" && (
                    <span>Drag PCs, desks &amp; dividers anywhere — or upload a floor plan photo above</span>
                  )}
                </div>
              )}

              {activeLab.seats.map((seat) => {
                const team = seat.kind === "seat" ? matched.teamBySeatId.get(seat.id) ?? null : null;
                const teamBalloons = team ? balloonsByTeamId.get(team.id) ?? [] : [];
                const online = seatOnlineStatus(team);
                const isSelected = seat.id === selectedSeatId;
                const chairs = getSeatChairCount(seat);
                const canPointerMove = mode === "edit" && canManage && editToolMode === "layout";
                const canDragTeamHere =
                  mode === "edit" && canManage && editToolMode === "teams" && seat.kind === "seat" && Boolean(team);
                const posX = freeformDragPreview?.id === seat.id ? freeformDragPreview.xPct : seat.xPct;
                const posY = freeformDragPreview?.id === seat.id ? freeformDragPreview.yPct : seat.yPct;

                const commonPointerHandlers = {
                  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => handleFreeformPointerDown(e, seat),
                  onPointerMove: handleFreeformPointerMove,
                  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => handleFreeformPointerUp(e, seat),
                  onPointerCancel: handleFreeformPointerCancel,
                };

                if (seat.kind === "separator") {
                  const isHoriz = seat.orientation === "horizontal";
                  return (
                    <div
                      key={seat.id}
                      style={{ left: `${posX}%`, top: `${posY}%` }}
                      {...commonPointerHandlers}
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
                      title={`Divider: ${seat.label}`}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 select-none touch-none rounded border-2 shadow-sm transition-transform ${
                        canPointerMove ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                      } ${isHoriz ? "h-3.5 w-16" : "h-16 w-3.5"} ${
                        isSelected
                          ? "z-20 border-acm bg-acm/70 ring-2 ring-acm/40"
                          : "z-10 border-sky-500/80 bg-sky-300/65 dark:bg-sky-400/45 hover:border-acm"
                      }`}
                    />
                  );
                }

                if (seat.kind === "desk") {
                  return (
                    <div
                      key={seat.id}
                      style={{ left: `${posX}%`, top: `${posY}%` }}
                      {...commonPointerHandlers}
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
                      title={`Desk: ${seat.label}`}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 select-none touch-none rounded border-2 px-2.5 py-1 font-mono text-[11px] shadow-sm ${
                        canPointerMove ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                      } ${
                        isSelected
                          ? "z-20 border-acm bg-acm text-paper"
                          : "border-amber-700/60 bg-amber-500/20 text-ink hover:border-amber-600"
                      }`}
                    >
                      🪵 {seat.label}
                    </div>
                  );
                }

                if (seat.kind === "landmark") {
                  return (
                    <div
                      key={seat.id}
                      style={{ left: `${posX}%`, top: `${posY}%` }}
                      {...commonPointerHandlers}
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
                      title={`Landmark: ${seat.label}`}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 select-none touch-none rounded border-2 border-dashed px-2 py-1 font-mono text-[10px] font-bold uppercase shadow-sm ${
                        canPointerMove ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                      } ${
                        isSelected
                          ? "z-20 border-acm bg-acm text-paper"
                          : "border-line/60 bg-panel/90 text-ink/80"
                      }`}
                    >
                      📍 {seat.label}
                    </div>
                  );
                }

                return (
                  <div
                    key={seat.id}
                    style={{ left: `${posX}%`, top: `${posY}%` }}
                    {...commonPointerHandlers}
                    draggable={canDragTeamHere}
                    onDragStart={(e) => {
                      if (canDragTeamHere && team) {
                        e.dataTransfer.setData("text/plain", team.id);
                        e.dataTransfer.effectAllowed = "move";
                        setDraggingTeamId(team.id);
                      }
                    }}
                    onDragEnd={() => setDraggingTeamId(null)}
                    onDragOver={(e) => {
                      if (mode === "edit" && canManage && draggingTeamId) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (mode !== "edit" || !canManage) return;
                      e.preventDefault();
                      const droppedId = draggingTeamId;
                      setDraggingTeamId(null);
                      if (droppedId) tryAssignTeamToSeat(droppedId, seat);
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
                    className={`absolute -translate-x-1/2 -translate-y-1/2 select-none touch-none rounded border-2 px-2 py-1 font-mono text-[11px] shadow-md transition-transform hover:scale-105 ${
                      canPointerMove ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                    } ${
                      isSelected
                        ? "z-20 border-acm bg-acm text-paper"
                        : seat.blocked
                          ? "border-dashed border-line/50 bg-surface/85 text-ink/60"
                          : teamBalloons.length > 0
                            ? "z-10 border-amber-500 bg-amber-400 text-console font-bold"
                            : team
                              ? "border-line bg-panel text-ink"
                              : "border-line/60 bg-surface/90 text-ink/70"
                    }`}
                    title={
                      seat.blocked
                        ? `${seat.label} — Buffer / Blocked PC`
                        : team
                          ? `${seat.label} (${chairs} chair${chairs === 1 ? "" : "s"}) — ${team.name}`
                          : `${seat.label} (${chairs} chair${chairs === 1 ? "" : "s"})`
                    }
                  >
                    <div className="flex items-center gap-1">
                      {seat.blocked ? (
                        <span>🚫</span>
                      ) : (
                        team && (
                          <span
                            className={`inline-block h-2 w-2 rounded-full ${
                              online === "online"
                                ? "bg-emerald-500"
                                : online === "seen"
                                  ? "bg-amber-400"
                                  : "bg-ink/30"
                            }`}
                          />
                        )
                      )}
                      <span className="font-bold">{seat.label}</span>
                      {!seat.blocked && chairs > 1 && (
                        <span className="text-[9px] opacity-75">🪑{chairs}</span>
                      )}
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
              {selectedSeat
                ? `${
                    selectedSeat.kind === "seat"
                      ? selectedSeat.blocked
                        ? "BUFFER PC"
                        : "PC"
                      : selectedSeat.kind.toUpperCase()
                  } · ${selectedSeat.label}`
                : "TAP ANY ITEM"}
            </h2>
            {!selectedSeat ? (
              <p className="font-mono text-xs text-ink/60">
                {mode === "live"
                  ? "Tap a PC on the map to inspect the team and claim/deliver balloons directly."
                  : "Click any PC, desk, divider, or landmark to edit its label, chair count, or buffer status — or drag it to move."}
              </p>
            ) : (
              <div className="space-y-3 font-mono text-xs">
                {mode === "edit" && canManage && activeLab && (
                  <div className="space-y-2.5 border-b border-line/25 pb-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink/70">Label</span>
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

                    <div className="space-y-1">
                      <span className="block text-[11px] text-ink/70">Item Type</span>
                      <div className="grid grid-cols-2 gap-1">
                        {(
                          [
                            ["seat", "🖥 PC"],
                            ["desk", "🪵 Desk"],
                            ["separator", "║ Divider"],
                            ["landmark", "📍 Landmark"],
                          ] as const
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => changeSelectedSeatKind(k)}
                            className={`border px-2 py-1 text-[11px] ${
                              selectedSeat.kind === k
                                ? "border-acm bg-acm text-paper font-bold"
                                : "border-line/50 bg-surface text-ink/80 hover:border-line"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    {selectedSeat.kind === "seat" && (
                      <>
                        <div className="space-y-1">
                          <span className="block text-[11px] text-ink/70">
                            Seats / Chairs at this PC
                          </span>
                          <div className="flex items-center gap-1">
                            {Array.from({ length: MAX_SEAT_CHAIRS }, (_, i) => i + 1).map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() =>
                                  updateActiveLab((lab) => ({
                                    ...lab,
                                    seats: lab.seats.map((s) =>
                                      s.id === selectedSeat.id ? { ...s, seatCount: n } : s,
                                    ),
                                  }))
                                }
                                className={`flex-1 border py-1 text-center font-bold ${
                                  getSeatChairCount(selectedSeat) === n
                                    ? "border-line bg-ink text-paper"
                                    : "border-line/50 bg-surface text-ink/75 hover:border-line"
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>

                        <label className="flex cursor-pointer items-center gap-2 border border-line/40 bg-surface/70 px-2.5 py-1.5">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedSeat.blocked)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateActiveLab((lab) => ({
                                ...lab,
                                seats: lab.seats.map((s) => {
                                  if (s.id !== selectedSeat.id) return s;
                                  if (checked) return { ...s, blocked: true };
                                  const next = { ...s };
                                  delete next.blocked;
                                  return next;
                                }),
                              }));
                            }}
                          />
                          <span className="text-[11px] leading-tight">
                            <strong>Buffer / Blocked PC</strong> — keep empty so teams don&apos;t sit too close
                          </span>
                        </label>
                      </>
                    )}

                    {selectedSeat.kind === "separator" && (
                      <div className="space-y-1">
                        <span className="block text-[11px] text-ink/70">Divider Orientation</span>
                        <div className="grid grid-cols-2 gap-1">
                          {(
                            [
                              ["vertical", "│ Vertical"],
                              ["horizontal", "─ Horizontal"],
                            ] as const
                          ).map(([ori, lbl]) => (
                            <button
                              key={ori}
                              type="button"
                              onClick={() =>
                                updateActiveLab((lab) => ({
                                  ...lab,
                                  seats: lab.seats.map((s) =>
                                    s.id === selectedSeat.id ? { ...s, orientation: ori } : s,
                                  ),
                                }))
                              }
                              className={`border px-2 py-1 text-[11px] ${
                                (selectedSeat.orientation ?? "vertical") === ori
                                  ? "border-line bg-ink text-paper font-bold"
                                  : "border-line/50 bg-surface text-ink/80"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeLab.mode === "floorplan" && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink/70">X (%)</span>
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
                          <span className="text-[11px] text-ink/70">Y (%)</span>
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

                    <div className="flex items-center justify-end pt-1">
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
                        Remove Item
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
                              {formatDeskLabel(activeLab?.name, selectedSeat.label)} ·{" "}
                              {seatOnlineStatus(selectedSeatTeam) === "online"
                                ? "🟢 Online"
                                : seatOnlineStatus(selectedSeatTeam) === "seen"
                                  ? "🟡 Checked in"
                                  : "⚪ Not logged in"}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const text = formatSeatWithTeam(
                                  activeLab?.name,
                                  selectedSeat.label,
                                  selectedSeatTeam.name,
                                );
                                void navigator.clipboard?.writeText(text);
                                setFlash({ kind: "ok", text: `Copied "${text}"` });
                              }}
                              className="text-[11px] text-ink/70 underline hover:text-ink"
                              title="Copy combined lab + seat + team label"
                            >
                              Copy
                            </button>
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
                        </div>

                        {/* Team Members & Side-by-Side Seating Fit */}
                        {selectedSeatFit && (
                          <div
                            className={`border px-2.5 py-1.5 text-[11px] space-y-1 ${
                              selectedSeatFit.status === "tight"
                                ? "border-amber-500/70 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                                : "border-line/35 bg-surface/70 text-ink/80"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 font-bold">
                              <span>
                                👥 {selectedSeatFit.memberCount} member{selectedSeatFit.memberCount === 1 ? "" : "s"}
                              </span>
                              <span>
                                {selectedSeatFit.status === "ok"
                                  ? `✓ ${selectedSeatFit.pcChairs} chair${selectedSeatFit.pcChairs === 1 ? "" : "s"}`
                                  : selectedSeatFit.status === "adjacent"
                                    ? `↔ ${selectedSeatFit.pcChairs}🪑 + ${selectedSeatFit.adjacentFreeSlots} adj.`
                                    : `⚠ Tight (${selectedSeatFit.pcChairs}🪑)`}
                              </span>
                            </div>
                            {selectedSeatFit.status === "tight" && (
                              <p className="text-[10px] leading-snug">
                                Not enough chairs or adjacent free seats in this row for all {selectedSeatFit.memberCount} teammates to sit next to each other.
                              </p>
                            )}
                            {selectedSeatTeam.memberNames && selectedSeatTeam.memberNames.length > 0 && (
                              <p className="text-[10px] text-ink/70 truncate" title={selectedSeatTeam.memberNames.join(", ")}>
                                {selectedSeatTeam.memberNames.join(" · ")}
                              </p>
                            )}
                          </div>
                        )}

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
                    ) : !isTemplateMode ? (
                      <p className="text-ink/60">Seat is currently empty.</p>
                    ) : null}
                  </>
                )}
              </div>
            )}
          </div>

          {isTemplateMode && (
            <div className="border-2 border-line/60 bg-panel p-4 space-y-2 font-mono text-xs text-ink/75">
              <p className="font-pixel text-[10px] text-title">USING THIS SEAT MAP</p>
              <p className="leading-relaxed">
                Save your layout here, then select this template when creating a new ICPC contest on{" "}
                <Link href="/icpc" className="underline text-ink">
                  /icpc
                </Link>{" "}
                — or click <strong>LOAD TEMPLATE</strong> inside any existing contest&apos;s Seat Map to attach it and seat teams.
              </p>
            </div>
          )}

          {/* Unseated Teams Drawer (Edit Mode) */}
          {!isTemplateMode && mode === "edit" && canManage && (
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
                  const members = Math.max(1, t.memberCount ?? 1);
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", t.id);
                        e.dataTransfer.effectAllowed = "move";
                        setDraggingTeamId(t.id);
                      }}
                      onDragEnd={() => setDraggingTeamId(null)}
                      onClick={() => setSelectedTeamForTap(isPicked ? null : t.id)}
                      className={`flex cursor-grab items-center justify-between gap-2 border px-2.5 py-1.5 font-sans text-xs font-semibold transition-colors ${
                        isPicked
                          ? "border-acm bg-acm/20 text-title"
                          : "border-line/40 bg-surface text-ink hover:border-line"
                      }`}
                    >
                      <span className="truncate">{t.name}</span>
                      <span
                        title={`${members} member${members === 1 ? "" : "s"}`}
                        className="shrink-0 font-mono text-[10px] text-ink/65"
                      >
                        {members > 1 ? `👥${members}` : "👤1"}
                      </span>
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
