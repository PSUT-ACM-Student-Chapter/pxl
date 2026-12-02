"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RoomGate, RoomPanelModal, ShareModal, type CreateRoomOptions } from "@/components/CollabModals";
import type { Jump } from "@/components/Editor";
import { FileMenu, PrefsMenu, ThemeMenu } from "@/components/FileMenu";
import { AUTO_TIMER_KEY, IdeTimer } from "@/components/IdeTimer";
import { OutputDiff } from "@/components/OutputDiff";
import { Pxl } from "@/components/Pxl";
import { CollabClient, type CollabState } from "@/lib/collab-client";
import {
  addFileToDoc,
  canEdit,
  getFileYText,
  getOrCreateRoomToken,
  getSavedDisplayName,
  isStaff,
  readDocFiles,
  removeFileFromDoc,
  roomTokenKey,
  saveDisplayName,
  setFileRunningInDoc,
  setFileRunResultInDoc,
  updateFileInDoc,
  type ArenaProfile,
  type CollabFile,
  type PeerPresence,
  type RoomInfo,
} from "@/lib/collab-doc";
import { downloadName, LANGUAGES, LIMITS, type Language, type RunResult, TEMPLATES, isLanguage, parseFileName, sameOutput } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { runPythonInBrowser } from "@/lib/pyodide-runner";
import { decodeShare, encodeShare } from "@/lib/share";

const Editor = dynamic(() => import("@/components/Editor").then((m) => m.Editor), { ssr: false });
const MAX_UPLOAD_BYTES = 512_000;

// PXL IDE, the standalone online compiler: files live in this browser
// (localStorage), code runs on PXL Arena's sandboxed runner (no login, no
// run limits), and share links carry the code in the URL's #hash.

const RUN_URL = process.env.NEXT_PUBLIC_RUN_URL ?? "https://arena.psutacm.com/api/ide/public-run";
const ARENA_ME_URL = (() => {
  try {
    return `${new URL(RUN_URL).origin}/api/ide/me`;
  } catch {
    return "https://arena.psutacm.com/api/ide/me";
  }
})();
const STORE = "pxl-ide:files";
const TRASH = "pxl-ide:trash";
const ACTIVE = "pxl-ide:active";
const CUSTOM_TEMPLATES = "pxl-ide:templates";
const MAX_FILES = 30;
const MAX_TRASH = 20;
const TRASH_TTL_DAYS = 30;
const TRASH_TTL_MS = TRASH_TTL_DAYS * 86_400_000;
const PANEL = "pxl-ide:panel";
const EXPLORER_WIDTH = "pxl-ide:explorer-width";
const EXPLORER_OPEN = "pxl-ide:explorer-open";
const PRESENT_SIZE = "pxl-ide:present-size";
const DEFAULT_PRESENT_SIZE = 24;
/** The input/output panel stays between 280px and 60% of the window. */
const clampPanel = (w: number) => Math.round(Math.min(Math.max(w, 280), (typeof window === "undefined" ? 1600 : window.innerWidth) * 0.6));
const clampExplorer = (w: number) => Math.round(Math.min(Math.max(w, 170), 380));
const clampFont = (n: number) => Math.min(Math.max(Math.round(n), 16), 36);

type File = { id: string; name: string; language: Language; code: string; input: string; expected: string };
type TrashedFile = File & { deletedAt: number };

const newId = () => Math.random().toString(36).slice(2, 10);
const blank = (language: Language = "cpp", name = "main", starter?: string): File => ({
  id: newId(),
  name,
  language,
  code: starter ?? TEMPLATES[language],
  input: "",
  expected: "",
});
const LOADING_FILE: File = { id: "__loading__", name: "main", language: "cpp", code: "", input: "", expected: "" };

/** Saved files, or null when there are none (or storage is blocked). */
function load(): { files: File[]; active: string } | null {
  try {
    const files = (JSON.parse(localStorage.getItem(STORE) ?? "null") as File[] | null)?.filter((f) => f && typeof f.id === "string" && isLanguage(f.language));
    if (!files?.length) return null;
    const active = localStorage.getItem(ACTIVE);
    return { files: files.map((f) => ({ ...f, input: f.input ?? "", expected: f.expected ?? "" })), active: files.some((f) => f.id === active) ? active! : files[0].id };
  } catch {
    return null;
  }
}

function loadTrash(now = Date.now()): TrashedFile[] {
  try {
    const list = JSON.parse(localStorage.getItem(TRASH) ?? "[]") as TrashedFile[] | null;
    if (!Array.isArray(list)) return [];
    return list
      .filter((f) => f && typeof f.id === "string" && isLanguage(f.language) && typeof f.deletedAt === "number" && now - f.deletedAt < TRASH_TTL_MS)
      .slice(0, MAX_TRASH);
  } catch {
    return [];
  }
}

function loadCustomTemplates(): Partial<Record<Language, string>> {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_TEMPLATES) ?? "{}") as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") return {};
    const out: Partial<Record<Language, string>> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (isLanguage(k) && typeof v === "string" && v.trim()) out[k] = v.slice(0, LIMITS.codeChars);
    }
    return out;
  } catch {
    return {};
  }
}

const VERDICT: Record<string, { label: string; tone: string }> = {
  ok: { label: "RAN OK", tone: "bg-phosphor" },
  accepted: { label: "MATCHES EXPECTED", tone: "bg-phosphor" },
  "wrong-answer": { label: "DIFFERENT FROM EXPECTED", tone: "bg-signal text-white" },
  "runtime-error": { label: "RUNTIME ERROR", tone: "bg-signal text-white" },
  "time-limit": { label: `TIME LIMIT (5 s)`, tone: "bg-amber" },
  "compile-error": { label: "COMPILE ERROR", tone: "bg-signal text-white" },
};

export function Compiler({ roomId }: { roomId?: string }) {
  const router = useRouter();
  const isRoom = Boolean(roomId);
  const [files, setFiles] = useState<File[]>(() => [blank()]);
  const [trash, setTrash] = useState<TrashedFile[]>([]);
  const [customTemplates, setCustomTemplates] = useState<Partial<Record<Language, string>>>({});
  const [activeId, setActiveId] = useState<string>(files[0].id);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ language: Language; data: RunResult } | null>(null);
  const [jump, setJump] = useState<Jump | null>(null);
  const [note, setNote] = useState<{ text: string; undoId?: string } | null>(null);
  const [pendingReset, setPendingReset] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<File | null>(null);
  const [autoTimer, setAutoTimer] = useState(false);
  const [timerStart, setTimerStart] = useState(0);
  const [timerPrompt, setTimerPrompt] = useState<string | null>(null);
  const [showExpected, setShowExpected] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [dragging, setDragging] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  // Presentation mode for live-coding on a projector: hides chrome, enlarges code, collapses I/O until needed.
  const [presenting, setPresenting] = useState(false);
  const [presentSize, setPresentSize] = useState(DEFAULT_PRESENT_SIZE);
  const [showIo, setShowIo] = useState(true);
  const [showExplorer, setShowExplorer] = useState(true);
  const [explorerWidth, setExplorerWidth] = useState(224);
  // The input/output panel's width in px (desktop), dragged with the separator and remembered.
  const [panel, setPanel] = useState(420);

  // Collaborative workspace state (only active when roomId is set)
  const collabRef = useRef<CollabClient | null>(null);
  const [collabClient, setCollabClient] = useState<CollabClient | null>(null);
  const [collabState, setCollabState] = useState<CollabState | null>(null);
  const [collabFiles, setCollabFiles] = useState<CollabFile[]>([]);
  const [previewRoom, setPreviewRoom] = useState<RoomInfo | null>(null);
  const [needsNamePrompt, setNeedsNamePrompt] = useState(false);
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createRoomError, setCreateRoomError] = useState<string | null>(null);
  const [showRoomPanel, setShowRoomPanel] = useState(false);
  const [savedName, setSavedName] = useState("");
  const [arenaName, setArenaName] = useState<string | null>(null);
  const [arenaProfile, setArenaProfile] = useState<ArenaProfile | null>(null);
  const arenaProfileRef = useRef<ArenaProfile | null>(null);

  const activeFiles: (File | CollabFile)[] = isRoom ? (collabFiles.length ? collabFiles : [LOADING_FILE]) : files;
  const file = activeFiles.find((f) => f.id === activeId) ?? activeFiles[0];
  const isViewer = isRoom && collabState?.phase === "connected" && !canEdit(collabState.role);
  const collabFile = isRoom ? (collabFiles.find((f) => f.id === file.id) ?? null) : null;

  // Load UI preferences (and solo files when not in a live room) after mount.
  useEffect(() => {
    const t = setTimeout(async () => {
      const savedTemplates = loadCustomTemplates();
      setCustomTemplates(savedTemplates);
      setSavedName(getSavedDisplayName());
      // Silently check if the visitor is signed into PXL Arena to pre-fill their name & profile.
      fetch(ARENA_ME_URL, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { name?: unknown; handle?: unknown; kind?: unknown; profileUrl?: unknown } | null) => {
          if (typeof d?.name === "string" && d.name.trim()) setArenaName(d.name.trim().slice(0, 32));
          const handle = typeof d?.handle === "string" && d.handle.trim() ? d.handle.trim().slice(0, 32) : null;
          const kind = typeof d?.kind === "string" && d.kind.trim() ? d.kind.trim().slice(0, 24) : null;
          const profileUrl = typeof d?.profileUrl === "string" && d.profileUrl.trim() ? d.profileUrl.trim() : null;
          if (handle || kind) {
            const prof: ArenaProfile = { handle, kind, profileUrl };
            arenaProfileRef.current = prof;
            setArenaProfile(prof);
            collabRef.current?.updateArena(prof);
          }
        })
        .catch(() => {});
      if (!roomId) {
        const saved = load();
        let list = saved?.files ?? [blank("cpp", "main", savedTemplates.cpp)];
        let active = saved?.active ?? list[0].id;
        const shared = await decodeShare(window.location.hash);
        if (shared) {
          const f: File = { id: newId(), name: shared.name, language: shared.language, code: shared.code, input: shared.input, expected: "" };
          list = [...list, f].slice(-MAX_FILES);
          active = f.id;
          history.replaceState(null, "", window.location.pathname);
          setNote({ text: `Opened the shared file "${shared.name}". It's saved in this browser now.` });
        }
        setFiles(list);
        setTrash(loadTrash());
        setActiveId(active);
      }
      try {
        const w = Number(localStorage.getItem(PANEL));
        if (w) setPanel(clampPanel(w));
        const ew = Number(localStorage.getItem(EXPLORER_WIDTH));
        if (ew) setExplorerWidth(clampExplorer(ew));
        const eo = localStorage.getItem(EXPLORER_OPEN);
        if (eo === "0") setShowExplorer(false);
        const fs = Number(localStorage.getItem(PRESENT_SIZE));
        if (fs) setPresentSize(clampFont(fs));
        if (localStorage.getItem(AUTO_TIMER_KEY) === "1") setAutoTimer(true);
      } catch {}
      setReady(true);
    }, 0);
    return () => clearTimeout(t);
  }, [roomId]);

  // Connect to live collaborative room when roomId is present.
  // Returning members (who already have a token for this room) connect immediately without flashing a gate;
  // first-time visitors get a clean display-name (and optional passcode) prompt first.
  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;
    let existingToken: string | null = null;
    try {
      existingToken = localStorage.getItem(roomTokenKey(roomId));
    } catch {}
    const token = getOrCreateRoomToken(roomId);
    const initialName = getSavedDisplayName() || "Guest";
    const client = new CollabClient(roomId, token, initialName, "", arenaProfileRef.current);
    collabRef.current = client;

    const syncFiles = () => {
      const list = readDocFiles(client.doc);
      setCollabFiles(list);
      if (list.length > 0) {
        setActiveId((prev) => (list.some((f) => f.id === prev) ? prev : list[0].id));
      }
    };

    const yOrder = client.doc.getArray("fileOrder");
    const yFiles = client.doc.getMap("files");
    // Observe only structural/metadata changes (not every Y.Text keystroke) to avoid full-tree re-renders while typing.
    const onOrderChange = () => syncFiles();
    const onFilesChange = (events: { target: unknown }[]) => {
      if (events.some((ev) => ev.target === yFiles || (ev.target && typeof (ev.target as { get?: unknown }).get === "function"))) {
        syncFiles();
      }
    };

    const unsub = client.subscribe((st) => {
      setCollabState(st);
      if (st.phase === "connected" && st.errorMessage) {
        setNote({ text: st.errorMessage });
      }
    });
    yOrder.observe(onOrderChange);
    yFiles.observeDeep(onFilesChange);
    const t = setTimeout(async () => {
      if (cancelled) return;
      setCollabClient(client);
      setCollabState(client.getState());
      if (existingToken && existingToken.length >= 16) {
        setNeedsNamePrompt(false);
        client.connect();
        return;
      }
      // New visitor to this room: fetch public room info and ask for their name.
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`);
        if (cancelled) return;
        if (res.status === 404) {
          setCollabState({ ...client.getState(), phase: "not_found", errorMessage: "Workspace not found." });
          return;
        }
        if (res.ok) {
          const info = (await res.json()) as RoomInfo;
          setPreviewRoom(info);
        }
      } catch {}
      if (!cancelled) setNeedsNamePrompt(true);
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
      unsub();
      yOrder.unobserve(onOrderChange);
      yFiles.unobserveDeep(onFilesChange);
      client.destroy();
      collabRef.current = null;
      setCollabClient(null);
      setCollabFiles([]);
      setPreviewRoom(null);
    };
  }, [roomId]);

  // Tell teammates which tab we're currently viewing.
  useEffect(() => {
    if (!roomId || collabState?.phase !== "connected") return;
    collabRef.current?.setActiveFile(file.id);
  }, [roomId, collabState?.phase, file.id]);

  // Save after changes (solo mode saves files/trash; room mode only saves layout prefs).
  useEffect(() => {
    if (!ready) return;
    const save = () => {
      try {
        if (!roomId) {
          localStorage.setItem(STORE, JSON.stringify(files));
          localStorage.setItem(TRASH, JSON.stringify(trash));
          localStorage.setItem(ACTIVE, activeId);
        }
        localStorage.setItem(CUSTOM_TEMPLATES, JSON.stringify(customTemplates));
        localStorage.setItem(PANEL, String(Math.round(panel)));
        localStorage.setItem(EXPLORER_WIDTH, String(Math.round(explorerWidth)));
        localStorage.setItem(EXPLORER_OPEN, showExplorer ? "1" : "0");
        localStorage.setItem(AUTO_TIMER_KEY, autoTimer ? "1" : "0");
      } catch {}
    };
    // Phones often background a tab without a pagehide, so going hidden saves too.
    const hidden = () => document.visibilityState === "hidden" && save();
    const t = setTimeout(save, 300);
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [roomId, files, trash, customTemplates, activeId, panel, explorerWidth, showExplorer, autoTimer, ready]);

  // Auto-dismiss status toasts so the user never has to click "ok".
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.undoId ? 7000 : 4500);
    return () => clearTimeout(t);
  }, [note]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const w = window.innerWidth - ev.clientX;
      if (w < 160) {
        setShowIo(false);
        up();
        return;
      }
      setPanel(clampPanel(w));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const startExplorerResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      if (ev.clientX < 110) {
        setShowExplorer(false);
        up();
        return;
      }
      setExplorerWidth(clampExplorer(ev.clientX));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const starterFor = useCallback((lang: Language) => customTemplates[lang] ?? TEMPLATES[lang], [customTemplates]);

  const update = useCallback(
    (patch: Partial<File>) => {
      if (isRoom) {
        if (isViewer || !collabRef.current) return;
        updateFileInDoc(collabRef.current.doc, file.id, patch);
        return;
      }
      setFiles((fs) => fs.map((f) => (f.id === activeId ? { ...f, ...patch } : f)));
    },
    [isRoom, isViewer, file.id, activeId],
  );

  const switchTo = (id: string) => {
    setActiveId(id);
    if (!isRoom) setResult(null);
    setPendingReset(false);
    setTimerPrompt(null);
    setRenaming(false);
  };

  const [renameDraft, setRenameDraft] = useState("");
  const startRename = (name: string) => {
    if (isViewer) return;
    setRenameDraft(name);
    setRenaming(true);
  };
  const commitRename = () => {
    setRenaming(false);
    if (isViewer) return;
    const parsed = parseFileName(renameDraft);
    if (!parsed.ok) {
      setNote({ text: `Unsupported extension ".${parsed.ext}". Use .cpp, .java, or .py (or no extension).` });
      return;
    }
    const nextName = parsed.base.slice(0, 40) || "untitled";
    if (parsed.language && parsed.language !== file.language) {
      const untouched = !file.code.trim() || file.code === starterFor(file.language) || Object.values(TEMPLATES).includes(file.code);
      update({ name: nextName, language: parsed.language, ...(untouched ? { code: starterFor(parsed.language) } : {}) });
      if (!isRoom) setResult(null);
      setNote({ text: `Switched "${nextName}" to ${LANGUAGES[parsed.language].label}.` });
    } else {
      update({ name: nextName });
    }
  };

  const addFile = () => {
    if (isViewer) return;
    if (activeFiles.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: delete one first.` });
    const f = blank(file.language, `file${activeFiles.length + 1}`, starterFor(file.language));
    if (isRoom && collabRef.current) {
      addFileToDoc(collabRef.current.doc, f);
    } else {
      setFiles([...files, f]);
    }
    switchTo(f.id);
    if (!presenting) {
      setShowExplorer(true);
      startRename(f.name);
    }
    if (!isRoom) {
      if (autoTimer) {
        setTimerStart((n) => n + 1);
        setNote({ text: `Started "${f.name}" from your template — timer is running.` });
      } else {
        setTimerPrompt(f.name);
      }
    }
  };

  const saveDefaultTemplate = () => {
    setCustomTemplates((m) => ({ ...m, [file.language]: file.code }));
    setNote({ text: `Saved as your default ${LANGUAGES[file.language].label} starter template.` });
  };

  const resetDefaultTemplate = () => {
    setCustomTemplates((m) => {
      const next = { ...m };
      delete next[file.language];
      return next;
    });
    setNote({ text: `Reset your default ${LANGUAGES[file.language].label} starter template.` });
  };

  const importLocalFile = async (picked: globalThis.File) => {
    if (isViewer) return;
    if (activeFiles.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: delete one first.` });
    if (picked.size > MAX_UPLOAD_BYTES) return setNote({ text: `File is too large (max ${Math.round(MAX_UPLOAD_BYTES / 1024)} KB).` });
    const parsed = parseFileName(picked.name, { requireFile: true });
    if (!parsed.ok) {
      setNote({ text: `Unsupported file type ".${parsed.ext}". Only C++ (.cpp), Java (.java), and Python (.py) files are supported.` });
      return;
    }
    const raw = await picked.text();
    const code = raw.slice(0, LIMITS.codeChars);
    const language = parsed.language ?? file.language;
    const base = parsed.base.slice(0, 40) || "uploaded";
    const f: File = { id: newId(), name: base, language, code, input: "", expected: "" };
    if (isRoom && collabRef.current) {
      addFileToDoc(collabRef.current.doc, f);
    } else {
      setFiles((fs) => [...fs, f]);
    }
    switchTo(f.id);
    setNote({ text: `Uploaded "${picked.name}" (${LANGUAGES[language].label}).` });
  };

  const removeFile = (target: File) => {
    if (isViewer) return;
    if (isRoom && collabRef.current) {
      const doc = collabRef.current.doc;
      const rest = activeFiles.filter((f) => f.id !== target.id);
      if (rest.length === 0) {
        const replacement = blank(target.language, "main", starterFor(target.language));
        addFileToDoc(doc, replacement);
        switchTo(replacement.id);
      } else if (target.id === file.id) {
        switchTo(rest[Math.max(0, activeFiles.findIndex((f) => f.id === target.id) - 1)]?.id ?? rest[0].id);
      }
      removeFileFromDoc(doc, target.id);
      setPendingDelete(null);
      setNote({ text: `Removed "${target.name || "untitled"}" from workspace.` });
      return;
    }
    const trashed: TrashedFile = { ...target, deletedAt: Date.now() };
    setTrash((t) => [trashed, ...t.filter((x) => x.id !== trashed.id)].slice(0, MAX_TRASH));
    const rest = files.filter((f) => f.id !== target.id);
    const next = rest.length ? rest : [blank(target.language, "main", starterFor(target.language))];
    setFiles(next);
    if (target.id === activeId) {
      switchTo(next[Math.max(0, files.findIndex((f) => f.id === target.id) - 1)]?.id ?? next[0].id);
    }
    setPendingDelete(null);
    setNote({ text: `Moved "${target.name || "untitled"}" to Trash (kept for ${TRASH_TTL_DAYS} days).`, undoId: trashed.id });
  };

  const restoreFromTrash = (id: string) => {
    const item = trash.find((t) => t.id === id);
    if (!item) return;
    if (files.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: delete one first.` });
    const { deletedAt: _, ...restoredBase } = item;
    void _;
    const restored: File = files.some((f) => f.id === restoredBase.id) ? { ...restoredBase, id: newId() } : restoredBase;
    setTrash((t) => t.filter((x) => x.id !== id));
    setFiles((fs) => [...fs, restored]);
    switchTo(restored.id);
    setNote({ text: `Restored "${restored.name || "untitled"}".` });
  };

  const purgeFromTrash = (id: string) => setTrash((t) => t.filter((x) => x.id !== id));
  const emptyTrash = () => setTrash([]);

  // A new language swaps in its starter code, unless you've written something.
  const changeLanguage = (language: Language) => {
    if (isViewer) return;
    const untouched = !file.code.trim() || file.code === starterFor(file.language) || Object.values(TEMPLATES).includes(file.code);
    update({ language, ...(untouched ? { code: starterFor(language) } : {}) });
    if (!isRoom) setResult(null);
  };

  const togglePresent = useCallback(() => {
    const next = !presenting;
    setPresenting(next);
    setShowIo(!next);
    if (next) {
      setRenaming(false);
      setPendingReset(false);
    }
  }, [presenting]);

  const stepFont = (delta: number) =>
    setPresentSize((s) => {
      const next = clampFont(s + delta);
      try {
        localStorage.setItem(PRESENT_SIZE, String(next));
      } catch {}
      return next;
    });

  const lastRunRef = useRef<{ key: string; data: RunResult } | null>(null);
  const runBusy = running || Boolean(isRoom && collabFile?.runningBy);

  const run = useCallback(async () => {
    if (runBusy || isViewer) return;
    setShowIo(true);
    const liveCode = isRoom && collabRef.current ? (getFileYText(collabRef.current.doc, file.id)?.toString() ?? file.code) : file.code;
    const runnerName = collabState?.myName || savedName || "Someone";
    const expected = showExpected && file.expected.trim() ? file.expected : undefined;
    const cacheKey = `${file.language}\0${liveCode}\0${file.input}`;
    const cachedRun = lastRunRef.current;

    const publish = (data: RunResult) => {
      if (isRoom && collabRef.current) {
        setFileRunResultInDoc(collabRef.current.doc, file.id, { by: runnerName, at: Date.now(), language: file.language, data });
      } else {
        setResult({ language: file.language, data });
      }
    };

    if (cachedRun && cachedRun.key === cacheKey && cachedRun.data.ok && cachedRun.data.runs[0]) {
      const r0 = cachedRun.data.runs[0];
      const baseVerdict = r0.verdict === "accepted" || r0.verdict === "wrong-answer" ? "ok" : r0.verdict;
      const verdict = baseVerdict === "ok" && expected !== undefined ? (sameOutput(r0.stdout, expected) ? "accepted" : "wrong-answer") : baseVerdict;
      publish({ ...cachedRun.data, runs: [{ ...r0, verdict, expected }] });
      return;
    }

    setRunning(true);
    setNote(null);
    if (isRoom && collabRef.current) {
      setFileRunningInDoc(collabRef.current.doc, file.id, runnerName);
    }
    try {
      if (file.language === "python") {
        const local = await runPythonInBrowser(liveCode, file.input, expected);
        if (local) {
          lastRunRef.current = { key: cacheKey, data: local };
          publish(local);
          return;
        }
      }
      const res = await fetch(RUN_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ language: file.language, code: liveCode, inputs: [{ input: file.input, ...(expected !== undefined ? { expected } : {}) }] }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: `The runner answered ${res.status}.` }))) as RunResult;
      if (data.ok) lastRunRef.current = { key: cacheKey, data };
      publish(data);
    } catch {
      publish({ ok: false, error: "Couldn't reach the runner. Check your connection and try again." });
    } finally {
      setRunning(false);
    }
  }, [runBusy, isViewer, isRoom, collabState?.myName, savedName, file, showExpected]);

  const copyRoomLink = useCallback(async () => {
    if (!roomId) return;
    const url = `${window.location.origin}/r/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote({ text: "Live workspace link copied to clipboard." });
    } catch {
      setNote({ text: `Copy this link: ${url}` });
    }
  }, [roomId]);

  const createLiveRoom = async (opts: CreateRoomOptions) => {
    setCreatingRoom(true);
    setCreateRoomError(null);
    try {
      saveDisplayName(opts.ownerName);
      setSavedName(opts.ownerName);
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: opts.title,
          ownerName: opts.ownerName,
          ownerArena: arenaProfile ?? undefined,
          joinMode: opts.joinMode,
          defaultRole: opts.defaultRole,
          password: opts.password || undefined,
          files: opts.seedCurrentTabs ? files : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; ownerToken?: string; error?: string };
      if (!res.ok || !data.id || !data.ownerToken) {
        setCreateRoomError(data.error || "Could not create live workspace.");
        setCreatingRoom(false);
        return;
      }
      try {
        localStorage.setItem(roomTokenKey(data.id), data.ownerToken);
      } catch {}
      const url = `${window.location.origin}/r/${data.id}`;
      try {
        await navigator.clipboard.writeText(url);
      } catch {}
      router.push(`/r/${data.id}`);
    } catch {
      setCreateRoomError("Could not reach the server. Try again.");
      setCreatingRoom(false);
    }
  };

  const saveLocalCopy = () => {
    const liveFiles = collabRef.current ? readDocFiles(collabRef.current.doc) : collabFiles;
    if (!liveFiles.length) return;
    try {
      const existing = load()?.files ?? [];
      const copies: File[] = liveFiles.map((f) => ({
        id: newId(),
        name: f.name,
        language: f.language,
        code: f.code,
        input: f.input,
        expected: f.expected,
      }));
      const merged = [...existing, ...copies].slice(-MAX_FILES);
      localStorage.setItem(STORE, JSON.stringify(merged));
      localStorage.setItem(ACTIVE, copies[0].id);
      setNote({ text: `Saved ${copies.length} file${copies.length === 1 ? "" : "s"} to your local IDE.` });
    } catch {
      setNote({ text: "Could not save to browser storage." });
    }
  };

  const leaveRoom = () => {
    router.push("/");
  };

  const share = async () => {
    if (isRoom) {
      await copyRoomLink();
      return;
    }
    const url = `${window.location.origin}/#${await encodeShare({ name: file.name, language: file.language, code: file.code, input: file.input })}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote({ text: "Share link copied to clipboard." });
    } catch {
      setNote({ text: `Copy this link: ${url}` });
    }
  };

  const openShareShortcut = () => {
    if (isRoom) {
      void copyRoomLink();
      return;
    }
    setCreateRoomError(null);
    setShowCreateRoom(true);
  };

  const download = () => {
    const liveCode = isRoom && collabRef.current ? (getFileYText(collabRef.current.doc, file.id)?.toString() ?? file.code) : file.code;
    const url = URL.createObjectURL(new Blob([liveCode], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName(file.name, file.language, liveCode);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Browser-safe Alt+* shortcuts (use e.code so macOS Option+letter works too) + Escape for modals.
  const shortcuts = useRef({ addFile, openShareShortcut, download, togglePresent });
  useEffect(() => {
    shortcuts.current = { addFile, openShareShortcut, download, togglePresent };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowTrash(false);
        setPendingReset(false);
        setPendingDelete(null);
        setShowCreateRoom(false);
        setShowRoomPanel(false);
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === "KeyP") {
        e.preventDefault();
        shortcuts.current.togglePresent();
      } else if (e.code === "KeyB") {
        e.preventDefault();
        setShowExplorer((v) => !v);
      } else if (e.code === "KeyJ") {
        e.preventDefault();
        setShowIo((v) => !v);
      } else if (e.code === "KeyN") {
        e.preventDefault();
        shortcuts.current.addFile();
      } else if (e.code === "KeyS") {
        e.preventDefault();
        shortcuts.current.openShareShortcut();
      } else if (e.code === "KeyD") {
        e.preventDefault();
        shortcuts.current.download();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const activeResult = isRoom ? (collabFile?.lastRun ?? null) : result;
  const activeYText = isRoom && collabClient && collabState?.phase === "connected" ? getFileYText(collabClient.doc, file.id) : null;
  const peersByFile = useMemo(() => {
    const map = new Map<string, PeerPresence[]>();
    for (const p of collabState?.peers ?? []) {
      if (!p.activeFileId) continue;
      const list = map.get(p.activeFileId) ?? [];
      list.push(p);
      map.set(p.activeFileId, list);
    }
    return map;
  }, [collabState?.peers]);

  const diagnostics = useMemo(() => (activeResult ? parseDiagnostics(activeResult.language, activeResult.data) : []), [activeResult]);
  const goTo = (d: Diagnostic) => setJump((j) => ({ line: d.line, col: d.col, n: (j?.n ?? 0) + 1 }));
  const out = activeResult?.data.ok ? activeResult.data.runs[0] : null;

  const output = !activeResult ? (
    <p className="px-1 py-4 text-center text-sm text-ink/60">
      {isViewer ? "Output from live runs will show up here." : "Press ▶ Run (Ctrl/⌘+Enter) and the output shows up here."}
    </p>
  ) : !activeResult.data.ok ? (
    activeResult.data.compile ? (
      <>
        <Badge verdict="compile-error" />
        <Problems list={diagnostics} onPick={goTo} />
        <pre className="out">{activeResult.data.compile}</pre>
      </>
    ) : (
      <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">{activeResult.data.error}</p>
    )
  ) : out?.verdict === "compile-error" ? (
    // The runner reports a failed compile as a run with that verdict and the compiler's messages.
    <>
      <Badge verdict="compile-error" />
      <Problems list={diagnostics} onPick={goTo} />
      <pre className="out">{activeResult.data.compile || out.stderr}</pre>
    </>
  ) : (
    out && (
      <>
        <p className="flex flex-wrap items-center gap-2">
          <Badge verdict={out.verdict} />
          <span className="font-term text-lg">{out.ms} ms</span>
          {out.exitCode !== 0 && out.verdict !== "time-limit" && <span className="font-term text-lg text-ink/70">exit code {out.exitCode}</span>}
        </p>
        {out.verdict === "wrong-answer" && out.expected !== undefined && <OutputDiff expected={out.expected} got={out.stdout} />}
        {activeResult.data.compile && <pre className="out !border-amber">{activeResult.data.compile}</pre>}
        <pre className="out min-h-16">{out.stdout || "(nothing printed)"}</pre>
        {out.truncated && <p className="text-xs text-ink/70">Output cut after 64,000 characters.</p>}
        {out.stderr && (
          <>
            <Problems list={diagnostics} onPick={goTo} />
            <pre className="out !border-signal">{out.stderr}</pre>
          </>
        )}
      </>
    )
  );

  const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");

  const ioVisible = showIo;
  const onlineCount = collabState ? collabState.members.filter((m) => m.online).length : 0;
  const pendingCount = collabState && isStaff(collabState.role) ? collabState.pending.length : 0;

  // In room mode, only show the full-screen gate when user interaction or a terminal state is needed.
  // During the brief initial WebSocket handshake for owners/returning members, render the IDE shell directly so there is zero flicker.
  const gatePhase = collabState?.phase;
  const showGate =
    isRoom &&
    (needsNamePrompt ||
      gatePhase === "auth_required" ||
      gatePhase === "pending" ||
      gatePhase === "denied" ||
      gatePhase === "kicked" ||
      gatePhase === "closed" ||
      gatePhase === "not_found" ||
      gatePhase === "error");

  if (showGate) {
    const gateState: CollabState = collabState ?? {
      phase: "connecting",
      role: null,
      myTokenHash: null,
      myColor: "#2563eb",
      myName: arenaName || savedName || "Guest",
      room: null,
      members: [],
      pending: [],
      peers: [],
      wrongPassword: false,
      errorMessage: null,
    };
    return (
      <RoomGate
        state={gateState}
        previewRoom={previewRoom}
        needsNamePrompt={needsNamePrompt}
        initialName={savedName}
        arenaName={arenaName}
        arenaProfile={arenaProfile}
        canSaveCopy={collabFiles.length > 0}
        onJoin={(name, password) => {
          saveDisplayName(name);
          setSavedName(name);
          setNeedsNamePrompt(false);
          collabRef.current?.submitCredentials(name, password, arenaProfileRef.current);
        }}
        onSaveLocalCopy={saveLocalCopy}
        onLeave={leaveRoom}
      />
    );
  }

  return (
    // The whole window, like a desktop editor: title bar, explorer, editor, input/output, status bar.
    <div
      className="flex min-h-dvh flex-col bg-[var(--code-bg)] text-ink md:h-dvh md:overflow-hidden"
      style={{ "--out-size": presenting ? "1rem" : "0.8rem" } as React.CSSProperties}
    >
      <style>{`.out{max-height:24rem;overflow:auto;border:2px solid var(--color-line);background:var(--color-surface);padding:.5rem;font-family:var(--font-plex-mono),monospace;font-size:var(--out-size,.8rem);white-space:pre-wrap}`}</style>

      {/* Title bar */}
      <header className="flex h-11 shrink-0 items-center gap-2 border-b-[3px] border-line bg-navy px-2 text-paper sm:gap-3 sm:px-3">
        <a href="https://psutacm.com" className="flex shrink-0 items-center gap-2" aria-label="PSUT ACM">
          {/* PXL wears today's seasonal or holiday outfit (LookFx). */}
          <Pxl size={22} animate={false} />
          {!presenting && (
            <span className="font-pixel hidden text-[9px] lg:inline">
              PXL <span className="text-phosphor">IDE</span>
            </span>
          )}
        </a>
        {presenting && (
          <span className="max-w-44 truncate font-mono text-sm font-semibold text-phosphor" title={file.name || "untitled"}>
            {file.name || "untitled"}
          </span>
        )}
        <label className="sr-only" htmlFor="file-lang">Language</label>
        <select id="file-lang" value={file.language} disabled={isViewer} onChange={(e) => changeLanguage(e.target.value as Language)} className="h-8 border-2 border-paper/40 bg-navy px-1 font-term text-lg text-paper disabled:opacity-60">
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <option key={l} value={l}>{LANGUAGES[l].label}</option>
          ))}
        </select>
        {!isViewer && (
          <FileMenu
            onNew={addFile}
            onUpload={() => uploadRef.current?.click()}
            onDownload={download}
            onReset={() => setPendingReset(true)}
            onDelete={() => setPendingDelete(file)}
            onOpenTrash={() => setShowTrash(true)}
            trashCount={isRoom ? 0 : trash.length}
          />
        )}
        <ThemeMenu />
        <PrefsMenu
          onSaveTemplate={saveDefaultTemplate}
          onResetTemplate={resetDefaultTemplate}
          hasCustomTemplate={Boolean(customTemplates[file.language])}
          languageLabel={langShort(file.language)}
          autoTimer={autoTimer}
          onToggleAutoTimer={() => setAutoTimer((v) => !v)}
        />
        <input
          ref={uploadRef}
          type="file"
          accept=".cpp,.cc,.cxx,.h,.hpp,.c,.java,.py"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) void importLocalFile(picked);
            e.target.value = "";
          }}
        />
        <span className="ml-auto flex items-center gap-2 font-term text-lg sm:gap-3">
          {presenting ? (
            <>
              <span className="flex items-center border-2 border-paper/40" role="group" aria-label="Editor font size">
                <button type="button" onClick={() => stepFont(-2)} disabled={presentSize <= 16} aria-label="Decrease font size" className="h-7 px-2 hover:text-phosphor disabled:opacity-40">
                  A−
                </button>
                <span className="border-x border-paper/30 px-2 font-mono text-xs tabular-nums">{presentSize}px</span>
                <button type="button" onClick={() => stepFont(2)} disabled={presentSize >= 36} aria-label="Increase font size" className="h-7 px-2 hover:text-phosphor disabled:opacity-40">
                  A+
                </button>
              </span>
              <button
                type="button"
                onClick={() => setShowIo((v) => !v)}
                aria-pressed={showIo}
                className="h-8 shrink-0 border-2 border-paper/40 px-2 hover:text-phosphor aria-pressed:border-phosphor aria-pressed:text-phosphor"
                title="Show or hide input and output (Alt+J)"
              >
                I/O
              </button>
              <button type="button" onClick={share} className="hidden h-8 shrink-0 border-2 border-paper/40 px-2 hover:text-phosphor sm:inline-flex sm:items-center" title={isRoom ? "Copy workspace link (Alt+S)" : "Copy a link to this file (Alt+S)"}>
                {isRoom ? "copy link" : "share"}
              </button>
              {!isViewer && (
                <button type="button" onClick={run} disabled={runBusy} aria-busy={runBusy} className="h-8 shrink-0 border-2 border-line bg-signal px-3 font-pixel text-[9px] text-white hover:brightness-110 disabled:opacity-60">
                  {runBusy ? "RUNNING…" : "▶ RUN"}
                </button>
              )}
              <button type="button" onClick={togglePresent} className="h-8 shrink-0 border-2 border-phosphor px-2 font-pixel text-[9px] text-phosphor hover:bg-phosphor hover:text-navy" title="Exit presentation mode (Alt+P)">
                ✕ EXIT
              </button>
            </>
          ) : (
            <>
              {isRoom ? (
                <>
                  {isViewer && (
                    <span className="hidden border-2 border-amber/70 px-1.5 py-0.5 font-pixel text-[8px] text-amber sm:inline">VIEW ONLY</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowRoomPanel(true)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 border-2 border-phosphor px-2 text-phosphor hover:bg-phosphor hover:text-navy"
                    title="Live workspace people, permissions & settings"
                  >
                    <span className="h-2 w-2 rounded-full bg-current" />
                    <span>live · {Math.max(1, onlineCount)}</span>
                    {pendingCount > 0 && (
                      <span className="bg-amber px-1 font-mono text-xs font-bold text-navy">+{pendingCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={copyRoomLink}
                    className="hidden h-8 shrink-0 items-center border-2 border-paper/40 px-2 hover:border-phosphor hover:text-phosphor sm:inline-flex"
                    title="Copy workspace invite link (Alt+S)"
                  >
                    copy link
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setCreateRoomError(null);
                    setShowCreateRoom(true);
                  }}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 border-2 border-phosphor/70 px-2 text-phosphor hover:bg-phosphor hover:text-navy"
                  title="Share a live multi-user room or a static snapshot link (Alt+S)"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                    <path d="M11 5.5L5 8.5M11 10.5L5 7.5" />
                    <circle cx="12" cy="4.5" r="1.75" />
                    <circle cx="4" cy="8" r="1.75" />
                    <circle cx="12" cy="11.5" r="1.75" />
                  </svg>
                  <span>share</span>
                </button>
              )}
              <button
                type="button"
                onClick={togglePresent}
                className="hidden h-8 shrink-0 border-2 border-paper/40 px-2 hover:text-phosphor sm:inline-flex sm:items-center"
                title="Presentation mode for projectors (Alt+P)"
              >
                present
              </button>
              <IdeTimer fileId={file.id} startSignal={timerStart} className="h-8 shrink-0 border-2 max-sm:hidden border-paper/40 px-2 tabular-nums hover:text-phosphor aria-pressed:border-phosphor aria-pressed:text-phosphor" />
              {!isViewer && (
                <button type="button" onClick={run} disabled={runBusy} aria-busy={runBusy} className="h-8 shrink-0 border-2 border-line bg-signal px-3 font-pixel text-[9px] text-white hover:brightness-110 disabled:opacity-60">
                  {runBusy ? "RUNNING…" : "▶ RUN"}
                </button>
              )}
              <a href="https://arena.psutacm.com" className="hidden hover:text-phosphor md:inline">arena ↗</a>
            </>
          )}
        </span>
      </header>

      {timerPrompt && (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b-2 border-line bg-phosphor/40 px-3 py-1.5 text-sm text-ink">
          <span>
            Started <strong className="font-mono">&ldquo;{timerPrompt}&rdquo;</strong> from your starter template — start the timer?
          </span>
          <button
            type="button"
            onClick={() => {
              setTimerStart((n) => n + 1);
              setTimerPrompt(null);
            }}
            className="border-2 border-line bg-surface px-2 py-0.5 font-mono text-xs font-semibold hover:bg-acm hover:text-white"
          >
            ⏱ Start timer
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoTimer(true);
              setTimerStart((n) => n + 1);
              setTimerPrompt(null);
              setNote({ text: "Auto-start timer enabled. Toggle anytime in ⚙ Prefs." });
            }}
            className="border-2 border-line bg-surface px-2 py-0.5 font-mono text-xs hover:bg-acm hover:text-white"
          >
            Always auto-start
          </button>
          <button type="button" onClick={() => setTimerPrompt(null)} className="ml-auto px-1.5 text-sm text-ink/70 hover:text-ink" aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      {note && (
        <div
          role="status"
          className="fixed right-4 bottom-9 z-40 flex max-w-md items-center gap-3 border-[3px] border-line bg-navy px-3.5 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-shadow)]"
        >
          <span className="min-w-0 flex-1 break-words">{note.text}</span>
          {note.undoId && (
            <button
              type="button"
              onClick={() => restoreFromTrash(note.undoId!)}
              className="shrink-0 border-2 border-phosphor px-2 py-0.5 font-mono text-xs font-semibold text-phosphor hover:bg-phosphor hover:text-navy"
            >
              Undo
            </button>
          )}
          <button type="button" onClick={() => setNote(null)} className="shrink-0 px-1 text-base leading-none text-paper/70 hover:text-paper" aria-label="Dismiss notification">
            ×
          </button>
        </div>
      )}

      {pendingReset && (
        <div role="dialog" aria-modal="true" aria-label="Reset file to starter template" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setPendingReset(false)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">RESET TO TEMPLATE?</h2>
            <p className="mt-3 text-sm leading-relaxed">
              Are you sure you want to reset <strong className="font-mono">&ldquo;{file.name || "untitled"}&rdquo;</strong> back to your{" "}
              {customTemplates[file.language] ? "saved default" : "built-in"} {LANGUAGES[file.language].label} template?
            </p>
            <p className="mt-1.5 text-xs text-ink/75">Your current code in this file will be replaced.</p>
            <div className="mt-4 flex items-center justify-end gap-2 font-mono text-xs">
              <button type="button" onClick={() => setPendingReset(false)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  update({ code: starterFor(file.language) });
                  setPendingReset(false);
                }}
                className="border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110"
              >
                Reset file
              </button>
            </div>
          </div>
        </div>
      )}

      {showTrash && (
        <div role="dialog" aria-modal="true" aria-label="Trash" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setShowTrash(false)}>
          <div className="max-h-[80dvh] w-full max-w-md overflow-y-auto border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b-2 border-line/30 pb-2">
              <h2 className="font-pixel text-[10px] tracking-widest">TRASH ({trash.length})</h2>
              <div className="flex items-center gap-3 font-mono text-xs">
                {trash.length > 0 && (
                  <button type="button" onClick={emptyTrash} className="text-signal hover:underline">
                    empty trash
                  </button>
                )}
                <button type="button" onClick={() => setShowTrash(false)} className="font-semibold hover:underline">
                  close
                </button>
              </div>
            </div>
            <p className="pt-2 text-xs text-ink/70">Deleted files are kept for {TRASH_TTL_DAYS} days, then cleared automatically.</p>
            {trash.length === 0 ? (
              <p className="py-6 text-center font-mono text-sm text-ink/70">Trash is empty.</p>
            ) : (
              <ul className="divide-y divide-line/20 pt-2">
                {trash.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 py-2 font-mono text-sm">
                    <span className="w-8 shrink-0 font-term text-base text-acm">{langShort(t.language)}</span>
                    <span className="min-w-0 flex-1 truncate">{t.name || "untitled"}</span>
                    <button type="button" onClick={() => restoreFromTrash(t.id)} className="border-2 border-line bg-surface px-2 py-0.5 text-xs hover:bg-acm hover:text-white">
                      restore
                    </button>
                    <button type="button" onClick={() => purgeFromTrash(t.id)} className="px-1 text-xs text-signal hover:underline" aria-label={`Delete ${t.name || "untitled"} forever`}>
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {pendingDelete && (
        <div role="dialog" aria-modal="true" aria-label={isRoom ? "Remove file" : "Move file to trash"} className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setPendingDelete(null)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">{isRoom ? "REMOVE FILE?" : "MOVE TO TRASH?"}</h2>
            <p className="mt-3 text-sm leading-relaxed">
              Are you sure you want to remove <strong className="font-mono">&ldquo;{pendingDelete.name || "untitled"}&rdquo;</strong>?
            </p>
            <p className="mt-1.5 text-xs text-ink/75">
              {isRoom ? (
                "This removes the file for everyone in this live workspace."
              ) : (
                <>It won&apos;t be lost — it will stay in <strong>Trash</strong> at the bottom so you can restore it anytime.</>
              )}
            </p>
            <div className="mt-4 flex items-center justify-end gap-2 font-mono text-xs">
              <button type="button" onClick={() => setPendingDelete(null)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => removeFile(pendingDelete)}
                className="border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110"
              >
                {isRoom ? "Remove file" : "Move to trash"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Explorer (desktop) */}
        {!presenting && !showExplorer && (
          <button
            type="button"
            onClick={() => setShowExplorer(true)}
            className="hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-r-2 border-line/40 bg-panel pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm md:flex"
            aria-label="Show file explorer"
            title="Show file explorer (Alt+B)"
          >
            <span className="font-mono text-base leading-none">›</span>
            <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">FILES</span>
          </button>
        )}
        {!presenting && showExplorer && (
          <>
            <aside
              aria-label="Files"
              className="hidden shrink-0 flex-col bg-panel md:flex md:w-[var(--explorer)]"
              style={{ "--explorer": `${explorerWidth}px` } as React.CSSProperties}
            >
              <div className="flex items-center justify-between gap-1 border-b border-line/20 px-3 py-2">
                <span className="font-pixel text-[8px] tracking-widest text-ink/70">EXPLORER</span>
                <span className="flex items-center gap-1">
                  {!isViewer && (
                    <>
                      <button
                        type="button"
                        onClick={() => uploadRef.current?.click()}
                        className="inline-flex items-center gap-1 border border-line/50 bg-surface px-1.5 py-0.5 font-mono text-[11px] hover:border-acm hover:text-acm"
                        aria-label="Upload file"
                        title="Upload a file from your computer"
                      >
                        <UploadIcon className="h-3 w-3" />
                        <span>upload</span>
                      </button>
                      <button
                        type="button"
                        onClick={addFile}
                        className="inline-flex h-6 w-6 items-center justify-center border border-line/50 bg-surface text-sm leading-none hover:border-acm hover:text-acm"
                        aria-label="New file"
                        title="New file (Alt+N)"
                      >
                        +
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowExplorer(false)}
                    className="inline-flex h-6 w-5 items-center justify-center font-mono text-sm text-ink/60 hover:text-acm"
                    aria-label="Collapse file explorer"
                    title="Collapse file explorer (Alt+B)"
                  >
                    ‹
                  </button>
                </span>
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto py-1">
                {activeFiles.map((f) => {
                  const filePeers = peersByFile.get(f.id) ?? [];
                  return (
                    <li key={f.id} className="group">
                      {f.id === file.id && renaming && !isViewer ? (
                        <input
                          autoFocus
                          onFocus={(e) => e.currentTarget.select()}
                          value={renameDraft}
                          maxLength={40}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename();
                            if (e.key === "Escape") setRenaming(false);
                          }}
                          aria-label="File name"
                          className="w-full border-y-2 border-acm bg-[var(--code-bg)] px-3 py-1 font-mono text-sm outline-none"
                        />
                      ) : (
                        <div className={`flex items-center ${f.id === file.id ? "bg-acm/20 font-semibold" : "hover:bg-ink/5"}`}>
                          <button
                            type="button"
                            onClick={() => switchTo(f.id)}
                            onDoubleClick={() => {
                              switchTo(f.id);
                              startRename(f.name);
                            }}
                            aria-current={f.id === file.id ? "true" : undefined}
                            title={isViewer ? f.name || "untitled" : "Double-click to rename (tip: .cpp, .java, .py sets language)"}
                            className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-3 pr-1 text-left font-mono text-sm"
                          >
                            <span className="w-8 shrink-0 font-term text-base text-acm">{langShort(f.language)}</span>
                            <span className="truncate">{f.name || "untitled"}</span>
                            {filePeers.length > 0 && (
                              <span className="ml-auto flex shrink-0 items-center gap-0.5 pr-1" title={filePeers.map((p) => p.name).join(", ")}>
                                {filePeers.slice(0, 3).map((p) => (
                                  <span key={p.clientId} className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
                                ))}
                              </span>
                            )}
                          </button>
                          {!isViewer && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(f)}
                              aria-label={`Remove ${f.name || "untitled"}`}
                              title={isRoom ? "Remove file" : "Move to trash"}
                              className="mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center font-mono text-sm text-ink/45 opacity-70 hover:bg-signal/15 hover:text-signal hover:opacity-100 group-hover:opacity-100"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between border-t-2 border-line/30 px-3 py-2 font-mono text-xs">
                {!isViewer ? (
                  <span className="flex items-center gap-3">
                    <button type="button" onClick={() => startRename(file.name)} className="hover:text-acm hover:underline">rename</button>
                    <button type="button" onClick={() => setPendingReset(true)} className="hover:text-acm hover:underline" title="Reset this file back to your starter template">reset</button>
                  </span>
                ) : (
                  <span className="text-ink/60">read-only</span>
                )}
                {!isRoom && (
                  <button
                    type="button"
                    onClick={() => setShowTrash(true)}
                    className="inline-flex items-center gap-1.5 border border-line/40 bg-surface px-2 py-1 text-ink/85 hover:border-acm hover:text-acm"
                    aria-label={`Open trash (${trash.length} deleted files)`}
                    title="View and restore deleted files"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                    <span>Trash</span>
                    {trash.length > 0 && <span className="bg-acm px-1 text-[10px] font-bold text-white">{trash.length}</span>}
                  </button>
                )}
              </div>
            </aside>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the file explorer"
              aria-valuenow={Math.round(explorerWidth)}
              tabIndex={0}
              onPointerDown={startExplorerResize}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setExplorerWidth((w) => clampExplorer(w + 20));
                if (e.key === "ArrowLeft") setExplorerWidth((w) => clampExplorer(w - 20));
              }}
              className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm focus:bg-acm md:block"
            />
          </>
        )}

        {/* Editor with its tabs */}
        <section
          aria-label="Editor"
          className={`flex min-h-[55dvh] min-w-0 flex-1 flex-col md:min-h-0 ${dragging ? "ring-4 ring-inset ring-acm" : ""}`}
          onDragOver={(e) => {
            if (isViewer || !e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(e) => {
            if (isViewer || !e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(false);
            const picked = e.dataTransfer.files?.[0];
            if (picked) void importLocalFile(picked);
          }}
        >
          {(!presenting || activeFiles.length > 1) && (
            <div role="tablist" aria-label="Open files" className="flex shrink-0 overflow-x-auto border-b-2 border-line/40 bg-panel">
              {activeFiles.map((f) => {
                const filePeers = peersByFile.get(f.id) ?? [];
                return (
                  <div
                    key={f.id}
                    className={`flex shrink-0 items-center border-r-2 border-line/30 ${f.id === file.id ? "-mb-0.5 border-b-2 border-b-[var(--code-bg)] bg-[var(--code-bg)] font-semibold" : "text-ink/70 hover:bg-ink/5"}`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={f.id === file.id}
                      onClick={() => switchTo(f.id)}
                      className="inline-flex items-center gap-1.5 py-1.5 pl-3 pr-1.5 font-mono text-sm"
                    >
                      <span>{f.name || "untitled"}</span>
                      <span className="text-xs text-acm">{langShort(f.language)}</span>
                      {filePeers.length > 0 && (
                        <span className="flex items-center gap-0.5" title={filePeers.map((p) => p.name).join(", ")}>
                          {filePeers.slice(0, 3).map((p) => (
                            <span key={p.clientId} className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
                          ))}
                        </span>
                      )}
                    </button>
                    {!presenting && !isViewer && (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(f)}
                        aria-label={`Remove ${f.name || "untitled"}`}
                        title={isRoom ? "Remove file" : "Move to trash"}
                        className="mr-1.5 flex h-5 w-5 items-center justify-center font-mono text-sm text-ink/45 hover:bg-signal/15 hover:text-signal"
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
              {!presenting && !isViewer && (
                <>
                  <button
                    type="button"
                    onClick={() => uploadRef.current?.click()}
                    className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1.5 font-mono text-xs text-ink/75 hover:bg-ink/5 hover:text-acm md:hidden"
                    aria-label="Upload file"
                    title="Upload file"
                  >
                    <UploadIcon className="h-3.5 w-3.5" />
                    <span>upload</span>
                  </button>
                  <button type="button" onClick={addFile} className="shrink-0 px-3 py-1.5 font-mono text-sm text-ink/70 hover:bg-ink/5 md:hidden" aria-label="New file">＋</button>
                </>
              )}
            </div>
          )}
          <div className="min-h-0 flex-1">
            <Editor
              docId={file.id}
              value={file.code}
              language={file.language}
              onChange={(code) => update({ code })}
              onRun={run}
              readOnly={isViewer}
              label={`Code: ${file.name}`}
              diagnostics={diagnostics}
              jump={jump}
              fontSize={presenting ? presentSize : 15}
              yText={activeYText}
              awareness={isRoom ? (collabClient?.awareness ?? null) : null}
            />
          </div>
        </section>

        {/* Drag to resize (desktop) */}
        {ioVisible && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the input and output panel"
            aria-valuenow={Math.round(panel)}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setPanel((w) => clampPanel(w + 24));
              if (e.key === "ArrowRight") setPanel((w) => clampPanel(w - 24));
            }}
            className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm focus:bg-acm md:block"
          />
        )}

        {/* Input and output */}
        {!ioVisible && (
          <button
            type="button"
            onClick={() => setShowIo(true)}
            className="hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-l-2 border-line/40 bg-panel pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm md:flex"
            aria-label="Show input and output panel"
            title="Show input & output (Alt+J)"
          >
            <span className="font-mono text-base leading-none">‹</span>
            <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">I/O</span>
          </button>
        )}
        {ioVisible && (
          <section aria-label="Input and output" className="flex min-h-0 w-full shrink-0 flex-col border-t-2 border-line/40 bg-panel md:w-[var(--panel)] md:border-t-0" style={{ "--panel": `${panel}px` } as React.CSSProperties}>
            <div className="flex shrink-0 flex-col gap-1 border-b-2 border-line/30 p-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="stdin" className="font-pixel text-[8px] tracking-widest text-ink/70">INPUT</label>
                <span className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} /> compare with expected
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowIo(false)}
                    className="hidden h-5 w-5 items-center justify-center font-mono text-sm text-ink/60 hover:text-acm md:inline-flex"
                    aria-label="Collapse input and output panel"
                    title="Collapse I/O panel (Alt+J)"
                  >
                    ›
                  </button>
                </span>
              </div>
              <textarea id="stdin" value={file.input} readOnly={isViewer} onChange={(e) => update({ input: e.target.value })} rows={6} spellCheck={false} placeholder="what your program reads (stdin)" className={`w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono outline-none focus:border-acm ${presenting ? "text-base" : "text-sm"}`} />
              {showExpected && (
                <>
                  <label htmlFor="expected" className="sr-only">Expected output</label>
                  <textarea id="expected" value={file.expected} readOnly={isViewer} onChange={(e) => update({ expected: e.target.value })} rows={3} spellCheck={false} placeholder="expected output" className={`w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono outline-none focus:border-acm ${presenting ? "text-base" : "text-sm"}`} />
                </>
              )}
            </div>
            <div aria-live="polite" className="min-h-48 flex-1 space-y-2 overflow-y-auto p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-pixel text-[8px] tracking-widest text-ink/70">OUTPUT</p>
                {isRoom && collabFile?.runningBy ? (
                  <span className="font-mono text-xs text-acm">{collabFile.runningBy} is running…</span>
                ) : isRoom && collabFile?.lastRun ? (
                  <span className="font-mono text-[11px] text-ink/60">run by {collabFile.lastRun.by}</span>
                ) : null}
              </div>
              {output}
            </div>
          </section>
        )}
      </div>

      {/* Status bar */}
      {!presenting && (
        <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden bg-acm px-3 font-mono text-xs whitespace-nowrap text-white">
          <span>{LANGUAGES[file.language].label}</span>
          {!isViewer && <span className="hidden sm:inline">Ctrl/⌘+Enter run</span>}
          {isRoom ? (
            <span className="hidden md:inline">
              {collabState?.phase === "reconnecting" ? "LIVE · reconnecting…" : `LIVE · ${collabState?.room?.title || "Shared Workspace"} · ${activeFiles.length} file${activeFiles.length === 1 ? "" : "s"}`}
            </span>
          ) : (
            <span className="hidden md:inline">{files.length} file{files.length === 1 ? "" : "s"} · saved in this browser</span>
          )}
          {isRoom ? (
            <button
              type="button"
              onClick={() => setShowRoomPanel(true)}
              className="ml-auto inline-flex items-center gap-1 hover:underline"
              title="Open live workspace people & settings"
            >
              <span>{collabState?.role ? `${collabState.role} · ` : ""}{Math.max(1, onlineCount)} online</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowTrash(true)}
              className="ml-auto inline-flex items-center gap-1 hover:underline"
              title="Open Trash"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span>Trash{trash.length > 0 ? ` (${trash.length})` : ""}</span>
            </button>
          )}
          <span className="hidden lg:inline">· sandbox: 5 s per run · no internet</span>
          <a href="https://psutacm.com" className="hover:underline">PSUT ACM</a>
        </footer>
      )}

      {showCreateRoom && (
        <ShareModal
          fileName={file.name}
          fileLangLabel={LANGUAGES[file.language].label}
          fileCount={files.length}
          defaultName={savedName}
          arenaName={arenaName}
          busy={creatingRoom}
          error={createRoomError}
          onClose={() => setShowCreateRoom(false)}
          onCopySnapshot={share}
          onCreateRoom={(opts) => void createLiveRoom(opts)}
        />
      )}

      {showRoomPanel && isRoom && collabState && roomId && (
        <RoomPanelModal
          state={collabState}
          roomUrl={`${typeof window !== "undefined" ? window.location.origin : ""}/r/${roomId}`}
          onClose={() => setShowRoomPanel(false)}
          onCopyLink={() => void copyRoomLink()}
          onRenameSelf={(name) => {
            saveDisplayName(name);
            setSavedName(name);
            collabRef.current?.renameSelf(name);
          }}
          onApprove={(hash, role) => collabRef.current?.approve(hash, role)}
          onDeny={(hash) => collabRef.current?.deny(hash)}
          onSetRole={(hash, role) => collabRef.current?.setRole(hash, role)}
          onKick={(hash) => collabRef.current?.kick(hash)}
          onUpdateSettings={(patch) => collabRef.current?.updateSettings(patch)}
          onDeleteRoom={() => {
            setShowRoomPanel(false);
            collabRef.current?.deleteRoom();
          }}
          onSaveLocalCopy={saveLocalCopy}
          onLeave={leaveRoom}
        />
      )}
    </div>
  );
}

function UploadIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className={className} aria-hidden="true">
      <path d="M8 10V2.5M4.5 6L8 2.5 11.5 6M2.5 11.5v2h11v-2" />
    </svg>
  );
}

function TrashIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" className={className} aria-hidden="true">
      <path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" />
    </svg>
  );
}

/** A run's verdict as a colored tag. */
function Badge({ verdict }: { verdict: string }) {
  const v = VERDICT[verdict];
  return <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] leading-relaxed ${v?.tone ?? "bg-surface"}`}>{v?.label ?? verdict}</span>;
}

/** Compiler and runtime errors as clickable lines (jump to them in the editor). */
function Problems({ list, onPick }: { list: Diagnostic[]; onPick: (d: Diagnostic) => void }) {
  if (!list.length) return null;
  return (
    <ul className="space-y-1">
      {list.slice(0, 8).map((d, i) => (
        <li key={i}>
          <button type="button" onClick={() => onPick(d)} className="w-full border-2 border-line bg-surface px-2 py-1 text-left font-mono text-xs hover:bg-sky/60">
            <span className="font-bold">
              {d.severity === "error" ? "✖" : "⚠"} line {d.line}
              {d.col ? `:${d.col}` : ""}
            </span>{" "}
            {d.message}
          </button>
        </li>
      ))}
    </ul>
  );
}
