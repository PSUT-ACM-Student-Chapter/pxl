import Link from "next/link";
import { BoardTable } from "@/components/BoardTable";
import { Pxl } from "@/components/Pxl";
import { Ticker } from "@/components/Ticker";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { recentUnlocks } from "@/lib/badges";
import { board, memberCount, recentSolves, wakeUpQuest } from "@/lib/boards";
import { problemUrl } from "@/lib/cf";
import { dailyView } from "@/lib/daily";
import { cachedLiveContests } from "@/lib/live";
import { activeQuest, weekGp } from "@/lib/quests";
import { syncIfStale } from "@/lib/sync";

export default async function Home() {
  await syncIfStale();
  const [user, week, duelists, ticker, members, live, unlocks] = await Promise.all([
    currentUser(),
    board("gg-week"),
    board("duel"),
    recentSolves(10),
    memberCount(),
    cachedLiveContests(),
    recentUnlocks(6),
  ]);
  const quest = user?.cfHandle ? await wakeUpQuest(user.id, user.cfRating) : null;
  const [active, gpWeek, daily] = await Promise.all([
    user?.cfHandle ? activeQuest(user.id) : null,
    user?.cfHandle ? weekGp(user.id) : { gp: 0, n: 0 },
    dailyView(user?.id),
  ]);

  return (
    <div className="space-y-10">
      {live.length > 0 && (
        <Link href="/live" className="crt block px-4 py-3 text-xl hover:brightness-125">
          <span className="blink text-signal">●</span> LIVE NOW: {live.map((c) => c.name).join(" + ")} · watch PSUT fight it out ▶
        </Link>
      )}

      {quest && (
        <Window title="WAKE_UP.EXE">
          <div className="flex flex-wrap items-center gap-4">
            <Pxl mood="sleep" size={56} animate={false} />
            <div className="min-w-0 flex-1">
              <p className="font-term text-xl">
                &gt; zzz… oh!{" "}
                {quest.days == null ? "you haven't solved anything yet." : `${quest.days} days since your last solve.`} PXL
                missed you.
              </p>
              {quest.problem && (
                <p className="mt-1">
                  Warm-up quest:{" "}
                  <a href={problemUrl(quest.problem.key)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                    {quest.problem.key.replace("-", "")} · {quest.problem.name}
                  </a>{" "}
                  ({quest.problem.rating})
                </p>
              )}
            </div>
          </div>
        </Window>
      )}

      <section className="grid items-center gap-8 md:grid-cols-[1fr_auto]">
        <div className="space-y-5">
          <h1 className="font-pixel text-xl leading-relaxed text-navy sm:text-2xl">
            Solve. Climb. <span className="text-acm">Duel.</span>
          </h1>
          <p className="max-w-prose">
            The PSUT leaderboard for Codeforces. Every problem you solve earns points, and harder problems{" "}
            <em>for you</em> earn more, so a newbie and a master can fight for the same weekly crown. Then challenge a
            friend to a 1v1 race with real CPC scoring.
          </p>
          <div className="flex flex-wrap gap-3">
            {user ? (
              user.cfHandle ? (
                <>
                  <Link href="/duels" className="btn">⚔ START A DUEL</Link>
                  <Link href="/leaderboard" className="btn btn-ghost">▤ BOARDS</Link>
                </>
              ) : (
                <Link href="/me" className="btn">▶ LINK YOUR HANDLE</Link>
              )
            ) : (
              <>
                <Link href="/login" className="btn">▶ PRESS START</Link>
                <Link href="/leaderboard" className="btn btn-ghost">▤ BOARDS</Link>
              </>
            )}
          </div>
          <p className="font-term text-xl text-acm-dark">&gt; {members} PSUT player{members === 1 ? "" : "s"} in the arena</p>
        </div>
        <div className="flex flex-col items-center gap-3">
          <div className="crt max-w-64 px-4 py-2 text-xl break-all">
            <span>PXL: {user?.cfHandle ? `ready, ${user.cfHandle}?` : "ready player 1?"}</span>
            <span className="blink">_</span>
          </div>
          <Pxl size={180} mood="happy" />
        </div>
      </section>

      <Window title="GIT_GUD.EXE">
        <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-1">
            {active ? (
              <p className="font-term text-xl">
                &gt; active quest:{" "}
                <span className="font-semibold">
                  {active.problemKey.replace("-", "")} · {active.problemName}
                </span>{" "}
                [{active.problemRating}]
              </p>
            ) : (
              <p className="font-term text-xl">&gt; no active quest. roll a problem you&apos;ve never solved and earn GP.</p>
            )}
            <p className="font-term text-xl text-acm-dark">
              &gt; DAILY GUD #{daily.number}:{" "}
              {daily.tiers.reduce((n, t) => n + t.solvers.length, 0)} solve{daily.tiers.reduce((n, t) => n + t.solvers.length, 0) === 1 ? "" : "s"} so far ·
              this week {gpWeek.gp} GP
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/gitgud" className="btn btn-danger">{active ? "▶ BACK TO MY QUEST" : "▶ GIT GUD"}</Link>
            <Link href="/gitgud?tab=daily" className="btn btn-ghost">DAILY GUD</Link>
          </div>
        </div>
      </Window>

      <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
        <Window title="GITGUDDERS · THIS WEEK">
          <BoardTable rows={week} unit="GP" highlight={user?.id} limit={8} />
          <p className="mt-4 flex flex-wrap gap-x-4 font-term text-xl">
            <Link href="/leaderboard" className="text-acm-dark hover:underline">all boards ▶</Link>
            <Link href="/wrapup" className="text-acm-dark hover:underline">last week&apos;s wrap-up ▶</Link>
          </p>
        </Window>
        <div className="space-y-6">
          <Window title="LIVE_FEED.LOG" bodyClassName="p-0">
            <Ticker items={ticker} unlocks={unlocks} />
          </Window>
          <Window title="DUELISTS.TOP">
            <BoardTable rows={duelists} unit="" highlight={user?.id} limit={5} />
          </Window>
        </div>
      </div>
    </div>
  );
}
