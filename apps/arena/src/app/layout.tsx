import type { Metadata } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
import { HeaderLink } from "@/components/HeaderLink";
import { HelpLink } from "@/components/HelpLink";
import { getAnnouncement } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { PENDING_MINUTES } from "@/lib/duels";
import { cachedLiveContests } from "@/lib/live";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "PXL Arena · ACM PSUT",
  description: "Codeforces scoreboards and 1v1 duels for PSUT students, by the PSUT ACM Student Chapter.",
};

// The anonymous lecture-review app, same chapter, deliberately separate (see README "Privacy rules").
const REVIEWS_URL = process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com/";

async function incomingChallenges(userId: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(duels)
    .where(
      and(
        eq(duels.opponentId, userId),
        eq(duels.status, "pending"),
        sql`${duels.createdAt} > now() - make_interval(mins => ${PENDING_MINUTES})`,
      ),
    );
  return n;
}

const ANNOUNCEMENT_TONE: Record<string, string> = { info: "bg-sky", celebrate: "bg-phosphor", warning: "bg-amber" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  const [incoming, live, announcement] = await Promise.all([user ? incomingChallenges(user.id) : 0, cachedLiveContests(), getAnnouncement()]);
  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`}>
      <body className="flex min-h-full flex-col font-sans antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to content
        </a>
        <header className="border-b-[3px] border-ink bg-navy text-paper">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-ink bg-acm">
                <span className="-rotate-45 font-pixel text-[8px] text-white">acm</span>
              </span>
              <span className="font-pixel text-[10px] leading-relaxed sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// ARENA"}</span>
              </span>
            </Link>
            <nav aria-label="Site" className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 font-term text-xl">
              <HeaderLink href="/live" className={live.length ? "text-signal" : ""}>
                {live.length ? (
                  <>
                    <span className="blink">●</span> LIVE
                  </>
                ) : (
                  "live"
                )}
              </HeaderLink>
              <HeaderLink href="/leaderboard">scoreboards</HeaderLink>
              <HeaderLink href="/gitgud" className="text-amber">
                git gud
              </HeaderLink>
              <HeaderLink href="/minidiv">mini div</HeaderLink>
              <HeaderLink href="/contests">contests</HeaderLink>
              <HeaderLink href="/ide">ide</HeaderLink>
              {/* Sister app. noreferrer: Reviews never learns which Arena page (or profile) you came from. */}
              <a href={REVIEWS_URL} rel="noreferrer noopener" className="hover:text-phosphor" title="PXL Reviews: anonymous lecture reviews">
                reviews ↗
              </a>
              <HeaderLink href="/duels" className="relative">
                duels
                {incoming > 0 && (
                  <span className="absolute -top-2 -right-4 grid h-5 min-w-5 place-items-center border-2 border-ink bg-signal px-1 font-pixel text-[8px] text-white">
                    {incoming}
                  </span>
                )}
              </HeaderLink>
              <HelpLink className="border-b-[3px] border-transparent pb-0.5 hover:text-phosphor">help ?</HelpLink>
              {user ? (
                <HeaderLink
                  href={user.cfHandle ? `/u/${user.cfHandle}` : "/me"}
                  className="flex items-center gap-2 text-sky"
                  label={user.cfHandle ? `Your profile (${user.cfHandle})` : "Link your Codeforces handle"}
                >
                  {user.cfHandle && <Avatar seed={user.cfHandle} size={26} equipped={user.equipped} />}
                  <span>{user.cfHandle ?? "link handle"} ▶</span>
                </HeaderLink>
              ) : (
                <HeaderLink href="/login" className="text-sky">
                  login ▶
                </HeaderLink>
              )}
            </nav>
          </div>
        </header>
        <div className="checker" aria-hidden />
        {announcement && (
          // Set by admins in /admin → ANNOUNCEMENT.
          <aside aria-label="Announcement" className={`border-b-[3px] border-ink ${ANNOUNCEMENT_TONE[announcement.tone] ?? "bg-sky"}`}>
            <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 font-term text-xl">
              <span aria-hidden>📣</span>
              <span className="min-w-0 flex-1">{announcement.text}</span>
              {announcement.link && (
                <a href={announcement.link} rel="noopener noreferrer" className="chip">
                  OPEN ↗
                </a>
              )}
            </p>
          </aside>
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
          {children}
        </main>
        <footer className="border-t-[3px] border-ink bg-ink px-4 py-4 text-center font-term text-lg text-phosphor">
          <p>
            PSUT ACM apps: <span className="text-paper">ARENA</span> ·{" "}
            <a href={REVIEWS_URL} rel="noreferrer noopener" className="underline hover:text-paper">REVIEWS ↗</a>
          </p>
          <p>
            &gt; arena knows your handle. reviews doesn&apos;t know you exist. they don&apos;t talk.
            <span className="blink">_</span> <Link href="/privacy" className="underline hover:text-paper">privacy</Link> ·{" "}
            <HelpLink className="underline hover:text-paper">suggest an add-on / report a bug</HelpLink>
          </p>
        </footer>
      </body>
    </html>
  );
}
