const CHROMELESS_JUDGE_RE = /^\/icpc\/[^/]+\/judge(?:\/|$)/;

/**
 * Returns true for focused full-workspace routes (such as the ICPC Judge Console)
 * that render without global Arena navigation chrome.
 *
 * Kept in a shared pure module (not `"use client"`) so both Server Components
 * (e.g. `RootLayout`) and Client Components (`RouteChromeShell`) can call it.
 */
export function isChromelessArenaRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return CHROMELESS_JUDGE_RE.test(pathname);
}
