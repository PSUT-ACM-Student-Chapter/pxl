const CHROMELESS_JUDGE_RE = /^\/icpc\/[^/]+\/judge(?:\/|$)/;
const CHROMELESS_ICPC_STAGE_RE = /^\/icpc\/[^/]+\/(?:scoreboard|resolver)(?:\/|$)/;
const CHROMELESS_STAGE_RE = /^\/contests\/[^/]+\/stage(?:\/|$)/;

const PRACTICE_FOCUS_EXACT = new Set(["/daily", "/hiit", "/gitgud"]);
const PRACTICE_TRAINING_LECTURE_RE = /^\/training\/[^/]+\/lecture\/[^/]+$/;
const TRAINING_EXCLUDED_SEGMENTS = new Set(["announce", "manage", "resources"]);

/** HTML `data-focus-mode` dataset key synced by `FocusModeShell`, `ArenaNavShell`, and `RootLayout`. */
export const FOCUS_MODE_DATA_KEY = "focusMode" as const;

/**
 * Returns true for focused full-workspace routes (such as the ICPC Judge Console,
 * Hall Projector Scoreboard, Closing-Ceremony Resolver, and Live Stage Mode) that
 * render without global Arena navigation chrome.
 *
 * Kept in a shared pure module (not `"use client"`) so both Server Components
 * (e.g. `RootLayout`) and Client Components (`RouteChromeShell`) can call it.
 */
export function isChromelessArenaRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    CHROMELESS_JUDGE_RE.test(pathname) ||
    CHROMELESS_ICPC_STAGE_RE.test(pathname) ||
    CHROMELESS_STAGE_RE.test(pathname)
  );
}

/**
 * Normalize a pathname in linear O(n) time by stripping any query/hash suffix
 * and trailing slashes (preserving root `"/"` even for `"///"`).
 */
export function cleanPathname(pathname: string | null | undefined): string {
  if (!pathname) return "";
  let end = pathname.length;
  const qIdx = pathname.indexOf("?");
  if (qIdx !== -1 && qIdx < end) end = qIdx;
  const hIdx = pathname.indexOf("#");
  if (hIdx !== -1 && hIdx < end) end = hIdx;
  while (end > 1 && pathname.charCodeAt(end - 1) === 47) end -= 1;
  return pathname.slice(0, end);
}

/**
 * Returns true on Practice Focus Mode routes (`/daily`, `/hiit`, `/gitgud`,
 * and `/training/[track]/lecture/[id]`), where the user's "Calm / Zen Practice"
 * preference (`pxl-zen=1`) auto-activates Focus Mode.
 */
export function isPracticeFocusRoute(pathname: string | null | undefined): boolean {
  const path = cleanPathname(pathname);
  if (!path) return false;
  if (PRACTICE_FOCUS_EXACT.has(path)) return true;
  if (PRACTICE_TRAINING_LECTURE_RE.test(path)) {
    const seg = path.split("/")[2] ?? "";
    return Boolean(seg) && !TRAINING_EXCLUDED_SEGMENTS.has(seg);
  }
  return false;
}

/**
 * Decides whether `RootLayout` should pre-apply `<html data-focus-mode="on">` on SSR
 * so Zen Practice opens with zero CLS without flashing hidden chrome on sub-views
 * that intentionally mount unfocused (e.g., `/daily?day=...`, `/gitgud?tab=sheet`,
 * or `/gitgud` before a Codeforces handle is linked).
 */
export function shouldPreApplyPracticeFocus({
  pathname,
  search,
  hasCfHandle,
}: {
  pathname: string | null | undefined;
  search?: string | null;
  hasCfHandle: boolean;
}): boolean {
  const path = cleanPathname(pathname);
  if (!isPracticeFocusRoute(path)) return false;
  const params = search ? new URLSearchParams(search) : null;
  if (path === "/daily" && params?.get("day")) return false;
  if (path === "/gitgud") {
    if (!hasCfHandle) return false;
    const tab = params?.get("tab");
    if (tab && tab !== "quest") return false;
  }
  return true;
}
