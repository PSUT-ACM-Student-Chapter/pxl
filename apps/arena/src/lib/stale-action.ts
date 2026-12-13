/**
 * Detects Next.js version-skew errors (stale Server Action IDs or JS chunks
 * after a new deployment) and safely triggers at most one automatic page reload
 * within a cooldown window so the browser picks up the new build without ever
 * entering a reload loop.
 */

export const STALE_RELOAD_KEY = "pxl:stale-reload-at";
export const STALE_RELOAD_COOLDOWN_MS = 15_000;

const STALE_PATTERNS = [
  /Failed to find Server Action/i,
  /Server Action .* was not found on the server/i,
  /failed-to-find-server-action/i,
  /Server Reference ID did not match the expected format/i,
  /Loading (?:CSS )?chunk .* failed/i,
];

function extractErrorInfo(error: unknown): { name: string; message: string } {
  if (typeof error === "string") return { name: "", message: error };
  if (error && typeof error === "object") {
    const obj = error as { name?: unknown; message?: unknown };
    return {
      name: typeof obj.name === "string" ? obj.name : "",
      message: typeof obj.message === "string" ? obj.message : "",
    };
  }
  return { name: "", message: "" };
}

export function isStaleDeploymentError(error: unknown): boolean {
  const { name, message } = extractErrorInfo(error);
  if (name === "ChunkLoadError" || name === "UnrecognizedActionError") return true;
  if (!message) return false;
  return STALE_PATTERNS.some((pattern) => pattern.test(message));
}

export function tryReloadForStaleDeployment(opts?: {
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  reload?: () => void;
  now?: number;
}): boolean {
  const now = opts?.now ?? Date.now();
  const reload = opts?.reload ?? (() => window.location.reload());

  let storage: Pick<Storage, "getItem" | "setItem"> | null;
  if (opts && "storage" in opts) {
    storage = opts.storage ?? null;
  } else {
    try {
      storage = typeof window !== "undefined" ? window.sessionStorage : null;
    } catch {
      storage = null;
    }
  }

  // Without sessionStorage we can't guard against reload loops; let the user click Reload instead.
  if (!storage) return false;

  try {
    const last = Number(storage.getItem(STALE_RELOAD_KEY) ?? 0);
    if (Number.isFinite(last) && last > 0 && now >= last && now - last < STALE_RELOAD_COOLDOWN_MS) {
      return false;
    }
    storage.setItem(STALE_RELOAD_KEY, String(now));
  } catch {
    return false;
  }

  reload();
  return true;
}
