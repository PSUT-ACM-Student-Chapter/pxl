// Per-tab Arena target selection so developers can use the live IDE against
// dev-arena.psutacm.com without a UI toggle or mixing prod/dev workspaces.

import { ARENA_TOKEN_KEY, arenaOriginFromRunUrl } from "./contest-mode";

export const DEV_ARENA_ORIGIN = "https://dev-arena.psutacm.com";
export const ARENA_TARGET_SESSION_KEY = "pxl-ide:arena-target";

export type ArenaTarget = "default" | "dev";

export type ArenaEndpoints = {
  target: ArenaTarget;
  arenaOrigin: string;
  runUrl: string;
  isDevArena: boolean;
};

export type WorkspaceStorageKeys = {
  files: string;
  folders: string;
  openTabs: string;
  trash: string;
  active: string;
  templates: string;
  arenaToken: string;
};

/** Parse an explicit `arena=dev` or `arena=prod|default` flag from URL search or hash. */
export function parseArenaTargetParam(search: string, hash: string): ArenaTarget | null {
  const fromRaw = (raw: string): ArenaTarget | null => {
    const clean = raw.replace(/^[?#]/, "");
    if (!clean) return null;
    const val = new URLSearchParams(clean).get("arena")?.trim().toLowerCase();
    if (val === "dev") return "dev";
    if (val === "prod" || val === "default") return "default";
    return null;
  };
  return fromRaw(hash) ?? fromRaw(search);
}

/** Resolve the active Arena target for this tab (URL param beats sessionStorage). */
export function resolveInitialArenaTarget(search: string, hash: string, storedSessionValue: string | null): ArenaTarget {
  const explicit = parseArenaTargetParam(search, hash);
  if (explicit) return explicit;
  return storedSessionValue === "dev" ? "dev" : "default";
}

/** Resolve Arena origin + runner URL from a target and build-time default run URL. */
export function resolveArenaEndpoints(target: ArenaTarget, defaultRunUrl: string): ArenaEndpoints {
  if (target === "dev") {
    return {
      target: "dev",
      arenaOrigin: DEV_ARENA_ORIGIN,
      runUrl: `${DEV_ARENA_ORIGIN}/api/ide/public-run`,
      isDevArena: true,
    };
  }
  const arenaOrigin = arenaOriginFromRunUrl(defaultRunUrl);
  return {
    target: "default",
    arenaOrigin,
    runUrl: defaultRunUrl,
    isDevArena: arenaOrigin === DEV_ARENA_ORIGIN,
  };
}

/** Namespace local workspace + auth keys when targeting dev-arena so prod files never mix. */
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
  };
}

/** Remove `arena` from a query string so copied URLs don't leak dev-arena mode. */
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
    if (target === "dev") sessionStorage.setItem(ARENA_TARGET_SESSION_KEY, "dev");
    else sessionStorage.removeItem(ARENA_TARGET_SESSION_KEY);
  } catch {}
}
