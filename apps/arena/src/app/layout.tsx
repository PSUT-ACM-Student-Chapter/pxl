import type { Metadata } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { and, eq, sql } from "drizzle-orm";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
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
const REVIEWS_URL = process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://acm-anonymous-reviews.vercel.app/";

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

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  const [incoming, live] = await Promise.all([user ? incomingChallenges(user.id) : 0, cachedLiveContests()]);
  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`}>
      <body className="flex min-h-full flex-col font-sans antialiased">
        <header className="border-b-[3px] border-ink bg-navy text-paper">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-ink bg-acm">
                <span className="-rotate-45 font-pixel text-[8px] text-white">acm</span>
              </span>
              <span className="font-pixel text-[10px] leading-relaxed sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// ARENA"}</span>
              </span>
            </Link>
            <nav className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 font-term text-xl">
              <Link href="/live" className={live.length ? "text-signal hover:text-phosphor" : "hover:text-phosphor"}>
                {live.length ? (
                  <>
                    <span className="blink">●</span> LIVE
                  </>
                ) : (
                  "live"
                )}
              </Link>
              <Link href="/leaderboard" className="hover:text-phosphor">scoreboards</Link>
              <Link href="/gitgud" className="text-amber hover:text-phosphor">git gud</Link>
              <Link href="/minidiv" className="hover:text-phosphor">mini div</Link>
              <Link href="/contests" className="hover:text-phosphor">contests</Link>
              {/* Sister app. noreferrer: Reviews never learns which Arena page (or profile) you came from. */}
              <a href={REVIEWS_URL} rel="noreferrer noopener" className="hover:text-phosphor" title="PXL Reviews: anonymous lecture reviews">
                reviews ↗
              </a>
              <Link href="/duels" className="relative hover:text-phosphor">
                duels
                {incoming > 0 && (
                  <span className="absolute -top-2 -right-4 grid h-5 min-w-5 place-items-center border-2 border-ink bg-signal px-1 font-pixel text-[8px] text-white">
                    {incoming}
                  </span>
                )}
              </Link>
              {user ? (
                <Link
                  href={user.cfHandle ? `/u/${user.cfHandle}` : "/me"}
                  className="flex items-center gap-2 text-sky hover:text-phosphor"
                  aria-label={user.cfHandle ? `Your profile (${user.cfHandle})` : "Link your Codeforces handle"}
                >
                  {user.cfHandle && <Avatar seed={user.cfHandle} size={26} />}
                  <span>{user.cfHandle ?? "link handle"} ▶</span>
                </Link>
              ) : (
                <Link href="/login" className="text-sky hover:text-phosphor">login ▶</Link>
              )}
            </nav>
          </div>
        </header>
        <div className="checker" aria-hidden />
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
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
