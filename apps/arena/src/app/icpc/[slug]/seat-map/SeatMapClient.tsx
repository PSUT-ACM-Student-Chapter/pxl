"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useTransition } from "react";
import {
  alignCanvasItems,
  batchUpdateCanvasItems,
  countItemsOutsideBounds,
  createCanvasSeatRow,
  DEFAULT_CANVAS_GRID,
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  defaultCanvasItemSize,
  duplicateCanvasItems,
  ensureCanvasLab,
  extractLabCode,
  fitCanvasToContent,
  generateCanvasShapePreset,
  generatePresetGridSeats,
  getLabDefaultDeskSize,
  getLabDefaultSeatSize,
  getLabRowStampGap,
  getSeatChairCount,
  matchTeamsToBlueprint,
  MAX_BLUEPRINT_LABS,
  MAX_CANVAS_HEIGHT,
  MAX_CANVAS_WIDTH,
  MAX_DEFAULT_DESK_HEIGHT,
  MAX_DEFAULT_DESK_WIDTH,
  MAX_DEFAULT_SEAT_HEIGHT,
  MAX_DEFAULT_SEAT_WIDTH,
  MAX_FLOORPLAN_DATA_URL_CHARS,
  MAX_ROW_STAMP_GAP,
  MAX_SEAT_CHAIRS,
  MAX_SEATS_PER_LAB,
  MIN_CANVAS_HEIGHT,
  MIN_CANVAS_WIDTH,
  MIN_DESK_HEIGHT,
  MIN_DESK_WIDTH,
  MIN_SEAT_HEIGHT,
  MIN_SEAT_WIDTH,
  moveCanvasItems,
  nextUniqueSeatLabel,
  normalizeRotation,
  normalizeSeatKey,
  planAutoFillSeats,
  renumberLabSeats,
  resizeCanvasItem,
  ROOM_SIZE_PRESETS,
  SEAT_SIZE_PRESETS,
  summarizeLabBlueprint,
  validateLabBlueprints,
  type BatchCanvasItemPatch,
  type BlueprintSeat,
  type CanvasAlignAxis,
  type CanvasShapePreset,
  type LabBlueprint,
  type LabLayoutPreset,
  type LabOccupancyMode,
  type LandmarkType,
  type SeatMapTeam,
  type SeatMapTemplateMeta,
  type SeatNumberingDirection,
  type SeatNumberingScheme,
  type SeatRotation,
} from "@/lib/icpc-seat-map";
import {
  computeServerDraftFingerprint,
  formatRelativeDraftAge,
  hasLabOrSeatNameChanges,
  isTextInputFocused,
  LOCAL_DRAFT_DEBOUNCE_MS,
  packSeatMapDraft,
  parseAutosavePref,
  SEAT_MAP_AUTOSAVE_PREF_KEY,
  seatMapDraftStorageKey,
  serializeAutosavePref,
  SERVER_AUTOSAVE_DEBOUNCE_MS,
  unpackSeatMapDraft,
  type RestoredSeatMapDraft,
  type SeatMapAutosaveStatus,
} from "@/lib/seat-map-autosave";
import {
  DEFAULT_TOOL_DOCK_PREFS,
  parseToolDockPrefs,
  SEAT_MAP_DOCK_STORAGE_KEY,
  type ToolDockPrefs,
} from "@/lib/seat-map-dock";
import { createBlueprintHistoryState, historyReducer } from "@/lib/seat-map-history";
import { saveSeatMapTemplateAction } from "../../seat-maps/actions";
import { claimBalloonAction, deliverBalloonAction } from "../balloons/actions";
import {
  applySeatMapTemplateToContestAction,
  assignTeamToSeatAction,
  bulkAssignSeatsAction,
  saveContestMapAsTemplateAction,
  saveLabBlueprintsAction,
} from "./actions";
import { ClampedNumberInput } from "./ClampedNumberInput";
import { downloadLabPng } from "./export-png";
import { LabCanvas, type CanvasLiveBalloon, type CanvasTool } from "./LabCanvas";
import { ToolIcon } from "./SeatMapIcons";
import { ToolDock } from "./ToolDock";

type SeatMapLiveResponse = {
  ok: boolean;
  serverNowMs?: number;
  teams?: SeatMapTeam[];
  balloons?: CanvasLiveBalloon[];
  printCountsByTeam?: Record<string, number>;
};

const TOOL_BUTTONS: Array<{ id: CanvasTool; label: string; key: string; hint: string }> = [
  { id: "select", label: "Select", key: "V", hint: "Select, box-select, resize & rotate (V)" },
  { id: "hand", label: "Pan", key: "H", hint: "Pan canvas (H or hold Space)" },
  { id: "seat", label: "Seat", key: "S", hint: "Click to place a PC seat (S)" },
  { id: "row", label: "Row", key: "R", hint: "Click to stamp a row of seats (R)" },
  { id: "blocked", label: "Buffer", key: "B", hint: "Place a blocked/buffer PC (B)" },
  { id: "desk", label: "Desk", key: "D", hint: "Click or drag to draw a desk (D)" },
  { id: "wall", label: "Wall", key: "W", hint: "Click or drag to draw a wall/pillar (W)" },
  { id: "board", label: "Board", key: "O", hint: "Click or drag to draw a board/screen (O)" },
  { id: "door", label: "Door", key: "I", hint: "Click or drag to place a door (I)" },
  { id: "proctor", label: "Zone", key: "Z", hint: "Click or drag to draw a zone/proctor area (Z)" },
  { id: "erase", label: "Erase", key: "E", hint: "Click any item to delete (E)" },
];

function nextUniqueLabName(labs: LabBlueprint[]): string {
  const used = new Set(labs.map((l) => normalizeSeatKey(l.name)));
  let n = 1;
  while (used.has(normalizeSeatKey(`Lab ${n}`))) n++;
  return `Lab ${n}`;
}

function makeUid(): string {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return `${Date.now().toString(36)}-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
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
  isParticipantView = false,
  participantTeam = null,
  initialServerNowMs,
  initialBlueprints,
  initialTeams,
  initialTemplates = [],
}: {
  contest: { slug: string; title: string };
  templateMode?: { id: string; name: string; description: string };
  currentUserId: string | null;
  canManage: boolean;
  canManageGlobalTemplates?: boolean;
  canRunBalloons: boolean;
  canManageBalloons: boolean;
  isParticipantView?: boolean;
  participantTeam?: { id: string; name: string; lab: string | null; seat: string | null } | null;
  initialServerNowMs: number;
  initialBlueprints: LabBlueprint[];
  initialTeams: SeatMapTeam[];
  initialTemplates?: SeatMapTemplateMeta[];
}) {
  const isTemplateMode = Boolean(templateMode);
  const [history, dispatchHistory] = useReducer(
    historyReducer,
    initialBlueprints,
    (init) => createBlueprintHistoryState(init.map((b) => ensureCanvasLab(b))),
  );
  const { blueprints, undoStack, redoStack, dirty } = history;
  const [confirmDeleteLabId, setConfirmDeleteLabId] = useState<string | null>(null);
  const [activeLabId, setActiveLabId] = useState<string>(() => {
    if (participantTeam?.lab) {
      const match = initialBlueprints.find(
        (l) => normalizeSeatKey(l.name) === normalizeSeatKey(participantTeam.lab),
      );
      if (match) return match.id;
    }
    return initialBlueprints[0]?.id ?? "";
  });

  const [mode, setMode] = useState<"live" | "edit">(
    isTemplateMode ? "edit" : "live",
  );
  const [editSubMode, setEditSubMode] = useState<"layout" | "assign">("layout");
  const [tool, setTool] = useState<CanvasTool>("select");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [lockBackground, setLockBackground] = useState(false);
  const [rowStampCount, setRowStampCount] = useState(4);
  const [rowStampDirection, setRowStampDirection] = useState<"horizontal" | "vertical">("horizontal");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  // Template state
  const [templateName, setTemplateName] = useState(templateMode?.name ?? "");
  const [templateDescription, setTemplateDescription] = useState(templateMode?.description ?? "");
  const [templates, setTemplates] = useState<SeatMapTemplateMeta[]>(initialTemplates);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(initialTemplates[0]?.id ?? "");
  const [confirmApplyTemplate, setConfirmApplyTemplate] = useState(false);
  const [saveAsTemplateOpen, setSaveAsTemplateOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const [saveAsDesc, setSaveAsDesc] = useState("");

  // Live ops & seating state
  const [teams, setTeams] = useState<SeatMapTeam[]>(initialTeams);
  const [balloons, setBalloons] = useState<CanvasLiveBalloon[]>([]);
  const [printCounts, setPrintCounts] = useState<Record<string, number>>({});
  const [serverNowMs, setServerNowMs] = useState<number>(initialServerNowMs);
  const [selectedTeamForTap, setSelectedTeamForTap] = useState<string | null>(null);
  const [spacedAutoFill, setSpacedAutoFill] = useState(false);

  // Search, focus, and collapsible tool drawers
  const [mapSearch, setMapSearch] = useState("");
  const [teamSearch, setTeamSearch] = useState("");
  const [focusRequest, setFocusRequest] = useState<{ seatId: string; seq: number } | null>(null);
  const [extrasOpen, setExtrasOpen] = useState<"none" | "presets" | "renumber" | "room" | "shortcuts">("none");
  const [presetRows, setPresetRows] = useState(4);
  const [presetCols, setPresetCols] = useState(6);
  const [presetKind, setPresetKind] = useState<LabLayoutPreset | CanvasShapePreset>("standard");
  const [confirmPreset, setConfirmPreset] = useState(false);
  const [numScheme, setNumScheme] = useState<SeatNumberingScheme>("lab-num");
  const [numDir, setNumDir] = useState<SeatNumberingDirection>("row-ltr");
  const [numCustomPrefix, setNumCustomPrefix] = useState("");
  const [numSkipBlocked, setNumSkipBlocked] = useState(true);

  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  // Hybrid autosave & local draft recovery state
  const templateModeId = templateMode?.id ?? null;
  const draftStorageKey = useMemo(
    () =>
      seatMapDraftStorageKey(
        templateModeId ? { kind: "template", id: templateModeId } : { kind: "contest", slug: contest.slug },
      ),
    [templateModeId, contest.slug],
  );
  const [autosaveEnabled, setAutosaveEnabled] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<SeatMapAutosaveStatus>("idle");
  const [autosaveDetail, setAutosaveDetail] = useState<string | null>(null);
  const [localDraftSaved, setLocalDraftSaved] = useState(false);
  const [recoverableDraft, setRecoverableDraft] = useState<RestoredSeatMapDraft | null>(null);
  const [awaitingManualPublish, setAwaitingManualPublish] = useState(false);
  const [draftNowMs, setDraftNowMs] = useState<number>(initialServerNowMs);
  const [canvasInteracting, setCanvasInteracting] = useState(false);
  const [focusBlurTick, setFocusBlurTick] = useState(0);
  const [autosaveRetrySeq, setAutosaveRetrySeq] = useState(0);
  const [manualSaveSeq, setManualSaveSeq] = useState(0);
  const lastHandledManualSaveSeqRef = useRef(0);
  const savedBaseFingerprintRef = useRef<string | null>(null);
  const autosavePrefHydratedRef = useRef(false);
  const isMountedRef = useRef(true);
  const savingRef = useRef(false);
  const queuedManualSaveRef = useRef(false);
  const savedTemplateMetaRef = useRef<{ templateName: string; templateDescription: string }>({
    templateName: templateMode?.name ?? "",
    templateDescription: templateMode?.description ?? "",
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Full-Screen Studio Mode & persisted moveable tool dock preferences
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dockPrefs, setDockPrefs] = useState<ToolDockPrefs>(DEFAULT_TOOL_DOCK_PREFS);
  const [studioPanelCollapsed, setStudioPanelCollapsed] = useState(false);
  const studioStageRef = useRef<HTMLDivElement | null>(null);
  const dockPrefsHydratedRef = useRef(false);

  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const stored = window.localStorage.getItem(SEAT_MAP_DOCK_STORAGE_KEY);
        if (stored) setDockPrefs(parseToolDockPrefs(stored));
        const storedAutosave = window.localStorage.getItem(SEAT_MAP_AUTOSAVE_PREF_KEY);
        if (storedAutosave !== null) setAutosaveEnabled(parseAutosavePref(storedAutosave));
      } catch {
        // Ignore storage restrictions
      } finally {
        dockPrefsHydratedRef.current = true;
        autosavePrefHydratedRef.current = true;
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!dockPrefsHydratedRef.current) return;
    try {
      window.localStorage.setItem(SEAT_MAP_DOCK_STORAGE_KEY, JSON.stringify(dockPrefs));
    } catch {
      // Ignore storage restrictions
    }
  }, [dockPrefs]);

  useEffect(() => {
    if (!autosavePrefHydratedRef.current) return;
    try {
      window.localStorage.setItem(SEAT_MAP_AUTOSAVE_PREF_KEY, serializeAutosavePref(autosaveEnabled));
    } catch {
      // Ignore storage restrictions
    }
  }, [autosaveEnabled]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((v) => !v);
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  const editVersionRef = useRef(0);
  const savedSnapshotRef = useRef<LabBlueprint[]>(blueprints);
  const clipboardRef = useRef<BlueprintSeat[]>([]);
  const pollSeqRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeLab = useMemo(
    () => blueprints.find((b) => b.id === activeLabId) ?? blueprints[0] ?? null,
    [blueprints, activeLabId],
  );

  const labSummary = useMemo(
    () => (activeLab ? summarizeLabBlueprint(activeLab) : null),
    [activeLab],
  );

  const { teamBySeatId, unseatedTeams, otherLabTeams } = useMemo(() => {
    if (!activeLab) {
      return { teamBySeatId: new Map<string, SeatMapTeam>(), unseatedTeams: teams, otherLabTeams: [] };
    }
    return matchTeamsToBlueprint(activeLab, teams, blueprints);
  }, [activeLab, teams, blueprints]);

  const balloonsByTeamId = useMemo(() => {
    const map = new Map<string, CanvasLiveBalloon[]>();
    for (const b of balloons) {
      const list = map.get(b.teamId) ?? [];
      list.push(b);
      map.set(b.teamId, list);
    }
    return map;
  }, [balloons]);

  // Auto-focus participant's own seat on mount
  const didAutoFocusParticipantRef = useRef(false);
  useEffect(() => {
    if (didAutoFocusParticipantRef.current || !participantTeam || !activeLab) return;
    const seat = activeLab.seats.find(
      (s) => s.kind === "seat" && teamBySeatId.get(s.id)?.id === participantTeam.id,
    );
    if (seat) {
      didAutoFocusParticipantRef.current = true;
      const id = setTimeout(() => {
        setSelectedIds(new Set([seat.id]));
        setFocusRequest({ seatId: seat.id, seq: 1 });
      }, 60);
      return () => clearTimeout(id);
    }
  }, [participantTeam, activeLab, teamBySeatId]);

  // Live polling for staff Ops mode
  const fetchLive = useCallback(async () => {
    if (isTemplateMode || isParticipantView || !contest.slug) return;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    const seq = ++pollSeqRef.current;
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/seat-map/live`, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as SeatMapLiveResponse;
      if (!data.ok || seq !== pollSeqRef.current) return;
      if (data.serverNowMs) setServerNowMs(data.serverNowMs);
      if (data.teams) setTeams(data.teams);
      if (data.balloons) setBalloons(data.balloons);
      if (data.printCountsByTeam) setPrintCounts(data.printCountsByTeam);
    } catch {
      // Ignore abort / transient network error
    }
  }, [contest.slug, isTemplateMode, isParticipantView]);

  useEffect(() => {
    if (isTemplateMode || isParticipantView) return;
    let active = true;
    const tick = async () => {
      if (!active) return;
      await fetchLive();
      if (!active) return;
      pollTimerRef.current = setTimeout(tick, 10_000);
    };
    const startId = setTimeout(tick, 200);
    return () => {
      active = false;
      clearTimeout(startId);
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      pollAbortRef.current?.abort();
    };
  }, [fetchLive, isTemplateMode, isParticipantView]);

  const onUserMutatedLayout = useCallback(() => {
    setRecoverableDraft(null);
    setAwaitingManualPublish(false);
    setAutosaveStatus((prev) => (prev === "invalid" || prev === "error" ? "idle" : prev));
    setAutosaveDetail(null);
  }, []);

  // Mutate blueprints with pure reducer Undo history (optional coalesceKey prevents typing/slider edits from flooding the undo stack)
  const commitBlueprints = useCallback(
    (updater: (prev: LabBlueprint[]) => LabBlueprint[], coalesceKey?: string) => {
      editVersionRef.current += 1;
      dispatchHistory({ type: "COMMIT", updater, coalesceKey, nowMs: Date.now() });
      onUserMutatedLayout();
    },
    [onUserMutatedLayout],
  );

  const updateActiveLab = useCallback(
    (updater: (lab: LabBlueprint) => LabBlueprint, coalesceKey?: string) => {
      if (!activeLab) return;
      const targetId = activeLab.id;
      commitBlueprints(
        (prev) => prev.map((l) => (l.id === targetId ? updater(l) : l)),
        coalesceKey ? `${targetId}:${coalesceKey}` : undefined,
      );
    },
    [activeLab, commitBlueprints],
  );

  const handleUndo = useCallback(() => {
    editVersionRef.current += 1;
    dispatchHistory({ type: "UNDO" });
    onUserMutatedLayout();
    setSelectedIds(new Set());
  }, [onUserMutatedLayout]);

  const handleRedo = useCallback(() => {
    editVersionRef.current += 1;
    dispatchHistory({ type: "REDO" });
    onUserMutatedLayout();
    setSelectedIds(new Set());
  }, [onUserMutatedLayout]);

  const isEditingLayout = mode === "edit" && canManage && editSubMode === "layout";
  const isAssigningTeams = !isTemplateMode && mode === "edit" && canManage && editSubMode === "assign";

  const toggleLockBackground = useCallback(() => {
    const next = !lockBackground;
    setLockBackground(next);
    if (next && activeLab) {
      setSelectedIds((prev) => {
        const kept = new Set<string>();
        for (const s of activeLab.seats) {
          if (s.kind === "seat" && prev.has(s.id)) kept.add(s.id);
        }
        return kept;
      });
    }
  }, [lockBackground, activeLab]);

  // Keyboard shortcuts while editing layout + layered Escape dismissal (confirm -> popovers -> selection/tool -> fullscreen)
  useEffect(() => {
    if ((!isEditingLayout || !activeLab) && !confirmDeleteLabId && !isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );
      if (e.key === "Escape") {
        if (confirmDeleteLabId) {
          e.preventDefault();
          setConfirmDeleteLabId(null);
          return;
        }
        if (inEditable) return;
        if (extrasOpen !== "none" || saveAsTemplateOpen) {
          e.preventDefault();
          setExtrasOpen("none");
          setSaveAsTemplateOpen(false);
          return;
        }
        if (selectedIds.size > 0 || selectedTeamForTap || (isEditingLayout && tool !== "select")) {
          e.preventDefault();
          setSelectedIds(new Set());
          setSelectedTeamForTap(null);
          if (isEditingLayout) setTool("select");
          return;
        }
        if (isFullscreen) {
          e.preventDefault();
          setIsFullscreen(false);
        }
        return;
      }
      if (!isEditingLayout || !activeLab || inEditable) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedIds(new Set(activeLab.seats.map((s) => s.id)));
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c" && selectedIds.size > 0) {
        e.preventDefault();
        clipboardRef.current = activeLab.seats.filter((s) => selectedIds.has(s.id));
        setFlash({
          kind: "ok",
          text: `Copied ${clipboardRef.current.length} item${clipboardRef.current.length === 1 ? "" : "s"}. Press Ctrl+V to paste.`,
        });
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v" && clipboardRef.current.length > 0) {
        e.preventDefault();
        const canvasW = activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH;
        const canvasH = activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT;
        const offset = (activeLab.gridSize ?? DEFAULT_CANVAS_GRID) * 2;
        const seed = makeUid();
        const working = [...activeLab.seats];
        const createdIds: string[] = [];
        for (let i = 0; i < clipboardRef.current.length; i++) {
          if (working.length >= MAX_SEATS_PER_LAB) break;
          const src = clipboardRef.current[i];
          const dims = defaultCanvasItemSize(src.kind, src.orientation, src.landmarkType);
          const w = src.w ?? dims.w;
          const h = src.h ?? dims.h;
          const x = Math.max(0, Math.min(canvasW - w, Math.round((src.x ?? 0) + offset)));
          const y = Math.max(0, Math.min(canvasH - h, Math.round((src.y ?? 0) + offset)));
          const label =
            src.kind === "seat"
              ? nextUniqueSeatLabel(working, src.blocked ? "BUF-" : activeLab.seatPrefix ?? `${extractLabCode(activeLab.name)}-`)
              : src.label;
          const id = `${src.kind === "seat" ? "s" : "i"}-${seed}-${i + 1}`;
          working.push({
            ...src,
            id,
            label,
            x,
            y,
            w,
            h,
            xPct: Math.round(((x + w / 2) / canvasW) * 1000) / 10,
            yPct: Math.round(((y + h / 2) / canvasH) * 1000) / 10,
          });
          createdIds.push(id);
        }
        if (createdIds.length > 0) {
          updateActiveLab((lab) => ({ ...lab, seats: working }));
          setSelectedIds(new Set(createdIds));
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d" && selectedIds.size > 0) {
        e.preventDefault();
        const res = duplicateCanvasItems(
          activeLab.seats,
          selectedIds,
          { width: activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH, height: activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT },
          activeLab.gridSize ?? DEFAULT_CANVAS_GRID,
          activeLab.seatPrefix,
          makeUid(),
        );
        updateActiveLab((lab) => ({ ...lab, seats: res.seats }));
        setSelectedIds(new Set(res.createdIds));
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.size > 0) {
        e.preventDefault();
        updateActiveLab((lab) => ({
          ...lab,
          seats: lab.seats.filter((s) => !selectedIds.has(s.id)),
        }));
        setSelectedIds(new Set());
        return;
      }
      if (selectedIds.size > 0 && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? (activeLab.gridSize ?? DEFAULT_CANVAS_GRID) * 2 : activeLab.gridSize ?? DEFAULT_CANVAS_GRID;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        updateActiveLab((lab) => ({
          ...lab,
          seats: moveCanvasItems(
            lab.seats,
            selectedIds,
            dx,
            dy,
            { width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH, height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT },
          ),
        }));
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "?") {
        e.preventDefault();
        setExtrasOpen((v) => (v === "shortcuts" ? "none" : "shortcuts"));
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === "v") setTool("select");
      else if (lower === "h") setTool("hand");
      else if (lower === "s") setTool("seat");
      else if (lower === "r") setTool("row");
      else if (lower === "b") setTool("blocked");
      else if (lower === "d") setTool("desk");
      else if (lower === "w") setTool("wall");
      else if (lower === "o") setTool("board");
      else if (lower === "i") setTool("door");
      else if (lower === "z") setTool("proctor");
      else if (lower === "e") setTool("erase");
      else if (lower === "g") setSnapEnabled((v) => !v);
      else if (lower === "l") toggleLockBackground();
      else if (lower === "q" && selectedIds.size > 0) {
        const step = e.shiftKey ? 90 : 15;
        updateActiveLab((lab) => ({
          ...lab,
          seats: lab.seats.map((s) => {
            if (!selectedIds.has(s.id)) return s;
            const nextRot = normalizeRotation((s.rotation ?? 0) + step);
            return { ...s, rotation: nextRot === 0 ? undefined : nextRot };
          }),
        }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isEditingLayout,
    activeLab,
    selectedIds,
    selectedTeamForTap,
    tool,
    extrasOpen,
    saveAsTemplateOpen,
    confirmDeleteLabId,
    isFullscreen,
    handleUndo,
    handleRedo,
    toggleLockBackground,
    updateActiveLab,
  ]);

  const [batchWInput, setBatchWInput] = useState("");
  const [batchHInput, setBatchHInput] = useState("");

  // Clear batch W/H draft inputs whenever switching labs or leaving multi-select
  useEffect(() => {
    if (selectedIds.size >= 2) return;
    const id = setTimeout(() => {
      setBatchWInput("");
      setBatchHInput("");
    }, 0);
    return () => clearTimeout(id);
  }, [activeLabId, selectedIds.size]);

  const activeSeatDefaults = useMemo(
    () => (activeLab ? getLabDefaultSeatSize(activeLab) : { w: 100, h: 72 }),
    [activeLab],
  );
  const activeDeskDefaults = useMemo(
    () => (activeLab ? getLabDefaultDeskSize(activeLab) : { w: 120, h: 60 }),
    [activeLab],
  );
  const activeRowStampGap = useMemo(
    () => (activeLab ? getLabRowStampGap(activeLab) : 20),
    [activeLab],
  );

  const handleRowStampGapChange = useCallback(
    (nextGap: number) => {
      const clamped = Math.max(0, Math.min(MAX_ROW_STAMP_GAP, Math.round(nextGap)));
      updateActiveLab((lab) => ({ ...lab, rowStampGap: clamped }), "room:row-gap");
    },
    [updateActiveLab],
  );

  const handleApplyRoomSize = useCallback(
    (nextW: number, nextH: number) => {
      if (!activeLab) return;
      const curW = activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH;
      const curH = activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT;
      const w = Math.max(MIN_CANVAS_WIDTH, Math.min(MAX_CANVAS_WIDTH, Math.round(nextW)));
      const h = Math.max(MIN_CANVAS_HEIGHT, Math.min(MAX_CANVAS_HEIGHT, Math.round(nextH)));
      if (w === curW && h === curH) return;
      const clipped = countItemsOutsideBounds(activeLab, w, h);
      updateActiveLab((lab) => ensureCanvasLab({ ...lab, canvasWidth: w, canvasHeight: h }));
      const notes: string[] = [];
      if (clipped > 0) {
        notes.push(`${clipped} item${clipped === 1 ? "" : "s"} shifted inside bounds`);
      }
      if (activeLab.floorPlanDataUrl) {
        notes.push("background floor plan may need realignment");
      }
      if (notes.length > 0) {
        setFlash({
          kind: "ok",
          text: `Resized room to ${w}×${h} px (${notes.join("; ")} — Ctrl+Z to undo).`,
        });
      }
    },
    [activeLab, updateActiveLab],
  );

  const handleFitRoomToContent = useCallback(() => {
    if (!activeLab || activeLab.seats.length === 0) {
      setFlash({ kind: "err", text: "Place at least one item before fitting the room." });
      return;
    }
    const fitted = fitCanvasToContent(activeLab);
    if (fitted === activeLab) {
      setFlash({ kind: "ok", text: "Room is already fitted to its items." });
      return;
    }
    updateActiveLab(() => fitted);
    setFlash({
      kind: "ok",
      text: activeLab.floorPlanDataUrl
        ? `Fitted room to ${fitted.canvasWidth}×${fitted.canvasHeight} px (background floor plan may need realignment — Ctrl+Z to undo).`
        : `Fitted room to ${fitted.canvasWidth}×${fitted.canvasHeight} px around ${fitted.seats.length} item${fitted.seats.length === 1 ? "" : "s"}.`,
    });
  }, [activeLab, updateActiveLab]);

  const handleBatchUpdate = useCallback(
    (patch: BatchCanvasItemPatch, summaryLabel?: string) => {
      if (!activeLab || selectedIds.size < 2) return;
      const nextSeats = batchUpdateCanvasItems(activeLab.seats, selectedIds, patch, {
        width: activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
        height: activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
      });
      if (nextSeats === activeLab.seats) return;
      updateActiveLab((lab) => ({ ...lab, seats: nextSeats }));
      if (summaryLabel) {
        setFlash({ kind: "ok", text: summaryLabel });
      }
    },
    [activeLab, selectedIds, updateActiveLab],
  );

  // Place item(s) on canvas click or click-drag box
  const handlePlaceAt = useCallback(
    (worldX: number, worldY: number, box?: { w: number; h: number }) => {
      if (!activeLab) return;
      const canvasW = activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH;
      const canvasH = activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT;
      const defaultChairs = activeLab.occupancyMode === "individual" ? 1 : 3;
      const rawSeatDims = getLabDefaultSeatSize(activeLab);
      const seatDims = {
        w: Math.min(rawSeatDims.w, canvasW),
        h: Math.min(rawSeatDims.h, canvasH),
      };
      const rawDeskDims = getLabDefaultDeskSize(activeLab);
      const deskDims = {
        w: Math.min(rawDeskDims.w, canvasW),
        h: Math.min(rawDeskDims.h, canvasH),
      };
      const rowGap = getLabRowStampGap(activeLab);

      if (tool === "row") {
        const created = createCanvasSeatRow({
          existingSeats: activeLab.seats,
          startX: worldX,
          startY: worldY,
          count: rowStampCount,
          direction: rowStampDirection,
          canvasWidth: canvasW,
          canvasHeight: canvasH,
          gap: rowGap,
          seatWidth: seatDims.w,
          seatHeight: seatDims.h,
          prefix: activeLab.seatPrefix ?? `${extractLabCode(activeLab.name)}-`,
          seatCount: defaultChairs,
          idSeed: makeUid(),
        });
        if (created.length === 0) {
          setFlash({ kind: "err", text: `Seat limit (${MAX_SEATS_PER_LAB}) reached.` });
          return;
        }
        updateActiveLab((lab) => ({ ...lab, seats: [...lab.seats, ...created] }));
        setSelectedIds(new Set(created.map((c) => c.id)));
        return;
      }

      if (activeLab.seats.length >= MAX_SEATS_PER_LAB) {
        setFlash({ kind: "err", text: `Maximum ${MAX_SEATS_PER_LAB} items per lab.` });
        return;
      }

      const uid = makeUid();
      let newItem: BlueprintSeat | null = null;
      if (tool === "seat" || tool === "blocked") {
        const dims = seatDims;
        const x = Math.max(0, Math.min(canvasW - dims.w, worldX - Math.round(dims.w / 2)));
        const y = Math.max(0, Math.min(canvasH - dims.h, worldY - Math.round(dims.h / 2)));
        newItem = {
          id: `s-${uid}`,
          label: nextUniqueSeatLabel(
            activeLab.seats,
            tool === "blocked" ? "BUF-" : activeLab.seatPrefix ?? `${extractLabCode(activeLab.name)}-`,
          ),
          kind: "seat",
          row: 0,
          col: 0,
          xPct: Math.round(((x + dims.w / 2) / canvasW) * 1000) / 10,
          yPct: Math.round(((y + dims.h / 2) / canvasH) * 1000) / 10,
          x,
          y,
          w: dims.w,
          h: dims.h,
          seatCount: tool === "blocked" ? 1 : defaultChairs,
          ...(tool === "blocked" ? { blocked: true } : {}),
        };
      } else if (tool === "desk") {
        const dims = box ?? deskDims;
        const x = box
          ? Math.max(0, Math.min(canvasW - dims.w, worldX))
          : Math.max(0, Math.min(canvasW - dims.w, worldX - Math.round(dims.w / 2)));
        const y = box
          ? Math.max(0, Math.min(canvasH - dims.h, worldY))
          : Math.max(0, Math.min(canvasH - dims.h, worldY - Math.round(dims.h / 2)));
        newItem = {
          id: `d-${uid}`,
          label: "Desk",
          kind: "desk",
          row: 0,
          col: 0,
          xPct: Math.round(((x + dims.w / 2) / canvasW) * 1000) / 10,
          yPct: Math.round(((y + dims.h / 2) / canvasH) * 1000) / 10,
          x,
          y,
          w: dims.w,
          h: dims.h,
        };
      } else if (tool === "wall" || tool === "board" || tool === "door" || tool === "proctor") {
        const lmType: LandmarkType = tool;
        const defaultLabels: Record<LandmarkType, string> = {
          wall: "Wall",
          board: "Board / Screen",
          door: "Door",
          proctor: "Proctor Desk",
          pillar: "Pillar",
          zone: "Zone",
        };
        const dims = box ?? defaultCanvasItemSize("landmark", undefined, lmType);
        const x = box
          ? Math.max(0, Math.min(canvasW - dims.w, worldX))
          : Math.max(0, Math.min(canvasW - dims.w, worldX - Math.round(dims.w / 2)));
        const y = box
          ? Math.max(0, Math.min(canvasH - dims.h, worldY))
          : Math.max(0, Math.min(canvasH - dims.h, worldY - Math.round(dims.h / 2)));
        newItem = {
          id: `lm-${uid}`,
          label: defaultLabels[lmType],
          kind: "landmark",
          landmarkType: lmType,
          row: 0,
          col: 0,
          xPct: Math.round(((x + dims.w / 2) / canvasW) * 1000) / 10,
          yPct: Math.round(((y + dims.h / 2) / canvasH) * 1000) / 10,
          x,
          y,
          w: dims.w,
          h: dims.h,
        };
      }

      if (newItem) {
        updateActiveLab((lab) => ({ ...lab, seats: [...lab.seats, newItem] }));
        setSelectedIds(new Set([newItem.id]));
      }
    },
    [activeLab, tool, rowStampCount, rowStampDirection, updateActiveLab],
  );

  // Assign a team to a seat (server action + optimistic state)
  const assignTeamToSeat = useCallback(
    (teamId: string, labName: string | null, seatLabel: string | null) => {
      if (isTemplateMode || !canManage) return;
      setFlash(null);
      startTransition(async () => {
        const res = await assignTeamToSeatAction(contest.slug, teamId, labName, seatLabel);
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        setFlash({ kind: "ok", text: res.message });
        setSelectedTeamForTap(null);
        await fetchLive();
      });
    },
    [contest.slug, isTemplateMode, canManage, fetchLive],
  );

  const handleSeatClick = useCallback(
    (item: BlueprintSeat) => {
      if (isAssigningTeams && selectedTeamForTap && item.kind === "seat" && !item.blocked && activeLab) {
        assignTeamToSeat(selectedTeamForTap, activeLab.name, item.label);
        return;
      }
      setSelectedIds(new Set([item.id]));
    },
    [isAssigningTeams, selectedTeamForTap, activeLab, assignTeamToSeat],
  );

  const latestSaveStateRef = useRef({
    blueprints,
    templateName,
    templateDescription,
    dirty,
    autosaveEnabled,
    mode,
  });

  useEffect(() => {
    latestSaveStateRef.current = {
      blueprints,
      templateName,
      templateDescription,
      dirty,
      autosaveEnabled,
      mode,
    };
  }, [blueprints, templateName, templateDescription, dirty, autosaveEnabled, mode]);

  const clearLocalDraft = useCallback(() => {
    try {
      window.localStorage.removeItem(draftStorageKey);
    } catch {
      // Ignore storage restrictions
    }
    setLocalDraftSaved(false);
  }, [draftStorageKey]);

  const persistLocalDraftNow = useCallback(
    (bp: LabBlueprint[], tName: string, tDesc: string) => {
      if (!canManage) return;
      const savedMeta = isTemplateMode ? savedTemplateMetaRef.current : undefined;
      if (savedBaseFingerprintRef.current === null) {
        savedBaseFingerprintRef.current = computeServerDraftFingerprint(
          savedSnapshotRef.current,
          savedMeta,
        );
      }
      const packed = packSeatMapDraft(bp, savedSnapshotRef.current, {
        nowMs: Date.now(),
        meta: isTemplateMode ? { templateName: tName, templateDescription: tDesc } : undefined,
        savedServerMeta: savedMeta,
        baseFingerprint: savedBaseFingerprintRef.current,
      });
      if (!packed) {
        setLocalDraftSaved(false);
        return;
      }
      try {
        window.localStorage.setItem(draftStorageKey, packed.json);
        setLocalDraftSaved(true);
      } catch {
        setLocalDraftSaved(false);
      }
    },
    [canManage, draftStorageKey, isTemplateMode],
  );

  // Check for an unsaved local draft once on mount (for managers only)
  useEffect(() => {
    if (!canManage || isParticipantView) return;
    const id = setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(draftStorageKey);
        if (!raw) return;
        const restored = unpackSeatMapDraft(
          raw,
          savedSnapshotRef.current,
          isTemplateMode ? savedTemplateMetaRef.current : undefined,
        );
        if (restored) {
          setRecoverableDraft(restored);
          setDraftNowMs(Date.now());
        } else {
          // Prune stale/identical or corrupt draft entries
          window.localStorage.removeItem(draftStorageKey);
        }
      } catch {
        // Ignore storage restrictions
      }
    }, 0);
    return () => clearTimeout(id);
  }, [canManage, isParticipantView, draftStorageKey, isTemplateMode]);

  // Debounced local draft backup while dirty (crash / refresh / offline safety net)
  useEffect(() => {
    if (!canManage || !dirty || canvasInteracting) return;
    const id = setTimeout(() => {
      persistLocalDraftNow(blueprints, templateName, templateDescription);
    }, LOCAL_DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [canManage, dirty, canvasInteracting, blueprints, templateName, templateDescription, persistLocalDraftNow]);

  // Flush local draft synchronously & warn before closing/reloading browser tab with unsaved edits
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const latest = latestSaveStateRef.current;
      persistLocalDraftNow(latest.blueprints, latest.templateName, latest.templateDescription);
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, persistLocalDraftNow]);

  const runSave = useCallback(
    async (trigger: "manual" | "auto") => {
      if (!canManage) return;
      if (savingRef.current) {
        if (trigger === "manual") queuedManualSaveRef.current = true;
        return;
      }

      let currentTrigger: "manual" | "auto" = trigger;
      let shouldContinue = true;

      try {
        while (shouldContinue) {
          shouldContinue = false;
          const {
            blueprints: bp,
            templateName: tName,
            templateDescription: tDesc,
            dirty: isDirty,
          } = latestSaveStateRef.current;

          if (currentTrigger === "auto" && !isDirty) break;

          if (currentTrigger === "auto") {
            if (isTemplateMode && !tName.trim()) {
              setAutosaveStatus("invalid");
              setAutosaveDetail("Template name is required before saving.");
              break;
            }
            const validated = validateLabBlueprints(bp);
            if (!validated.ok) {
              setAutosaveStatus("invalid");
              setAutosaveDetail(validated.error);
              break;
            }
          }

          const savedAtVersion = editVersionRef.current;
          const prevSavedBlueprints = savedSnapshotRef.current;
          savingRef.current = true;
          setIsSaving(true);
          setAutosaveStatus("saving");
          setAutosaveDetail(null);
          if (currentTrigger === "manual") setFlash(null);

          let saveOk = false;
          let okMessage = "";
          let errMessage = "";

          try {
            if (isTemplateMode && templateModeId) {
              const res = await saveSeatMapTemplateAction(templateModeId, tName, tDesc, bp);
              if (res.ok) {
                saveOk = true;
                okMessage = `Saved reusable seat map "${res.data?.meta.name ?? tName}".`;
              } else {
                errMessage = res.error;
              }
            } else {
              const res = await saveLabBlueprintsAction(contest.slug, bp);
              if (res.ok) {
                saveOk = true;
                okMessage = res.message;
              } else {
                errMessage = res.error;
              }
            }
          } catch (err) {
            errMessage = err instanceof Error ? err.message : "Network error while saving.";
          }

          if (!isMountedRef.current) return;

          if (!saveOk) {
            if (queuedManualSaveRef.current && editVersionRef.current !== savedAtVersion) {
              queuedManualSaveRef.current = false;
              currentTrigger = "manual";
              shouldContinue = true;
              continue;
            }
            persistLocalDraftNow(bp, tName, tDesc);
            setAutosaveStatus("error");
            setAutosaveDetail(errMessage);
            if (
              currentTrigger === "manual" ||
              queuedManualSaveRef.current ||
              latestSaveStateRef.current.mode !== "edit"
            ) {
              setFlash({ kind: "err", text: errMessage });
            }
            queuedManualSaveRef.current = false;
            return;
          }

          savedSnapshotRef.current = bp;
          savedBaseFingerprintRef.current = null;
          if (isTemplateMode) {
            savedTemplateMetaRef.current = { templateName: tName, templateDescription: tDesc };
          }
          setAwaitingManualPublish(false);

          const stillLatest = editVersionRef.current === savedAtVersion;
          if (stillLatest) {
            dispatchHistory({ type: "MARK_SAVED" });
            clearLocalDraft();
            setRecoverableDraft(null);
            const manualRequested = currentTrigger === "manual" || queuedManualSaveRef.current;
            queuedManualSaveRef.current = false;
            setAutosaveStatus(manualRequested ? "saved" : "autosaved");
            setAutosaveDetail(null);
            if (manualRequested) {
              setFlash({ kind: "ok", text: okMessage });
            }
          }

          if (
            !isTemplateMode &&
            (currentTrigger === "manual" || hasLabOrSeatNameChanges(prevSavedBlueprints, bp))
          ) {
            await fetchLive();
            if (!isMountedRef.current) return;
          }

          if (!stillLatest || editVersionRef.current !== savedAtVersion) {
            if (queuedManualSaveRef.current) {
              queuedManualSaveRef.current = false;
              currentTrigger = "manual";
              shouldContinue = true;
            } else {
              setAutosaveStatus("idle");
              if (latestSaveStateRef.current.autosaveEnabled) {
                setAutosaveRetrySeq((n) => n + 1);
              }
            }
          } else if (queuedManualSaveRef.current) {
            queuedManualSaveRef.current = false;
          }
        }
      } finally {
        savingRef.current = false;
        if (isMountedRef.current) {
          setIsSaving(false);
        }
      }
    },
    [
      canManage,
      isTemplateMode,
      templateModeId,
      contest.slug,
      fetchLive,
      clearLocalDraft,
      persistLocalDraftNow,
    ],
  );

  const handleSave = useCallback(() => {
    void runSave("manual");
  }, [runSave]);

  // Run manual save after a Ctrl+S blur commits pending ClampedNumberInput / inline-rename edits
  useEffect(() => {
    if (manualSaveSeq === 0 || manualSaveSeq === lastHandledManualSaveSeqRef.current) return;
    lastHandledManualSaveSeqRef.current = manualSaveSeq;
    const id = setTimeout(() => {
      void runSave("manual");
    }, 0);
    return () => clearTimeout(id);
  }, [manualSaveSeq, runSave]);

  // Debounced server autosave (~2.5s idle after edits settle; paused while dragging, typing, reviewing a restored draft, or after an error/validation failure)
  useEffect(() => {
    if (
      !canManage ||
      !dirty ||
      !autosaveEnabled ||
      canvasInteracting ||
      pending ||
      awaitingManualPublish ||
      autosaveStatus === "error" ||
      autosaveStatus === "invalid"
    ) {
      return;
    }

    const id = setTimeout(() => {
      if (isTextInputFocused(document.activeElement)) return;
      if (savingRef.current) return;
      void runSave("auto");
    }, SERVER_AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [
    canManage,
    dirty,
    autosaveEnabled,
    canvasInteracting,
    pending,
    awaitingManualPublish,
    autosaveStatus,
    blueprints,
    templateName,
    templateDescription,
    focusBlurTick,
    autosaveRetrySeq,
    runSave,
  ]);

  // Resume server autosave countdown when focus leaves a text input
  useEffect(() => {
    if (!canManage || !dirty || !autosaveEnabled || awaitingManualPublish) return;
    const onFocusOut = (e: FocusEvent) => {
      if (isTextInputFocused(e.target as Element | null)) {
        setFocusBlurTick((n) => n + 1);
      }
    };
    document.addEventListener("focusout", onFocusOut);
    return () => document.removeEventListener("focusout", onFocusOut);
  }, [canManage, dirty, autosaveEnabled, awaitingManualPublish]);

  // Global Ctrl+S / Cmd+S immediate manual save anywhere in Edit mode (blurring active inputs first so pending commits are captured)
  useEffect(() => {
    if (mode !== "edit" || !canManage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        const activeEl = document.activeElement;
        if (isTextInputFocused(activeEl)) {
          (activeEl as HTMLElement).blur();
          setManualSaveSeq((n) => n + 1);
        } else {
          void runSave("manual");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, canManage, runSave]);

  const handleRestoreDraft = useCallback(() => {
    if (!recoverableDraft || savingRef.current) return;
    if (!isTemplateMode) setMode("edit");
    commitBlueprints(() => recoverableDraft.blueprints);
    if (isTemplateMode) {
      const nextName = recoverableDraft.templateName ?? templateName;
      const nextDesc = recoverableDraft.templateDescription ?? templateDescription;
      if (nextName !== templateName || nextDesc !== templateDescription) {
        setTemplateName(nextName);
        setTemplateDescription(nextDesc);
        editVersionRef.current += 1;
        dispatchHistory({ type: "MARK_DIRTY" });
      }
    }
    if (!recoverableDraft.blueprints.some((l) => l.id === activeLabId)) {
      setActiveLabId(recoverableDraft.blueprints[0]?.id ?? "");
    }
    setSelectedIds(new Set());
    setRecoverableDraft(null);
    // Hold automatic server push until the organizer inspects & explicitly publishes (or edits further)
    setAwaitingManualPublish(true);
    setAutosaveStatus("idle");
    setAutosaveDetail(null);
    setFlash({
      kind: "ok",
      text: "Restored unsaved local draft. Review it, then click Save (Ctrl+S) to publish or Revert / Ctrl+Z to discard.",
    });
  }, [recoverableDraft, isTemplateMode, commitBlueprints, templateName, templateDescription, activeLabId]);

  const handleDiscardDraft = useCallback(() => {
    if (!latestSaveStateRef.current.dirty) {
      clearLocalDraft();
    }
    setRecoverableDraft(null);
  }, [clearLocalDraft]);

  const handleAutoFill = () => {
    if (!activeLab || isTemplateMode) return;
    if (dirty) {
      setFlash({ kind: "err", text: "Save your layout changes first before Auto-Fill." });
      return;
    }
    const plan = planAutoFillSeats(activeLab, teams, blueprints, { spaced: spacedAutoFill });
    if (plan.length === 0) {
      setFlash({ kind: "err", text: "No open seats or unseated teams available to auto-fill." });
      return;
    }
    setFlash(null);
    startTransition(async () => {
      const res = await bulkAssignSeatsAction(contest.slug, plan);
      if (!res.ok) {
        setFlash({ kind: "err", text: res.error });
        return;
      }
      setFlash({ kind: "ok", text: res.message });
      await fetchLive();
    });
  };

  const handleAddLab = () => {
    if (blueprints.length >= MAX_BLUEPRINT_LABS) {
      setFlash({ kind: "err", text: `Maximum ${MAX_BLUEPRINT_LABS} labs reached.` });
      return;
    }
    const name = nextUniqueLabName(blueprints);
    const prefix = `${extractLabCode(name)}-`;
    const newLab = ensureCanvasLab({
      id: `lab-${makeUid()}`,
      name,
      mode: "canvas",
      rows: 4,
      cols: 6,
      canvasWidth: DEFAULT_CANVAS_WIDTH,
      canvasHeight: DEFAULT_CANVAS_HEIGHT,
      gridSize: DEFAULT_CANVAS_GRID,
      occupancyMode: "team",
      seatPrefix: prefix,
      floorPlanDataUrl: null,
      seats: [],
    });
    commitBlueprints((prev) => [...prev, newLab]);
    setActiveLabId(newLab.id);
    setSelectedIds(new Set());
  };

  const handleDeleteActiveLab = () => {
    if (!activeLab || blueprints.length <= 1) return;
    const remaining = blueprints.filter((l) => l.id !== activeLab.id);
    commitBlueprints(() => remaining);
    setActiveLabId(remaining[0]?.id ?? "");
    setSelectedIds(new Set());
  };

  const handleApplyPreset = () => {
    if (!activeLab) return;
    const defaultChairs = activeLab.occupancyMode === "individual" ? 1 : 3;
    const prefix = activeLab.seatPrefix ?? `${extractLabCode(activeLab.name)}-`;

    if (presetKind === "l-shape" || presetKind === "u-shape" || presetKind === "islands") {
      const shapeSeats = generateCanvasShapePreset(presetKind, {
        prefix,
        seatCount: defaultChairs,
        canvasWidth: DEFAULT_CANVAS_WIDTH,
        canvasHeight: DEFAULT_CANVAS_HEIGHT,
      });
      updateActiveLab((lab) =>
        ensureCanvasLab({
          ...lab,
          mode: "canvas",
          canvasWidth: DEFAULT_CANVAS_WIDTH,
          canvasHeight: DEFAULT_CANVAS_HEIGHT,
          seats: shapeSeats,
        }),
      );
      setSelectedIds(new Set());
      setConfirmPreset(false);
      setExtrasOpen("none");
      setFlash({ kind: "ok", text: `Applied "${presetKind}" starter layout. (Ctrl+Z to undo)` });
      return;
    }

    const gridSeats = generatePresetGridSeats(
      presetRows,
      presetCols,
      presetKind,
      defaultChairs,
      prefix,
    );
    const projected = ensureCanvasLab({
      ...activeLab,
      mode: "grid",
      rows: presetRows,
      cols: presetCols,
      seats: gridSeats,
    });
    updateActiveLab(() => projected);
    setSelectedIds(new Set());
    setConfirmPreset(false);
    setExtrasOpen("none");
    setFlash({ kind: "ok", text: `Applied "${presetKind}" starter layout (${presetRows}×${presetCols}).` });
  };

  const handleRenumber = (onlySelected: boolean) => {
    if (!activeLab) return;
    updateActiveLab((lab) =>
      renumberLabSeats(lab, {
        scheme: numScheme,
        direction: numDir,
        customPrefix: numCustomPrefix,
        skipBlocked: numSkipBlocked,
        ...(onlySelected && selectedIds.size > 0 ? { onlySeatIds: selectedIds } : {}),
      }),
    );
    setExtrasOpen("none");
    setFlash({
      kind: "ok",
      text: onlySelected ? "Renumbered selected seats." : "Renumbered all PC seats in this lab.",
    });
  };

  const handleAlign = (axis: CanvasAlignAxis) => {
    if (!activeLab || selectedIds.size < 2) return;
    updateActiveLab((lab) => ({
      ...lab,
      seats: alignCanvasItems(lab.seats, selectedIds, axis, {
        width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
        height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
      }),
    }));
  };

  const handleRotateSelected = (delta = 15) => {
    if (!activeLab || selectedIds.size === 0) return;
    updateActiveLab((lab) => ({
      ...lab,
      seats: lab.seats.map((s) => {
        if (!selectedIds.has(s.id)) return s;
        const nextRot = normalizeRotation((s.rotation ?? 0) + delta);
        return { ...s, rotation: nextRot === 0 ? undefined : (nextRot as SeatRotation) };
      }),
    }));
  };

  const handleFloorPlanUpload = async (file: File) => {
    try {
      const dataUrl = await resizeFloorPlanImage(file);
      updateActiveLab((lab) => ({ ...lab, floorPlanDataUrl: dataUrl }));
      setFlash({ kind: "ok", text: "Background floor plan attached. Drag seats right on top of it!" });
    } catch (err) {
      setFlash({ kind: "err", text: err instanceof Error ? err.message : "Failed to load image." });
    }
  };

  // Search jump helper
  const jumpToSearchMatch = () => {
    if (!activeLab || !mapSearch.trim()) return;
    const q = mapSearch.trim().toLowerCase();
    for (const lab of blueprints) {
      const { teamBySeatId: map } = matchTeamsToBlueprint(lab, teams, blueprints);
      const hit = lab.seats.find((s) => {
        const t = map.get(s.id);
        return (
          s.label.toLowerCase().includes(q) ||
          (t?.name.toLowerCase().includes(q) ?? false) ||
          (t?.memberNames?.some((m) => m.toLowerCase().includes(q)) ?? false)
        );
      });
      if (hit) {
        if (lab.id !== activeLab.id) setActiveLabId(lab.id);
        setSelectedIds(new Set([hit.id]));
        setFocusRequest({ seatId: hit.id, seq: Date.now() });
        return;
      }
    }
    setFlash({ kind: "err", text: `No seat or ${activeLab.occupancyMode === "individual" ? "student" : "team"} matching "${mapSearch}".` });
  };

  const selectedItems = useMemo(() => {
    if (!activeLab || selectedIds.size === 0) return [];
    return activeLab.seats.filter((s) => selectedIds.has(s.id));
  }, [activeLab, selectedIds]);

  const selectedSeatCount = useMemo(
    () => selectedItems.filter((s) => s.kind === "seat").length,
    [selectedItems],
  );
  const parsedBatchW = batchWInput.trim() ? Number(batchWInput) : undefined;
  const parsedBatchH = batchHInput.trim() ? Number(batchHInput) : undefined;
  const canApplyBatchSize =
    (parsedBatchW !== undefined && Number.isFinite(parsedBatchW) && parsedBatchW > 0) ||
    (parsedBatchH !== undefined && Number.isFinite(parsedBatchH) && parsedBatchH > 0);
  const batchPlaceholderDims = selectedSeatCount > 0 ? activeSeatDefaults : activeDeskDefaults;
  const applyBatchDims = () => {
    if (!canApplyBatchSize) return;
    handleBatchUpdate(
      {
        ...(parsedBatchW !== undefined && Number.isFinite(parsedBatchW) && parsedBatchW > 0
          ? { w: parsedBatchW }
          : {}),
        ...(parsedBatchH !== undefined && Number.isFinite(parsedBatchH) && parsedBatchH > 0
          ? { h: parsedBatchH }
          : {}),
      },
      `Resized ${selectedItems.length} selected items.`,
    );
    setBatchWInput("");
    setBatchHInput("");
  };

  const singleSelected = selectedItems.length === 1 ? selectedItems[0] : null;
  const singleSelectedTeam =
    singleSelected && singleSelected.kind === "seat"
      ? teamBySeatId.get(singleSelected.id) ?? null
      : null;

  const filteredUnseated = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return unseatedTeams;
    return unseatedTeams.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.memberNames?.some((m) => m.toLowerCase().includes(q)) ?? false),
    );
  }, [unseatedTeams, teamSearch]);

  const occupantNoun = activeLab?.occupancyMode === "individual" ? "Participant" : "Team";
  const occupantPlural = activeLab?.occupancyMode === "individual" ? "Participants" : "Teams";

  // Participant's assigned seat lookup for the banner
  let participantSeatInfo: { labId: string; labName: string; seatId: string; seatLabel: string } | null = null;
  if (participantTeam) {
    for (const lab of blueprints) {
      const { teamBySeatId: map } = matchTeamsToBlueprint(lab, teams, blueprints);
      const hit = lab.seats.find((s) => map.get(s.id)?.id === participantTeam.id);
      if (hit) {
        participantSeatInfo = { labId: lab.id, labName: lab.name, seatId: hit.id, seatLabel: hit.label };
        break;
      }
    }
  }

  const hasStudioPanelContent = isEditingLayout
    ? selectedItems.length > 0
    : isAssigningTeams
      ? true
      : Boolean(singleSelected && singleSelected.kind === "seat");
  const studioPanelSide: "left" | "right" = isEditingLayout
    ? dockPrefs.mode === "right"
      ? "left"
      : "right"
    : dockPrefs.drawerSide;
  const showExtrasDrawer =
    mode === "edit" &&
    canManage &&
    Boolean(activeLab) &&
    editSubMode === "layout" &&
    (extrasOpen !== "none" || saveAsTemplateOpen);

  const saveBusy = isSaving || pending;
  const saveBtnLabel = isSaving
    ? "SAVING…"
    : dirty && autosaveStatus === "error"
      ? "⚠ RETRY SAVE"
      : dirty && autosaveStatus === "invalid"
        ? "⚠ FIX ISSUE"
        : dirty
          ? "💾 SAVE *"
          : autosaveStatus === "autosaved"
            ? "✓ AUTO-SAVED"
            : "✓ SAVED";
  const saveBtnTitle = isSaving
    ? "Saving layout to server…"
    : dirty && autosaveStatus === "error"
      ? `${autosaveDetail ?? "Auto-save failed."} Click or press Ctrl+S to retry.`
      : dirty && autosaveStatus === "invalid"
        ? `${autosaveDetail ?? "Fix layout issue to auto-save."} (Ctrl+S)`
        : dirty && awaitingManualPublish
          ? "Restored draft — review it, then click Save or press Ctrl+S to publish (or Revert / Ctrl+Z)."
          : dirty && !autosaveEnabled
            ? localDraftSaved
              ? "Auto-save is off — local draft saved. Click or press Ctrl+S to publish."
              : "Auto-save is off. Click or press Ctrl+S to save."
            : dirty
              ? localDraftSaved
                ? "Local draft saved; auto-saving to server shortly (Ctrl+S to save now)"
                : "Unsaved changes — auto-saving shortly (Ctrl+S to save now)"
              : autosaveStatus === "autosaved"
                ? "All changes auto-saved to server (Ctrl+S)"
                : "All changes saved (Ctrl+S)";
  const saveStatusHint: { text: string; tone: "muted" | "warn" | "err"; title?: string } | null =
    mode === "edit" && canManage && dirty && !isSaving
      ? autosaveStatus === "error"
        ? {
            text: localDraftSaved ? "Save failed · draft kept locally" : "Save failed",
            tone: "err",
            title: autosaveDetail ?? undefined,
          }
        : autosaveStatus === "invalid"
          ? {
              text: "Auto-save paused (fix issue)",
              tone: "warn",
              title: autosaveDetail ?? undefined,
            }
          : awaitingManualPublish
            ? {
                text: "Draft restored · Ctrl+S to publish",
                tone: "warn",
              }
            : !autosaveEnabled
              ? {
                  text: localDraftSaved ? "Auto-save off · draft saved" : "Auto-save off",
                  tone: "muted",
                }
              : localDraftSaved
                ? { text: "Draft saved", tone: "muted" }
                : null
      : null;

  const draftRecoveryBanner =
    recoverableDraft && canManage && !isParticipantView ? (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/80 bg-amber-500/15 px-3 py-2 font-mono text-xs text-amber-950 dark:text-amber-100 print:hidden"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-bold">
            💾 Unsaved local draft from {formatRelativeDraftAge(recoverableDraft.savedAtMs, draftNowMs)}
          </span>
          {recoverableDraft.serverChangedSinceDraft && (
            <span className="opacity-85">(server layout changed since this draft)</span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={saveBusy}
            onClick={handleRestoreDraft}
            className="btn btn-primary whitespace-nowrap px-2.5 py-1 text-[11px]"
          >
            RESTORE DRAFT
          </button>
          <button
            type="button"
            onClick={handleDiscardDraft}
            className="btn btn-ghost whitespace-nowrap px-2 py-1 text-[11px]"
          >
            DISCARD
          </button>
        </div>
      </div>
    ) : null;

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 flex flex-col overflow-hidden bg-panel print:static print:block print:h-auto"
          : "space-y-4"
      }
    >
      {/* Full-Screen Studio Slim Top Bar */}
      {isFullscreen && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          className="z-30 flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/40 bg-surface/95 px-3 py-1.5 font-mono text-xs backdrop-blur-xs print:hidden"
        >
          {/* Left: Lab Tabs + Quick Lab Name + Stats */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {blueprints.map((lab) => {
              const active = lab.id === activeLab?.id;
              const s = summarizeLabBlueprint(lab);
              return (
                <button
                  key={lab.id}
                  type="button"
                  onClick={() => {
                    setActiveLabId(lab.id);
                    setSelectedIds(new Set());
                  }}
                  className={`border px-2 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? "border-acm bg-acm text-white"
                      : "border-line/40 bg-panel text-ink/85 hover:border-line"
                  }`}
                >
                  {lab.name} <span className="opacity-75">({s.activePcs})</span>
                </button>
              );
            })}
            {mode === "edit" && canManage && (
              <button
                type="button"
                onClick={handleAddLab}
                className="border border-dashed border-line/50 bg-panel px-2 py-1 text-[11px] font-bold text-ink/75 hover:border-acm hover:text-acm"
                title="Add a new lab"
              >
                + LAB
              </button>
            )}
            {activeLab && labSummary && (
              <span className="hidden items-center gap-1.5 pl-1 text-[11px] text-ink/65 xl:inline-flex">
                <span>
                  <strong className="text-title">{labSummary.activePcs}</strong> PCs
                </span>
                {!isTemplateMode && (
                  <>
                    <span>·</span>
                    <span>
                      <strong className="text-title">{teamBySeatId.size}</strong> seated
                    </span>
                  </>
                )}
              </span>
            )}
          </div>

          {/* Center: Mode Switches or Search */}
          <div className="flex flex-wrap items-center gap-1.5">
            {!isTemplateMode && !isParticipantView && canManage && (
              <div className="flex border border-line bg-panel text-[11px]">
                <button
                  type="button"
                  aria-pressed={mode === "live"}
                  onClick={() => {
                    setMode("live");
                    setSelectedTeamForTap(null);
                    setExtrasOpen("none");
                  }}
                  className={`px-2 py-1 font-bold ${mode === "live" ? "bg-ink text-surface" : "text-ink/75 hover:bg-surface"}`}
                >
                  LIVE
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "edit"}
                  onClick={() => setMode("edit")}
                  className={`px-2 py-1 font-bold ${mode === "edit" ? "bg-acm text-white" : "text-ink/75 hover:bg-surface"}`}
                >
                  EDIT
                </button>
              </div>
            )}

            {mode === "edit" && canManage && !isTemplateMode && (
              <div className="flex border border-line bg-panel text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setEditSubMode("layout");
                    setSelectedTeamForTap(null);
                  }}
                  className={`px-2 py-1 font-bold ${
                    editSubMode === "layout" ? "bg-acm text-white" : "text-ink/75 hover:bg-surface"
                  }`}
                >
                  1. LAYOUT
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditSubMode("assign");
                    setTool("select");
                    setExtrasOpen("none");
                    setStudioPanelCollapsed(false);
                  }}
                  className={`px-2 py-1 font-bold ${
                    editSubMode === "assign" ? "bg-acm text-white" : "text-ink/75 hover:bg-surface"
                  }`}
                >
                  2. ASSIGN ({unseatedTeams.length})
                </button>
              </div>
            )}

            {isParticipantView && participantSeatInfo && (
              <button
                type="button"
                onClick={() => {
                  setActiveLabId(participantSeatInfo.labId);
                  setSelectedIds(new Set([participantSeatInfo.seatId]));
                  setFocusRequest({ seatId: participantSeatInfo.seatId, seq: Date.now() });
                }}
                className="btn btn-primary px-2.5 py-1 text-[11px]"
                title={`Center map on ${participantSeatInfo.labName} · ${participantSeatInfo.seatLabel}`}
              >
                🎯 {participantSeatInfo.seatLabel}
              </button>
            )}

            {!isEditingLayout && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  jumpToSearchMatch();
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="search"
                  value={mapSearch}
                  onChange={(e) => setMapSearch(e.target.value)}
                  placeholder={`Find seat or ${occupantNoun.toLowerCase()}…`}
                  className="w-36 border border-line/50 bg-panel px-2 py-1 text-[11px] text-ink sm:w-44"
                />
              </form>
            )}
          </div>

          {/* Right: Compact Edit Utilities + Save + Exit Fullscreen */}
          <div className="flex flex-wrap items-center gap-1">
            {isEditingLayout && activeLab && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  className="inline-flex h-7 items-center justify-center border border-line/40 bg-panel px-2 text-[11px] font-bold leading-none text-ink disabled:opacity-35 hover:border-line"
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                >
                  ↶
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  className="inline-flex h-7 items-center justify-center border border-line/40 bg-panel px-2 text-[11px] font-bold leading-none text-ink disabled:opacity-35 hover:border-line"
                  title="Redo (Ctrl+Y)"
                  aria-label="Redo"
                >
                  ↷
                </button>
                <button
                  type="button"
                  onClick={() => setSnapEnabled((v) => !v)}
                  className={`inline-flex h-7 items-center justify-center border px-2 text-[11px] font-bold leading-none ${
                    snapEnabled
                      ? "border-acm bg-acm/20 text-title"
                      : "border-line/40 bg-panel text-ink/70"
                  }`}
                  title="Toggle snap-to-grid (G)"
                  aria-label="Toggle snap-to-grid"
                  aria-pressed={snapEnabled}
                >
                  🧲
                </button>
                <button
                  type="button"
                  onClick={toggleLockBackground}
                  className={`inline-flex h-7 items-center justify-center border px-2 text-[11px] font-bold leading-none ${
                    lockBackground
                      ? "border-amber-500 bg-amber-500/20 text-title"
                      : "border-line/40 bg-panel text-ink/75"
                  }`}
                  title="Lock walls, desks & landmarks (L)"
                  aria-label={lockBackground ? "Unlock walls and desks" : "Lock walls and desks"}
                  aria-pressed={lockBackground}
                >
                  {lockBackground ? "🔒" : "🔓"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmPreset(false);
                    setExtrasOpen((v) => (v === "presets" ? "none" : "presets"));
                  }}
                  aria-expanded={extrasOpen === "presets"}
                  className={`inline-flex h-7 items-center justify-center border px-2 text-[11px] font-bold leading-none ${
                    extrasOpen === "presets"
                      ? "border-acm bg-acm text-white"
                      : "border-line/40 bg-panel text-ink/85 hover:border-line"
                  }`}
                >
                  PRESET
                </button>
                <button
                  type="button"
                  onClick={() => setExtrasOpen((v) => (v === "renumber" ? "none" : "renumber"))}
                  title="Renumber seats"
                  aria-label="Renumber seats"
                  aria-expanded={extrasOpen === "renumber"}
                  className={`inline-flex h-7 items-center justify-center border px-2 text-[11px] font-bold leading-none ${
                    extrasOpen === "renumber"
                      ? "border-acm bg-acm text-white"
                      : "border-line/40 bg-panel text-ink/85 hover:border-line"
                  }`}
                >
                  #
                </button>
                <button
                  type="button"
                  onClick={() => setExtrasOpen((v) => (v === "room" ? "none" : "room"))}
                  aria-expanded={extrasOpen === "room"}
                  className={`inline-flex h-7 items-center justify-center border px-2 text-[11px] font-bold leading-none ${
                    extrasOpen === "room"
                      ? "border-acm bg-acm text-white"
                      : "border-line/40 bg-panel text-ink/85 hover:border-line"
                  }`}
                >
                  ⚙ ROOM
                </button>
                <button
                  type="button"
                  onClick={() => setExtrasOpen((v) => (v === "shortcuts" ? "none" : "shortcuts"))}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                  aria-expanded={extrasOpen === "shortcuts"}
                  className={`inline-flex h-7 items-center justify-center border px-2 text-[11px] font-bold leading-none ${
                    extrasOpen === "shortcuts"
                      ? "border-acm bg-acm text-white"
                      : "border-line/40 bg-panel text-ink/85 hover:border-line"
                  }`}
                >
                  ?
                </button>
              </>
            )}

            {mode === "edit" && canManage && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saveBusy}
                title={saveBtnTitle}
                className={`btn h-7 w-[118px] shrink-0 justify-center whitespace-nowrap px-2 py-0 font-mono text-[11px] font-bold leading-none ${dirty ? "btn-primary" : "btn-ghost"}`}
              >
                {saveBtnLabel}
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="btn btn-ghost h-7 shrink-0 whitespace-nowrap px-2.5 py-0 font-mono text-[11px] font-bold leading-none"
              title="Exit Full-Screen Studio (Shift+F)"
            >
              ✕ EXIT
            </button>
          </div>
        </div>
      )}

      {isFullscreen && draftRecoveryBanner && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          className="z-30 px-3 pt-2 print:hidden"
        >
          {draftRecoveryBanner}
        </div>
      )}

      {/* Normal-Mode Header, Template Info, Participant Banner, Flash & Lab Tabs */}
      {!isFullscreen && (
        <>
          {/* Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/30 pb-3 print:hidden">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink/70">
                {isTemplateMode ? (
                  <Link href="/icpc?tab=seat-maps" className="hover:text-ink hover:underline">
                    ← Reusable Seat Maps
                  </Link>
                ) : (
                  <Link href={`/icpc/${contest.slug}`} className="hover:text-ink hover:underline">
                    ← {contest.title}
                  </Link>
                )}
                <span>·</span>
                <span>{isParticipantView ? "Find My Seat" : "Interactive Lab Canvas"}</span>
              </div>
              <h1 className="font-pixel text-base text-title sm:text-lg">
                {isTemplateMode ? templateName || "Seat Map Template" : `${contest.title} · Seat Map`}
              </h1>
              {mode === "edit" && canManage && (
                <p
                  role="status"
                  title={saveStatusHint?.title}
                  className={`h-4 truncate font-mono text-[11px] leading-4 ${
                    saveStatusHint?.tone === "err"
                      ? "font-bold text-rose-800 dark:text-rose-200"
                      : saveStatusHint?.tone === "warn"
                        ? "font-bold text-amber-800 dark:text-amber-300"
                        : "text-ink/60"
                  }`}
                >
                  {saveStatusHint?.text ?? ""}
                </p>
              )}
            </div>

            {/* Mode Switcher & Primary Save */}
            <div className="flex flex-wrap items-center gap-2">
              {!isTemplateMode && !isParticipantView && canManage && (
                <div className="flex border-2 border-line bg-surface font-mono text-xs">
                  <button
                    type="button"
                    aria-pressed={mode === "live"}
                    onClick={() => {
                      setMode("live");
                      setSelectedTeamForTap(null);
                    }}
                    className={`px-3 py-1.5 font-bold ${mode === "live" ? "bg-ink text-surface" : "text-ink/75 hover:bg-panel"}`}
                  >
                    LIVE OPS
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === "edit"}
                    onClick={() => setMode("edit")}
                    className={`px-3 py-1.5 font-bold ${mode === "edit" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"}`}
                  >
                    EDIT MAP
                  </button>
                </div>
              )}

              {mode === "edit" && canManage && (
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saveBusy}
                  title={saveBtnTitle}
                  className={`btn h-11 w-[192px] shrink-0 justify-center whitespace-nowrap px-3 py-0 text-xs leading-none ${dirty ? "btn-primary" : "btn-ghost"}`}
                >
                  {saveBtnLabel}
                </button>
              )}

              {activeLab && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="btn btn-ghost h-11 shrink-0 whitespace-nowrap py-0 text-xs leading-none"
                  title="Expand into Full-Screen Studio Mode (Shift+F)"
                >
                  ⤢ FULLSCREEN
                </button>
              )}

              {activeLab && (
                <button
                  type="button"
                  onClick={() => {
                    void downloadLabPng(
                      activeLab,
                      teamBySeatId,
                      isTemplateMode ? templateName : contest.title,
                    ).catch((err) =>
                      setFlash({
                        kind: "err",
                        text: err instanceof Error ? err.message : "Failed to export PNG.",
                      }),
                    );
                  }}
                  className="btn btn-ghost h-11 shrink-0 whitespace-nowrap py-0 text-xs leading-none"
                  title="Download crisp 2× PNG image for Discord or WhatsApp"
                >
                  ⬇ PNG
                </button>
              )}

              {!isTemplateMode && (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="btn btn-ghost h-11 shrink-0 whitespace-nowrap py-0 text-xs leading-none"
                  title="Print lab seat map"
                >
                  🖨 PRINT
                </button>
              )}
            </div>
          </div>

          {/* Template Name / Description Bar (when editing a reusable template) */}
          {isTemplateMode && (
            <div className="grid gap-3 border-2 border-line/40 bg-panel/60 p-3 font-mono text-xs sm:grid-cols-2 print:hidden">
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Template Name</span>
                <input
                  type="text"
                  value={templateName}
                  onChange={(e) => {
                    setTemplateName(e.target.value);
                    editVersionRef.current += 1;
                    dispatchHistory({ type: "MARK_DIRTY" });
                    onUserMutatedLayout();
                  }}
                  maxLength={80}
                  className="w-full border-2 border-line/50 bg-surface px-2.5 py-1.5 text-xs text-ink"
                  placeholder="e.g. PSUT CS Labs 301 & 302"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Description</span>
                <input
                  type="text"
                  value={templateDescription}
                  onChange={(e) => {
                    setTemplateDescription(e.target.value);
                    editVersionRef.current += 1;
                    dispatchHistory({ type: "MARK_DIRTY" });
                    onUserMutatedLayout();
                  }}
                  maxLength={240}
                  className="w-full border-2 border-line/50 bg-surface px-2.5 py-1.5 text-xs text-ink"
                  placeholder="Optional note (e.g. L-shaped lab, 3-chair pods)"
                />
              </label>
            </div>
          )}

          {/* Participant "Find My Seat" Banner */}
          {isParticipantView && participantTeam && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-acm bg-acm/10 px-4 py-3">
              <div className="space-y-0.5">
                <p className="font-pixel text-[10px] text-acm">★ YOUR ASSIGNED SEAT</p>
                <p className="font-term text-base text-title">
                  <strong>{participantTeam.name}</strong>
                  {participantSeatInfo ? (
                    <>
                      {" "}
                      — <strong>{participantSeatInfo.labName}</strong> · Seat{" "}
                      <strong className="underline">{participantSeatInfo.seatLabel}</strong>
                    </>
                  ) : participantTeam.lab && participantTeam.seat ? (
                    <>
                      {" "}
                      — <strong>{participantTeam.lab}</strong> · Seat <strong>{participantTeam.seat}</strong>
                    </>
                  ) : (
                    <span className="text-ink/70"> — Seat not assigned yet. Check back soon!</span>
                  )}
                </p>
              </div>
              {participantSeatInfo && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveLabId(participantSeatInfo.labId);
                    setSelectedIds(new Set([participantSeatInfo.seatId]));
                    setFocusRequest({ seatId: participantSeatInfo.seatId, seq: Date.now() });
                  }}
                  className="btn btn-primary text-xs"
                >
                  🎯 CENTER ON MY SEAT
                </button>
              )}
            </div>
          )}

          {/* Unsaved Local Draft Recovery Banner */}
          {draftRecoveryBanner}

          {/* Flash Message */}
          {flash && (
            <div
              className={`flex items-center justify-between gap-2 border-2 px-3 py-2 font-mono text-xs print:hidden ${
                flash.kind === "ok"
                  ? "border-emerald-600 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                  : "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
              }`}
            >
              <span>{flash.text}</span>
              <button type="button" onClick={() => setFlash(null)} className="font-bold opacity-70 hover:opacity-100">
                ✕
              </button>
            </div>
          )}

          {/* Lab Tabs + Quick Search + Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
            <div className="flex flex-wrap items-center gap-1.5">
              {blueprints.map((lab) => {
                const active = lab.id === activeLab?.id;
                const s = summarizeLabBlueprint(lab);
                return (
                  <button
                    key={lab.id}
                    type="button"
                    onClick={() => {
                      setActiveLabId(lab.id);
                      setSelectedIds(new Set());
                    }}
                    className={`border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors ${
                      active
                        ? "border-acm bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-line/40 bg-surface text-ink/85 hover:border-line"
                    }`}
                  >
                    {lab.name}{" "}
                    <span className="opacity-80">({s.activePcs})</span>
                  </button>
                );
              })}
              {mode === "edit" && canManage && (
                <button
                  type="button"
                  onClick={handleAddLab}
                  className="border-2 border-dashed border-line/50 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold text-ink/75 hover:border-acm hover:text-acm"
                >
                  + LAB
                </button>
              )}
            </div>

            {/* Search / Find Seat */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                jumpToSearchMatch();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="search"
                value={mapSearch}
                onChange={(e) => setMapSearch(e.target.value)}
                placeholder={`Find seat or ${occupantNoun.toLowerCase()}…`}
                className="w-48 border-2 border-line/50 bg-surface px-2.5 py-1 font-mono text-xs text-ink sm:w-56"
              />
              <button type="submit" className="btn btn-ghost px-2.5 py-1 text-xs">
                FIND
              </button>
            </form>
          </div>
        </>
      )}

      {/* Normal-Mode Edit Sub-Bar: Layout vs Seat Teams + Lab Settings + Palette */}
      {!isFullscreen && mode === "edit" && canManage && activeLab && (
        <div className="space-y-2 border-2 border-line/50 bg-panel/70 p-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Sub-mode switch: Edit Layout vs Seat Teams */}
            <div className="flex flex-wrap items-center gap-2">
              {!isTemplateMode && (
                <div className="flex border-2 border-line bg-surface font-mono text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setEditSubMode("layout");
                      setSelectedTeamForTap(null);
                    }}
                    className={`px-2.5 py-1 font-bold ${
                      editSubMode === "layout" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"
                    }`}
                  >
                    1. EDIT LAYOUT
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditSubMode("assign");
                      setTool("select");
                    }}
                    className={`px-2.5 py-1 font-bold ${
                      editSubMode === "assign" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"
                    }`}
                  >
                    2. ASSIGN {occupantPlural.toUpperCase()} ({unseatedTeams.length} left)
                  </button>
                </div>
              )}

              {/* Lab Name input */}
              <input
                type="text"
                aria-label="Lab name"
                value={activeLab.name}
                onChange={(e) => {
                  const val = e.target.value.slice(0, 60);
                  updateActiveLab((lab) => ({ ...lab, name: val }));
                }}
                className="w-36 border-2 border-line/40 bg-surface px-2 py-1 font-mono text-xs font-bold text-title"
                placeholder="Lab name"
              />

              {/* Per-Map Occupancy Mode: Teams vs Individuals */}
              <div
                className="flex items-center border-2 border-line/40 bg-surface font-mono text-[11px]"
                title="Configure whether seats in this lab hold teams or individual students"
              >
                <button
                  type="button"
                  onClick={() =>
                    updateActiveLab((lab) => ({ ...lab, occupancyMode: "team" as LabOccupancyMode }))
                  }
                  className={`px-2 py-1 font-bold ${
                    activeLab.occupancyMode !== "individual"
                      ? "bg-acm text-white"
                      : "text-ink/70 hover:bg-panel"
                  }`}
                >
                  👥 TEAMS
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateActiveLab((lab) => ({
                      ...lab,
                      occupancyMode: "individual" as LabOccupancyMode,
                    }))
                  }
                  className={`px-2 py-1 font-bold ${
                    activeLab.occupancyMode === "individual"
                      ? "bg-acm text-white"
                      : "text-ink/70 hover:bg-panel"
                  }`}
                >
                  👤 INDIVIDUALS
                </button>
              </div>
            </div>

            {/* Right controls: Undo/Redo, Snap, Lock Walls, Extras, Delete Lab */}
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
              {editSubMode === "layout" && (
                <>
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    className="border border-line/40 bg-surface px-2 py-1 font-bold text-ink disabled:opacity-35 hover:border-line hover:bg-panel"
                    title="Undo last change (Ctrl+Z)"
                  >
                    ↶ UNDO{undoStack.length > 0 ? ` (${undoStack.length})` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0}
                    className="border border-line/40 bg-surface px-2 py-1 font-bold text-ink disabled:opacity-35 hover:border-line hover:bg-panel"
                    title="Redo change (Ctrl+Y)"
                  >
                    ↷ REDO{redoStack.length > 0 ? ` (${redoStack.length})` : ""}
                  </button>
                  <button
                    type="button"
                    disabled={!dirty || isSaving}
                    onClick={() => {
                      editVersionRef.current += 1;
                      dispatchHistory({ type: "REVERT", saved: savedSnapshotRef.current });
                      if (isTemplateMode) {
                        setTemplateName(savedTemplateMetaRef.current.templateName);
                        setTemplateDescription(savedTemplateMetaRef.current.templateDescription);
                      }
                      clearLocalDraft();
                      setAwaitingManualPublish(false);
                      setAutosaveStatus("idle");
                      setAutosaveDetail(null);
                      setSelectedIds(new Set());
                      setFlash({ kind: "ok", text: "Reverted to last saved layout (Ctrl+Z to undo revert)." });
                    }}
                    className={`border bg-surface px-2 py-1 font-bold disabled:opacity-35 ${
                      dirty
                        ? "border-signal/50 text-rose-800 dark:text-rose-200 hover:bg-signal/10"
                        : "border-line/40 text-ink"
                    }`}
                    title={dirty ? "Discard all unsaved edits and revert to last saved state" : "No unsaved edits to revert"}
                  >
                    ↩ REVERT
                  </button>
                  <button
                    type="button"
                    onClick={() => setSnapEnabled((v) => !v)}
                    className={`border px-2 py-1 font-bold ${
                      snapEnabled
                        ? "border-acm bg-acm/20 text-title"
                        : "border-line/40 bg-surface text-ink/70"
                    }`}
                    title="Toggle snap-to-grid (G)"
                  >
                    🧲 SNAP
                  </button>
                  <button
                    type="button"
                    onClick={toggleLockBackground}
                    className={`border px-2 py-1 font-bold ${
                      lockBackground
                        ? "border-amber-500 bg-amber-500/20 text-title"
                        : "border-line/40 bg-surface text-ink/75"
                    }`}
                    title="Lock walls, desks & landmarks so you don't accidentally move them (L)"
                  >
                    {lockBackground ? "🔒 WALLS LOCKED" : "🔓 LOCK WALLS"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmPreset(false);
                      setExtrasOpen((v) => (v === "presets" ? "none" : "presets"));
                    }}
                    className={`border px-2 py-1 font-bold ${
                      extrasOpen === "presets"
                        ? "border-acm bg-acm text-white"
                        : "border-line/40 bg-surface text-ink/85 hover:border-line"
                    }`}
                  >
                    ⊞ PRESET
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtrasOpen((v) => (v === "renumber" ? "none" : "renumber"))}
                    className={`border px-2 py-1 font-bold ${
                      extrasOpen === "renumber"
                        ? "border-acm bg-acm text-white"
                        : "border-line/40 bg-surface text-ink/85 hover:border-line"
                    }`}
                  >
                    # RENUMBER
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtrasOpen((v) => (v === "room" ? "none" : "room"))}
                    className={`border px-2 py-1 font-bold ${
                      extrasOpen === "room"
                        ? "border-acm bg-acm text-white"
                        : "border-line/40 bg-surface text-ink/85 hover:border-line"
                    }`}
                  >
                    ⚙ ROOM
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtrasOpen((v) => (v === "shortcuts" ? "none" : "shortcuts"))}
                    className={`border px-2 py-1 font-bold ${
                      extrasOpen === "shortcuts"
                        ? "border-acm bg-acm text-white"
                        : "border-line/40 bg-surface text-ink/85 hover:border-line"
                    }`}
                    title="Keyboard shortcuts (?)"
                  >
                    ? KEYS
                  </button>
                </>
              )}
              {blueprints.length > 1 &&
                (confirmDeleteLabId === activeLab.id ? (
                  <div className="inline-flex flex-wrap items-center gap-2 border-2 border-signal bg-signal/15 px-2.5 py-1 font-mono text-[11px]">
                    <span className="font-bold text-rose-800 dark:text-rose-200">Delete &ldquo;{activeLab.name}&rdquo;?</span>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteLabId(null);
                        handleDeleteActiveLab();
                      }}
                      className="min-h-9 [@media(pointer:coarse)]:min-h-11 border border-line bg-signal px-2.5 py-1 font-bold text-white hover:brightness-110"
                    >
                      CONFIRM
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteLabId(null)}
                      className="min-h-9 [@media(pointer:coarse)]:min-h-11 border border-line/40 bg-surface px-2.5 py-1 text-ink hover:border-line"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteLabId(activeLab.id)}
                    className="min-h-9 [@media(pointer:coarse)]:min-h-11 border border-signal/50 bg-surface px-2.5 py-1 font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/10"
                    title="Remove this lab"
                  >
                    ✕ LAB
                  </button>
                ))}
            </div>
          </div>

          {/* Canvas Palette Toolbar (UI Kit Pill Assembly) */}
          {editSubMode === "layout" && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line/35 bg-surface/60 p-1.5">
              {TOOL_BUTTONS.map((t) => {
                const active = tool === t.id;
                const iconTone =
                  !active && t.id === "blocked"
                    ? "text-rose-800 dark:text-rose-200"
                    : !active && t.id === "erase"
                      ? "text-rose-700 dark:text-rose-300"
                      : "";
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTool(t.id)}
                    title={t.hint}
                    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs transition-all ${
                      active
                        ? "border-acm bg-acm font-bold text-white shadow-[0_0_12px_rgba(0,133,202,0.45)]"
                        : "border-line/30 bg-surface text-ink/90 hover:border-acm hover:shadow-[0_0_8px_rgba(0,133,202,0.28)]"
                    }`}
                  >
                    <ToolIcon tool={t.id} className={`h-4 w-4 shrink-0 ${iconTone}`} />
                    <span>{t.label}</span>
                    <kbd
                      className={`ml-0.5 rounded px-1 py-0.5 text-[9px] font-bold leading-none ${
                        active ? "bg-white/25 text-white" : "border border-line/25 bg-panel text-ink/60"
                      }`}
                    >
                      {t.key}
                    </kbd>
                  </button>
                );
              })}

              {/* Row Stamp inline options when Row tool is active */}
              {tool === "row" && (
                <div className="ml-1 flex flex-wrap items-center gap-1.5 border-2 border-acm/60 bg-acm/10 px-2 py-1 font-mono text-xs">
                  <span className="font-bold text-acm">Count:</span>
                  <input
                    type="number"
                    aria-label="Row stamp seat count"
                    min={2}
                    max={20}
                    value={rowStampCount}
                    onChange={(e) =>
                      setRowStampCount(Math.max(2, Math.min(20, Number(e.target.value) || 4)))
                    }
                    className="w-12 border border-line/50 bg-surface px-1 py-0.5 text-center text-ink"
                  />
                  <span className="font-bold text-acm">Gap:</span>
                  <ClampedNumberInput
                    resetKey={`${activeLab.id}:toolbar-gap`}
                    value={activeRowStampGap}
                    min={0}
                    max={MAX_ROW_STAMP_GAP}
                    step={4}
                    onCommit={handleRowStampGapChange}
                    ariaLabel="Row stamp spacing in pixels"
                    className="w-12 border border-line/50 bg-surface px-1 py-0.5 text-center text-ink"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setRowStampDirection((d) => (d === "horizontal" ? "vertical" : "horizontal"))
                    }
                    className="border border-line/50 bg-surface px-1.5 py-0.5 font-bold text-ink hover:bg-panel"
                  >
                    {rowStampDirection === "horizontal" ? "↔ Horizontal" : "↕ Vertical"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Workspace area strictly below the top bar (anchors fullscreen popovers safely even when top bar wraps) */}
      <div
        className={
          isFullscreen
            ? "relative flex min-h-0 flex-1 flex-col overflow-hidden print:overflow-visible"
            : "space-y-4"
        }
      >
        {/* Extras Drawers: inline strip in normal mode, floating popover in Full-Screen Studio Mode */}
        {showExtrasDrawer && activeLab && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className={
              isFullscreen
                ? "pointer-events-auto absolute left-1/2 top-3 z-30 max-h-[72vh] w-[min(92vw,760px)] -translate-x-1/2 overflow-y-auto rounded-md border-2 border-line bg-surface/95 p-3 shadow-[4px_4px_0_0_var(--color-shadow)] backdrop-blur-xs print:hidden"
                : "border-2 border-line/50 bg-panel/70 p-3 print:hidden"
            }
          >
          {isFullscreen && (
            <div className="mb-2 flex items-center justify-between border-b border-line/20 pb-1.5 font-mono text-[11px]">
              <span className="font-bold uppercase text-title">
                {extrasOpen === "presets"
                  ? "Starter Presets"
                  : extrasOpen === "renumber"
                    ? "Renumber Seats"
                    : extrasOpen === "room"
                      ? "Room & Lab Settings"
                      : extrasOpen === "shortcuts"
                        ? "Keyboard Shortcuts"
                        : "Save as Template"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setExtrasOpen("none");
                  setSaveAsTemplateOpen(false);
                }}
                aria-label="Close panel"
                className="rounded px-1.5 py-0.5 font-bold text-ink/70 hover:bg-panel hover:text-ink"
              >
                ✕
              </button>
            </div>
          )}

          {/* Collapsible Drawer: Keyboard Shortcuts Reference */}
          {editSubMode === "layout" && extrasOpen === "shortcuts" && (
            <div className="grid gap-3 font-mono text-[11px] sm:grid-cols-3">
              <div className="space-y-1">
                <p className="font-bold uppercase text-title">Tools</p>
                <p><kbd className="border border-line/40 bg-surface px-1">V</kbd> Select / Box-select · <kbd className="border border-line/40 bg-surface px-1">H</kbd> Pan</p>
                <p><kbd className="border border-line/40 bg-surface px-1">S</kbd> Seat · <kbd className="border border-line/40 bg-surface px-1">R</kbd> Row · <kbd className="border border-line/40 bg-surface px-1">B</kbd> Buffer</p>
                <p><kbd className="border border-line/40 bg-surface px-1">D</kbd> Desk · <kbd className="border border-line/40 bg-surface px-1">W</kbd> Wall · <kbd className="border border-line/40 bg-surface px-1">O</kbd> Board</p>
                <p><kbd className="border border-line/40 bg-surface px-1">I</kbd> Door · <kbd className="border border-line/40 bg-surface px-1">Z</kbd> Zone · <kbd className="border border-line/40 bg-surface px-1">E</kbd> Erase</p>
              </div>
              <div className="space-y-1">
                <p className="font-bold uppercase text-title">Editing</p>
                <p><kbd className="border border-line/40 bg-surface px-1">Q</kbd> Rotate +15° (<kbd className="border border-line/40 bg-surface px-1">Shift+Q</kbd> +90°) · <kbd className="border border-line/40 bg-surface px-1">G</kbd> Snap · <kbd className="border border-line/40 bg-surface px-1">L</kbd> Lock Walls</p>
                <p><kbd className="border border-line/40 bg-surface px-1">Ctrl+C</kbd> / <kbd className="border border-line/40 bg-surface px-1">Ctrl+V</kbd> Copy &amp; Paste</p>
                <p><kbd className="border border-line/40 bg-surface px-1">Ctrl+D</kbd> Duplicate · <kbd className="border border-line/40 bg-surface px-1">Ctrl+A</kbd> Select All</p>
                <p><kbd className="border border-line/40 bg-surface px-1">Ctrl+Z</kbd> / <kbd className="border border-line/40 bg-surface px-1">Ctrl+Y</kbd> Undo &amp; Redo · <kbd className="border border-line/40 bg-surface px-1">Ctrl+S</kbd> Save</p>
                <p><kbd className="border border-line/40 bg-surface px-1">Arrows</kbd> Nudge · <kbd className="border border-line/40 bg-surface px-1">Del</kbd> Delete</p>
              </div>
              <div className="space-y-1">
                <p className="font-bold uppercase text-title">Canvas &amp; Resize</p>
                <p><kbd className="border border-line/40 bg-surface px-1">Space</kbd> + drag: Pan · <kbd className="border border-line/40 bg-surface px-1">F</kbd> Fit · <kbd className="border border-line/40 bg-surface px-1">Shift+F</kbd> Studio</p>
                <p><kbd className="border border-line/40 bg-surface px-1">+</kbd> / <kbd className="border border-line/40 bg-surface px-1">-</kbd> / <kbd className="border border-line/40 bg-surface px-1">0</kbd> Zoom in, out, 100%</p>
                <p><strong>Click-drag</strong> with Wall/Desk/Zone to draw exact size</p>
                <p><strong>Double-click</strong> any item to rename · <strong>Hold Shift</strong> to unsnap</p>
              </div>
            </div>
          )}

          {/* Collapsible Drawer: Starter Presets (with Weird-Lab Shapes & Confirmation) */}
          {editSubMode === "layout" && extrasOpen === "presets" && (
            <div className="flex flex-wrap items-end gap-3 border-t border-line/20 pt-2.5 font-mono text-xs">
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Starter Layout</span>
                <select
                  value={presetKind}
                  onChange={(e) => {
                    setPresetKind(e.target.value as LabLayoutPreset | CanvasShapePreset);
                    setConfirmPreset(false);
                  }}
                  className="border-2 border-line/50 bg-surface px-2 py-1 text-ink"
                >
                  <optgroup label="Rectangular Grids">
                    <option value="standard">Standard Rows</option>
                    <option value="aisle-dividers">Center Aisle + Dividers</option>
                    <option value="checkerboard">Checkerboard (Spaced)</option>
                    <option value="team-pods">Team Pods (3-chair)</option>
                  </optgroup>
                  <optgroup label="Custom / Weird Lab Shapes">
                    <option value="l-shape">L-Shape Lab (23 PCs + Walls)</option>
                    <option value="u-shape">U-Shape Perimeter (15 PCs)</option>
                    <option value="islands">Island Clusters (4 × 4 PCs)</option>
                  </optgroup>
                </select>
              </label>
              {presetKind !== "l-shape" && presetKind !== "u-shape" && presetKind !== "islands" && (
                <>
                  <label className="space-y-1">
                    <span className="block text-[10px] font-bold uppercase text-ink/70">Rows</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={presetRows}
                      onChange={(e) => {
                        setPresetRows(Math.max(1, Math.min(16, Number(e.target.value) || 4)));
                        setConfirmPreset(false);
                      }}
                      className="w-16 border-2 border-line/50 bg-surface px-2 py-1 text-ink"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10px] font-bold uppercase text-ink/70">Cols</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={presetCols}
                      onChange={(e) => {
                        setPresetCols(Math.max(1, Math.min(16, Number(e.target.value) || 6)));
                        setConfirmPreset(false);
                      }}
                      className="w-16 border-2 border-line/50 bg-surface px-2 py-1 text-ink"
                    />
                  </label>
                </>
              )}

              {!confirmPreset ? (
                <button
                  type="button"
                  onClick={() => {
                    if (activeLab.seats.length === 0) {
                      handleApplyPreset();
                    } else {
                      setConfirmPreset(true);
                    }
                  }}
                  className="btn btn-primary py-1 text-xs"
                >
                  GENERATE STARTER
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 border-2 border-signal bg-signal/10 px-2.5 py-1">
                  <span className="font-bold text-rose-800 dark:text-rose-200">
                    Replace {activeLab.seats.length} existing item{activeLab.seats.length === 1 ? "" : "s"}?
                  </span>
                  <button
                    type="button"
                    onClick={handleApplyPreset}
                    className="border-2 border-signal bg-signal px-2.5 py-0.5 font-bold text-white hover:opacity-90"
                  >
                    CONFIRM REPLACE
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPreset(false)}
                    className="px-1.5 py-0.5 text-ink/75 underline hover:text-ink"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Drawer: Auto-Renumber */}
          {editSubMode === "layout" && extrasOpen === "renumber" && (
            <div className="flex flex-wrap items-end gap-3 border-t border-line/20 pt-2.5 font-mono text-xs">
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Format</span>
                <select
                  value={numScheme}
                  onChange={(e) => setNumScheme(e.target.value as SeatNumberingScheme)}
                  className="border-2 border-line/50 bg-surface px-2 py-1"
                >
                  <option value="lab-num">{extractLabCode(activeLab.name)}-01, 02…</option>
                  <option value="lab-row-col">{extractLabCode(activeLab.name)}-A01, A02…</option>
                  <option value="row-col">A01, A02, B01…</option>
                  <option value="pc">PC-01, PC-02…</option>
                  <option value="custom">Custom Prefix</option>
                </select>
              </label>
              {numScheme === "custom" && (
                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Prefix</span>
                  <input
                    type="text"
                    value={numCustomPrefix}
                    onChange={(e) => setNumCustomPrefix(e.target.value)}
                    placeholder="e.g. W-"
                    className="w-24 border-2 border-line/50 bg-surface px-2 py-1"
                  />
                </label>
              )}
              <label className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Order</span>
                <select
                  value={numDir}
                  onChange={(e) => setNumDir(e.target.value as SeatNumberingDirection)}
                  className="border-2 border-line/50 bg-surface px-2 py-1"
                >
                  <option value="row-ltr">Left → Right</option>
                  <option value="row-rtl">Right → Left</option>
                  <option value="col-ttb">Top → Bottom</option>
                  <option value="snake">Snake (Zig-Zag)</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 py-1.5">
                <input
                  type="checkbox"
                  checked={numSkipBlocked}
                  onChange={(e) => setNumSkipBlocked(e.target.checked)}
                />
                <span>Skip buffer PCs</span>
              </label>
              <button
                type="button"
                onClick={() => handleRenumber(false)}
                className="btn btn-primary py-1 text-xs"
              >
                RENUMBER ALL
              </button>
              {selectedIds.size > 1 && (
                <button
                  type="button"
                  onClick={() => handleRenumber(true)}
                  className="btn btn-ghost py-1 text-xs"
                >
                  RENUMBER SELECTED ({selectedIds.size})
                </button>
              )}
            </div>
          )}

          {/* Collapsible Drawer: Room Size, Station/Desk Defaults, Background Image & Templates */}
          {editSubMode === "layout" && extrasOpen === "room" && (
            <div className="space-y-3 font-mono text-xs">
              {/* Row 1: Room Size Presets + Custom Dimensions + Fit to Content */}
              <div className="flex flex-wrap items-end gap-3">
                {isFullscreen && (
                  <>
                    <label className="space-y-1">
                      <span className="block text-[10px] font-bold uppercase text-ink/70">Lab Name</span>
                      <input
                        type="text"
                        value={activeLab.name}
                        onChange={(e) => {
                          const val = e.target.value.slice(0, 60);
                          updateActiveLab((lab) => ({ ...lab, name: val }), "room:name");
                        }}
                        className="w-36 border-2 border-line/50 bg-surface px-2 py-1 font-bold text-title"
                        placeholder="Lab name"
                      />
                    </label>
                    <div className="space-y-1">
                      <span className="block text-[10px] font-bold uppercase text-ink/70">Occupancy</span>
                      <div className="flex border-2 border-line/50 bg-surface text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveLab((lab) => ({ ...lab, occupancyMode: "team" as LabOccupancyMode }))
                          }
                          className={`px-2 py-1 font-bold ${
                            activeLab.occupancyMode !== "individual"
                              ? "bg-acm text-white"
                              : "text-ink/70 hover:bg-panel"
                          }`}
                        >
                          👥 Teams
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveLab((lab) => ({
                              ...lab,
                              occupancyMode: "individual" as LabOccupancyMode,
                            }))
                          }
                          className={`px-2 py-1 font-bold ${
                            activeLab.occupancyMode === "individual"
                              ? "bg-acm text-white"
                              : "text-ink/70 hover:bg-panel"
                          }`}
                        >
                          👤 Solo
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Room Size</span>
                  <div className="flex flex-wrap items-center gap-1">
                    {ROOM_SIZE_PRESETS.map((preset) => {
                      const active =
                        (activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH) === preset.width &&
                        (activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT) === preset.height;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleApplyRoomSize(preset.width, preset.height)}
                          title={`${preset.label} (${preset.width} × ${preset.height} px)`}
                          className={`border px-2 py-1 text-[11px] font-bold ${
                            active
                              ? "border-acm bg-acm text-white"
                              : "border-line/40 bg-surface text-ink/85 hover:border-line"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={handleFitRoomToContent}
                      disabled={activeLab.seats.length === 0}
                      title="Trim or expand room tightly around placed items"
                      className="border border-dashed border-line/60 bg-surface px-2 py-1 text-[11px] font-bold text-ink/85 disabled:opacity-40 hover:border-acm hover:text-acm"
                    >
                      ⊞ Fit to Items
                    </button>
                  </div>
                </div>

                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Width (px)</span>
                  <ClampedNumberInput
                    resetKey={`${activeLab.id}:w`}
                    value={activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH}
                    min={MIN_CANVAS_WIDTH}
                    max={MAX_CANVAS_WIDTH}
                    step={100}
                    commitInRangeOnChange={false}
                    onCommit={(next) =>
                      handleApplyRoomSize(next, activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT)
                    }
                    ariaLabel="Room canvas width in pixels"
                    className="w-20 border-2 border-line/50 bg-surface px-2 py-1"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Height (px)</span>
                  <ClampedNumberInput
                    resetKey={`${activeLab.id}:h`}
                    value={activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT}
                    min={MIN_CANVAS_HEIGHT}
                    max={MAX_CANVAS_HEIGHT}
                    step={100}
                    commitInRangeOnChange={false}
                    onCommit={(next) =>
                      handleApplyRoomSize(activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH, next)
                    }
                    ariaLabel="Room canvas height in pixels"
                    className="w-20 border-2 border-line/50 bg-surface px-2 py-1"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Seat Prefix</span>
                  <input
                    type="text"
                    maxLength={16}
                    value={activeLab.seatPrefix ?? ""}
                    onChange={(e) =>
                      updateActiveLab(
                        (lab) => ({ ...lab, seatPrefix: e.target.value.slice(0, 16) || undefined }),
                        "room:prefix",
                      )
                    }
                    placeholder="e.g. 301-"
                    className="w-24 border-2 border-line/50 bg-surface px-2 py-1"
                  />
                </label>
              </div>
              {activeLab.floorPlanDataUrl && (
                <p className="text-[11px] text-ink/65">
                  Note: this lab has a background floor plan image — changing room size may shift traced alignment (Ctrl+Z to undo).
                </p>
              )}

              {/* Row 2: Per-Lab Default PC & Desk Dimensions + Row Gap */}
              <div className="flex flex-wrap items-end gap-3 border-t border-line/20 pt-2.5">
                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Default PC Size</span>
                  <div className="flex flex-wrap items-center gap-1">
                    {SEAT_SIZE_PRESETS.map((preset) => {
                      const active = activeSeatDefaults.w === preset.w && activeSeatDefaults.h === preset.h;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            if (active) return;
                            updateActiveLab((lab) => ({
                              ...lab,
                              defaultSeatWidth: preset.w,
                              defaultSeatHeight: preset.h,
                            }));
                          }}
                          title={`${preset.label} (${preset.w} × ${preset.h} px)`}
                          className={`border px-2 py-1 text-[11px] font-bold ${
                            active
                              ? "border-acm bg-acm text-white"
                              : "border-line/40 bg-surface text-ink/85 hover:border-line"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">PC W × H</span>
                  <div className="flex items-center gap-1">
                    <ClampedNumberInput
                      resetKey={`${activeLab.id}:sw`}
                      value={activeSeatDefaults.w}
                      min={MIN_SEAT_WIDTH}
                      max={MAX_DEFAULT_SEAT_WIDTH}
                      step={4}
                      onCommit={(w) => updateActiveLab((lab) => ({ ...lab, defaultSeatWidth: w }), "room:seat-w")}
                      ariaLabel="Default PC width in pixels"
                      className="w-16 border-2 border-line/50 bg-surface px-1.5 py-1 text-center"
                    />
                    <span className="text-ink/50" aria-hidden>×</span>
                    <ClampedNumberInput
                      resetKey={`${activeLab.id}:sh`}
                      value={activeSeatDefaults.h}
                      min={MIN_SEAT_HEIGHT}
                      max={MAX_DEFAULT_SEAT_HEIGHT}
                      step={4}
                      onCommit={(h) => updateActiveLab((lab) => ({ ...lab, defaultSeatHeight: h }), "room:seat-h")}
                      ariaLabel="Default PC height in pixels"
                      className="w-16 border-2 border-line/50 bg-surface px-1.5 py-1 text-center"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Desk W × H</span>
                  <div className="flex items-center gap-1">
                    <ClampedNumberInput
                      resetKey={`${activeLab.id}:dw`}
                      value={activeDeskDefaults.w}
                      min={MIN_DESK_WIDTH}
                      max={MAX_DEFAULT_DESK_WIDTH}
                      step={10}
                      onCommit={(w) => updateActiveLab((lab) => ({ ...lab, defaultDeskWidth: w }), "room:desk-w")}
                      ariaLabel="Default desk width in pixels"
                      className="w-16 border-2 border-line/50 bg-surface px-1.5 py-1 text-center"
                    />
                    <span className="text-ink/50" aria-hidden>×</span>
                    <ClampedNumberInput
                      resetKey={`${activeLab.id}:dh`}
                      value={activeDeskDefaults.h}
                      min={MIN_DESK_HEIGHT}
                      max={MAX_DEFAULT_DESK_HEIGHT}
                      step={10}
                      onCommit={(h) => updateActiveLab((lab) => ({ ...lab, defaultDeskHeight: h }), "room:desk-h")}
                      ariaLabel="Default desk height in pixels"
                      className="w-16 border-2 border-line/50 bg-surface px-1.5 py-1 text-center"
                    />
                  </div>
                </div>

                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-ink/70">Row Gap (px)</span>
                  <ClampedNumberInput
                    resetKey={`${activeLab.id}:room-gap`}
                    value={activeRowStampGap}
                    min={0}
                    max={MAX_ROW_STAMP_GAP}
                    step={4}
                    onCommit={handleRowStampGapChange}
                    ariaLabel="Default row stamp gap in pixels"
                    className="w-16 border-2 border-line/50 bg-surface px-1.5 py-1 text-center"
                  />
                </label>
              </div>

              {/* Row 3: Background Image & Templates */}
              <div className="flex flex-wrap items-end gap-4 border-t border-line/20 pt-2.5">

              {/* Optional background floor plan image for tracing */}
              <div className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Background Floor Plan (Optional)</span>
                <div className="flex items-center gap-2">
                  <label className="btn btn-ghost cursor-pointer py-1 text-xs">
                    📷 UPLOAD IMAGE
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleFloorPlanUpload(file);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                  {activeLab.floorPlanDataUrl && (
                    <button
                      type="button"
                      onClick={() => updateActiveLab((lab) => ({ ...lab, floorPlanDataUrl: null }))}
                      className="text-rose-800 dark:text-rose-200 underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {/* Reusable Templates (in Contest mode) */}
              {!isTemplateMode && (
                <div className="flex flex-wrap items-end gap-2 border-l border-line/30 pl-3">
                  {templates.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedTemplateId}
                        onChange={(e) => {
                          setSelectedTemplateId(e.target.value);
                          setConfirmApplyTemplate(false);
                        }}
                        className="border-2 border-line/50 bg-surface px-2 py-1"
                      >
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.totalPcs} PCs)
                          </option>
                        ))}
                      </select>
                      {!confirmApplyTemplate ? (
                        <button
                          type="button"
                          onClick={() => setConfirmApplyTemplate(true)}
                          className="btn btn-ghost py-1 text-xs"
                        >
                          LOAD TEMPLATE
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={saveBusy}
                          onClick={() => {
                            if (savingRef.current) return;
                            savingRef.current = true;
                            queuedManualSaveRef.current = false;
                            setIsSaving(true);
                            startTransition(async () => {
                              try {
                                const res = await applySeatMapTemplateToContestAction(
                                  contest.slug,
                                  selectedTemplateId,
                                );
                                if (!isMountedRef.current) return;
                                setConfirmApplyTemplate(false);
                                if (!res.ok) {
                                  setFlash({ kind: "err", text: res.error });
                                  return;
                                }
                                const next = res.blueprints.map((b) => ensureCanvasLab(b));
                                editVersionRef.current += 1;
                                savedSnapshotRef.current = next;
                                savedBaseFingerprintRef.current = null;
                                queuedManualSaveRef.current = false;
                                dispatchHistory({ type: "REPLACE_SAVED", next });
                                clearLocalDraft();
                                setRecoverableDraft(null);
                                setAwaitingManualPublish(false);
                                setAutosaveStatus("saved");
                                setAutosaveDetail(null);
                                setActiveLabId(next[0]?.id ?? "");
                                setSelectedIds(new Set());
                                setFlash({ kind: "ok", text: res.message });
                              } catch (err) {
                                if (!isMountedRef.current) return;
                                setConfirmApplyTemplate(false);
                                setFlash({
                                  kind: "err",
                                  text: err instanceof Error ? err.message : "Failed to apply template.",
                                });
                              } finally {
                                savingRef.current = false;
                                if (isMountedRef.current) setIsSaving(false);
                              }
                            });
                          }}
                          className="btn btn-primary py-1 text-xs"
                        >
                          CONFIRM OVERWRITE
                        </button>
                      )}
                    </div>
                  )}

                  {canManageGlobalTemplates && (
                    <button
                      type="button"
                      onClick={() => setSaveAsTemplateOpen((v) => !v)}
                      className="btn btn-ghost py-1 text-xs"
                    >
                      ★ SAVE AS TEMPLATE
                    </button>
                  )}
                </div>
              )}

              {/* Hybrid Auto-Save preference */}
              <div className="space-y-1 sm:border-l sm:border-line/30 sm:pl-3">
                <span className="block text-[10px] font-bold uppercase text-ink/70">Auto-Save</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autosaveEnabled}
                    aria-label="Auto-save layout changes"
                    onClick={() => setAutosaveEnabled((v) => !v)}
                    className={`border px-2.5 py-1 text-[11px] font-bold ${
                      autosaveEnabled
                        ? "border-acm bg-acm text-white"
                        : "border-line/50 bg-surface text-ink/75 hover:border-line"
                    }`}
                    title="Automatically save layout changes to the server ~2.5s after editing settles"
                  >
                    {autosaveEnabled ? "AUTO-SAVE: ON" : "AUTO-SAVE: OFF"}
                  </button>
                  <span className="text-[10px] text-ink/65">
                    {autosaveEnabled
                      ? "Saves ~2.5s after edits · local drafts always on"
                      : "Manual Ctrl+S only · local drafts still saved"}
                  </span>
                </div>
              </div>
              </div>
            </div>
          )}

          {/* Save-as-template inline mini-form */}
          {saveAsTemplateOpen && !isTemplateMode && canManageGlobalTemplates && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line/20 pt-2 font-mono text-xs">
              <input
                type="text"
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                placeholder="Template name (e.g. Lab 301 L-Shape)"
                className="w-56 border-2 border-line/50 bg-surface px-2 py-1"
              />
              <input
                type="text"
                value={saveAsDesc}
                onChange={(e) => setSaveAsDesc(e.target.value)}
                placeholder="Short description (optional)"
                className="w-56 border-2 border-line/50 bg-surface px-2 py-1"
              />
              <button
                type="button"
                disabled={pending || !saveAsName.trim()}
                onClick={() => {
                  startTransition(async () => {
                    const res = await saveContestMapAsTemplateAction(
                      contest.slug,
                      saveAsName,
                      saveAsDesc,
                      blueprints,
                    );
                    if (!res.ok) {
                      setFlash({ kind: "err", text: res.error });
                      return;
                    }
                    setTemplates((prev) => [res.meta, ...prev.filter((t) => t.id !== res.meta.id)]);
                    setSelectedTemplateId(res.meta.id);
                    setSaveAsTemplateOpen(false);
                    setSaveAsName("");
                    setSaveAsDesc("");
                    setFlash({ kind: "ok", text: res.message });
                  });
                }}
                className="btn btn-primary py-1 text-xs"
              >
                SAVE TEMPLATE
              </button>
              <button
                type="button"
                onClick={() => setSaveAsTemplateOpen(false)}
                className="text-ink/70 underline"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Workspace: 2D Interactive Canvas + Contextual Inspector / Floating Studio Overlays */}
      <div
        ref={studioStageRef}
        className={
          isFullscreen
            ? "relative min-h-0 flex-1 overflow-hidden print:overflow-visible"
            : "grid gap-4 lg:grid-cols-[1fr_320px]"
        }
      >
        <div className={isFullscreen ? "h-full w-full" : "min-w-0 space-y-2"}>
          {/* Compact Lab Stats Strip (normal mode; fullscreen shows stats in top bar) */}
          {!isFullscreen && activeLab && labSummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink/75">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  <strong className="text-title">{labSummary.activePcs}</strong> active PCs
                </span>
                {labSummary.blockedPcs > 0 && (
                  <span>
                    <strong className="text-title">{labSummary.blockedPcs}</strong> buffer
                  </span>
                )}
                {!isTemplateMode && (
                  <span>
                    <strong className="text-title">{teamBySeatId.size}</strong> seated
                  </span>
                )}
                <span className="border border-line/30 bg-panel px-1.5 py-0.5 text-[10px] uppercase">
                  {activeLab.occupancyMode === "individual" ? "👤 Individual Mode" : "👥 Team Mode"}
                </span>
              </div>
              {!isTemplateMode && !isParticipantView && balloons.length > 0 && (
                <span className="font-bold text-acm">
                  🎈 {balloons.length} pending balloon{balloons.length === 1 ? "" : "s"}
                </span>
              )}
            </div>
          )}

          {/* Multi-Select Alignment Bar: inline above canvas in normal mode, floating clear of open drawers in fullscreen */}
          {isEditingLayout && selectedItems.length >= 2 && (!isFullscreen || !showExtrasDrawer) && (
            <div
              className={
                isFullscreen
                  ? `pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center print:hidden ${
                      hasStudioPanelContent && !studioPanelCollapsed
                        ? studioPanelSide === "right"
                          ? "sm:pr-[336px]"
                          : "sm:pl-[336px]"
                        : ""
                    }`
                  : "print:hidden"
              }
            >
              <div
                onPointerDown={isFullscreen ? (e) => e.stopPropagation() : undefined}
                onWheel={isFullscreen ? (e) => e.stopPropagation() : undefined}
                className={
                  isFullscreen
                    ? "pointer-events-auto flex max-w-[min(86vw,640px)] flex-wrap items-center justify-between gap-2 rounded-md border-2 border-acm bg-surface/95 px-2.5 py-1.5 font-mono text-xs shadow-[3px_3px_0_0_var(--color-shadow)] backdrop-blur-xs"
                    : "flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-acm bg-acm/10 px-2.5 py-1.5 font-mono text-xs"
                }
              >
                <span className="font-bold text-title">
                  {selectedItems.length} selected · Align:
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => handleAlign("left")} className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-acm" title="Align left edges">
                    ⇤ Left
                  </button>
                  <button type="button" onClick={() => handleAlign("center-x")} className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-acm" title="Align horizontal centers">
                    ↔ Center
                  </button>
                  <button type="button" onClick={() => handleAlign("right")} className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-acm" title="Align right edges">
                    ⇥ Right
                  </button>
                  <span className="mx-0.5 h-4 w-px bg-line/30" />
                  <button type="button" onClick={() => handleAlign("top")} className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-acm" title="Align top edges">
                    ⤒ Top
                  </button>
                  <button type="button" onClick={() => handleAlign("center-y")} className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-acm" title="Align vertical centers">
                    ↕ Middle
                  </button>
                  <button type="button" onClick={() => handleAlign("bottom")} className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-acm" title="Align bottom edges">
                    ⤓ Bottom
                  </button>
                  <span className="mx-0.5 h-4 w-px bg-line/30" />
                  <button
                    type="button"
                    disabled={selectedItems.length < 3}
                    onClick={() => handleAlign("distribute-x")}
                    className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink disabled:opacity-40 hover:border-acm"
                    title="Distribute horizontally evenly (3+ items)"
                  >
                    ⇔ Space X
                  </button>
                  <button
                    type="button"
                    disabled={selectedItems.length < 3}
                    onClick={() => handleAlign("distribute-y")}
                    className="rounded border border-line/40 bg-surface px-2 py-0.5 text-ink disabled:opacity-40 hover:border-acm"
                    title="Distribute vertically evenly (3+ items)"
                  >
                    ⇕ Space Y
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeLab ? (
            <LabCanvas
              lab={activeLab}
              editable={isEditingLayout}
              assignMode={isAssigningTeams}
              tool={tool}
              snapEnabled={snapEnabled}
              lockBackground={lockBackground}
              rowStampCount={rowStampCount}
              rowStampDirection={rowStampDirection}
              selectedIds={selectedIds}
              onChangeSelection={setSelectedIds}
              onCommitSeats={(nextSeats) => updateActiveLab((lab) => ({ ...lab, seats: nextSeats }))}
              onPlaceAt={handlePlaceAt}
              onEraseItem={(itemId) => {
                updateActiveLab((lab) => ({
                  ...lab,
                  seats: lab.seats.filter((s) => s.id !== itemId),
                }));
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  next.delete(itemId);
                  return next;
                });
              }}
              onRenameItem={(itemId, nextLabel) => {
                updateActiveLab((lab) => ({
                  ...lab,
                  seats: lab.seats.map((s) => (s.id === itemId ? { ...s, label: nextLabel } : s)),
                }));
              }}
              onSeatClick={handleSeatClick}
              onDropTeamOnSeat={(teamId, seat) => {
                if (activeLab) assignTeamToSeat(teamId, activeLab.name, seat.label);
              }}
              teamBySeatId={teamBySeatId}
              balloonsByTeamId={balloonsByTeamId}
              printCounts={printCounts}
              serverNowMs={serverNowMs}
              searchQuery={mapSearch}
              highlightTeamId={participantTeam?.id ?? null}
              focusRequest={focusRequest}
              showLiveTelemetry={!isTemplateMode && !isParticipantView}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              hideHintBar={isFullscreen && isEditingLayout && dockPrefs.mode === "bottom"}
              shiftReadoutRight={
                isFullscreen &&
                hasStudioPanelContent &&
                !studioPanelCollapsed &&
                studioPanelSide === "left"
              }
              onInteractingChange={setCanvasInteracting}
            />
          ) : (
            <div className="border-2 border-dashed border-line/40 bg-panel p-10 text-center font-mono text-xs text-ink/70">
              No lab blueprints configured yet.
            </div>
          )}
        </div>

        {/* Fullscreen Floating Flash Toast */}
        {isFullscreen && flash && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto absolute left-1/2 z-40 flex max-w-[min(90vw,520px)] -translate-x-1/2 items-center justify-between gap-3 rounded border-2 px-3 py-1.5 font-mono text-xs shadow-[3px_3px_0_0_var(--color-shadow)] print:hidden ${
              isEditingLayout && dockPrefs.mode === "bottom" ? "bottom-20" : "bottom-14"
            } ${
              flash.kind === "ok"
                ? "border-emerald-600 bg-surface text-emerald-900 dark:text-emerald-200"
                : "border-signal bg-surface text-rose-800 dark:text-rose-200"
            }`}
          >
            <span>{flash.text}</span>
            <button
              type="button"
              onClick={() => setFlash(null)}
              aria-label="Dismiss message"
              className="font-bold opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        {/* Fullscreen Moveable / Edge-Snappable Tool Dock (Layout Edit Mode) */}
        {isFullscreen && isEditingLayout && activeLab && (
          <ToolDock
            labId={activeLab.id}
            tools={TOOL_BUTTONS}
            activeTool={tool}
            onSelectTool={setTool}
            prefs={dockPrefs}
            onChangePrefs={setDockPrefs}
            containerRef={studioStageRef}
            rowStampCount={rowStampCount}
            rowStampGap={activeRowStampGap}
            rowStampDirection={rowStampDirection}
            onChangeRowStampCount={setRowStampCount}
            onChangeRowStampGap={handleRowStampGapChange}
            onToggleRowStampDirection={() =>
              setRowStampDirection((d) => (d === "horizontal" ? "vertical" : "horizontal"))
            }
          />
        )}

        {/* Fullscreen Collapsed Inspector / Drawer Re-open Pill */}
        {isFullscreen && hasStudioPanelContent && studioPanelCollapsed && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setStudioPanelCollapsed(false)}
            className={`pointer-events-auto absolute top-3 z-20 flex items-center gap-1.5 rounded-md border-2 border-line bg-surface/95 px-2.5 py-1.5 font-mono text-xs font-bold text-title shadow-[2px_2px_0_0_var(--color-shadow)] hover:border-acm print:hidden ${
              studioPanelSide === "left" ? "left-3" : "right-3"
            }`}
          >
            {isEditingLayout
              ? `⚙ Inspector (${selectedItems.length})`
              : isAssigningTeams
                ? `👥 ${occupantPlural} (${unseatedTeams.length})`
                : `💺 ${singleSelected?.label ?? "Seat Info"}`}
          </button>
        )}

        {/* Right Panel: Inspector / Unseated Teams / Participant Legend (floating collapsible drawer in fullscreen) */}
        <aside
          onPointerDown={isFullscreen ? (e) => e.stopPropagation() : undefined}
          onWheel={isFullscreen ? (e) => e.stopPropagation() : undefined}
          className={
            isFullscreen
              ? !hasStudioPanelContent || studioPanelCollapsed
                ? "hidden"
                : `pointer-events-auto absolute top-3 z-20 max-h-[calc(100%-72px)] w-72 space-y-2.5 overflow-y-auto pr-0.5 sm:w-80 print:hidden ${
                    studioPanelSide === "left" ? "left-3" : "right-3"
                  }`
              : "space-y-3 print:hidden"
          }
        >
          {isFullscreen && hasStudioPanelContent && (
            <div className="flex items-center justify-between gap-2 rounded-t border-2 border-line bg-surface/95 px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-ink/75 shadow-[2px_2px_0_0_var(--color-shadow)] backdrop-blur-xs">
              <span>
                {isEditingLayout
                  ? "Inspector"
                  : isAssigningTeams
                    ? `Assign ${occupantPlural}`
                    : "Seat Details"}
              </span>
              <div className="flex items-center gap-1">
                {!isEditingLayout && (
                  <button
                    type="button"
                    onClick={() =>
                      setDockPrefs((prev) => ({
                        ...prev,
                        drawerSide: prev.drawerSide === "right" ? "left" : "right",
                      }))
                    }
                    title={`Move panel to ${studioPanelSide === "right" ? "left" : "right"} side`}
                    aria-label="Flip drawer side"
                    className="rounded px-1.5 py-0.5 hover:bg-panel hover:text-ink"
                  >
                    ⇄
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStudioPanelCollapsed(true)}
                  title="Collapse panel"
                  aria-label="Collapse panel"
                  className="rounded px-1.5 py-0.5 hover:bg-panel hover:text-ink"
                >
                  —
                </button>
              </div>
            </div>
          )}

          {/* 1) Edit Layout — Multi-Selection Batch Actions */}
          {isEditingLayout && selectedItems.length > 1 && activeLab && (
            <div className="space-y-3 border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="flex items-center justify-between">
                  <h2 className="font-pixel text-[10px] text-title">
                    {selectedItems.length} ITEMS SELECTED
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="font-mono text-xs text-ink/60 hover:text-ink"
                  >
                    Clear
                  </button>
                </div>

                {/* Batch Resize */}
                <div className="space-y-1.5 border-t border-line/20 pt-2 font-mono text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase text-ink/70">Batch Size (px)</span>
                    <button
                      type="button"
                      onClick={() => {
                        handleBatchUpdate(
                          { resetToDefaults: { seat: activeSeatDefaults, desk: activeDeskDefaults } },
                          `Reset size on ${selectedItems.length} items to lab default.`,
                        );
                        setBatchWInput("");
                        setBatchHInput("");
                      }}
                      className="text-[10px] text-acm underline hover:opacity-80"
                    >
                      Reset Default
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="flex flex-1 items-center justify-between gap-1 border border-line/40 bg-panel px-2 py-1">
                      <span className="text-[10px] font-bold text-ink/65">W</span>
                      <input
                        type="number"
                        aria-label="Batch width in pixels"
                        min={20}
                        max={1200}
                        step={4}
                        value={batchWInput}
                        onChange={(e) => setBatchWInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyBatchDims();
                          }
                        }}
                        placeholder={String(batchPlaceholderDims.w)}
                        className="w-12 bg-transparent text-right font-bold text-title outline-none"
                      />
                    </label>
                    <label className="flex flex-1 items-center justify-between gap-1 border border-line/40 bg-panel px-2 py-1">
                      <span className="text-[10px] font-bold text-ink/65">H</span>
                      <input
                        type="number"
                        aria-label="Batch height in pixels"
                        min={20}
                        max={1200}
                        step={4}
                        value={batchHInput}
                        onChange={(e) => setBatchHInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyBatchDims();
                          }
                        }}
                        placeholder={String(batchPlaceholderDims.h)}
                        className="w-12 bg-transparent text-right font-bold text-title outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!canApplyBatchSize}
                      onClick={applyBatchDims}
                      className="border border-line/50 bg-panel px-2 py-1 text-[11px] font-bold text-title disabled:opacity-40 hover:border-acm"
                    >
                      Apply
                    </button>
                  </div>
                  {selectedSeatCount > 0 && (
                    <div className="grid grid-cols-3 gap-1 text-[10px]">
                      {SEAT_SIZE_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            handleBatchUpdate(
                              { w: preset.w, h: preset.h, onlyKind: "seat" },
                              `Applied ${preset.label} (${preset.w}×${preset.h}) to ${selectedSeatCount} PC${selectedSeatCount === 1 ? "" : "s"}.`,
                            );
                            setBatchWInput("");
                            setBatchHInput("");
                          }}
                          title={`Set selected PC seats to ${preset.w} × ${preset.h} px`}
                          className="border border-line/40 bg-panel py-0.5 hover:border-acm"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Batch PC Chair Count & Buffer Status (only when PC seats are selected) */}
                {selectedSeatCount > 0 && (
                  <div className="space-y-2 border-t border-line/20 pt-2 font-mono text-xs">
                    {activeLab.occupancyMode !== "individual" && (
                      <div className="space-y-1">
                        <span className="block text-[10px] font-bold uppercase text-ink/70">
                          Chairs at PC ({selectedSeatCount} seat{selectedSeatCount === 1 ? "" : "s"})
                        </span>
                        <div className="grid grid-cols-4 gap-1 text-[11px]">
                          {([1, 2, 3, 4] as const).map((chairs) => (
                            <button
                              key={chairs}
                              type="button"
                              onClick={() =>
                                handleBatchUpdate(
                                  { seatCount: chairs },
                                  `Set ${selectedSeatCount} PC${selectedSeatCount === 1 ? "" : "s"} to ${chairs} chair${chairs === 1 ? "" : "s"}.`,
                                )
                              }
                              className="border border-line/40 bg-panel py-1 font-bold text-ink hover:border-acm hover:text-title"
                            >
                              {chairs}p
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          handleBatchUpdate(
                            { blocked: false },
                            `Marked ${selectedSeatCount} PC${selectedSeatCount === 1 ? "" : "s"} as active.`,
                          )
                        }
                        className="border border-line/40 bg-panel py-1 font-bold text-ink hover:border-acm"
                      >
                        ✓ Set Active
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleBatchUpdate(
                            { blocked: true },
                            `Marked ${selectedSeatCount} PC${selectedSeatCount === 1 ? "" : "s"} as buffer.`,
                          )
                        }
                        className="border border-signal/50 bg-signal/10 py-1 font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/20"
                      >
                        ⊘ Set Buffer
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 border-t border-line/20 pt-2 font-mono text-xs">
                  <button
                    type="button"
                    onClick={() => handleRotateSelected(90)}
                    className="btn btn-ghost py-1 text-xs"
                  >
                    ↻ ROTATE 90°
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const res = duplicateCanvasItems(
                        activeLab.seats,
                        selectedIds,
                        {
                          width: activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                          height: activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                        },
                        activeLab.gridSize ?? DEFAULT_CANVAS_GRID,
                        activeLab.seatPrefix,
                        makeUid(),
                      );
                      updateActiveLab((lab) => ({ ...lab, seats: res.seats }));
                      setSelectedIds(new Set(res.createdIds));
                    }}
                    className="btn btn-ghost py-1 text-xs"
                  >
                    ⧉ DUPLICATE
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRenumber(true)}
                    className="btn btn-ghost col-span-2 py-1 text-xs"
                  >
                    # AUTO-NUMBER SELECTED
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      updateActiveLab((lab) => ({
                        ...lab,
                        seats: lab.seats.filter((s) => !selectedIds.has(s.id)),
                      }));
                      setSelectedIds(new Set());
                    }}
                    className="btn col-span-2 border-signal bg-signal/15 py-1 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/25"
                  >
                    🗑 DELETE SELECTED ({selectedItems.length})
                  </button>
                </div>
              </div>
          )}

          {/* 2) Edit Layout — Single Item Inspector */}
          {isEditingLayout && singleSelected && activeLab && (
            <div className="space-y-3 border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="flex items-center justify-between">
                <h2 className="font-pixel text-[10px] uppercase text-title">
                  {singleSelected.kind === "seat"
                    ? singleSelected.blocked
                      ? "BUFFER PC"
                      : "PC SEAT"
                    : singleSelected.kind}
                </h2>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="font-mono text-xs text-ink/60 hover:text-ink"
                >
                  ✕
                </button>
              </div>

              <label className="block space-y-1 font-mono text-xs">
                <span className="text-[10px] font-bold uppercase text-ink/70">Label</span>
                <input
                  type="text"
                  maxLength={32}
                  value={singleSelected.label}
                  onChange={(e) => {
                    const label = e.target.value.slice(0, 32);
                    updateActiveLab(
                      (lab) => ({
                        ...lab,
                        seats: lab.seats.map((s) => (s.id === singleSelected.id ? { ...s, label } : s)),
                      }),
                      `item:${singleSelected.id}:label`,
                    );
                  }}
                  className="w-full border-2 border-line/50 bg-panel px-2 py-1 font-bold text-title"
                />
              </label>

              {singleSelected.kind === "seat" && (
                <div className="space-y-2 font-mono text-xs">
                  {activeLab.occupancyMode !== "individual" && !singleSelected.blocked && (
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-ink/75">Chairs at PC</span>
                      <input
                        type="number"
                        min={1}
                        max={MAX_SEAT_CHAIRS}
                        value={getSeatChairCount(singleSelected)}
                        onChange={(e) => {
                          const seatCount = Math.max(
                            1,
                            Math.min(MAX_SEAT_CHAIRS, Number(e.target.value) || 1),
                          );
                          updateActiveLab(
                            (lab) => ({
                              ...lab,
                              seats: lab.seats.map((s) =>
                                s.id === singleSelected.id ? { ...s, seatCount } : s,
                              ),
                            }),
                            `item:${singleSelected.id}:chairs`,
                          );
                        }}
                        className="w-16 border-2 border-line/50 bg-panel px-2 py-1 text-center"
                      />
                    </label>
                  )}

                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(singleSelected.blocked)}
                      onChange={(e) => {
                        const blocked = e.target.checked;
                        updateActiveLab((lab) => ({
                          ...lab,
                          seats: lab.seats.map((s) =>
                            s.id === singleSelected.id
                              ? { ...s, blocked: blocked ? true : undefined }
                              : s,
                          ),
                        }));
                      }}
                    />
                    <span>Mark as Buffer / Broken (skip auto-fill)</span>
                  </label>
                </div>
              )}

              {/* Resize Controls (exact W × H + quick presets) */}
              <div className="space-y-1.5 border-t border-line/20 pt-2 font-mono text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase text-ink/70">Size (px)</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSeats = batchUpdateCanvasItems(
                        activeLab.seats,
                        new Set([singleSelected.id]),
                        { resetToDefaults: { seat: activeSeatDefaults, desk: activeDeskDefaults } },
                        {
                          width: activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                          height: activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                        },
                      );
                      if (nextSeats !== activeLab.seats) {
                        updateActiveLab((lab) => ({ ...lab, seats: nextSeats }));
                      }
                    }}
                    className="text-[10px] text-acm underline hover:opacity-80"
                  >
                    Reset
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between gap-1 border border-line/40 bg-panel px-2 py-1">
                    <span className="text-[10px] font-bold text-ink/65">W</span>
                    <input
                      type="number"
                      step={20}
                      min={singleSelected.kind === "seat" ? 64 : 20}
                      max={1200}
                      value={
                        singleSelected.w ??
                        defaultCanvasItemSize(
                          singleSelected.kind,
                          singleSelected.orientation,
                          singleSelected.landmarkType,
                        ).w
                      }
                      onChange={(e) => {
                        const nextW = Number(e.target.value);
                        if (!Number.isFinite(nextW)) return;
                        const curH =
                          singleSelected.h ??
                          defaultCanvasItemSize(
                            singleSelected.kind,
                            singleSelected.orientation,
                            singleSelected.landmarkType,
                          ).h;
                        updateActiveLab(
                          (lab) => ({
                            ...lab,
                            seats: resizeCanvasItem(
                              lab.seats,
                              singleSelected.id,
                              nextW,
                              curH,
                              {
                                width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                                height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                              },
                            ),
                          }),
                          `item:${singleSelected.id}:w`,
                        );
                      }}
                      className="w-16 bg-transparent text-right font-bold text-title outline-none"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-1 border border-line/40 bg-panel px-2 py-1">
                    <span className="text-[10px] font-bold text-ink/65">H</span>
                    <input
                      type="number"
                      step={20}
                      min={singleSelected.kind === "seat" ? 48 : 20}
                      max={1200}
                      value={
                        singleSelected.h ??
                        defaultCanvasItemSize(
                          singleSelected.kind,
                          singleSelected.orientation,
                          singleSelected.landmarkType,
                        ).h
                      }
                      onChange={(e) => {
                        const nextH = Number(e.target.value);
                        if (!Number.isFinite(nextH)) return;
                        const curW =
                          singleSelected.w ??
                          defaultCanvasItemSize(
                            singleSelected.kind,
                            singleSelected.orientation,
                            singleSelected.landmarkType,
                          ).w;
                        updateActiveLab(
                          (lab) => ({
                            ...lab,
                            seats: resizeCanvasItem(
                              lab.seats,
                              singleSelected.id,
                              curW,
                              nextH,
                              {
                                width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                                height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                              },
                            ),
                          }),
                          `item:${singleSelected.id}:h`,
                        );
                      }}
                      className="w-16 bg-transparent text-right font-bold text-title outline-none"
                    />
                  </label>
                </div>
                {singleSelected.kind !== "seat" && (
                  <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveLab((lab) => ({
                          ...lab,
                          seats: resizeCanvasItem(
                            lab.seats,
                            singleSelected.id,
                            240,
                            24,
                            {
                              width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                              height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                            },
                          ),
                        }))
                      }
                      className="border border-line/40 bg-panel py-0.5 hover:border-line"
                    >
                      ↔ Wide
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveLab((lab) => ({
                          ...lab,
                          seats: resizeCanvasItem(
                            lab.seats,
                            singleSelected.id,
                            24,
                            240,
                            {
                              width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                              height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                            },
                          ),
                        }))
                      }
                      className="border border-line/40 bg-panel py-0.5 hover:border-line"
                    >
                      ↕ Tall
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveLab((lab) => ({
                          ...lab,
                          seats: resizeCanvasItem(
                            lab.seats,
                            singleSelected.id,
                            100,
                            100,
                            {
                              width: lab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                              height: lab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                            },
                          ),
                        }))
                      }
                      className="border border-line/40 bg-panel py-0.5 hover:border-line"
                    >
                      ▢ Square
                    </button>
                  </div>
                )}
              </div>

              {/* Free Rotation Controls (0..359° + quick presets) */}
              <div className="space-y-1.5 border-t border-line/20 pt-2 font-mono text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase text-ink/70">Rotation (°)</span>
                  <label className="flex items-center gap-1 border border-line/40 bg-panel px-2 py-0.5">
                    <input
                      type="number"
                      min={0}
                      max={359}
                      step={5}
                      value={normalizeRotation(singleSelected.rotation ?? 0)}
                      onChange={(e) => {
                        const deg = normalizeRotation(Number(e.target.value) || 0);
                        updateActiveLab((lab) => ({
                          ...lab,
                          seats: lab.seats.map((s) =>
                            s.id === singleSelected.id
                              ? { ...s, rotation: deg === 0 ? undefined : deg }
                              : s,
                          ),
                        }));
                      }}
                      className="w-12 bg-transparent text-right font-bold text-title outline-none"
                    />
                    <span className="text-[10px] text-ink/60">°</span>
                  </label>
                </div>
                <div className="grid grid-cols-4 gap-1 text-[10px]">
                  {([0, 90, 180, 270] as const).map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() =>
                        updateActiveLab((lab) => ({
                          ...lab,
                          seats: lab.seats.map((s) =>
                            s.id === singleSelected.id
                              ? { ...s, rotation: deg === 0 ? undefined : deg }
                              : s,
                          ),
                        }))
                      }
                      className={`border py-0.5 font-bold ${
                        normalizeRotation(singleSelected.rotation ?? 0) === deg
                          ? "border-acm bg-acm text-white"
                          : "border-line/40 bg-panel text-ink/80 hover:border-line"
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => handleRotateSelected(15)}
                  className="btn btn-ghost py-1 text-xs"
                  title="Rotate +15° (Q) · +90° (Shift+Q)"
                >
                  ↻ +15° (Q)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const res = duplicateCanvasItems(
                      activeLab.seats,
                      new Set([singleSelected.id]),
                      {
                        width: activeLab.canvasWidth ?? DEFAULT_CANVAS_WIDTH,
                        height: activeLab.canvasHeight ?? DEFAULT_CANVAS_HEIGHT,
                      },
                      activeLab.gridSize ?? DEFAULT_CANVAS_GRID,
                      activeLab.seatPrefix,
                      makeUid(),
                    );
                    updateActiveLab((lab) => ({ ...lab, seats: res.seats }));
                    setSelectedIds(new Set(res.createdIds));
                  }}
                  className="btn btn-ghost py-1 text-xs"
                >
                  ⧉ DUPLICATE
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateActiveLab((lab) => ({
                      ...lab,
                      seats: lab.seats.filter((s) => s.id !== singleSelected.id),
                    }));
                    setSelectedIds(new Set());
                  }}
                  className="btn col-span-2 border-signal bg-signal/15 py-1 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/25"
                >
                  🗑 DELETE ITEM
                </button>
              </div>
            </div>
          )}

          {/* 3) Edit — Assign Teams Sidebar */}
          {isAssigningTeams && activeLab && (
            <div className="space-y-3 border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-pixel text-[10px] text-title">
                  UNSEATED {occupantPlural.toUpperCase()} ({unseatedTeams.length})
                </h2>
              </div>

              <p className="font-mono text-[11px] text-ink/70">
                Drag onto a seat, or click a {occupantNoun.toLowerCase()} below then click any open seat.
              </p>

              {/* 1-click Auto-Fill */}
              <div className="flex flex-wrap items-center justify-between gap-2 border border-line/30 bg-panel p-2 font-mono text-xs">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={spacedAutoFill}
                    onChange={(e) => setSpacedAutoFill(e.target.checked)}
                  />
                  <span>Spaced</span>
                </label>
                <button
                  type="button"
                  disabled={pending || unseatedTeams.length === 0}
                  onClick={handleAutoFill}
                  className="btn btn-primary py-1 text-xs"
                >
                  ⚡ AUTO-FILL LAB
                </button>
              </div>

              <input
                type="search"
                value={teamSearch}
                onChange={(e) => setTeamSearch(e.target.value)}
                placeholder={`Filter unseated ${occupantPlural.toLowerCase()}…`}
                className="w-full border-2 border-line/40 bg-panel px-2 py-1 font-mono text-xs"
              />

              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {filteredUnseated.length === 0 ? (
                  <p className="py-4 text-center font-mono text-xs text-ink/55">
                    {unseatedTeams.length === 0
                      ? `All ${occupantPlural.toLowerCase()} are seated!`
                      : "No matches."}
                  </p>
                ) : (
                  filteredUnseated.map((t) => {
                    const picked = selectedTeamForTap === t.id;
                    return (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/x-icpc-team-id", t.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onClick={() => setSelectedTeamForTap(picked ? null : t.id)}
                        className={`cursor-grab border-2 px-2.5 py-1.5 font-mono text-xs transition-colors active:cursor-grabbing ${
                          picked
                            ? "border-acm bg-acm/15 font-bold text-title"
                            : "border-line/30 bg-panel hover:border-line"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-bold">{t.name}</span>
                          {activeLab.occupancyMode !== "individual" && (t.memberCount ?? 1) > 1 && (
                            <span className="shrink-0 text-[10px] text-ink/65">
                              {t.memberCount}p
                            </span>
                          )}
                        </div>
                        {t.memberNames && t.memberNames.length > 0 && (
                          <p className="truncate text-[10px] text-ink/65">
                            {t.memberNames.join(", ")}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {otherLabTeams.length > 0 && (
                <p className="border-t border-line/20 pt-2 font-mono text-[11px] text-ink/60">
                  {otherLabTeams.length} seated in other labs.
                </p>
              )}
            </div>
          )}

          {/* 4) Seat Details Inspector (Live Ops, Assign, or Participant View) */}
          {!isEditingLayout && singleSelected && singleSelected.kind === "seat" && activeLab && (
            <div className="space-y-3 border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="flex items-center justify-between">
                <h2 className="font-pixel text-xs text-title">
                  {activeLab.name} · {singleSelected.label}
                </h2>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="font-mono text-xs text-ink/60 hover:text-ink"
                >
                  ✕
                </button>
              </div>

              {singleSelected.blocked ? (
                <p className="font-mono text-xs text-ink/70">
                  This PC is marked as a buffer / unavailable seat.
                </p>
              ) : singleSelectedTeam ? (
                <div className="space-y-2.5 font-mono text-xs">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-ink/60">{occupantNoun}</p>
                    <p className="font-term text-base font-bold text-title">
                      {singleSelectedTeam.name}
                    </p>
                    {singleSelectedTeam.memberNames && singleSelectedTeam.memberNames.length > 0 && (
                      <p className="text-ink/75">{singleSelectedTeam.memberNames.join(" · ")}</p>
                    )}
                  </div>

                  {!isParticipantView && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className={`border px-1.5 py-0.5 font-bold ${
                          singleSelectedTeam.lastSeenAt &&
                          serverNowMs - Date.parse(singleSelectedTeam.lastSeenAt) < 90_000
                            ? "border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "border-line/30 bg-panel text-ink/65"
                        }`}
                      >
                        {singleSelectedTeam.lastSeenAt &&
                        serverNowMs - Date.parse(singleSelectedTeam.lastSeenAt) < 90_000
                          ? "● ONLINE"
                          : "○ IDLE"}
                      </span>
                      {(printCounts[singleSelectedTeam.id] ?? 0) > 0 && (
                        <span className="border border-amber-600/50 bg-amber-500/15 px-1.5 py-0.5 font-bold">
                          🖨 {printCounts[singleSelectedTeam.id]} print(s)
                        </span>
                      )}
                    </div>
                  )}

                  {/* Balloon Actions for Balloon Runners */}
                  {!isParticipantView &&
                    (canRunBalloons || canManageBalloons) &&
                    (balloonsByTeamId.get(singleSelectedTeam.id)?.length ?? 0) > 0 && (
                      <div className="space-y-1.5 border-t border-line/20 pt-2">
                        <p className="text-[10px] font-bold uppercase text-ink/65">Pending Balloons</p>
                        {(balloonsByTeamId.get(singleSelectedTeam.id) ?? []).map((b) => (
                          <div
                            key={b.id}
                            className="flex items-center justify-between gap-2 border border-line/30 bg-panel px-2 py-1.5"
                          >
                            <span className="flex items-center gap-1.5 font-bold">
                              <span
                                style={{ backgroundColor: b.balloonColor }}
                                className="inline-block h-3 w-3 rounded-full border border-ink/40"
                              />
                              {b.problemLetter} · {b.balloonLabel}
                            </span>
                            {b.status === "unclaimed" ? (
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                  startTransition(async () => {
                                    const res = await claimBalloonAction(contest.slug, b.id);
                                    if (!res.ok) setFlash({ kind: "err", text: res.error });
                                    await fetchLive();
                                  });
                                }}
                                className="btn btn-ghost px-2 py-0.5 text-[10px]"
                              >
                                CLAIM
                              </button>
                            ) : b.claimedBy === currentUserId || canManageBalloons ? (
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                  startTransition(async () => {
                                    const res = await deliverBalloonAction(contest.slug, b.id);
                                    if (!res.ok) setFlash({ kind: "err", text: res.error });
                                    await fetchLive();
                                  });
                                }}
                                className="btn btn-primary px-2 py-0.5 text-[10px]"
                              >
                                DELIVERED ✓
                              </button>
                            ) : (
                              <span className="text-[10px] text-ink/60">Claimed</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                  {canManage && !isParticipantView && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => assignTeamToSeat(singleSelectedTeam.id, null, null)}
                      className="btn w-full border-signal bg-signal/10 py-1 text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/20"
                    >
                      UNSEAT {occupantNoun.toUpperCase()}
                    </button>
                  )}
                </div>
              ) : (
                <p className="font-mono text-xs text-ink/65">
                  This seat is currently open.
                </p>
              )}
            </div>
          )}

          {/* 5) Compact Quick-Help / Legend Card when nothing else is shown */}
          {!isFullscreen && selectedItems.length === 0 && !isAssigningTeams && (
            <div className="space-y-2 border-2 border-line/40 bg-panel/60 p-3.5 font-mono text-xs text-ink/80">
              <h2 className="font-pixel text-[10px] text-title">
                {isEditingLayout ? "CANVAS TIPS" : "MAP LEGEND"}
              </h2>
              {isEditingLayout ? (
                <ul className="space-y-1.5 text-[11px] leading-relaxed">
                  <li>• Pick <strong>Seat (S)</strong> or <strong>Row (R)</strong>, then click anywhere on the canvas.</li>
                  <li>• Click or drag with <strong>Wall (W)</strong>, <strong>Desk (D)</strong>, <strong>Board (O)</strong>, <strong>Door (I)</strong>, or <strong>Zone (Z)</strong>.</li>
                  <li>• Select any item to drag its <strong>4 corners</strong> to resize or the top <strong>↻ handle</strong> to rotate freely.</li>
                  <li>• Box-select 2+ items to align/distribute, and use <strong>↶ UNDO</strong> or <strong>Ctrl+Z</strong> anytime.</li>
                </ul>
              ) : (
                <ul className="space-y-1.5 text-[11px]">
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-xs border-2 border-acm bg-acm/15" />
                    <span>Seated PC</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-xs border border-line/60 bg-surface" />
                    <span>Open PC</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-xs border-2 border-dashed border-signal/60 bg-signal/10" />
                    <span>Buffer / Blocked PC</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-xs border-2 border-dashed border-acm/70 bg-acm/10" />
                    <span>Zone / Proctor Area</span>
                  </li>
                </ul>
              )}
            </div>
          )}
        </aside>
      </div>
      </div>
    </div>
  );
}
