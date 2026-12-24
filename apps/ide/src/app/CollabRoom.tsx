"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RoomGate, RoomPanelModal } from "@/components/CollabModals";
import {
  CompareOptionsBar,
  describeCompareOptions,
  readCompareOptions,
  saveCompareOptions,
} from "@/components/CompareOptionsBar";
import type { Jump, SearchSignal } from "@/components/Editor";
import { ThemeMenu } from "@/components/FileMenu";
import { OutputDiff } from "@/components/OutputDiff";
import { useVimMode } from "@/lib/vim-mode";
import { syncTrashedRoomToCloud } from "@/lib/cloud-sync";
import { CollabClient, type CollabState } from "@/lib/collab-client";
import {
  addFileToDoc,
  canEdit,
  emptyDocTrash,
  getFileYText,
  getOrCreateRoomToken,
  getSavedDisplayName,
  isStaff,
  purgeTrashedFileInDoc,
  readDocFiles,
  readDocTrash,
  restoreTrashedFileInDoc,
  roomTokenKey,
  saveDisplayName,
  setFileRunningInDoc,
  setFileRunResultInDoc,
  trashFileInDoc,
  updateFileInDoc,
  type ArenaProfile,
  type CollabFile,
  type CollabTrashedFile,
  type PeerPresence,
  type RoomInfo,
} from "@/lib/collab-doc";
import {
  readSessionArenaTarget,
  resolveArenaEndpoints,
  resolveInitialArenaTarget,
  storageKeysForTarget,
  writeSessionArenaTarget,
  type ArenaEndpoints,
  type WorkspaceStorageKeys,
} from "@/lib/arena-target";
import { ARENA_TOKEN_KEY, parseArenaAuthHash, randomId } from "@/lib/contest-mode";
import { downloadName, firstDiff, LANGUAGES, LIMITS, type CompareOptions, type Language, type RunResult, TEMPLATES, parseFileName, sameOutput } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import { runPythonInBrowser } from "@/lib/pyodide-runner";
import { appendTrashItemToLocalStorage, TRASH_TTL_DAYS, type TrashedRoomItem } from "@/lib/workspace";

const Editor = dynamic(() => import("@/components/Editor").then((m) => m.Editor), {
  ssr: false,
  loading: () => <div className="h-full min-h-[420px] border-2 border-line bg-[var(--code-bg)] md:min-h-0" />,
});

const DEFAULT_RUN_URL = process.env.NEXT_PUBLIC_RUN_URL ?? "https://arena.psutacm.com/api/ide/public-run";
const MAX_FILES = 30;
const MAX_UPLOAD_BYTES = 512_000;

const LOADING_FILE: CollabFile = {
  id: "__loading__",
  name: "main",
  language: "cpp",
  code: "",
  input: "",
  expected: "",
  lastRun: null,
  runningBy: null,
};

const VERDICT: Record<string, { label: string; tone: string }> = {
  ok: { label: "RAN OK", tone: "bg-phosphor" },
  accepted: { label: "MATCHES EXPECTED", tone: "bg-phosphor" },
  "wrong-answer": { label: "DIFFERENT FROM EXPECTED", tone: "bg-signal text-white" },
  "runtime-error": { label: "RUNTIME ERROR", tone: "bg-signal text-white" },
  "time-limit": { label: "TIME LIMIT (5 s)", tone: "bg-amber" },
  "compile-error": { label: "COMPILE ERROR", tone: "bg-signal text-white" },
};

const newId = () => randomId();
const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");
const clampPanel = (w: number) => Math.round(Math.min(Math.max(w, 280), (typeof window === "undefined" ? 1600 : window.innerWidth) * 0.6));
const clampExplorer = (w: number) => Math.round(Math.min(Math.max(w, 170), 380));

export function CollabRoom({ roomId, logo }: { roomId: string; logo?: React.ReactNode }) {
  const router = useRouter();
  const [vimMode, , toggleVim] = useVimMode();
  const collabRef = useRef<CollabClient | null>(null);
  const [collabClient, setCollabClient] = useState<CollabClient | null>(null);
  const [collabState, setCollabState] = useState<CollabState | null>(null);
  const [collabFiles, setCollabFiles] = useState<CollabFile[]>([]);
  const [collabTrash, setCollabTrash] = useState<CollabTrashedFile[]>([]);
  const [activeId, setActiveId] = useState<string>("__loading__");
  const [previewRoom, setPreviewRoom] = useState<RoomInfo | null>(null);
  const [needsNamePrompt, setNeedsNamePrompt] = useState(false);
  const [showRoomPanel, setShowRoomPanel] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [savedName, setSavedName] = useState("");
  const [arenaName, setArenaName] = useState<string | null>(null);
  const [arenaProfile, setArenaProfile] = useState<ArenaProfile | null>(null);
  const arenaProfileRef = useRef<ArenaProfile | null>(null);
  const roomKeyRef = useRef<string>("");
  const endpointsRef = useRef<ArenaEndpoints>(resolveArenaEndpoints("default", DEFAULT_RUN_URL));
  const storageKeysRef = useRef<WorkspaceStorageKeys>(storageKeysForTarget("default"));

  const [running, setRunning] = useState(false);
  const [jump, setJump] = useState<Jump | null>(null);
  const [searchSignal, setSearchSignal] = useState<SearchSignal | null>(null);
  const [compareOpts, setCompareOpts] = useState<CompareOptions>({});
  const [note, setNote] = useState<{ text: string; undoId?: string } | null>(null);
  const [showExpected, setShowExpected] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setCompareOpts(readCompareOptions()), 0);
    return () => clearTimeout(t);
  }, []);

  const updateCompareOpts = useCallback((next: CompareOptions) => {
    setCompareOpts(next);
    saveCompareOptions(next);
  }, []);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [pendingDelete, setPendingDelete] = useState<CollabFile | null>(null);
  const [showIo, setShowIo] = useState(true);
  const [showExplorer, setShowExplorer] = useState(true);
  const [explorerWidth, setExplorerWidth] = useState(224);
  const [panel, setPanel] = useState(420);
  const uploadRef = useRef<HTMLInputElement>(null);
  const lastRunRef = useRef<{ key: string; data: RunResult } | null>(null);

  const files = collabFiles.length ? collabFiles : [LOADING_FILE];
  const file = files.find((f) => f.id === activeId) ?? files[0];
  const isViewer = collabState?.phase === "connected" && !canEdit(collabState.role);
  const runBusy = running || Boolean(file.runningBy);

  // Silently fetch Arena profile to pre-fill display name & attach handle/profile link.
  useEffect(() => {
    const t = setTimeout(() => {
      const target = resolveInitialArenaTarget(window.location.search, window.location.hash, readSessionArenaTarget());
      writeSessionArenaTarget(target);
      const endpoints = resolveArenaEndpoints(target, DEFAULT_RUN_URL);
      endpointsRef.current = endpoints;
      storageKeysRef.current = storageKeysForTarget(target);
      setSavedName(getSavedDisplayName());
      let token: string | null = null;
      try {
        token = localStorage.getItem(ARENA_TOKEN_KEY);
      } catch {}
      const rawHash = window.location.hash;
      const hashParams = new URLSearchParams(rawHash.replace(/^#/, ""));
      const roomKeyFromHash = hashParams.get("room-key")?.trim() || "";
      if (roomKeyFromHash) {
        roomKeyRef.current = roomKeyFromHash;
      }
      const authHash = parseArenaAuthHash(rawHash);
      if (authHash) {
        token = authHash.token;
        try {
          localStorage.setItem(ARENA_TOKEN_KEY, token);
        } catch {}
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } else if (roomKeyFromHash) {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch(`${endpoints.arenaOrigin}/api/ide/me`, { credentials: "include", headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { name?: unknown; handle?: unknown; kind?: unknown; profileUrl?: unknown } | null) => {
          if (typeof d?.name === "string" && d.name.trim()) {
            const cleanName = d.name.trim().slice(0, 32);
            setArenaName(cleanName);
            if (roomKeyRef.current && !getSavedDisplayName()) {
              saveDisplayName(cleanName);
              setSavedName(cleanName);
              collabRef.current?.renameSelf(cleanName);
            }
          }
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
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Ensure display name & Arena profile propagate if /api/ide/me resolved before WS connected.
  useEffect(() => {
    if (collabState?.phase !== "connected") return;
    if (roomKeyRef.current && arenaName) {
      collabRef.current?.renameSelf(arenaName);
    }
    if (arenaProfileRef.current) {
      collabRef.current?.updateArena(arenaProfileRef.current);
    }
  }, [collabState?.phase, arenaName, arenaProfile]);

  // Connect to the collaborative room.
  useEffect(() => {
    let cancelled = false;
    let existingToken: string | null = null;
    try {
      existingToken = localStorage.getItem(roomTokenKey(roomId));
    } catch {}
    const initialHashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const initialRoomKey = initialHashParams.get("room-key")?.trim() || roomKeyRef.current || "";
    if (initialRoomKey) roomKeyRef.current = initialRoomKey;
    const token = getOrCreateRoomToken(roomId);
    const initialName = getSavedDisplayName() || "Guest";
    const client = new CollabClient(roomId, token, initialName, initialRoomKey, arenaProfileRef.current);
    collabRef.current = client;

    const syncFiles = () => {
      const list = readDocFiles(client.doc);
      setCollabFiles(list);
      if (list.length > 0) {
        setActiveId((prev) => (list.some((f) => f.id === prev) ? prev : list[0].id));
      }
    };
    const syncTrash = () => {
      setCollabTrash(readDocTrash(client.doc));
    };

    const yOrder = client.doc.getArray("fileOrder");
    const yFiles = client.doc.getMap("files");
    const yTrash = client.doc.getMap("trash");
    const onOrderChange = () => syncFiles();
    const onFilesChange = (events: { target: unknown }[]) => {
      if (events.some((ev) => ev.target === yFiles || (ev.target && typeof (ev.target as { get?: unknown }).get === "function"))) {
        syncFiles();
      }
    };
    const onTrashChange = () => syncTrash();

    const unsub = client.subscribe((st) => {
      setCollabState(st);
      if (st.phase === "connected" && st.errorMessage) setNote({ text: st.errorMessage });
    });
    yOrder.observe(onOrderChange);
    yFiles.observeDeep(onFilesChange);
    yTrash.observe(onTrashChange);

    const t = setTimeout(async () => {
      if (cancelled) return;
      setCollabClient(client);
      setCollabState(client.getState());
      if ((existingToken && existingToken.length >= 16) || initialRoomKey) {
        setNeedsNamePrompt(false);
        client.connect();
        return;
      }
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`);
        if (cancelled) return;
        if (res.status === 404) {
          setCollabState({ ...client.getState(), phase: "not_found", errorMessage: "Workspace not found." });
          return;
        }
        if (res.ok) setPreviewRoom((await res.json()) as RoomInfo);
      } catch {}
      if (!cancelled) setNeedsNamePrompt(true);
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
      unsub();
      yOrder.unobserve(onOrderChange);
      yFiles.unobserveDeep(onFilesChange);
      yTrash.unobserve(onTrashChange);
      client.destroy();
      collabRef.current = null;
      setCollabClient(null);
      setCollabFiles([]);
      setCollabTrash([]);
      setPreviewRoom(null);
    };
  }, [roomId]);

  useEffect(() => {
    if (collabState?.phase !== "connected" || file.id === "__loading__") return;
    collabRef.current?.setActiveFile(file.id);
  }, [collabState?.phase, file.id]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.undoId ? 7000 : 4000);
    return () => clearTimeout(t);
  }, [note]);

  const update = useCallback(
    (patch: Partial<Pick<CollabFile, "name" | "language" | "code" | "input" | "expected">>) => {
      if (isViewer || !collabRef.current || file.id === "__loading__") return;
      updateFileInDoc(collabRef.current.doc, file.id, patch);
    },
    [isViewer, file.id],
  );

  const addFile = () => {
    if (isViewer || !collabRef.current) return;
    if (collabFiles.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: remove one first.` });
    const id = newId();
    const name = `file${collabFiles.length + 1}`;
    addFileToDoc(collabRef.current.doc, { id, name, language: file.language, code: TEMPLATES[file.language] });
    setActiveId(id);
    setShowExplorer(true);
    setRenameDraft(name);
    setRenaming(true);
  };

  const commitRename = () => {
    setRenaming(false);
    if (isViewer) return;
    const parsed = parseFileName(renameDraft);
    if (!parsed.ok) {
      setNote({ text: `Unsupported extension ".${parsed.ext}". Use .cpp, .java, or .py.` });
      return;
    }
    const nextName = parsed.base.slice(0, 40) || "untitled";
    if (parsed.language && parsed.language !== file.language) {
      update({ name: nextName, language: parsed.language });
    } else {
      update({ name: nextName });
    }
  };

  const importLocalFile = async (picked: globalThis.File) => {
    if (isViewer || !collabRef.current) return;
    if (collabFiles.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: remove one first.` });
    if (picked.size > MAX_UPLOAD_BYTES) return setNote({ text: "File is too large (max 500 KB)." });
    const parsed = parseFileName(picked.name, { requireFile: true });
    if (!parsed.ok) return setNote({ text: `Unsupported file type ".${parsed.ext}".` });
    const code = (await picked.text()).slice(0, LIMITS.codeChars);
    const id = newId();
    const language = parsed.language ?? file.language;
    addFileToDoc(collabRef.current.doc, { id, name: parsed.base.slice(0, 40) || "uploaded", language, code });
    setActiveId(id);
    setNote({ text: `Uploaded "${picked.name}".` });
  };

  const removeFile = (target: CollabFile) => {
    if (isViewer || !collabRef.current) return;
    const doc = collabRef.current.doc;
    const rest = collabFiles.filter((f) => f.id !== target.id);
    if (rest.length === 0) {
      const id = newId();
      addFileToDoc(doc, { id, name: "main", language: target.language, code: TEMPLATES[target.language] });
      setActiveId(id);
    } else if (target.id === file.id) {
      setActiveId(rest[0].id);
    }
    const trashed = trashFileInDoc(doc, target.id, collabState?.myName || savedName || undefined);
    setPendingDelete(null);
    if (trashed) {
      setNote({ text: `Moved "${target.name || "untitled"}" to Room Trash (kept for ${TRASH_TTL_DAYS} days).`, undoId: trashed.id });
    }
  };

  const restoreRoomTrash = (trashId: string) => {
    if (isViewer || !collabRef.current) return;
    const restoredId = restoreTrashedFileInDoc(collabRef.current.doc, trashId, MAX_FILES);
    if (!restoredId) {
      setNote({ text: collabFiles.length >= MAX_FILES ? `That's ${MAX_FILES} files: delete one first.` : "Could not restore file." });
      return;
    }
    setActiveId(restoredId);
    setNote({ text: "Restored file from Room Trash." });
  };

  const purgeRoomTrash = (trashId: string) => {
    if (isViewer || !collabRef.current) return;
    purgeTrashedFileInDoc(collabRef.current.doc, trashId);
  };

  const emptyRoomTrash = () => {
    if (isViewer || !collabRef.current) return;
    emptyDocTrash(collabRef.current.doc);
  };

  const run = useCallback(async () => {
    if (runBusy || isViewer || !collabRef.current || file.id === "__loading__") return;
    setShowIo(true);
    const doc = collabRef.current.doc;
    const liveCode = getFileYText(doc, file.id)?.toString() ?? file.code;
    const runnerName = collabState?.myName || savedName || "Someone";
    const expected = showExpected && file.expected.trim() ? file.expected : undefined;
    const cacheKey = `${file.language}\0${liveCode}\0${file.input}`;
    const cachedRun = lastRunRef.current;

    const publish = (data: RunResult) => {
      setFileRunResultInDoc(doc, file.id, { by: runnerName, at: Date.now(), language: file.language, data });
    };

    if (cachedRun && cachedRun.key === cacheKey && cachedRun.data.ok && cachedRun.data.runs[0]) {
      const r0 = cachedRun.data.runs[0];
      const baseVerdict = r0.verdict === "accepted" || r0.verdict === "wrong-answer" ? "ok" : r0.verdict;
      const verdict = baseVerdict === "ok" && expected !== undefined ? (sameOutput(r0.stdout, expected) ? "accepted" : "wrong-answer") : baseVerdict;
      publish({ ...cachedRun.data, runs: [{ ...r0, verdict, expected }] });
      return;
    }

    setRunning(true);
    setFileRunningInDoc(doc, file.id, runnerName);
    try {
      if (file.language === "python") {
        const local = await runPythonInBrowser(liveCode, file.input, expected);
        if (local) {
          lastRunRef.current = { key: cacheKey, data: local };
          publish(local);
          return;
        }
      }
      const res = await fetch(endpointsRef.current.runUrl, {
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
  }, [runBusy, isViewer, collabState?.myName, savedName, file, showExpected]);

  const copyRoomLink = useCallback(async () => {
    const url = `${window.location.origin}/r/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote({ text: "Live workspace link copied to clipboard." });
    } catch {
      setNote({ text: `Copy this link: ${url}` });
    }
  }, [roomId]);

  const download = () => {
    const liveCode = collabRef.current ? (getFileYText(collabRef.current.doc, file.id)?.toString() ?? file.code) : file.code;
    const url = URL.createObjectURL(new Blob([liveCode], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName(file.name, file.language, liveCode);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const saveLocalCopy = () => {
    const liveFiles = collabRef.current ? readDocFiles(collabRef.current.doc) : collabFiles;
    if (!liveFiles.length) return;
    try {
      const keys = storageKeysRef.current;
      const existing = JSON.parse(localStorage.getItem(keys.files) ?? "[]") as unknown[];
      const safeExisting = Array.isArray(existing) ? existing : [];
      const copies = liveFiles.map((f) => ({
        id: newId(),
        name: f.name,
        language: f.language,
        code: f.code,
        input: f.input,
        expected: f.expected,
      }));
      localStorage.setItem(keys.files, JSON.stringify([...safeExisting, ...copies].slice(-MAX_FILES)));
      localStorage.setItem(keys.active, copies[0].id);
      try {
        const rawTabs = JSON.parse(localStorage.getItem(keys.openTabs) ?? "[]") as unknown;
        const prevTabs = Array.isArray(rawTabs) ? rawTabs.filter((x): x is string => typeof x === "string") : [];
        const nextTabs = [...new Set([...prevTabs, ...copies.map((c) => c.id)])];
        localStorage.setItem(keys.openTabs, JSON.stringify(nextTabs));
      } catch {}
      setNote({ text: `Saved ${copies.length} file${copies.length === 1 ? "" : "s"} to your local IDE.` });
    } catch {
      setNote({ text: "Could not save to browser storage." });
    }
  };

  const deleteRoomWithTrashBackup = async () => {
    const liveFiles = collabRef.current ? readDocFiles(collabRef.current.doc) : collabFiles;
    const roomTitle = collabState?.room?.title || "Shared Workspace";
    const snapshot: TrashedRoomItem = {
      kind: "room",
      id: `room-${roomId}`,
      title: roomTitle,
      files: liveFiles.map((f) => ({
        id: f.id,
        name: f.name,
        language: f.language,
        code: f.code,
        input: f.input,
        expected: f.expected,
      })),
      deletedAt: Date.now(),
    };
    appendTrashItemToLocalStorage(snapshot);
    try {
      const token = localStorage.getItem(storageKeysRef.current.arenaToken);
      if (token) {
        await Promise.race([
          syncTrashedRoomToCloud(endpointsRef.current.arenaOrigin, token, snapshot),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
    } catch {}
    setShowRoomPanel(false);
    collabRef.current?.deleteRoom();
  };

  const leaveRoom = () => router.push("/");

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => setPanel(clampPanel(window.innerWidth - ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const startExplorerResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => setExplorerWidth(clampExplorer(ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const activeYText = collabClient && collabState?.phase === "connected" ? getFileYText(collabClient.doc, file.id) : null;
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

  const activeResult = file.lastRun;
  const diagnostics = useMemo(() => (activeResult ? parseDiagnostics(activeResult.language, activeResult.data) : []), [activeResult]);
  const goTo = (d: Diagnostic) => setJump((j) => ({ line: d.line, col: d.col, n: (j?.n ?? 0) + 1 }));
  const out = activeResult?.data.ok ? activeResult.data.runs[0] : null;
  const onlineCount = collabState ? collabState.members.filter((m) => m.online).length : 0;
  const pendingCount = collabState && isStaff(collabState.role) ? collabState.pending.length : 0;

  const gatePhase = collabState?.phase;
  const showGate =
    needsNamePrompt ||
    gatePhase === "auth_required" ||
    gatePhase === "pending" ||
    gatePhase === "denied" ||
    gatePhase === "kicked" ||
    gatePhase === "closed" ||
    gatePhase === "not_found" ||
    gatePhase === "error";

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
    <div className="flex min-h-dvh flex-col bg-[var(--code-bg)] text-ink md:h-dvh md:overflow-hidden">
      <style>{`.out{max-height:24rem;overflow:auto;border:2px solid var(--color-line);background:var(--color-surface);padding:.5rem;font-family:var(--font-plex-mono),monospace;font-size:.8rem;white-space:pre-wrap}`}</style>

      {/* Title bar */}
      <header className="relative z-30 flex h-11 shrink-0 items-center gap-2 border-b-[3px] border-line bg-navy px-2 text-paper sm:gap-3 sm:px-3">
        <button type="button" onClick={leaveRoom} className="flex shrink-0 items-center gap-2 hover:text-phosphor" title="Back to local IDE">
          {logo}
          <span className="font-pixel hidden text-[9px] lg:inline">
            PXL <span className="text-phosphor">IDE</span>
          </span>
        </button>

        <label className="sr-only" htmlFor="collab-lang">Language</label>
        <select
          id="collab-lang"
          value={file.language}
          disabled={isViewer}
          onChange={(e) => update({ language: e.target.value as Language })}
          className="h-8 border-2 border-paper/40 bg-navy px-1 font-term text-lg text-paper disabled:opacity-60"
        >
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <option key={l} value={l}>{LANGUAGES[l].label}</option>
          ))}
        </select>

        <ThemeMenu />

        <button type="button" onClick={download} className="hidden h-8 shrink-0 items-center border-2 border-paper/40 px-2 font-term text-lg hover:text-phosphor sm:inline-flex">
          download
        </button>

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
          {isViewer && <span className="hidden border-2 border-amber/70 px-1.5 py-0.5 font-pixel text-[8px] text-amber sm:inline">VIEW ONLY</span>}
          <button
            type="button"
            onClick={() => setShowRoomPanel(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 border-2 border-phosphor px-2 text-phosphor hover:bg-phosphor hover:text-navy"
            title="Live room people, permissions & settings"
          >
            <span className="h-2 w-2 rounded-full bg-current" />
            <span>{collabState?.phase === "connected" ? `live · ${Math.max(1, onlineCount)}` : "connecting…"}</span>
            {pendingCount > 0 && <span className="bg-amber px-1 font-mono text-xs font-bold text-navy">+{pendingCount}</span>}
          </button>
          <button
            type="button"
            onClick={() => void copyRoomLink()}
            className="hidden h-8 shrink-0 items-center border-2 border-paper/40 px-2 hover:border-phosphor hover:text-phosphor sm:inline-flex"
            title="Copy workspace invite link"
          >
            copy link
          </button>
          {!isViewer && (
            <button
              type="button"
              onClick={run}
              disabled={runBusy}
              aria-busy={runBusy}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 border-2 border-line bg-phosphor px-3 font-mono text-xs font-bold text-navy hover:brightness-105 disabled:opacity-60"
            >
              <span>{runBusy ? "⟳" : "▶"}</span>
              <span>{runBusy ? "RUNNING…" : "RUN"}</span>
            </button>
          )}
        </span>
      </header>

      {note && (
        <div role="status" className="fixed right-4 bottom-9 z-40 flex max-w-md items-center gap-3 border-[3px] border-line bg-navy px-3.5 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-shadow)]">
          <span className="min-w-0 flex-1 break-words">{note.text}</span>
          {note.undoId && !isViewer && (
            <button
              type="button"
              onClick={() => {
                const id = note.undoId;
                setNote(null);
                if (id) restoreRoomTrash(id);
              }}
              className="shrink-0 border border-phosphor bg-phosphor px-2 py-0.5 font-mono text-xs font-bold text-navy hover:brightness-105"
            >
              Undo
            </button>
          )}
          <button type="button" onClick={() => setNote(null)} className="shrink-0 px-1 text-base leading-none text-paper/70 hover:text-paper" aria-label="Dismiss">×</button>
        </div>
      )}

      {showTrash && (
        <div role="dialog" aria-modal="true" aria-label="Room Trash" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setShowTrash(false)}>
          <div className="max-h-[80dvh] w-full max-w-md overflow-y-auto border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b-2 border-line/30 pb-2">
              <h2 className="font-pixel text-[10px] tracking-widest">ROOM TRASH ({collabTrash.length})</h2>
              <div className="flex items-center gap-3 font-mono text-xs">
                {!isViewer && collabTrash.length > 0 && (
                  <button type="button" onClick={emptyRoomTrash} className="text-signal hover:underline">
                    empty trash
                  </button>
                )}
                <button type="button" onClick={() => setShowTrash(false)} className="font-semibold hover:underline">
                  close
                </button>
              </div>
            </div>
            <p className="pt-2 text-xs text-ink/70">
              Deleted room files are kept for {TRASH_TTL_DAYS} days and synced to everyone in this room.
            </p>
            {collabTrash.length === 0 ? (
              <p className="py-6 text-center font-mono text-sm text-ink/70">Room trash is empty.</p>
            ) : (
              <ul className="divide-y divide-line/20 pt-2">
                {collabTrash.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 py-2 font-mono text-sm">
                    <span className="shrink-0 bg-acm/15 px-1.5 py-0.5 text-[10px] font-bold text-acm">{langShort(t.language)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{t.name || "untitled"}</span>
                      {t.deletedBy && <span className="block truncate text-[11px] text-ink/60">removed by {t.deletedBy}</span>}
                    </span>
                    {!isViewer && (
                      <>
                        <button
                          type="button"
                          onClick={() => restoreRoomTrash(t.id)}
                          className="border-2 border-line bg-surface px-2 py-0.5 text-xs hover:bg-acm hover:text-white"
                        >
                          restore
                        </button>
                        <button
                          type="button"
                          onClick={() => purgeRoomTrash(t.id)}
                          className="px-1 text-xs text-signal hover:underline"
                          aria-label={`Delete ${t.name || "untitled"} forever`}
                        >
                          ✕
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {pendingDelete && (
        <div role="dialog" aria-modal="true" aria-label="Move file to room trash" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setPendingDelete(null)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">MOVE TO TRASH?</h2>
            <p className="mt-3 text-sm">
              Move <strong className="font-mono">&ldquo;{pendingDelete.name || "untitled"}&rdquo;</strong> to Room Trash for everyone in this workspace?
            </p>
            <p className="mt-1.5 text-xs text-ink/75">
              Any editor can restore it anytime from <strong>Trash</strong> at the bottom of the Explorer.
            </p>
            <div className="mt-4 flex justify-end gap-2 font-mono text-xs">
              <button type="button" onClick={() => setPendingDelete(null)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">Cancel</button>
              <button type="button" autoFocus onClick={() => removeFile(pendingDelete)} className="border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110">Move to trash</button>
            </div>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Explorer */}
        {!showExplorer ? (
          <button type="button" onClick={() => setShowExplorer(true)} className="hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-r-2 border-line/40 bg-panel pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm md:flex" aria-label="Show files">
            <span className="font-mono text-base leading-none">›</span>
            <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">FILES</span>
          </button>
        ) : (
          <>
            <aside aria-label="Files" className="hidden shrink-0 flex-col bg-panel md:flex md:w-[var(--explorer)]" style={{ "--explorer": `${explorerWidth}px` } as React.CSSProperties}>
              <div className="flex items-center justify-between gap-1 border-b border-line/20 px-3 py-2">
                <span className="font-pixel text-[8px] tracking-widest text-ink/70">EXPLORER</span>
                <span className="flex items-center gap-1">
                  {!isViewer && (
                    <>
                      <button type="button" onClick={() => uploadRef.current?.click()} className="border border-line/50 bg-surface px-1.5 py-0.5 font-mono text-[11px] hover:border-acm hover:text-acm">upload</button>
                      <button type="button" onClick={addFile} className="inline-flex h-6 w-6 items-center justify-center border border-line/50 bg-surface text-sm leading-none hover:border-acm hover:text-acm" aria-label="New file">+</button>
                    </>
                  )}
                  <button type="button" onClick={() => setShowExplorer(false)} className="inline-flex h-6 w-5 items-center justify-center font-mono text-sm text-ink/60 hover:text-acm" aria-label="Collapse explorer">‹</button>
                </span>
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto py-1">
                {files.map((f) => {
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
                            onClick={() => setActiveId(f.id)}
                            onDoubleClick={() => {
                              if (isViewer) return;
                              setActiveId(f.id);
                              setRenameDraft(f.name);
                              setRenaming(true);
                            }}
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
                          {!isViewer && f.id !== "__loading__" && (
                            <button type="button" onClick={() => setPendingDelete(f)} aria-label={`Remove ${f.name}`} className="mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center font-mono text-sm text-ink/45 opacity-70 hover:bg-signal/15 hover:text-signal hover:opacity-100">×</button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-end border-t-2 border-line/30 px-2.5 py-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => setShowTrash(true)}
                  className="inline-flex items-center gap-1.5 border border-line/40 bg-surface px-2 py-1 text-ink/85 hover:border-acm hover:text-acm"
                  aria-label={`Open room trash (${collabTrash.length} deleted file${collabTrash.length === 1 ? "" : "s"})`}
                  title="View deleted files in this room"
                >
                  <span>🗑</span>
                  <span>Trash</span>
                  {collabTrash.length > 0 && <span className="bg-acm px-1 text-[10px] font-bold text-white">{collabTrash.length}</span>}
                </button>
              </div>
            </aside>
            <div role="separator" aria-orientation="vertical" onPointerDown={startExplorerResize} className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm md:block" />
          </>
        )}

        {/* Tabs + Editor */}
        <section aria-label="Editor" className="flex min-h-[55dvh] min-w-0 flex-1 flex-col md:min-h-0">
          <div role="tablist" aria-label="Open files" className="flex shrink-0 overflow-x-auto border-b-2 border-line/40 bg-panel">
            {files.map((f) => {
              const filePeers = peersByFile.get(f.id) ?? [];
              return (
                <div key={f.id} className={`flex shrink-0 items-center border-r-2 border-line/30 ${f.id === file.id ? "-mb-0.5 border-b-2 border-b-[var(--code-bg)] bg-[var(--code-bg)] font-semibold" : "text-ink/70 hover:bg-ink/5"}`}>
                  <button type="button" role="tab" aria-selected={f.id === file.id} onClick={() => setActiveId(f.id)} className="inline-flex items-center gap-1.5 py-1.5 pl-3 pr-2 font-mono text-sm">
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
                  {!isViewer && f.id !== "__loading__" && (
                    <button type="button" onClick={() => setPendingDelete(f)} aria-label={`Remove ${f.name}`} className="mr-1.5 flex h-5 w-5 items-center justify-center font-mono text-sm text-ink/45 hover:bg-signal/15 hover:text-signal">×</button>
                  )}
                </div>
              );
            })}
            {!isViewer && (
              <button type="button" onClick={addFile} className="shrink-0 px-3 py-1.5 font-mono text-sm text-ink/70 hover:bg-ink/5 md:hidden" aria-label="New file">＋</button>
            )}
            <span className="ml-auto flex shrink-0 items-center">
              <button
                type="button"
                onClick={() => setShowTrash(true)}
                className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1.5 font-mono text-xs text-ink/75 hover:bg-ink/5 hover:text-acm md:hidden"
                aria-label={`Open room trash (${collabTrash.length} deleted file${collabTrash.length === 1 ? "" : "s"})`}
                title="View deleted files in this room"
              >
                <span>🗑</span>
                {collabTrash.length > 0 && <span className="bg-acm px-1 text-[10px] font-bold text-white">{collabTrash.length}</span>}
              </button>
              <button
                type="button"
                onClick={toggleVim}
                aria-pressed={vimMode}
                aria-label={vimMode ? "Disable Vim motions" : "Enable Vim motions"}
                title={vimMode ? "Vim motions enabled — click to switch to standard editing" : "Enable Vim motions"}
                className={`inline-flex h-full items-center border-l border-line/30 px-2 font-mono text-xs transition-colors ${
                  vimMode
                    ? "bg-acm/15 font-bold text-acm hover:bg-acm/25"
                    : "text-ink/55 hover:bg-ink/5 hover:text-ink"
                }`}
              >
                VIM
              </button>
              <button
                type="button"
                onClick={() => setSearchSignal((s) => ({ mode: "find", n: (s?.n ?? 0) + 1 }))}
                className="inline-flex h-full items-center gap-1 border-l border-line/30 px-2.5 font-mono text-xs text-ink/70 hover:bg-ink/5 hover:text-acm"
                aria-label="Find in file"
                title={isViewer ? "Find in file (Ctrl/⌘+F)" : "Find & Replace in file (Ctrl/⌘+F, Ctrl/⌘+H)"}
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  <circle cx="7" cy="7" r="4.5" />
                  <path d="M10.5 10.5L14 14" strokeLinecap="square" />
                </svg>
                <span className="hidden sm:inline">Find</span>
              </button>
            </span>
          </div>
          <div className="ph-no-capture ph-mask min-h-0 flex-1 overflow-hidden">
            <Editor
              docId={file.id}
              value={file.code}
              language={file.language}
              onRun={run}
              readOnly={isViewer || !activeYText}
              label={`Code: ${file.name}`}
              diagnostics={diagnostics}
              jump={jump}
              searchSignal={searchSignal}
              yText={activeYText}
              awareness={collabClient?.awareness ?? null}
              vimMode={vimMode}
            />
          </div>
        </section>

        {/* I/O Panel */}
        {showIo && <div role="separator" aria-orientation="vertical" onPointerDown={startResize} className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm md:block" />}
        {!showIo ? (
          <button type="button" onClick={() => setShowIo(true)} className="hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-l-2 border-line/40 bg-panel pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm md:flex" aria-label="Show I/O">
            <span className="font-mono text-base leading-none">‹</span>
            <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">I/O</span>
          </button>
        ) : (
          <section aria-label="Input and output" className="flex min-h-0 w-full shrink-0 flex-col border-t-2 border-line/40 bg-panel md:w-[var(--panel)] md:border-t-0" style={{ "--panel": `${panel}px` } as React.CSSProperties}>
            <div className="flex shrink-0 flex-col gap-1 border-b-2 border-line/30 p-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="collab-stdin" className="font-pixel text-[8px] tracking-widest text-ink/70">INPUT</label>
                <span className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} /> compare with expected
                  </label>
                  <button type="button" onClick={() => setShowIo(false)} className="hidden h-5 w-5 items-center justify-center font-mono text-sm text-ink/60 hover:text-acm md:inline-flex" aria-label="Collapse I/O">›</button>
                </span>
              </div>
              <textarea id="collab-stdin" value={file.input} readOnly={isViewer} onChange={(e) => update({ input: e.target.value })} rows={6} spellCheck={false} placeholder="what your program reads (stdin)" className="ph-no-capture ph-mask w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono text-sm outline-none focus:border-acm" />
              {showExpected && (
                <>
                  <textarea value={file.expected} readOnly={isViewer} onChange={(e) => update({ expected: e.target.value })} rows={3} spellCheck={false} placeholder="expected output" aria-label="Expected output" className="ph-no-capture ph-mask w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono text-sm outline-none focus:border-acm" />
                  <CompareOptionsBar value={compareOpts} onChange={updateCompareOpts} />
                </>
              )}
            </div>
            <div aria-live="polite" className="ph-no-capture ph-mask min-h-48 flex-1 space-y-2 overflow-y-auto p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-pixel text-[8px] tracking-widest text-ink/70">OUTPUT</p>
                {file.runningBy ? (
                  <span className="font-mono text-xs text-acm">{file.runningBy} is running…</span>
                ) : activeResult ? (
                  <span className="font-mono text-[11px] text-ink/60">run by {activeResult.by}</span>
                ) : null}
              </div>
              {!activeResult ? (
                <p className="px-1 py-4 text-center text-sm text-ink/60">
                  {isViewer ? "Output from live runs will show up here." : "Press ▶ Run (Ctrl/⌘+Enter) and the output shows up here."}
                </p>
              ) : !activeResult.data.ok ? (
                activeResult.data.compile ? (
                  <>
                    <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${VERDICT["compile-error"].tone}`}>COMPILE ERROR</span>
                    <pre className="out">{activeResult.data.compile}</pre>
                  </>
                ) : (
                  <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">{activeResult.data.error}</p>
                )
              ) : out ? (() => {
                const canCompare = out.verdict === "ok" || out.verdict === "accepted" || out.verdict === "wrong-answer";
                const expectedForDiff = showExpected && file.expected.trim() ? file.expected : undefined;
                const diff =
                  canCompare && expectedForDiff !== undefined
                    ? firstDiff(expectedForDiff, out.stdout, compareOpts)
                    : null;
                const effectiveVerdict =
                  canCompare
                    ? expectedForDiff !== undefined
                      ? diff === null
                        ? "accepted"
                        : "wrong-answer"
                      : "ok"
                    : out.verdict;
                const compareSummary = describeCompareOptions(compareOpts);
                return (
                  <>
                    <p className="flex flex-wrap items-center gap-2">
                      <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${VERDICT[effectiveVerdict]?.tone ?? "bg-surface"}`}>{VERDICT[effectiveVerdict]?.label ?? effectiveVerdict}</span>
                      {compareSummary && (effectiveVerdict === "accepted" || effectiveVerdict === "wrong-answer") && (
                        <span className="border border-acm/60 bg-acm/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-acm">
                          {compareSummary}
                        </span>
                      )}
                      <span className="font-term text-lg">{out.ms} ms</span>
                    </p>
                    {effectiveVerdict === "wrong-answer" && expectedForDiff !== undefined && (
                      <OutputDiff expected={expectedForDiff} got={out.stdout} options={compareOpts} diff={diff} />
                    )}
                    <pre className="out min-h-16">{out.stdout || "(nothing printed)"}</pre>
                    {out.stderr && (
                      <>
                        {diagnostics.slice(0, 6).map((d, i) => (
                          <button key={i} type="button" onClick={() => goTo(d)} className="w-full border-2 border-line bg-surface px-2 py-1 text-left font-mono text-xs hover:bg-sky/60">
                            <strong>line {d.line}{d.col ? `:${d.col}` : ""}</strong> {d.message}
                          </button>
                        ))}
                        <pre className="out !border-signal">{out.stderr}</pre>
                      </>
                    )}
                  </>
                );
              })() : null}
            </div>
          </section>
        )}
      </div>

      {/* Status bar */}
      <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden bg-acm px-3 font-mono text-xs whitespace-nowrap text-white">
        <span>{LANGUAGES[file.language].label}</span>
        <span className="hidden md:inline">
          {collabState?.phase === "reconnecting"
            ? "LIVE · reconnecting…"
            : `LIVE · ${collabState?.room?.title || "Shared Workspace"} · ${collabFiles.length} file${collabFiles.length === 1 ? "" : "s"}`}
        </span>
        <button type="button" onClick={() => setShowRoomPanel(true)} className="ml-auto hover:underline">
          {collabState?.role ? `${collabState.role} · ` : ""}{Math.max(1, onlineCount)} online
        </button>
        <a href="https://psutacm.com" className="hover:underline">PSUT ACM</a>
      </footer>

      {showRoomPanel && collabState && (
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
          onDeleteRoom={deleteRoomWithTrashBackup}
          onSaveLocalCopy={saveLocalCopy}
          onLeave={leaveRoom}
        />
      )}
    </div>
  );
}
