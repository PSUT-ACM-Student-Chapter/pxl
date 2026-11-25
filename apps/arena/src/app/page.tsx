import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { TourButton } from "@/components/PxlTour";
import { Ticker } from "@/components/Ticker";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { recentUnlocks } from "@/lib/badges";
import { memberCount, recentSolves } from "@/lib/boards";
import { cachedLiveContests } from "@/lib/live";
import { LOOKS } from "@/lib/looks";
import { listNotifications, unreadNotificationCount } from "@/lib/notify";
import { syncIfStale } from "@/lib/sync";
import { currentLook } from "@/lib/theme";
import { todayFor } from "@/lib/today";
import { RecentNotifications } from "./_home/RecentNotifications";
import { TodayRetro } from "./_home/TodayRetro";

// Signed-in members land on "Today" (their Daily Gud, gitgud, week, duels).
// Everyone else gets who we are and where to go. Both end
// with what PSUT is solving right now.
export default async function Home() {
  const [user, ticker, members, live, unlocks, look] = await Promise.all([
    currentUser(),
    recentSolves(20),
    memberCount(),
    cachedLiveContests(),
    recentUnlocks(8),
    currentLook(),
    // Only checks the last sync time; the sync itself runs after the response (after()).
    syncIfStale(),
  ]);
  // On holidays PXL says so (src/lib/looks.ts).
  const greeting = look.on ? LOOKS[look.look].greeting : undefined;
  const [today, recentNotifs, unreadNotifs] = await Promise.all([
    user?.cfHandle ? todayFor(user.id) : null,
    user ? listNotifications(user.id, { limit: 5 }) : [],
    user ? unreadNotificationCount(user.id) : 0,
  ]);

  return (
    <div className="space-y-10">
      {live.length > 0 && (
        <Link href="/live" className="crt block px-4 py-3 text-xl hover:brightness-125">
          <span className="blink text-signal">●</span> LIVE NOW: {live.map((c) => c.name).join(" + ")} · watch PSUT fight it out ▶
        </Link>
      )}

      {today && user?.cfHandle ? (
        <TodayRetro handle={user.cfHandle} t={today} greeting={greeting} />
      ) : (
        <section className="grid items-center gap-8 md:grid-cols-[1fr_auto]">
          <div className="space-y-5">
            <h1 className="font-pixel text-xl leading-relaxed text-title sm:text-2xl">
              Solve. Climb. <span className="text-acm">Duel.</span>
            </h1>
            <p className="max-w-prose text-lg leading-relaxed">
              The PSUT scoreboard for Codeforces. Roll a GIT GUD quest and earn points for every problem you crack, race
              the Daily Gud, then challenge a friend to a 1v1 with real CPC scoring.
            </p>
            <div className="flex flex-wrap gap-3">
              {user ? (
                user.cfHandle ? (
                  <>
                    <Link href="/gitgud" className="btn btn-danger">▶ GIT GUD</Link>
                    <Link href="/duels" className="btn">⚔ START A DUEL</Link>
                    <Link href="/leaderboard" className="btn btn-ghost">▤ SCOREBOARDS</Link>
                  </>
                ) : (
                  <>
                    <Link href="/me" className="btn">▶ LINK YOUR HANDLE</Link>
                    <Link href="/leaderboard" className="btn btn-ghost">▤ SCOREBOARDS</Link>
                  </>
                )
              ) : (
                <>
                  <Link href="/login" className="btn">▶ PRESS START</Link>
                  <TourButton />
                  <Link href="/leaderboard" className="btn btn-ghost">▤ SCOREBOARDS</Link>
                </>
              )}
            </div>
            <p className="font-term text-xl text-acm-dark">&gt; {members} PSUT player{members === 1 ? "" : "s"} in the arena</p>
          </div>
          <div className="flex flex-col items-center gap-3">
            <div className="crt max-w-64 px-4 py-2 text-xl break-words">
              <span>PXL: {greeting ?? (user?.cfHandle ? `ready, ${user.cfHandle}?` : "ready player 1?")}</span>
              <span className="blink">_</span>
            </div>
            <Pxl size={180} mood="happy" />
          </div>
        </section>
      )}

      {user && <RecentNotifications items={recentNotifs} unread={unreadNotifs} />}

      <Window title="LIVE_FEED.LOG" bodyClassName="p-0">
        <Ticker items={ticker} unlocks={unlocks} limit={20} />
      </Window>
    </div>
  );
}
