"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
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
import { captureIdeEvent } from "@/components/PostHogAnalytics";
import { codeLinesBucket, createIdeSessionTracker, type IdeSessionTracker } from "@/lib/ide-telemetry";
import { classifyIdeOutputMatched, classifyIdeRunOutcome, type IdeRunnerKind } from "@/lib/posthog";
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
  type CollabRole,
  type CollabTrashedFile,
  type PeerPresence,
  type RoomInfo,
} from "@/lib/collab-doc";
import {
  clearCollabRoomSnapshot,
  loadCollabRoomSnapshot,
  saveCollabRoomSnapshot,
} from "@/lib/collab-offline-store";
import {
  readSessionArenaTarget,
  resolveArenaEndpoints,
  resolveInitialArenaTarget,
  storageKeysForTarget,
  writeSessionArenaTarget,
  type ArenaEndpoints,
  type WorkspaceStorageKeys,
} from "@/lib/arena-target";
import {
  ARENA_REDIRECT_TOKEN_TTL_MS,
  classifyAuthStorageEvent,
  isAutoSignInPaused,
  readArenaAuthMeta,
  requestArenaIdeSession,
  setAutoSignInPaused,
  shouldAutoProbeArenaSession,
  shouldRefreshArenaToken,
  writeArenaAuthMeta,
} from "@/lib/arena-session";
import { ICPC_SESSION_KEY, loadSavedIcpcSession } from "@/lib/icpc-cockpit";
import { ARENA_TOKEN_KEY, parseArenaAuthHash, randomId, type ContestPollResult } from "@/lib/contest-mode";
import { downloadName, firstDiff, LANGUAGES, LIMITS, type CompareOptions, type Language, type PublicRunRequest, type RunResult, TEMPLATES, parseFileName, sameOutput } from "@/lib/ide";
import { type Diagnostic, parseDiagnostics } from "@/lib/ide-diagnostics";
import {
  DEFAULT_IDE_POLICY_STATE,
  evaluateIdePublicSnapshot,
  fetchIdePolicySnapshot,
  ideFeatureMessage,
  mergeUserIdePolicy,
  readCachedIdePolicy,
  writeCachedIdePolicy,
  type IdePolicyState,
} from "@/lib/policy";
import { readPreferLocalCpp, runCppInBrowser } from "@/lib/cpp-wasm-runner";
import { runPythonInBrowser } from "@/lib/pyodide-runner";
import {
  configuredFallbackRunUrls,
  executeRemoteRun,
  resetRunnerFailover,
} from "@/lib/runner-client";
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
const clampIoHeight = (h: number) => {
  const vh = typeof window === "undefined" ? 900 : window.innerHeight;
  const max = Math.max(180, Math.min(Math.round(vh * 0.58), vh - 260));
  return Math.round(Math.min(Math.max(h, 150), max));
};

export function CollabRoom({ roomId, logo }: { roomId: string; logo?: React.ReactNode }) {
  const router = useRouter();
  const [vimMode, , toggleVim] = useVimMode();
  const collabRef = useRef<CollabClient | null>(null);
  const [collabClient, setCollabClient] = useState<CollabClient | null>(null);
  const [collabState, setCollabState] = useState<CollabState | null>(null);
  const [collabFiles, setCollabFiles] = useState<CollabFile[]>([]);
  const [collabTrash, setCollabTrash] = useState<CollabTrashedFile[]>([]);
  const [activeId, setActiveId] = useState<string>("__loading__");
  const [previewRoom, setPreviewRoom] = useState<(RoomInfo & { policyReadOnly?: boolean; policyMessage?: string | null }) | null>(null);
  const [idePolicy, setIdePolicy] = useState<IdePolicyState>(DEFAULT_IDE_POLICY_STATE);
  const [collabDisabledMessage, setCollabDisabledMessage] = useState<string | null>(null);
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
  const [ioHeight, setIoHeight] = useState(240);
  const [showExplorer, setShowExplorer] = useState(true);
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false);
  const mobileExplorerBtnRef = useRef<HTMLButtonElement>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const [explorerWidth, setExplorerWidth] = useState(224);
  const [panel, setPanel] = useState(420);
  const uploadRef = useRef<HTMLInputElement>(null);
  const lastRunRef = useRef<{ key: string; data: RunResult } | null>(null);

  const [cachedRole, setCachedRole] = useState<CollabRole | null>(null);
  const [hasUnsyncedOfflineEdits, setHasUnsyncedOfflineEdits] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(false);

  const idePolicyRef = useRef<IdePolicyState>(DEFAULT_IDE_POLICY_STATE);
  const policyEtagRef = useRef<string | null>(null);
  const policyVersionRef = useRef<number>(0);
  const arenaTokenRef = useRef<string | null>(null);
  const unsyncedOfflineRef = useRef<boolean>(false);
  const cachedRoleRef = useRef<CollabRole | null>(null);
  const roomSessionTrackerRef = useRef<IdeSessionTracker | null>(null);

  const collabPolicy = idePolicy.features["ide.collab"];
  const runPolicy = idePolicy.features["ide.public_run"];
  const policyCollabHidden = Boolean(collabDisabledMessage) || !collabPolicy.visible;
  const policyCollabReadOnly =
    collabPolicy.readOnly || (idePolicy.source === "defaults" && Boolean(previewRoom?.policyReadOnly));
  const policyRunDisabled = !runPolicy.visible;
  const policyCollabReadOnlyMessage =
    (idePolicy.source === "defaults" ? previewRoom?.policyMessage : null) ||
    ideFeatureMessage(collabPolicy, "Live rooms are currently read-only — editing is paused.");

  const files = collabFiles.length ? collabFiles : [LOADING_FILE];
  const file = files.find((f) => f.id === activeId) ?? files[0];
  const effectiveRole = collabState?.role ?? cachedRole;
  const isViewer =
    policyCollabReadOnly ||
    (collabState?.phase === "connected"
      ? !canEdit(collabState.role)
      : effectiveRole !== null && !canEdit(effectiveRole));
  const runBusy = running || Boolean(file.runningBy);

  // Stop WebSocket reconnect loops immediately when live rooms are paused mid-session.
  useEffect(() => {
    if (!policyCollabHidden) return;
    if (collabRef.current) {
      collabRef.current.destroy();
      collabRef.current = null;
      setCollabClient(null);
    }
  }, [policyCollabHidden]);

  // Silently fetch Arena profile & poll central IDE policy (ETag-cached + 30s live refresh).
  useEffect(() => {
    let cancelled = false;
    let pollId: ReturnType<typeof setInterval> | null = null;

    const syncCollabPolicy = async () => {
      if (cancelled) return;
      if (loadSavedIcpcSession()) {
        setCollabDisabledMessage(
          "Live collaborative rooms are disabled while an ICPC contest session is active in this browser.",
        );
        return;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const target = endpointsRef.current.target;
      const arenaOrigin = endpointsRef.current.arenaOrigin;
      const tok = arenaTokenRef.current;

      // Prefer authenticated /api/ide/contest/active when a token exists so per-user targeting & overrides apply.
      try {
        const res = await fetch(`${arenaOrigin}/api/ide/contest/active`, {
          headers: tok ? { authorization: `Bearer ${tok}` } : {},
          cache: "no-store",
        });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as ContestPollResult;
          if (data?.ok) {
            const restrictedSession =
              data.activeSession &&
              (data.activeSession.strictMode || data.activeSession.restrictions?.disableShare)
                ? data.activeSession
                : null;
            if (restrictedSession || data.globalContestOpen) {
              setCollabDisabledMessage(
                restrictedSession?.title
                  ? `Live collaborative rooms are disabled during "${restrictedSession.title}".`
                  : "Live collaborative rooms are disabled while a monitored contest is in progress.",
              );
            } else {
              setCollabDisabledMessage(null);
            }
            if (data.idePolicy) {
              const next = mergeUserIdePolicy(idePolicyRef.current, data.idePolicy, {
                authenticated: Boolean(data.authenticated),
              });
              idePolicyRef.current = next;
              setIdePolicy(next);
              return;
            }
          }
        }
      } catch {}

      // Fallback to public ETag-ed snapshot endpoint.
      const snapRes = await fetchIdePolicySnapshot(arenaOrigin, {
        etag: policyEtagRef.current,
        minVersion: policyVersionRef.current,
      });
      if (cancelled) return;
      if (snapRes.status === "updated") {
        policyEtagRef.current = snapRes.entry.etag;
        policyVersionRef.current = snapRes.entry.version;
        writeCachedIdePolicy(target, snapRes.entry);
        const next = evaluateIdePublicSnapshot(snapRes.entry.snapshot, {
          version: snapRes.entry.version,
          source: "snapshot",
          signedIn: Boolean(tok),
        });
        idePolicyRef.current = next;
        setIdePolicy(next);
      }
    };

    let refreshId: ReturnType<typeof setInterval> | null = null;
    const onStorage = (e: StorageEvent) => {
      if (e.key === ICPC_SESSION_KEY) {
        if (loadSavedIcpcSession()) {
          setCollabDisabledMessage(
            "Live collaborative rooms are disabled while an ICPC contest session is active in this browser.",
          );
        } else {
          setCollabDisabledMessage(null);
          void syncCollabPolicy();
        }
        return;
      }
      const kind = classifyAuthStorageEvent(e.key, storageKeysRef.current);
      if (kind !== "token") return;
      try {
        arenaTokenRef.current = localStorage.getItem(storageKeysRef.current.arenaToken);
      } catch {
        arenaTokenRef.current = null;
      }
    };
    window.addEventListener("storage", onStorage);

    const t = setTimeout(async () => {
      const target = resolveInitialArenaTarget(window.location.search, window.location.hash, readSessionArenaTarget());
      writeSessionArenaTarget(target);
      const endpoints = resolveArenaEndpoints(target, DEFAULT_RUN_URL);
      endpointsRef.current = endpoints;
      const keys = storageKeysForTarget(target);
      storageKeysRef.current = keys;
      setSavedName(getSavedDisplayName());

      let token: string | null = null;
      try {
        token = localStorage.getItem(keys.arenaToken) ?? (target === "default" ? localStorage.getItem(ARENA_TOKEN_KEY) : null);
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
          localStorage.setItem(keys.arenaToken, token);
        } catch {}
        writeArenaAuthMeta(keys, { method: "redirect", expiresAt: Date.now() + ARENA_REDIRECT_TOKEN_TTL_MS });
        setAutoSignInPaused(keys, false);
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } else if (roomKeyFromHash) {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } else {
        const meta = readArenaAuthMeta(keys);
        const hasStandaloneIcpc = Boolean(loadSavedIcpcSession());
        if (
          shouldAutoProbeArenaSession({
            hasToken: Boolean(token),
            meta,
            paused: isAutoSignInPaused(keys),
            hasStandaloneIcpc,
            trigger: "mount",
          })
        ) {
          const probe = await requestArenaIdeSession(endpoints.arenaOrigin);
          if (cancelled) return;
          if (!isAutoSignInPaused(keys) && !loadSavedIcpcSession()) {
            const liveMeta = readArenaAuthMeta(keys);
            if (probe.ok && probe.authenticated) {
              const needsWrite = !token || shouldRefreshArenaToken(liveMeta, true);
              if (needsWrite) {
                token = probe.token;
                try {
                  localStorage.setItem(keys.arenaToken, token);
                } catch {}
                writeArenaAuthMeta(keys, { method: "cookie", expiresAt: probe.expiresAtMs });
                setAutoSignInPaused(keys, false);
              }
            } else if (probe.ok && !probe.authenticated && liveMeta?.method === "cookie") {
              token = null;
              try {
                localStorage.removeItem(keys.arenaToken);
              } catch {}
              writeArenaAuthMeta(keys, null);
            }
          }
        }
      }
      arenaTokenRef.current = token;

      const cachedPolicy = readCachedIdePolicy(target);
      if (cachedPolicy) {
        policyEtagRef.current = cachedPolicy.etag;
        policyVersionRef.current = cachedPolicy.version;
        const hydrated = evaluateIdePublicSnapshot(cachedPolicy.snapshot, {
          version: cachedPolicy.version,
          source: "cached",
          signedIn: Boolean(token),
        });
        idePolicyRef.current = hydrated;
        setIdePolicy(hydrated);
      }

      void syncCollabPolicy();
      pollId = setInterval(() => {
        if (!document.hidden) void syncCollabPolicy();
      }, 30_000);
      refreshId = setInterval(() => {
        if (document.hidden || cancelled) return;
        const curMeta = readArenaAuthMeta(keys);
        if (
          shouldAutoProbeArenaSession({
            hasToken: Boolean(arenaTokenRef.current),
            meta: curMeta,
            paused: isAutoSignInPaused(keys),
            hasStandaloneIcpc: Boolean(loadSavedIcpcSession()),
            trigger: "interval",
          })
        ) {
          void requestArenaIdeSession(endpoints.arenaOrigin).then((probe) => {
            if (cancelled || !probe.ok) return;
            if (isAutoSignInPaused(keys) || loadSavedIcpcSession()) return;
            const liveMeta = readArenaAuthMeta(keys);
            if (probe.authenticated) {
              try {
                localStorage.setItem(keys.arenaToken, probe.token);
              } catch {}
              writeArenaAuthMeta(keys, { method: "cookie", expiresAt: probe.expiresAtMs });
              arenaTokenRef.current = probe.token;
            } else if (liveMeta?.method === "cookie") {
              try {
                localStorage.removeItem(keys.arenaToken);
              } catch {}
              writeArenaAuthMeta(keys, null);
              arenaTokenRef.current = null;
            }
          });
        }
      }, 5 * 60_000);

      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch(`${endpoints.arenaOrigin}/api/ide/me`, { credentials: "include", headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { name?: unknown; handle?: unknown; kind?: unknown; profileUrl?: unknown } | null) => {
          if (cancelled) return;
          if (typeof d?.name === "string" && d.name.trim()) {
            const cleanName = d.name.trim().slice(0, 32);
            setArenaName(cleanName);
            if (roomKeyRef.current && !getSavedDisplayName()) {
              saveDisplayName(cleanName);
              setSavedName(cleanName);
              if (!idePolicyRef.current.features["ide.collab"].readOnly) {
                collabRef.current?.renameSelf(cleanName);
              }
            }
          }
          const handle = typeof d?.handle === "string" && d.handle.trim() ? d.handle.trim().slice(0, 32) : null;
          const kind = typeof d?.kind === "string" && d.kind.trim() ? d.kind.trim().slice(0, 24) : null;
          const profileUrl = typeof d?.profileUrl === "string" && d.profileUrl.trim() ? d.profileUrl.trim() : null;
          if (handle || kind) {
            const prof: ArenaProfile = { handle, kind, profileUrl };
            arenaProfileRef.current = prof;
            setArenaProfile(prof);
            if (!idePolicyRef.current.features["ide.collab"].readOnly) {
              collabRef.current?.updateArena(prof);
            }
          }
        })
        .catch(() => {});
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
      if (pollId) clearInterval(pollId);
      if (refreshId) clearInterval(refreshId);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Ensure display name & Arena profile propagate if /api/ide/me resolved before WS connected.
  useEffect(() => {
    if (collabState?.phase !== "connected") return;
    if (idePolicyRef.current.features["ide.collab"].readOnly) return;
    if (roomKeyRef.current && arenaName) {
      collabRef.current?.renameSelf(arenaName);
    }
    if (arenaProfileRef.current) {
      collabRef.current?.updateArena(arenaProfileRef.current);
    }
  }, [collabState?.phase, arenaName, arenaProfile]);

  // Connect to the collaborative room & persist Yjs state to IndexedDB for offline resilience.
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

    let persistTimer: ReturnType<typeof setTimeout> | null = null;
    let admittedOnce = false;
    let revoked = false;

    const persistSnapshotNow = () => {
      if (revoked) return;
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      const list = readDocFiles(client.doc);
      if (list.length === 0) return;
      const st = client.getState();
      const role = st.role ?? cachedRoleRef.current;
      void saveCollabRoomSnapshot({
        roomId,
        update: Y.encodeStateAsUpdate(client.doc),
        dirty: unsyncedOfflineRef.current,
        role,
      });
    };

    const schedulePersist = () => {
      if (revoked || persistTimer) return;
      persistTimer = setTimeout(() => {
        persistTimer = null;
        persistSnapshotNow();
      }, 400);
    };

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

    const onDocUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === "local-cache") return;
      const st = client.getState();
      if (origin !== "remote" && (st.phase !== "connected" || !st.synced)) {
        unsyncedOfflineRef.current = true;
        setHasUnsyncedOfflineEdits(true);
      }
      if (admittedOnce || unsyncedOfflineRef.current) {
        schedulePersist();
      }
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

    const sessionTracker: IdeSessionTracker = createIdeSessionTracker();
    roomSessionTrackerRef.current = sessionTracker;
    let maxPeers = 1;
    let reconnectCount = 0;
    let summarySent = false;
    const emitRoomSummary = () => {
      if (summarySent) return;
      const summary = sessionTracker.getSummary();
      if (summary.total_duration_sec < 10 && summary.runs_count === 0) return;
      summarySent = true;
      captureIdeEvent("ide_room_session_summary", {
        active_duration_sec: summary.active_duration_sec,
        max_concurrent_peers: maxPeers,
        runs_in_room: summary.runs_count,
        reconnect_count: reconnectCount,
        role: cachedRoleRef.current ?? "viewer",
      });
    };
    const onTelemetryVisibility = () => {
      const visible = document.visibilityState === "visible";
      sessionTracker.setVisible(visible);
    };
    const onTelemetryPageHide = () => emitRoomSummary();
    document.addEventListener("visibilitychange", onTelemetryVisibility);
    window.addEventListener("pagehide", onTelemetryPageHide);

    let prevPhase: CollabState["phase"] | null = null;
    let joinedTracked = false;
    const unsub = client.subscribe((st) => {
      setCollabState(st);
      if (st.role) {
        cachedRoleRef.current = st.role;
        setCachedRole(st.role);
      }
      if (st.phase === "connected") {
        const peerCount = Math.max(1, st.peers.length);
        if (peerCount > maxPeers) maxPeers = peerCount;
        sessionTracker.recordActivity();
        if (!joinedTracked && st.synced && st.role !== null) {
          joinedTracked = true;
          captureIdeEvent("ide_room_joined", {
            peer_count: peerCount,
            role: st.role,
          });
        } else if (joinedTracked && prevPhase && prevPhase !== "connected") {
          reconnectCount += 1;
          captureIdeEvent("ide_room_reconnected", {
            peer_count: peerCount,
          });
        }
        admittedOnce = true;
        if (st.synced) {
          const canPushEdits =
            canEdit(st.role) && !idePolicyRef.current.features["ide.collab"].readOnly;
          if (unsyncedOfflineRef.current) {
            if (canPushEdits) {
              unsyncedOfflineRef.current = false;
              setHasUnsyncedOfflineEdits(false);
            } else {
              setNote({
                text: "This room is read-only — your offline edits couldn't sync. Click Save local copy to keep them.",
              });
            }
          }
          schedulePersist();
        }
      } else if (
        (prevPhase === "connected" &&
          (st.phase === "reconnecting" || st.phase === "error" || st.phase === "kicked")) ||
        (st.phase === "kicked" && prevPhase !== null && prevPhase !== "kicked")
      ) {
        captureIdeEvent("ide_room_disconnected", {
          reason: st.phase,
        });
      }
      prevPhase = st.phase;
      if (st.phase === "kicked" || st.phase === "denied" || st.phase === "not_found") {
        revoked = true;
        unsyncedOfflineRef.current = false;
        setHasUnsyncedOfflineEdits(false);
        void clearCollabRoomSnapshot(roomId);
      }
      if (st.errorCode === "policy_disabled") {
        setCollabDisabledMessage(st.errorMessage || "Live rooms are temporarily paused.");
        return;
      }
      if (st.phase === "connected" && st.errorMessage) setNote({ text: st.errorMessage });
    });
    client.doc.on("update", onDocUpdate);
    yOrder.observe(onOrderChange);
    yFiles.observeDeep(onFilesChange);
    yTrash.observe(onTrashChange);

    const onOffline = () => setBrowserOffline(true);
    const onOnline = () => {
      setBrowserOffline(false);
      resetRunnerFailover();
      client.reconnectNow();
    };
    const onPageHide = () => persistSnapshotNow();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") persistSnapshotNow();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (unsyncedOfflineRef.current) {
        persistSnapshotNow();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", onBeforeUnload);

    const t = setTimeout(async () => {
      if (cancelled) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setBrowserOffline(true);
      }
      if (loadSavedIcpcSession()) {
        setCollabDisabledMessage(
          "Live collaborative rooms are disabled while an ICPC contest session is active in this browser.",
        );
        return;
      }
      if (!idePolicyRef.current.features["ide.collab"].visible) return;
      setCollabClient(client);
      setCollabState(client.getState());
      const returningMember = Boolean((existingToken && existingToken.length >= 16) || initialRoomKey);
      if (returningMember) {
        const cached = await loadCollabRoomSnapshot(roomId);
        if (cancelled) return;
        if (cached) {
          admittedOnce = true;
          if (cached.role) {
            cachedRoleRef.current = cached.role;
            setCachedRole(cached.role);
          }
          if (cached.dirty) {
            unsyncedOfflineRef.current = true;
            setHasUnsyncedOfflineEdits(true);
          }
          try {
            Y.applyUpdate(client.doc, cached.update, "local-cache");
            syncFiles();
            syncTrash();
          } catch {
            void clearCollabRoomSnapshot(roomId);
          }
        }
        setNeedsNamePrompt(false);
        client.connect();
        return;
      }
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`);
        if (cancelled) return;
        if (res.status === 503) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          setCollabDisabledMessage(data?.error || "Live rooms are temporarily paused.");
          return;
        }
        if (res.status === 404) {
          setCollabState({ ...client.getState(), phase: "not_found", errorMessage: "Workspace not found." });
          return;
        }
        if (res.ok) setPreviewRoom((await res.json()) as RoomInfo & { policyReadOnly?: boolean; policyMessage?: string | null });
      } catch {}
      if (!cancelled) setNeedsNamePrompt(true);
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
      persistSnapshotNow();
      if (persistTimer) clearTimeout(persistTimer);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onTelemetryPageHide);
      document.removeEventListener("visibilitychange", onTelemetryVisibility);
      emitRoomSummary();
      roomSessionTrackerRef.current = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
      unsub();
      client.doc.off("update", onDocUpdate);
      yOrder.unobserve(onOrderChange);
      yFiles.unobserveDeep(onFilesChange);
      yTrash.unobserve(onTrashChange);
      client.destroy();
      collabRef.current = null;
      setCollabClient(null);
      setCollabFiles([]);
      setCollabTrash([]);
      setPreviewRoom(null);
      unsyncedOfflineRef.current = false;
      cachedRoleRef.current = null;
      setCachedRole(null);
      setHasUnsyncedOfflineEdits(false);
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
    if (policyRunDisabled) {
      setNote({ text: ideFeatureMessage(runPolicy, "Code execution is temporarily paused by admins.") });
      return;
    }
    setShowIo(true);
    const doc = collabRef.current.doc;
    const liveCode = getFileYText(doc, file.id)?.toString() ?? file.code;
    const runnerName = collabState?.myName || savedName || "Someone";
    const expected = showExpected && file.expected.trim() ? file.expected : undefined;
    const cacheKey = `${file.language}\0${liveCode}\0${file.input}`;
    const cachedRun = lastRunRef.current;

    const startedAt = performance.now();
    const publish = (data: RunResult, runnerKind?: IdeRunnerKind) => {
      setFileRunResultInDoc(doc, file.id, { by: runnerName, at: Date.now(), language: file.language, data });
      if (runnerKind) {
        const outcome = classifyIdeRunOutcome(data);
        const timing = roomSessionTrackerRef.current?.recordRun(Date.now(), outcome);
        captureIdeEvent("ide_room_run", {
          language: file.language,
          runner_kind: runnerKind,
          outcome,
          duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
          has_expected: expected !== undefined,
          output_matched: classifyIdeOutputMatched(data, expected !== undefined),
          ...(timing ?? {}),
          code_lines_bucket: codeLinesBucket(liveCode),
          offline: typeof navigator !== "undefined" && navigator.onLine === false,
          fallback_used: runnerKind === "fallback_runner",
        });
      }
    };

    if (cachedRun && cachedRun.key === cacheKey && cachedRun.data.ok && cachedRun.data.runs[0]) {
      const r0 = cachedRun.data.runs[0];
      const baseVerdict = r0.verdict === "accepted" || r0.verdict === "wrong-answer" ? "ok" : r0.verdict;
      const verdict = baseVerdict === "ok" && expected !== undefined ? (sameOutput(r0.stdout, expected) ? "accepted" : "wrong-answer") : baseVerdict;
      publish({ ...cachedRun.data, runs: [{ ...r0, verdict, expected }] });
      return;
    }

    const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
    if (offlineNow && file.language === "java") {
      setBrowserOffline(true);
      const msg = "You're offline — reconnect to run Java (room edits are cached in this browser).";
      setNote({ text: msg });
      publish({ ok: false, error: msg });
      return;
    }

    const tryLocalCpp = async (reason: "offline" | "prefer-local" | "arena-down"): Promise<boolean> => {
      const local = await runCppInBrowser(
        liveCode,
        [{ input: file.input, ...(expected !== undefined ? { expected } : {}) }],
        {
          onProgress: (p) => {
            if (p.stage === "downloading") {
              setNote({ text: `Downloading offline C++ compiler (${Math.round(p.fraction * 100)}%)…` });
            } else if (p.stage === "pch") {
              setNote({ text: "Precompiling C++ <bits/stdc++.h>…" });
            }
          },
        },
      );
      if (local) {
        lastRunRef.current = { key: cacheKey, data: local };
        publish(local, "cpp_wasm");
        if (reason === "offline") {
          setNote({ text: "Compiled & ran offline in your browser (Clang 22 WASM)." });
        } else if (reason === "arena-down") {
          setNote({ text: "Compiled & ran locally in browser (Clang 22 WASM) — Arena is unreachable." });
        }
        return true;
      }
      return false;
    };

    setRunning(true);
    setFileRunningInDoc(doc, file.id, runnerName);
    try {
      if (file.language === "python") {
        const local = await runPythonInBrowser(liveCode, file.input, expected);
        if (local) {
          lastRunRef.current = { key: cacheKey, data: local };
          publish(local, "pyodide_local");
          return;
        }
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setBrowserOffline(true);
          const msg = "You're offline and Python's offline runtime isn't cached yet — run Python once while online to cache it.";
          setNote({ text: msg });
          publish({ ok: false, error: msg }, "pyodide_local");
          return;
        }
      }
      if (file.language === "cpp") {
        if (offlineNow) {
          setBrowserOffline(true);
          if (await tryLocalCpp("offline")) return;
          const msg = "You're offline and Offline C++ isn't cached yet — open the local IDE and click Prefs ▸ Cache offline C++ once while online.";
          setNote({ text: msg });
          publish({ ok: false, error: msg }, "cpp_wasm");
          return;
        }
        if (readPreferLocalCpp()) {
          if (await tryLocalCpp("prefer-local")) return;
        }
      }
      const primaryUrl = endpointsRef.current.runUrl;
      const outcome = await executeRemoteRun({
        primaryUrl,
        fallbackUrls: configuredFallbackRunUrls(primaryUrl),
        authToken: arenaTokenRef.current,
        payload: {
          language: file.language,
          code: liveCode,
          inputs: [{ input: file.input, ...(expected !== undefined ? { expected } : {}) }],
        } satisfies PublicRunRequest,
      });
      if (!outcome.reachable && file.language === "cpp") {
        if (await tryLocalCpp("arena-down")) return;
      }
      if (outcome.usedFallback && outcome.data.ok) {
        setNote({ text: "Ran on backup runner — Arena is currently unreachable." });
      }
      if (outcome.data.ok) lastRunRef.current = { key: cacheKey, data: outcome.data };
      publish(outcome.data, outcome.usedFallback ? "fallback_runner" : "native_worker");
    } catch {
      publish({ ok: false, error: "Couldn't reach the runner. Check your connection and try again." }, "native_worker");
    } finally {
      setRunning(false);
    }
  }, [runBusy, isViewer, policyRunDisabled, runPolicy, collabState?.myName, savedName, file, showExpected]);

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
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const startIoHeightResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = ioHeight;
    const move = (ev: PointerEvent) => setIoHeight(clampIoHeight(startH + (startY - ev.clientY)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "row-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  useEffect(() => {
    const onResize = () => setIoHeight((h) => clampIoHeight(h));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const closeMobileExplorer = useCallback((restoreFocus = false) => {
    setMobileExplorerOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (mobileExplorerBtnRef.current && mobileExplorerBtnRef.current.offsetParent !== null) {
          mobileExplorerBtnRef.current.focus();
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!mobileExplorerOpen) return;
    const focusTimer = requestAnimationFrame(() => {
      const target = mobileDrawerRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (target ?? mobileDrawerRef.current)?.focus();
    });
    const mq = window.matchMedia("(min-width: 768px)");
    const onMqChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileExplorerOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMobileExplorer(true);
      }
    };
    mq.addEventListener("change", onMqChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(focusTimer);
      mq.removeEventListener("change", onMqChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileExplorerOpen, closeMobileExplorer]);

  const startExplorerResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => setExplorerWidth(clampExplorer(ev.clientX));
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

  const activeYText =
    collabClient && file.id !== "__loading__" ? getFileYText(collabClient.doc, file.id) : null;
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

  if (policyCollabHidden) {
    const msg =
      collabDisabledMessage ||
      ideFeatureMessage(collabPolicy, "Live rooms are temporarily paused.");
    return (
      <main className="flex min-h-dvh items-center justify-center bg-page p-6 text-ink">
        <div className="window w-full max-w-md">
          <div className="window-bar">
            <span>LIVE ROOMS PAUSED</span>
          </div>
          <div className="space-y-4 p-5 font-mono text-sm">
            <h1 className="font-semibold text-title">Live rooms are currently unavailable.</h1>
            <p className="text-xs leading-relaxed text-ink">{msg}</p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={leaveRoom}
                className="border-2 border-line bg-acm px-3.5 py-1.5 text-xs font-semibold text-white shadow-[3px_3px_0_0_var(--color-shadow)] hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                ← Back to local IDE
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (showGate) {
    const gateState: CollabState = collabState ?? {
      phase: "connecting",
      synced: false,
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
        policyReadOnly={policyCollabReadOnly}
        policyMessage={policyCollabReadOnlyMessage}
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
      <header className="relative z-30 flex h-11 shrink-0 items-center gap-1 border-b-[3px] border-line bg-navy px-1.5 text-paper sm:gap-2.5 sm:px-3">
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
          className="h-8 min-w-0 max-w-[4.75rem] border-2 border-paper/40 bg-navy px-1 font-term text-lg text-paper disabled:opacity-60 sm:max-w-[8rem] md:max-w-none"
        >
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <option key={l} value={l}>{LANGUAGES[l].label}</option>
          ))}
        </select>

        <ThemeMenu />

        <button type="button" onClick={download} className="hidden h-8 shrink-0 items-center border-2 border-paper/40 px-2 font-term text-lg hover:text-phosphor md:inline-flex">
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

        <span className="ml-auto flex min-w-0 items-center gap-1 font-term text-lg sm:gap-2">
          {isViewer && <span className="hidden border-2 border-amber/70 px-1.5 py-0.5 font-pixel text-[8px] text-amber sm:inline">VIEW ONLY</span>}
          <button
            type="button"
            onClick={() => setShowRoomPanel(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1 border-2 border-phosphor px-1.5 text-phosphor hover:bg-phosphor hover:text-navy sm:gap-1.5 sm:px-2"
            title="Live room people, permissions & settings"
          >
            <span className="h-2 w-2 rounded-full bg-current" />
            <span>{collabState?.phase === "connected" ? `live · ${Math.max(1, onlineCount)}` : "connecting…"}</span>
            {pendingCount > 0 && <span className="bg-amber px-1 font-mono text-xs font-bold text-navy">+{pendingCount}</span>}
          </button>
          <button
            type="button"
            onClick={() => void copyRoomLink()}
            className="hidden h-8 shrink-0 items-center border-2 border-paper/40 px-2 hover:border-phosphor hover:text-phosphor md:inline-flex"
            title="Copy workspace invite link"
          >
            copy link
          </button>
          {!isViewer && (
            <button
              type="button"
              onClick={run}
              disabled={runBusy || policyRunDisabled}
              aria-busy={runBusy}
              title={policyRunDisabled ? ideFeatureMessage(runPolicy, "Code execution is temporarily paused.") : "Compile & run code"}
              className={`inline-flex h-8 shrink-0 items-center gap-1 border-2 px-2 font-mono text-xs font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber sm:gap-1.5 sm:px-3 ${
                policyRunDisabled
                  ? "cursor-not-allowed border-amber/70 bg-amber/20 text-amber"
                  : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-60"
              }`}
            >
              <span aria-hidden="true">{runBusy ? "⟳" : policyRunDisabled ? "⏸" : "▶"}</span>
              <span>
                {runBusy ? (
                  "RUNNING…"
                ) : policyRunDisabled ? (
                  <>
                    <span className="sm:hidden">PAUSED</span>
                    <span className="hidden sm:inline">RUN PAUSED</span>
                  </>
                ) : (
                  "RUN"
                )}
              </span>
            </button>
          )}
        </span>
      </header>

      <div aria-live="polite" aria-atomic="true">
        {(policyCollabReadOnly || policyRunDisabled) && (
          <div
            role="status"
            className="flex flex-col gap-1 border-b-2 border-line bg-amber/20 px-3 py-1.5 font-mono text-xs text-title"
          >
            {policyCollabReadOnly && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="border border-line bg-panel px-1.5 py-0.5 font-pixel text-[7px] tracking-widest text-title">
                  READ-ONLY
                </span>
                <span className="min-w-0 flex-1 text-ink">{policyCollabReadOnlyMessage}</span>
              </div>
            )}
            {policyRunDisabled && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="border border-line bg-panel px-1.5 py-0.5 font-pixel text-[7px] tracking-widest text-title">
                  RUN PAUSED
                </span>
                <span className="min-w-0 flex-1 text-ink">
                  {ideFeatureMessage(runPolicy, "Code execution is temporarily paused.")}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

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

      {mobileExplorerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Room files"
          className="fixed inset-0 z-40 flex bg-navy/55 md:hidden"
          onClick={() => closeMobileExplorer(true)}
        >
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            className="flex h-full w-[min(18rem,85vw)] flex-col border-r-[3px] border-line bg-panel shadow-[6px_0_24px_rgba(0,0,0,0.28)] outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-1 border-b border-line/20 px-3 py-2">
              <span className="font-pixel text-[8px] tracking-widest text-ink/70">FILES</span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    download();
                    setMobileExplorerOpen(false);
                  }}
                  className="border border-line/50 bg-surface px-1.5 py-0.5 font-mono text-[11px] hover:border-acm hover:text-acm"
                >
                  download
                </button>
                {!isViewer && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileExplorerOpen(false);
                        uploadRef.current?.click();
                      }}
                      className="border border-line/50 bg-surface px-1.5 py-0.5 font-mono text-[11px] hover:border-acm hover:text-acm"
                    >
                      upload
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        addFile();
                        setMobileExplorerOpen(false);
                      }}
                      className="inline-flex h-7 w-7 items-center justify-center border border-line/50 bg-surface text-sm leading-none hover:border-acm hover:text-acm"
                      aria-label="New file"
                    >
                      +
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => closeMobileExplorer(true)}
                  className="inline-flex h-7 w-7 items-center justify-center font-mono text-base text-ink/60 hover:text-acm pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                  aria-label="Close files drawer"
                >
                  ×
                </button>
              </span>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto py-1">
              {files.map((f) => {
                const filePeers = peersByFile.get(f.id) ?? [];
                return (
                  <li key={f.id}>
                    <div className={`flex items-center ${f.id === file.id ? "bg-acm/20 font-semibold" : "hover:bg-ink/5"}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveId(f.id);
                          setMobileExplorerOpen(false);
                        }}
                        className="flex min-h-10 min-w-0 flex-1 items-center gap-2 py-1.5 pl-3 pr-1 text-left font-mono text-sm"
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
                        <button
                          type="button"
                          onClick={() => {
                            setMobileExplorerOpen(false);
                            setPendingDelete(f);
                          }}
                          aria-label={`Remove ${f.name}`}
                          className="mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center font-mono text-sm text-ink/55 hover:bg-signal/15 hover:text-signal"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-end border-t-2 border-line/30 px-2.5 py-2 font-mono text-xs">
              <button
                type="button"
                onClick={() => {
                  setMobileExplorerOpen(false);
                  setShowTrash(true);
                }}
                className="inline-flex items-center gap-1.5 border border-line/40 bg-surface px-2 py-1 text-ink/85 hover:border-acm hover:text-acm"
                aria-label={`Open room trash (${collabTrash.length} deleted file${collabTrash.length === 1 ? "" : "s"})`}
              >
                <span>🗑</span>
                <span>Trash</span>
                {collabTrash.length > 0 && <span className="bg-acm px-1 text-[10px] font-bold text-white">{collabTrash.length}</span>}
              </button>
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
            <aside aria-label="Files" className="hidden shrink-0 flex-col bg-panel md:flex md:w-[min(var(--explorer),28vw)] lg:w-[var(--explorer)]" style={{ "--explorer": `${explorerWidth}px` } as React.CSSProperties}>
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

        {/* Editor + I/O: stacked with side-by-side bottom I/O on phones & tablets (<lg), side-by-side on desktop (lg+) */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        {/* Tabs + Editor */}
        <section aria-label="Editor" className="flex min-h-[46dvh] min-w-0 flex-1 flex-col md:min-h-0">
          <div role="tablist" aria-label="Open files" className="flex shrink-0 overflow-x-auto border-b-2 border-line/40 bg-panel">
            <button
              ref={mobileExplorerBtnRef}
              type="button"
              onClick={() => setMobileExplorerOpen(true)}
              aria-label="Open room files"
              title="Room files, upload & download"
              className="inline-flex shrink-0 items-center border-r border-line/30 px-2.5 py-1.5 font-mono text-xs text-ink/75 hover:bg-ink/5 hover:text-acm md:hidden"
            >
              <span aria-hidden="true">📁</span>
            </button>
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
        {showIo && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize the bottom input and output panel"
            aria-valuemin={150}
            aria-valuemax={600}
            aria-valuenow={Math.round(ioHeight)}
            tabIndex={0}
            onPointerDown={startIoHeightResize}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setIoHeight((h) => clampIoHeight(h + 24));
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setIoHeight((h) => clampIoHeight(h - 24));
              }
            }}
            className="hidden h-1.5 shrink-0 cursor-row-resize bg-line/30 hover:bg-acm focus:bg-acm md:block lg:hidden"
          />
        )}
        {showIo && <div role="separator" aria-orientation="vertical" onPointerDown={startResize} className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm lg:block" />}
        {!showIo ? (
          <>
            <div className="flex h-8 shrink-0 items-center border-t-2 border-line/40 bg-panel px-2.5 lg:hidden">
              <button type="button" onClick={() => setShowIo(true)} className="inline-flex h-6 items-center gap-1.5 font-mono text-xs font-semibold text-ink/80 hover:text-acm" aria-label="Show I/O">
                <span className="text-sm leading-none">⌃</span>
                <span className="font-pixel text-[8px] tracking-widest">I/O</span>
              </button>
            </div>
            <button type="button" onClick={() => setShowIo(true)} className="hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-l-2 border-line/40 bg-panel pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm lg:flex" aria-label="Show I/O">
              <span className="font-mono text-base leading-none">‹</span>
              <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">I/O</span>
            </button>
          </>
        ) : (
          <section aria-label="Input and output" className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-t-2 border-line/40 bg-panel md:h-[var(--io-h)] md:border-t-0 lg:h-auto lg:w-[min(var(--panel),40vw)]" style={{ "--panel": `${panel}px`, "--io-h": `${ioHeight}px` } as React.CSSProperties}>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/30 px-2.5 py-1.5">
              <div className="flex items-center gap-2">
                <span className="font-pixel text-[8px] tracking-widest text-ink/75 lg:hidden">INPUT / OUTPUT</span>
                <span aria-hidden="true" className="hidden font-pixel text-[8px] tracking-widest text-ink/70 lg:inline">INPUT</span>
                <label className="flex cursor-pointer items-center gap-1.5 py-0.5 font-mono text-[11px] text-ink/75">
                  <input type="checkbox" className="shrink-0" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} />
                  <span>compare with expected</span>
                </label>
              </div>
              <button type="button" onClick={() => setShowIo(false)} className="inline-flex h-7 w-7 items-center justify-center font-mono text-sm text-ink/60 hover:text-acm pointer-coarse:min-h-10 pointer-coarse:min-w-10" aria-label="Collapse I/O">
                <span className="lg:hidden">⌄</span>
                <span className="hidden lg:inline">›</span>
              </button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2 overflow-y-auto lg:flex lg:flex-col lg:divide-y lg:divide-line/30 lg:overflow-hidden">
              <div className="order-1 flex min-h-0 min-w-0 flex-col gap-1.5 border-r border-line/30 p-1.5 sm:p-2 lg:shrink-0 lg:flex-none lg:overflow-y-auto lg:border-r-0">
                <label htmlFor="collab-stdin" className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70 lg:sr-only">INPUT</label>
                <textarea id="collab-stdin" value={file.input} readOnly={isViewer} onChange={(e) => update({ input: e.target.value })} rows={5} spellCheck={false} placeholder="what your program reads (stdin)" className="ph-no-capture ph-mask min-h-24 w-full flex-1 resize-none border-2 border-line bg-[var(--code-bg)] p-2 font-mono text-sm outline-none focus:border-acm lg:flex-none lg:resize-y" />
              </div>
              {showExpected && (
                <div className="order-3 col-span-2 flex min-h-0 min-w-0 flex-col gap-1.5 border-t border-line/30 p-1.5 pb-12 sm:p-2 sm:pb-12 lg:order-2 lg:col-span-1 lg:shrink-0 lg:overflow-y-auto lg:border-t-0 lg:pb-2">
                  <label htmlFor="collab-expected" className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70">EXPECTED</label>
                  <textarea id="collab-expected" value={file.expected} readOnly={isViewer} onChange={(e) => update({ expected: e.target.value })} rows={3} spellCheck={false} placeholder="expected output" className="ph-no-capture ph-mask w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono text-sm outline-none focus:border-acm" />
                  <CompareOptionsBar value={compareOpts} onChange={updateCompareOpts} />
                </div>
              )}
              <div aria-live="polite" className="ph-no-capture ph-mask order-2 flex min-h-24 min-w-0 flex-col gap-1.5 p-1.5 pb-12 sm:p-2 sm:pb-12 md:min-h-0 lg:order-3 lg:flex-1 lg:overflow-y-auto">
                <div className="flex shrink-0 items-center justify-between gap-2">
                  <p className="font-pixel text-[8px] leading-none tracking-widest text-ink/70">OUTPUT</p>
                  {file.runningBy ? (
                    <span className="truncate font-mono text-xs text-acm">{file.runningBy} is running…</span>
                  ) : activeResult ? (
                    <span className="truncate font-mono text-[11px] text-ink/60">run by {activeResult.by}</span>
                  ) : null}
                </div>
                <div className="min-h-0 flex-1 space-y-2">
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
              </div>
            </div>
          </section>
        )}
        </div>
      </div>

      {/* Status bar */}
      {(() => {
        const isDisconnectedWithFiles =
          (browserOffline ||
            collabState?.phase === "reconnecting" ||
            (collabState?.phase === "connecting" && collabFiles.length > 0)) &&
          collabFiles.length > 0;
        return (
          <footer className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-acm px-3 py-1 font-mono text-xs text-white">
            <span>{LANGUAGES[file.language].label}</span>
            {browserOffline ? (
              <span className="truncate font-semibold text-amber">
                <span className="md:hidden">Offline · saved</span>
                <span className="hidden md:inline">
                  {hasUnsyncedOfflineEdits
                    ? "LIVE · offline · edits cached locally"
                    : "LIVE · offline · cached locally"}
                </span>
              </span>
            ) : collabState?.phase === "reconnecting" ||
              (collabState?.phase === "connecting" && collabFiles.length > 0) ? (
              <span className="truncate font-semibold text-amber">
                <span className="md:hidden">Reconnecting…</span>
                <span className="hidden md:inline">
                  {hasUnsyncedOfflineEdits
                    ? "LIVE · reconnecting… · edits cached locally"
                    : "LIVE · reconnecting…"}
                </span>
              </span>
            ) : (
              <span className="hidden truncate md:inline">
                LIVE · {collabState?.room?.title || "Shared Workspace"} · {collabFiles.length} file
                {collabFiles.length === 1 ? "" : "s"}
              </span>
            )}
            {(isDisconnectedWithFiles || hasUnsyncedOfflineEdits) && collabFiles.length > 0 && (
              <button
                type="button"
                onClick={saveLocalCopy}
                className="border border-white/60 px-2 py-0.5 text-[11px] font-semibold hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
                title="Copy all room files into your local IDE workspace"
              >
                Save local copy
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRoomPanel(true)}
              className="ml-auto hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              {browserOffline
                ? `${effectiveRole ? `${effectiveRole} · ` : ""}offline`
                : `${collabState?.role ? `${collabState.role} · ` : ""}${Math.max(1, onlineCount)} online`}
            </button>
            <a
              href="https://psutacm.com"
              className="hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              PSUT ACM
            </a>
          </footer>
        );
      })()}

      {showRoomPanel && collabState && (
        <RoomPanelModal
          state={collabState}
          roomUrl={`${typeof window !== "undefined" ? window.location.origin : ""}/r/${roomId}`}
          policyReadOnly={policyCollabReadOnly}
          policyMessage={policyCollabReadOnlyMessage}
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
