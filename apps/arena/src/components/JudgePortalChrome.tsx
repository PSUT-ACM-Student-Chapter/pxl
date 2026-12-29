import Link from "next/link";
import { Suspense } from "react";
import { Pxl } from "@/components/Pxl";
import { LoadingBar } from "@/components/nav/LoadingBar";
import { ThemeToggle } from "@/components/nav/ThemeToggle";

type Theme = "system" | "light" | "dark";

export type JudgePortalChromeProps = {
  theme: Theme;
  arenaUrl: string;
  ideUrl: string;
  ssoSignInUrl: string | null;
  user: {
    name: string;
    email: string;
    isStaff: boolean;
  } | null;
  children: React.ReactNode;
};

/**
 * Focused, low-footprint layout shell for `judge.psutacm.com`
 * (`ARENA_PROFILE=judge-portal` or matching `JUDGE_PORTAL_HOSTS`).
 * Keeps contestants distraction-free with zero community chrome or extra DB queries.
 */
export function JudgePortalChrome({
  theme,
  arenaUrl,
  ideUrl,
  ssoSignInUrl,
  user,
  children,
}: JudgePortalChromeProps) {
  return (
    <>
      <header className="relative z-30 bg-panel shadow-[0_3px_0_0_var(--color-shadow)] sm:sticky sm:top-0 print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            <span className="shrink-0" aria-hidden="true">
              <Pxl size={32} animate={false} />
            </span>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="border-2 border-line bg-acm-dark px-1.5 py-0.5 font-pixel text-[9px] tracking-wider text-white dark:text-console">
                  PXL JUDGE
                </span>
                <span className="hidden font-mono text-[11px] font-semibold text-ink/75 sm:inline">
                  PSUT ACM
                </span>
              </div>
              <p className="font-mono text-[11px] text-ink/75">Contest &amp; Judging Portal</p>
            </div>
          </Link>

          <nav aria-label="Judge Portal navigation" className="flex flex-wrap items-center gap-2">
            <Link href="/" className="chip text-xs">
              Contests
            </Link>
            <Link href="/judge" className="chip text-xs">
              Judge Hub
            </Link>
            <a
              href={ideUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="chip text-xs"
            >
              PXL IDE ↗
            </a>
            {user?.isStaff && (
              <a
                href={arenaUrl}
                rel="noopener noreferrer"
                className="chip text-xs"
              >
                ← Arena
              </a>
            )}
            <ThemeToggle initial={theme} variant="chip" />
            {user ? (
              <div className="flex items-center gap-1.5">
                <span
                  className="hidden border-2 border-control bg-surface px-2 py-1 font-mono text-xs font-semibold text-ink md:inline"
                  title={user.email}
                >
                  {user.name}
                  {user.isStaff ? " · Staff" : ""}
                </span>
                <form action="/auth/logout" method="post">
                  <button type="submit" className="chip text-xs">
                    Sign out
                  </button>
                </form>
              </div>
            ) : ssoSignInUrl ? (
              <a
                href={ssoSignInUrl}
                className="btn min-h-8 px-3 py-1.5 text-[10px]"
              >
                STAFF SSO
              </a>
            ) : (
              <Link href="/login" className="btn min-h-8 px-3 py-1.5 text-[10px]">
                STAFF LOGIN
              </Link>
            )}
          </nav>
        </div>
        <div className="checker" aria-hidden="true" />
        <Suspense fallback={null}>
          <LoadingBar />
        </Suspense>
      </header>

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        {children}
      </main>

      <footer className="border-t-2 border-line bg-console px-4 py-3 text-xs text-glow/85 print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 font-mono">
          <span>PXL Judge · PSUT ACM Student Chapter</span>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={arenaUrl}
              className="underline hover:text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              PXL Arena
            </a>
            <a
              href={ideUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              PXL IDE ↗
            </a>
            <Link
              href="/judge"
              className="underline hover:text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              Judge Hub
            </Link>
          </div>
        </div>
      </footer>
    </>
  );
}
