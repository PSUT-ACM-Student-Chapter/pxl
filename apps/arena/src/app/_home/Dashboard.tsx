import Link from "next/link";
import type { Today } from "@/lib/today";
import { dailyDone, DailyList, DuelList, LevelMeter, NextRound, QuestBox, until } from "./parts";

function Kpi({ label, value, sub }: { label: string; value: React.ReactNode; sub: React.ReactNode }) {
  return (
    <div className="window p-4">
      <p className="text-xs font-semibold text-ink/75 uppercase">{label}</p>
      <p className="mt-1 font-pixel text-2xl text-title">{value}</p>
      <div className="mt-1 text-xs text-ink/75">{sub}</div>
    </div>
  );
}

/** C (clean modern): a calm dashboard. Numbers first, then today and what's waiting. */
export function Dashboard({ handle, t }: { handle: string; t: Today }) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Amman" }).format(new Date()));
  const greet = hour < 5 ? "Still up" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <section aria-labelledby="dash-title" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="dash-title" className="font-pixel text-2xl text-title">
            {greet}, {handle}
          </h1>
          <p className="text-sm text-ink/75">Here&apos;s your arena today.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/gitgud" className="btn">
            Roll a gitgud
          </Link>
          <Link href="/duels" className="btn btn-ghost">
            Start a duel
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="This week" value={`${t.week.gp} GP`} sub={`${t.week.solved} gitgud${t.week.solved === 1 ? "" : "s"} solved`} />
        <Kpi label="Weekly rank" value={t.week.rank ? `#${t.week.rank}` : "–"} sub={t.week.rank ? `of ${t.week.players} players` : "solve a gitgud to enter"} />
        <Kpi label="Streak" value={t.streak} sub={t.streak === 1 ? "day with a new solve" : "days with a new solve"} />
        <Kpi label="Level" value={t.level.level} sub={<LevelMeter t={t} />} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="window p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-pixel text-base text-title">Daily Gud #{t.daily.number}</h2>
            <span className="text-xs text-ink/75">
              {dailyDone(t)}/4 solved · new problems in {until(t.daily.end)}
            </span>
          </div>
          <DailyList t={t} />
          <h2 className="mt-6 mb-3 font-pixel text-base text-title">Your gitgud</h2>
          <QuestBox t={t} />
        </div>
        <div className="space-y-6">
          <div className="window p-5">
            <h2 className="mb-3 font-pixel text-base text-title">Duels</h2>
            <DuelList t={t} />
          </div>
          <div className="window p-5">
            <h2 className="mb-3 font-pixel text-base text-title">Next round</h2>
            <NextRound t={t} />
          </div>
        </div>
      </div>
    </section>
  );
}
