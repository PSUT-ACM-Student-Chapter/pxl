import Link from "next/link";
import { TourButton } from "@/components/PxlTour";
import { Window } from "@/components/Window";
import type { Today } from "@/lib/today";
import { dailyDone, DailyList, DuelList, LevelMeter, NextRound, QuestBox, until } from "./parts";

/** A (refined retro): a short greeting, then today's cards. */
export function TodayRetro({ handle, t, greeting }: { handle: string; t: Today; greeting?: string }) {
  return (
    <section aria-labelledby="today-title" className="space-y-5" data-tour="today">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="today-title" className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
            TODAY, {handle.toUpperCase()}
          </h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; {t.streak ? `${t.streak}-day streak. keep it alive.` : "start a streak: solve anything today."} level {t.level.level}, {t.wallet} GP to spend.
          </p>
          {greeting && <p className="font-term text-xl text-title">PXL: {greeting}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <TourButton />
          <Link href="/gitgud" className="btn btn-danger">
            ▶ GIT GUD
          </Link>
          <Link href="/duels" className="btn">
            ⚔ DUEL
          </Link>
        </div>
      </div>
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
        <Window title={`DAILY GUD #${t.daily.number} · ${dailyDone(t)}/4`}>
          <DailyList t={t} />
          <p className="mt-3 text-xs text-ink/75">New problems in {until(t.daily.end)}.</p>
        </Window>
        <Window title="YOUR GITGUD">
          <QuestBox t={t} />
        </Window>
        <Window title="THIS WEEK">
          <p className="font-pixel text-2xl text-title">{t.week.gp} GP</p>
          <p className="mt-1 text-sm">
            {t.week.rank ? (
              <>
                #{t.week.rank} of {t.week.players} on the{" "}
                <Link href="/leaderboard" className="underline">
                  weekly board
                </Link>
              </>
            ) : (
              "Not on the weekly board yet: solve a gitgud."
            )}
          </p>
          <div className="mt-3">
            <LevelMeter t={t} />
          </div>
        </Window>
        <Window title="DUELS">
          <DuelList t={t} />
        </Window>
        <Window title="NEXT ROUND">
          <NextRound t={t} />
        </Window>
        <Window title="STREAK">
          <p className="font-pixel text-2xl text-title">{t.streak}</p>
          <p className="text-sm">{t.streak === 1 ? "day" : "days"} in a row with a new solve.</p>
        </Window>
      </div>
    </section>
  );
}
