// Per-tab Arena target selection so developers can use the live IDE against
// dev-arena.psutacm.com and contestants can target judge.psutacm.com cleanly
// without mixing prod/dev/judge workspaces.

import { ARENA_TOKEN_KEY, arenaOriginFromRunUrl } from "./contest-mode";

export const DEV_ARENA_ORIGIN = "https://dev-arena.psutacm.com";
export const JUDGE_ARENA_ORIGIN = "https://judge.psutacm.com";
export const ARENA_TARGET_SESSION_KEY = "pxl-ide:arena-target";

export type ArenaTarget = "default" | "dev" | "judge";

export type ArenaEndpoints = {
  target: ArenaTarget;
  arenaOrigin: string;
  runUrl: string;
  isDevArena: boolean;
  isJudgePortal: boolean;
};

export type WorkspaceStorageKeys = {
  files: string;
  folders: string;
  openTabs: string;
  trash: string;
  active: string;
  templates: string;
  arenaToken: string;
  arenaAuthMeta: string;
  autoSignInPaused: string;
  deletedTombstones: string;
  lastUserId: string;
  lastSyncedFp: string;
};

/** Parse an explicit `arena=dev`, `arena=judge`, or `arena=prod|default` flag from URL search or hash. */
export function parseArenaTargetParam(search: string, hash: string): ArenaTarget | null {
  const fromRaw = (raw: string): ArenaTarget | null => {
    const clean = raw.replace(/^[?#]/, "");
    if (!clean) return null;
    const val = new URLSearchParams(clean).get("arena")?.trim().toLowerCase();
    if (val === "dev") return "dev";
    if (val === "judge") return "judge";
    if (val === "prod" || val === "default") return "default";
    return null;
  };
  return fromRaw(hash) ?? fromRaw(search);
}

/** Resolve the active Arena target for this tab (URL param beats sessionStorage). */
export function resolveInitialArenaTarget(search: string, hash: string, storedSessionValue: string | null): ArenaTarget {
  const explicit = parseArenaTargetParam(search, hash);
  if (explicit) return explicit;
  if (storedSessionValue === "dev") return "dev";
  if (storedSessionValue === "judge") return "judge";
  return "default";
}

/** Resolve Arena origin + runner URL from a target and build-time default run URL. */
export function resolveArenaEndpoints(target: ArenaTarget, defaultRunUrl: string): ArenaEndpoints {
  if (target === "dev") {
    return {
      target: "dev",
      arenaOrigin: DEV_ARENA_ORIGIN,
      runUrl: `${DEV_ARENA_ORIGIN}/api/ide/public-run`,
      isDevArena: true,
      isJudgePortal: false,
    };
  }
  if (target === "judge") {
    return {
      target: "judge",
      arenaOrigin: JUDGE_ARENA_ORIGIN,
      runUrl: `${JUDGE_ARENA_ORIGIN}/api/ide/public-run`,
      isDevArena: false,
      isJudgePortal: true,
    };
  }
  const arenaOrigin = arenaOriginFromRunUrl(defaultRunUrl);
  return {
    target: "default",
    arenaOrigin,
    runUrl: defaultRunUrl,
    isDevArena: arenaOrigin === DEV_ARENA_ORIGIN,
    isJudgePortal: arenaOrigin === JUDGE_ARENA_ORIGIN,
  };
}

/** Namespace local workspace + auth keys when targeting dev-arena or judge portal so files never mix. */
export function storageKeysForTarget(target: ArenaTarget): WorkspaceStorageKeys {
  if (target === "dev") {
    return {
      files: "pxl-ide:dev:files",
      folders: "pxl-ide:dev:folders",
      openTabs: "pxl-ide:dev:open-tabs",
      trash: "pxl-ide:dev:trash",
      active: "pxl-ide:dev:active",
      templates: "pxl-ide:dev:templates",
      arenaToken: "pxl-ide:dev:arena-token",
      arenaAuthMeta: "pxl-ide:dev:arena-auth-meta",
      autoSignInPaused: "pxl-ide:dev:auto-signin-paused",
      deletedTombstones: "pxl-ide:dev:deleted-tombstones",
      lastUserId: "pxl-ide:dev:last-user-id",
      lastSyncedFp: "pxl-ide:dev:last-synced-fp",
    };
  }
  if (target === "judge") {
    return {
      files: "pxl-ide:judge:files",
      folders: "pxl-ide:judge:folders",
      openTabs: "pxl-ide:judge:open-tabs",
      trash: "pxl-ide:judge:trash",
      active: "pxl-ide:judge:active",
      templates: "pxl-ide:judge:templates",
      arenaToken: "pxl-ide:judge:arena-token",
      arenaAuthMeta: "pxl-ide:judge:arena-auth-meta",
      autoSignInPaused: "pxl-ide:judge:auto-signin-paused",
      deletedTombstones: "pxl-ide:judge:deleted-tombstones",
      lastUserId: "pxl-ide:judge:last-user-id",
      lastSyncedFp: "pxl-ide:judge:last-synced-fp",
    };
  }
  return {
    files: "pxl-ide:files",
    folders: "pxl-ide:folders",
    openTabs: "pxl-ide:open-tabs",
    trash: "pxl-ide:trash",
    active: "pxl-ide:active",
    templates: "pxl-ide:templates",
    arenaToken: ARENA_TOKEN_KEY,
    arenaAuthMeta: "pxl-ide:arena-auth-meta",
    autoSignInPaused: "pxl-ide:auto-signin-paused",
    deletedTombstones: "pxl-ide:deleted-tombstones",
    lastUserId: "pxl-ide:last-user-id",
    lastSyncedFp: "pxl-ide:last-synced-fp",
  };
}

/** Remove `arena` from a query string so copied URLs don't leak dev/judge target flags. */
export function stripArenaSearchParam(search: string): string {
  const clean = search.replace(/^\?/, "");
  if (!clean) return "";
  const params = new URLSearchParams(clean);
  if (!params.has("arena")) return search;
  params.delete("arena");
  const next = params.toString();
  return next ? `?${next}` : "";
}

export function readSessionArenaTarget(): string | null {
  try {
    return sessionStorage.getItem(ARENA_TARGET_SESSION_KEY);
  } catch {
    return null;
  }
}

export function writeSessionArenaTarget(target: ArenaTarget): void {
  try {
    if (target === "dev" || target === "judge") sessionStorage.setItem(ARENA_TARGET_SESSION_KEY, target);
    else sessionStorage.removeItem(ARENA_TARGET_SESSION_KEY);
  } catch {}
}
