import Link from "next/link";
import { setMyTrack } from "@/app/training/actions";
import { CatCrewPerch } from "@/components/CatCompanions";
import { TourButton } from "@/components/PxlTour";
import { Window } from "@/components/Window";
import type { Today } from "@/lib/today";
import { dailyDone, DailyList, DuelList, LevelMeter, NextRound, QuestBox, until } from "./parts";
import { weekdayTimeFmt } from "@/components/format";
import { type HomeBlockId, type HomeLayoutConfig, normalizeHomeLayout } from "@/lib/home-blocks";
import { type HomeBlockEntry, HomeBlocks } from "./HomeBlocks";
import { WrappedHomeButton } from "./WrappedHomeButton";
import { CoachNudge } from "./CoachNudge";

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

/** A (refined retro): a short greeting, the one thing to do next, then today's customizable blocks. */
export function TodayRetro({
  handle,
  t,
  greeting,
  wrappedYear,
  globalLayout,
  userLayout,
  isAdmin,
  todoBlock,
  updatesBlock,
  liveFeedBlock,
}: {
  handle: string;
  t: Today;
  greeting?: string;
  wrappedYear?: number | null;
  globalLayout: HomeLayoutConfig;
  userLayout: { order: string[]; hidden: string[] } | null;
  isAdmin: boolean;
  todoBlock?: HomeBlockEntry;
  updatesBlock: HomeBlockEntry;
  liveFeedBlock: HomeBlockEntry;
}) {
  const next = nextUp(t);
  const initialLayout = userLayout ? normalizeHomeLayout(userLayout, globalLayout) : globalLayout;

  const blocks: Partial<Record<HomeBlockId, HomeBlockEntry>> = {
    ...(t.hiit
      ? {
          hiit: {
            title: `🌙 ${t.hiit.name.toUpperCase()}`,
            className: "bg-grape/10",
            content: (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  {t.hiit.dayNumber > 0 ? (
                    <p className="text-sm font-semibold">
                      Day #{t.hiit.dayNumber}/{t.hiit.totalDays}: {t.hiit.title}{" "}
                      {t.hiit.solvedToday && (
                        <span className="ml-1 inline-block border border-line bg-phosphor px-1 font-pixel text-[8px]">
                          ✓ DONE
                        </span>
                      )}
                    </p>
                  ) : (
                    <p className="text-sm font-semibold">
                      Starts {t.hiit.startsOn} — {t.hiit.subtitle}
                    </p>
                  )}
                </div>
                <Link href="/hiit" className={t.hiit.solvedToday ? "btn btn-ghost" : "btn"}>
                  {t.hiit.solvedToday ? "VIEW HIIT ▶" : "SOLVE TODAY'S HIIT ▶"}
                </Link>
              </div>
            ),
          },
        }
      : {}),
    daily: {
      title: `DAILY GUD #${t.daily.number} · ${dailyDone(t)}/4`,
      content: (
        <>
          <DailyList t={t} />
          <p className="mt-3 text-xs text-ink/75">New problems in {until(t.daily.end)}.</p>
        </>
      ),
    },
    gitgud: {
      title: "YOUR GITGUD",
      content: <QuestBox t={t} />,
    },
    week: {
      title: "THIS WEEK",
      content: (
        <>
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
        </>
      ),
    },
    duels: {
      title: "DUELS",
      content: <DuelList t={t} />,
    },
    "next-round": {
      title: "NEXT ROUND",
      content: <NextRound t={t} />,
    },
    training: {
      title: `TRAINING · ${t.training.semester.toUpperCase()}`,
      content: <TrainingBox t={t} handle={handle} />,
    },
    ...(todoBlock ? { todo: todoBlock } : {}),
    updates: updatesBlock,
    "live-feed": liveFeedBlock,
  };

  return (
    <section aria-labelledby="today-title" className="space-y-5" data-tour="today">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <h1 id="today-title" className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
              TODAY, {handle.toUpperCase()}
            </h1>
            {greeting && <p className="text-sm text-ink/75">PXL: {greeting}</p>}
          </div>
          <CatCrewPerch />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {wrappedYear && <WrappedHomeButton year={wrappedYear} handle={handle} />}
          <TourButton />
          <Link href={next.href} className="btn btn-danger">
            {next.label}
          </Link>
        </div>
      </div>
      <CoachNudge
        pending={t.coaching.pending}
        nudge={t.coaching.nudge}
        streak={t.streak}
        weekSolved={t.week.solved}
      />
      {!(t.firstSteps.daily && t.firstSteps.gitgud) && <GettingStarted t={t} />}
      <HomeBlocks
        blocks={blocks}
        initialLayout={initialLayout}
        globalLayout={globalLayout}
        initialCustomized={userLayout !== null}
        isAdmin={isAdmin}
      />
    </section>
  );
}


/** Your training level this semester: 1-click level picker if unset, plus recommended lecture, problem & resource. */
function TrainingBox({ t, handle }: { t: Today; handle: string }) {
  const { tracks, availableTracks, recommendations } = t.training;

  if (!tracks.length) {
    return (
      <div className="space-y-3 text-sm">
        <p>Pick your training level so Arena can recommend lectures, problems, and resources for you:</p>
        <div className="flex flex-wrap gap-2">
          {availableTracks.map((tr) => (
            <form key={tr.slug} action={setMyTrack}>
              <input type="hidden" name="track" value={tr.slug} />
              <button
                type="submit"
                className="cursor-pointer border-2 border-line bg-surface px-2.5 py-1.5 text-xs font-semibold hover:bg-sky/60"
              >
                L{tr.level} · {tr.name}
              </button>
            </form>
          ))}
        </div>
        <Link href="/training" className="chip">BROWSE ALL TRACKS ▶</Link>
      </div>
    );
  }

  const primary = tracks[0];
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={`/training/${primary.slug}`} className="font-semibold hover:underline">
            {primary.name}
          </Link>{" "}
          <span className="text-ink/70">· {primary.role === "trainer" ? "you train it" : "your level"}</span>
        </div>
        <details className="relative">
          <summary className="cursor-pointer text-xs text-acm-dark underline">Change level</summary>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {availableTracks.map((tr) => (
              <form key={tr.slug} action={setMyTrack}>
                <input type="hidden" name="track" value={tr.slug} />
                <button
                  type="submit"
                  className={`cursor-pointer border border-line px-2 py-0.5 text-xs ${
                    tr.slug === primary.slug ? "bg-acm text-white" : "bg-surface hover:bg-beige"
                  }`}
                >
                  L{tr.level} · {tr.name}
                </button>
              </form>
            ))}
          </div>
        </details>
      </div>

      {recommendations?.nextLecture ? (
        <Link
          href={`/training/${primary.slug}/lecture/${recommendations.nextLecture.id}`}
          className={`block border-2 border-line px-2.5 py-1.5 ${
            recommendations.nextLecture.isLive ? "bg-signal/15 hover:bg-signal/25" : "bg-amber/25 hover:bg-amber/40"
          }`}
        >
          <span className="font-pixel text-[7px] text-ink/75">
            {recommendations.nextLecture.isLive ? "● LIVE LECTURE" : "NEXT LECTURE FOR YOU"}
          </span>
          <span className="block truncate font-semibold">{recommendations.nextLecture.title}</span>
          {primary.next && <span className="font-term text-base text-ink/75">{weekdayTimeFmt.format(primary.next.at)}</span>}
        </Link>
      ) : (
        <p className="text-ink/70">No lectures posted yet for this track.</p>
      )}

      {recommendations?.nextProblem && (
        <div className="border-2 border-line bg-phosphor/15 px-2.5 py-1.5">
          <span className="font-pixel text-[7px] text-ink/75">RECOMMENDED PROBLEM</span>
          <div className="flex items-center justify-between gap-2">
            <a
              href={recommendations.nextProblem.url}
              target="_blank"
              rel="noreferrer noopener"
              className="truncate font-semibold hover:underline"
            >
              {recommendations.nextProblem.title} ↗
            </a>
            <Link href={`/training/${primary.slug}/lecture/${recommendations.nextProblem.lectureId}`} className="shrink-0 text-xs underline">
              Hints
            </Link>
          </div>
        </div>
      )}

      {recommendations?.featuredResource && (
        <Link
          href={`/training/${primary.slug}?tab=resources#item-${recommendations.featuredResource.id}`}
          className="block truncate text-xs text-ink/80 hover:underline"
        >
          🔗 Suggested resource: <span className="font-semibold">{recommendations.featuredResource.title}</span>
        </Link>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <Link href={`/training/${primary.slug}`} className="chip">OPEN TRACK ▶</Link>
        <Link href={t.coaching.hasCoach ? `/coach/${encodeURIComponent(handle)}` : "/coach"} className="chip">
          {t.coaching.hasCoach ? "🧑‍🏫 MY PLAN ▶" : "🧑‍🏫 COACHING ▶"}
        </Link>
        <Link href="/hiit" className="chip">🌙 HIIT ▶</Link>
      </div>
    </div>
  );
}

