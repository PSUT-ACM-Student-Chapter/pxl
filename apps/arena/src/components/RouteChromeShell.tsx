"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

const CHROMELESS_JUDGE_RE = /^\/icpc\/[^/]+\/judge(?:\/|$)/;

export function isChromelessArenaRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return CHROMELESS_JUDGE_RE.test(pathname);
}

/**
 * Hides global Arena chrome (top navbar, banners, footer, mobile tabs) on focused
 * full-workspace routes like the ICPC Judge Console while remaining SSR-matched and
 * reactive across client-side `<Link>` navigations.
 */
export function ArenaRouteChrome({
  initialPathname,
  children,
}: {
  initialPathname: string;
  children: ReactNode;
}) {
  const pathname = usePathname() || initialPathname;
  if (isChromelessArenaRoute(pathname)) return null;
  return <>{children}</>;
}

/**
 * Full-bleed `<main>` container on focused full-workspace routes like the Judge Console,
 * standard centered `max-w-6xl` container elsewhere.
 */
export function ArenaRouteMain({
  initialPathname,
  hasMobileTabs = true,
  children,
}: {
  initialPathname: string;
  hasMobileTabs?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname() || initialPathname;
  const chromeless = isChromelessArenaRoute(pathname);
  return (
    <main
      id="main"
      className={
        chromeless
          ? "w-full max-w-none flex-1 px-2.5 py-2 sm:px-4 sm:py-3 print:max-w-none print:p-0"
          : `mx-auto w-full max-w-6xl flex-1 px-3 py-4 sm:px-4 sm:py-7 print:max-w-none print:p-0${
              hasMobileTabs ? " pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-7" : ""
            }`
      }
    >
      {children}
    </main>
  );
}
