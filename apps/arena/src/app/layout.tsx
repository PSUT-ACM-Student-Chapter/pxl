import type { Metadata } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { and, eq, sql } from "drizzle-orm";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
import { MobileMenu } from "@/components/MobileMenu";
import { type NavBadges, SiteNav } from "@/components/SiteNav";
import { getAnnouncement } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { dailySolvedToday } from "@/lib/daily";
import { PENDING_MINUTES } from "@/lib/duels";
import { cachedLiveContests } from "@/lib/live";
import { hasActiveQuest } from "@/lib/quests";
import { DAILY_TIERS } from "@/lib/scoring";
import { activeTraining } from "@/lib/training";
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

/** Small counters shown on the site menu (incoming duels, live rounds, GIT GUD progress). */
async function menuBadges(user: Awaited<ReturnType<typeof currentUser>>, liveCount: number): Promise<NavBadges> {
  const badges: NavBadges = { live: liveCount ? "LIVE" : undefined };
  if (!user?.cfHandle) return badges;
  const [incoming, quest, training, daily] = await Promise.all([
    incomingChallenges(user.id),
    hasActiveQuest(user.id),
    activeTraining(user.id),
    dailySolvedToday(user.id),
  ]);
  return {
    ...badges,
    incoming: incoming ? String(incoming) : undefined,
    quest: quest ? "ACTIVE" : undefined,
    training: training ? "RUN ON" : undefined,
    daily: `${daily}/${DAILY_TIERS.length}`,
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  const [live, announcement] = await Promise.all([cachedLiveContests(), getAnnouncement()]);
  const badges = await menuBadges(user, live.length);
  const navUser = user ? { handle: user.cfHandle, isAdmin: user.isAdmin } : null;
  const nav = <SiteNav user={navUser} badges={badges} reviewsUrl={REVIEWS_URL} />;

  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`}>
      <body className="flex min-h-full flex-col font-sans antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to content
        </a>
        <header className="relative border-b-[3px] border-ink bg-navy text-paper">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-ink bg-acm">
                <span className="-rotate-45 font-pixel text-[8px] text-white">acm</span>
              </span>
              <span className="font-pixel text-[10px] leading-relaxed sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// ARENA"}</span>
              </span>
            </Link>
            <div className="ml-auto flex items-center gap-3 font-term text-xl">
              {live.length > 0 && (
                <Link href="/live" className="border-2 border-signal px-2 py-0.5 font-pixel text-[9px] text-signal hover:bg-signal hover:text-white">
                  <span className="blink">●</span> LIVE
                </Link>
              )}
              {user ? (
                <Link
                  href={user.cfHandle ? `/u/${user.cfHandle}` : "/me"}
                  className="hidden items-center gap-2 text-sky hover:text-phosphor sm:flex"
                  aria-label={user.cfHandle ? `Your profile (${user.cfHandle})` : "Link your Codeforces handle"}
                >
                  {user.cfHandle && <Avatar seed={user.cfHandle} size={26} />}
                  <span>{user.cfHandle ?? "link handle"}</span>
                </Link>
              ) : (
                <Link href="/login" className="btn !px-3 !py-2 !text-[9px]">
                  SIGN IN
                </Link>
              )}
              <Suspense>
                <MobileMenu>{nav}</MobileMenu>
              </Suspense>
            </div>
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
        <div className="mx-auto flex w-full max-w-6xl flex-1 gap-8 px-4 py-8">
          <aside className="hidden w-60 shrink-0 lg:block">
            <div className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto pr-1 pb-2">
              <Suspense>{nav}</Suspense>
            </div>
          </aside>
          <main id="main" className="min-w-0 flex-1">
            {children}
          </main>
        </div>
        <footer className="border-t-[3px] border-ink bg-ink px-4 py-4 text-center font-term text-lg text-phosphor">
          <p>
            PSUT ACM apps: <span className="text-paper">ARENA</span> ·{" "}
            <a href={REVIEWS_URL} rel="noreferrer noopener" className="underline hover:text-paper">REVIEWS ↗</a>
          </p>
          <p>
            &gt; arena knows your handle. reviews doesn&apos;t know you exist. they don&apos;t talk.
            <span className="blink">_</span> <Link href="/privacy" className="underline hover:text-paper">privacy</Link>
          </p>
        </footer>
      </body>
    </html>
  );
}
