import Link from "next/link";
import { BoardTable } from "@/components/BoardTable";
import { Pxl } from "@/components/Pxl";
import { Ticker } from "@/components/Ticker";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { board, memberCount, recentSolves } from "@/lib/boards";
import { syncIfStale } from "@/lib/sync";

export default async function Home() {
  await syncIfStale();
  const [user, week, duelists, ticker, members] = await Promise.all([
    currentUser(),
    board("week"),
    board("duel"),
    recentSolves(10),
    memberCount(),
  ]);

  return (
    <div className="space-y-10">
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
          <div className="crt px-4 py-2 text-xl">
            <span>PXL: ready player 1?</span>
            <span className="blink">_</span>
          </div>
          <Pxl size={180} mood="happy" />
        </div>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="HIGH_SCORES · THIS WEEK">
          <BoardTable rows={week} unit="pts" highlight={user?.id} limit={8} />
          <Link href="/leaderboard" className="mt-4 inline-block font-term text-xl text-acm-dark hover:underline">all boards ▶</Link>
        </Window>
        <div className="space-y-6">
          <Window title="LIVE_FEED.LOG" bodyClassName="p-0">
            <Ticker items={ticker} />
          </Window>
          <Window title="DUELISTS.TOP">
            <BoardTable rows={duelists} unit="" highlight={user?.id} limit={5} />
          </Window>
        </div>
      </div>
    </div>
  );
}
