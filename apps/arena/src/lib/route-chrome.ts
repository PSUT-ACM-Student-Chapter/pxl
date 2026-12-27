const CHROMELESS_JUDGE_RE = /^\/icpc\/[^/]+\/judge(?:\/|$)/;
const CHROMELESS_STAGE_RE = /^\/contests\/[^/]+\/stage(?:\/|$)/;

/**
 * Returns true for focused full-workspace routes (such as the ICPC Judge Console
 * and Live Stage Mode) that render without global Arena navigation chrome.
 *
 * Kept in a shared pure module (not `"use client"`) so both Server Components
 * (e.g. `RootLayout`) and Client Components (`RouteChromeShell`) can call it.
 */
export function isChromelessArenaRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return CHROMELESS_JUDGE_RE.test(pathname) || CHROMELESS_STAGE_RE.test(pathname);
}
