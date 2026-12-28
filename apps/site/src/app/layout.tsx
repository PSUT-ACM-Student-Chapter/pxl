import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { ARENA_URL, REVIEWS_URL, SOCIAL } from "@/data/site";
import { readPostHogConfig } from "@pxl/analytics/config";
import { ArenaAccountPill } from "@/components/ArenaAccountPill";
import { LookFx } from "@/components/LookFx";
import { PostHogAnalytics } from "@/components/PostHogAnalytics";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });

const DESCRIPTION =
  "The ACM Student Chapter at Princess Sumaya University for Technology: competitive programming trainings, Coding Marathons, tech talks, and ICPC, ACPC and IEEEXtreme champions since 2014.";

export const metadata: Metadata = {
  metadataBase: new URL("https://psutacm.com"),
  title: "ACM PSUT Student Chapter",
  description: DESCRIPTION,
  openGraph: {
    title: "ACM PSUT Student Chapter",
    description: DESCRIPTION,
    url: "https://psutacm.com",
    siteName: "ACM PSUT",
    images: [{ url: "/photos/img4.jpg", width: 1368, height: 600, alt: "PSUT teams at ACPC 2019, first and second place" }],
    type: "website",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#0b1f4b" };

const NAV = [
  ["#about", "About"],
  ["#programs", "Programs"],
  ["#fame", "Hall of Fame"],
  ["#story", "Story"],
  ["#team", "Team"],
  ["#join", "Join"],
] as const;

const CF_BEACON_TOKEN = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN?.trim();

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`}>
      <body className="flex min-h-full flex-col font-sans antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2">
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b-[3px] border-ink bg-navy text-paper">
          <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
            <Link href="/" className="flex shrink-0 items-center gap-3">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-ink bg-acm">
                <span className="-rotate-45 font-pixel text-[8px] text-white">acm</span>
              </span>
              <span className="font-pixel text-[10px] leading-relaxed sm:text-xs">
                PSUT <span className="text-phosphor">ACM</span>
              </span>
            </Link>
            <nav aria-label="Sections" className="ml-auto hidden items-center gap-x-5 font-term text-xl lg:flex">
              {NAV.map(([href, label]) => (
                <a key={href} href={href} className="hover:text-phosphor">
                  {label}
                </a>
              ))}
            </nav>
            <ArenaAccountPill arenaUrl={ARENA_URL} />
          </div>
          {/* Phones: the section links scroll sideways under the bar. */}
          <nav aria-label="Sections" className="flex gap-5 overflow-x-auto border-t-2 border-ink/40 px-4 py-1.5 font-term text-lg lg:hidden">
            {NAV.map(([href, label]) => (
              <a key={href} href={href} className="shrink-0 hover:text-phosphor">
                {label}
              </a>
            ))}
          </nav>
        </header>

        <main id="main" className="flex-1">
          {children}
        </main>

        <footer className="border-t-[3px] border-ink bg-navy text-paper">
          <div className="checker" aria-hidden />
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-[1.4fr_1fr_1fr]">
            <div className="space-y-4">
              <div className="flex items-center gap-5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/acm-psut-white.svg" alt="ACM PSUT Student Chapter" loading="lazy" decoding="async" width={144} height={48} className="h-12 w-auto" />
                <a href="https://www.psut.edu.jo/" aria-label="Princess Sumaya University for Technology">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/brand/psut.webp" alt="" loading="lazy" decoding="async" width={48} height={48} className="h-12 w-auto brightness-0 invert" />
                </a>
              </div>
              <p className="max-w-sm text-sm text-paper/80">
                The ACM Student Chapter at Princess Sumaya University for Technology, Amman, Jordan. Since 2014.
              </p>
            </div>
            <div>
              <h2 className="font-pixel text-[10px] text-phosphor">OUR APPS</h2>
              <ul className="mt-3 space-y-1.5 text-sm">
                <li>
                  <a href={ARENA_URL} className="hover:text-phosphor">PXL Arena: scoreboards & duels</a>
                </li>
                <li>
                  <a href={REVIEWS_URL} className="hover:text-phosphor">PXL Reviews: rate a lecture</a>
                </li>
                <li>
                  <a href={`${ARENA_URL}/contests`} className="hover:text-phosphor">Upcoming contests</a>
                </li>
              </ul>
            </div>
            <div>
              <h2 className="font-pixel text-[10px] text-phosphor">FOLLOW</h2>
              <ul className="mt-3 space-y-1.5 text-sm">
                {SOCIAL.map((s) => (
                  <li key={s.href}>
                    <a href={s.href} className="hover:text-phosphor" rel="noopener">
                      {s.label}
                    </a>
                  </li>
                ))}
                <li>
                  <a href="https://psutsc.acm.org/" className="hover:text-phosphor" rel="noopener">
                    Previous website
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <p className="border-t-2 border-paper/15 px-4 py-4 text-center font-term text-lg text-paper/70">
            © {new Date().getFullYear()} ACM PSUT Student Chapter · made with PXL
          </p>
        </footer>
        <LookFx />
        {(() => {
          if (process.env.NODE_ENV !== "production" && process.env.POSTHOG_ALLOW_DEV !== "1") return null;
          const posthog = readPostHogConfig();
          return posthog ? <PostHogAnalytics apiKey={posthog.apiKey} uiHost={posthog.hosts.uiHost} /> : null;
        })()}
        {CF_BEACON_TOKEN && (
          <script
            defer
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN })}
          />
        )}
      </body>
    </html>
  );
}
