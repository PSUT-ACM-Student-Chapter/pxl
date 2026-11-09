import Link from "next/link";
import { TourButton } from "@/components/PxlTour";
import { Window } from "@/components/Window";
import type { Today } from "@/lib/today";
import { dailyDone, DailyList, DuelList, LevelMeter, NextRound, QuestBox, until } from "./parts";

/** The one thing to do next: today's Daily Gud, then your gitgud. */
function nextUp(t: Today) {
  if (dailyDone(t) === 0) return { href: "/daily", label: "▶ SOLVE TODAY'S DAILY GUD" };
  if (t.quest) return { href: "/gitgud", label: "▶ FINISH YOUR GITGUD" };
  return { href: "/gitgud", label: "▶ ROLL A GITGUD" };
}

/** For newcomers: three first steps with checkmarks, until the first two are done. */
function GettingStarted({ t }: { t: Today }) {
  const steps = [
    { done: true, title: "Link your Codeforces handle", text: "Done! Your solves count here automatically.", href: "/me", cta: "SETTINGS" },
    { done: t.firstSteps.daily, title: "Solve a Daily Gud problem", text: "Four problems a day, the same for everyone, from warm-up to hard. Start with the warm-up.", href: "/daily", cta: "TODAY'S PROBLEMS ▶" },
    { done: t.firstSteps.gitgud, title: "Roll your first gitgud", text: "PXL picks a problem at your level that you've never solved. Solve it for points.", href: "/gitgud", cta: "ROLL ONE ▶" },
    { done: t.firstSteps.track, title: "Find your training level", text: "The club's lectures, slides and problems, from beginner up. Open to everyone.", href: "/training", cta: "TRAINING ▶" },
  ];
  const done = steps.filter((s) => s.done).length;
  return (
    <Window title={`GETTING_STARTED · ${done}/${steps.length}`}>
      <ol className="grid items-start gap-3 md:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.title} className={`flex gap-3 border-2 border-line p-3 ${s.done ? "bg-phosphor/20" : "bg-surface"}`}>
            <span className={`grid h-8 w-8 shrink-0 place-items-center border-2 border-line font-pixel text-[10px] ${s.done ? "bg-phosphor" : "bg-amber"}`}>{s.done ? "✓" : i + 1}</span>
            <div className="min-w-0 space-y-1">
              <p className={`font-semibold ${s.done ? "line-through decoration-2 opacity-70" : ""}`}>{s.title}</p>
              {!s.done && <p className="text-sm text-ink/80">{s.text}</p>}
              {!s.done && (
                <Link href={s.href} className="chip mt-1">
                  {s.cta}
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Window>
  );
}

/** A (refined retro): a short greeting, the one thing to do next, then today's cards. */
export function TodayRetro({ handle, t, greeting }: { handle: string; t: Today; greeting?: string }) {
  const next = nextUp(t);
  return (
    <section aria-labelledby="today-title" className="space-y-5" data-tour="today">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="today-title" className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
            TODAY, {handle.toUpperCase()}
          </h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; {t.streak ? `${t.streak}-day streak. keep it alive.` : "start a streak: solve anything today."} level {t.level.level}, {t.gp} GP all time.
          </p>
          {greeting && <p className="font-term text-xl text-title">PXL: {greeting}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <TourButton />
          <Link href={next.href} className="btn btn-danger">
            {next.label}
          </Link>
        </div>
      </div>
      {!(t.firstSteps.daily && t.firstSteps.gitgud) && <GettingStarted t={t} />}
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
          <p className="mt-1 text-sm">
            {t.streak ? `🔥 ${t.streak}-day streak` : "No streak yet: solve anything today."}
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
        <Window title={`TRAINING · ${t.training.semester.toUpperCase()}`}>
          <TrainingBox t={t} />
        </Window>
      </div>
    </section>
  );
}

const lectureFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });

/** Your training tracks this semester and each one's next lecture (or where to find the tracks). */
function TrainingBox({ t }: { t: Today }) {
  const { tracks, head } = t.training;
  if (!tracks.length) {
    return (
      <div className="space-y-2 text-sm">
        <p>{head ? "You're head of training this semester." : "You're not in a training track this semester. Every track's lectures are open to everyone."}</p>
        <Link href="/training" className="chip">BROWSE TRACKS ▶</Link>
      </div>
    );
  }
  return (
    <ul className="space-y-2.5 text-sm">
      {tracks.map((tr) => (
        <li key={`${tr.role}-${tr.slug}`}>
          <Link href={`/training/${tr.slug}`} className="font-semibold hover:underline">
            {tr.name}
          </Link>{" "}
          <span className="text-ink/70">· {tr.role === "trainer" ? "you train it" : "your track"}</span>
          {tr.next ? (
            <Link href={`/training/${tr.slug}/lecture/${tr.next.id}`} className="mt-1 block border-2 border-line bg-amber/30 px-2 py-1 hover:bg-amber/50">
              <span className="block truncate font-semibold">{tr.next.title}</span>
              <span className="font-term text-base text-ink/75">{lectureFmt.format(tr.next.at)}</span>
            </Link>
          ) : (
            <span className="block text-ink/70">No upcoming lecture posted yet.</span>
          )}
        </li>
      ))}
    </ul>
  );
}

