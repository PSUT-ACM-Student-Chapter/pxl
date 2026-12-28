import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Press_Start_2P } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import { ThemeToggle, type AnalyticsTheme } from "@/components/ThemeToggle";
import { currentAnalyticsUser } from "@/lib/auth";
import { arenaPublicUrl } from "@/lib/sso";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const plexSans = IBM_Plex_Sans({ weight: ["400", "500", "600", "700"], subsets: ["latin"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: {
    default: "PXL Analytics · ACM PSUT",
    template: "%s · PXL Analytics",
  },
  description: "Staff analytics, custom dashboards, and experiment insights across PSUT ACM PXL.",
  robots: { index: false, follow: false },
};

function parseThemeCookie(raw: string | undefined): AnalyticsTheme {
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "system";
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const theme = parseThemeCookie(cookieStore.get("pxl-analytics-theme")?.value);
  const user = await currentAnalyticsUser();
  const arenaUrl = arenaPublicUrl();

  return (
    <html
      lang="en"
      data-theme={theme}
      className={`${pressStart.variable} ${plexSans.variable} ${plexMono.variable} h-full`}
    >
      <body className="flex min-h-full flex-col font-sans antialiased">
        <header className="border-b-2 border-line bg-navy text-paper">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-4">
              <Link href="/" className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="mx-1 grid h-7 w-7 shrink-0 rotate-45 place-items-center border-2 border-paper/80 bg-acm-hover"
                >
                  <span className="-rotate-45 font-pixel text-[6px] text-white">pxl</span>
                </span>
                <span className="font-pixel text-[10px] leading-relaxed tracking-wide sm:text-xs">
                  PXL <span className="text-phosphor">{"// ANALYTICS"}</span>
                </span>
              </Link>
              {user && (
                <nav aria-label="Primary" className="hidden items-center gap-1 text-sm md:flex">
                  <Link
                    href="/"
                    className="px-2.5 py-1.5 font-medium text-paper/90 transition-colors hover:bg-paper/10 hover:text-phosphor"
                  >
                    Overview
                  </Link>
                  <a
                    href={`${arenaUrl}/admin?section=policy&tab=experiments`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1.5 font-medium text-paper/80 transition-colors hover:bg-paper/10 hover:text-paper"
                  >
                    Arena Admin <span aria-hidden="true">↗</span>
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </nav>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <ThemeToggle initial={theme} />
              {user ? (
                <div className="flex items-center gap-2.5">
                  <span className="hidden text-xs text-paper/80 sm:inline">
                    {user.handle ? `@${user.handle}` : user.name}
                  </span>
                  <form action="/api/auth/logout" method="POST">
                    <button
                      type="submit"
                      className="min-h-10 border-2 border-paper/35 bg-navy/60 px-3 py-1 text-xs font-medium text-paper transition-colors hover:border-signal hover:bg-signal/90"
                    >
                      Sign out
                    </button>
                  </form>
                </div>
              ) : (
                <Link
                  href="/login"
                  className="inline-flex min-h-10 items-center border-2 border-paper/50 bg-acm-hover px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-acm"
                >
                  Staff Sign In
                </Link>
              )}
            </div>
          </div>

          {user && (
            <nav
              aria-label="Mobile navigation"
              className="flex items-center gap-2 overflow-x-auto border-t border-paper/15 px-4 py-2 text-xs md:hidden"
            >
              <Link
                href="/"
                className="shrink-0 whitespace-nowrap px-2.5 py-1.5 font-medium text-paper/90 hover:bg-paper/10 hover:text-phosphor"
              >
                Overview
              </Link>
              <a
                href={`${arenaUrl}/admin?section=policy&tab=experiments`}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 whitespace-nowrap px-2.5 py-1.5 font-medium text-paper/80 hover:bg-paper/10 hover:text-paper"
              >
                Arena Admin <span aria-hidden="true">↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </nav>
          )}
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>

        <footer className="border-t-2 border-line bg-panel py-3 text-center text-xs text-ink/75">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
            <span>PXL Analytics · Staff-only workspace · Zero student PII</span>
            <a
              href={arenaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-acm-dark hover:underline"
            >
              Return to PXL Arena <span aria-hidden="true">↗</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
        </footer>
      </body>
    </html>
  );
}
