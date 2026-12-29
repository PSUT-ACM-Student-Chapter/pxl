import Link from "next/link";
import { setMyTrack } from "@/app/training/actions";
import { CatCrewPerch } from "@/components/CatCompanions";
import { TourButton } from "@/components/PxlTour";
import { Window } from "@/components/Window";
import { ButtonLink, PageHeader } from "@/components/ui";
import type { Today } from "@/lib/today";
import { dailyDone, DailyList, DuelList, LevelMeter, NextRound, QuestBox, until } from "./parts";
import { weekdayTimeFmt } from "@/components/format";
import { type HomeBlockId, type HomeLayoutConfig, normalizeHomeLayout } from "@/lib/home-blocks";
import { type HomeBlockEntry, HomeBlocks, type HomeQuickAccessConfig } from "./HomeBlocks";
import { CustomizeHomeButton } from "./CustomizeHomeButton";
import { WrappedHomeButton } from "./WrappedHomeButton";
import { CoachNudge } from "./CoachNudge";

/** The one thing to do next: today's Daily Gud, then your gitgud. */
function nextUp(t: Today) {
  if (dailyDone(t) === 0) return { href: "/daily", label: "Solve today's Daily Gud" };
  if (t.quest) return { href: "/gitgud", label: "Finish your Gitgud" };
  return { href: "/gitgud", label: "Roll a Gitgud" };
}

/** For newcomers: first steps with checkmarks, until the first two are done. */
function GettingStarted({ t }: { t: Today }) {
  const steps = [
    { done: true, title: "Link your Codeforces handle", text: "Done! Your solves count here automatically.", href: "/me", cta: "Settings" },
    { done: t.firstSteps.daily, title: "Solve a Daily Gud problem", text: "Four problems a day, the same for everyone, from warm-up to hard. Start with the warm-up.", href: "/daily", cta: "Today's problems" },
    { done: t.firstSteps.gitgud, title: "Roll your first gitgud", text: "PXL picks a problem at your level that you've never solved. Solve it for points.", href: "/gitgud", cta: "Roll one" },
    { done: t.firstSteps.track, title: "Find your training level", text: "The club's lectures, slides and problems, from beginner up. Open to everyone.", href: "/training", cta: "Training" },
  ];
  const done = steps.filter((s) => s.done).length;
  return (
    <Window title={`Getting Started · ${done}/${steps.length}`}>
      <ol className="grid items-start gap-3 md:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.title} className={`flex gap-3 border-2 border-line-soft p-3 ${s.done ? "bg-phosphor/15" : "bg-surface"}`}>
            <span className={`grid h-8 w-8 shrink-0 place-items-center border-2 border-line font-pixel text-[10px] ${s.done ? "bg-phosphor text-console" : "bg-amber text-console"}`}>{s.done ? "✓" : i + 1}</span>
            <div className="min-w-0 space-y-1.5">
              <p className={`font-semibold text-title ${s.done ? "line-through decoration-2 opacity-70" : ""}`}>{s.title}</p>
              {!s.done && <p className="text-sm text-ink/80">{s.text}</p>}
              {!s.done && (
                <ButtonLink href={s.href} variant="secondary" size="sm" className="mt-1">
                  {s.cta} <span aria-hidden>→</span>
                </ButtonLink>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Window>
  );
}

/** Calm Retro Today dashboard: concise header, one primary CTA, and calm 3-block customizable grid. */
export function TodayRetro({
  handle,
  t,
  greeting,
  wrappedYear,
  globalLayout,
  userLayout,
  isAdmin,
  quickAccess,
  quickAccessConfig,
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
  quickAccess?: React.ReactNode;
  quickAccessConfig?: HomeQuickAccessConfig;
  todoBlock?: HomeBlockEntry;
  updatesBlock: HomeBlockEntry;
  liveFeedBlock: HomeBlockEntry;
}) {
  const next = nextUp(t);
  const initialLayout = userLayout ? normalizeHomeLayout(userLayout, globalLayout) : globalLayout;

  const initialHidden = new Set(initialLayout.hidden);

  const blocks: Partial<Record<HomeBlockId, HomeBlockEntry>> = {
    ...(t.hiit
      ? {
          hiit: {
            title: `🌙 ${t.hiit.name}`,
            className: "bg-grape/10",
            content: (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  {t.hiit.dayNumber > 0 ? (
                    <p className="text-sm font-semibold">
                      Day #{t.hiit.dayNumber}/{t.hiit.totalDays}: {t.hiit.title}{" "}
                      {t.hiit.solvedToday && (
                        <span className="ml-1 inline-block border border-line bg-phosphor px-1 font-pixel text-[8px] text-console">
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
                <ButtonLink href="/hiit" variant={t.hiit.solvedToday ? "secondary" : "primary"} size="sm">
                  {t.hiit.solvedToday ? "View HIIT" : "Solve today's HIIT"} <span aria-hidden>→</span>
                </ButtonLink>
              </div>
            ),
          },
        }
      : {}),
    daily: {
      title: `Daily Gud #${t.daily.number} · ${dailyDone(t)}/4`,
      content: (
        <>
          <DailyList t={t} />
          <p className="mt-3 text-xs text-ink/75">New problems in {until(t.daily.end)}.</p>
        </>
      ),
    },
    gitgud: {
      title: "Your Gitgud",
      content: <QuestBox t={t} />,
    },
    week: {
      title: "This Week",
      content: (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-pixel text-2xl text-title">{t.week.gp} GP</p>
            {t.shop && (
              <Link
                href="/shop"
                className="inline-flex items-center gap-1.5 rounded-[2px] border-2 border-line-soft bg-subtle px-2 py-0.5 font-mono text-xs font-semibold text-title transition-colors hover:border-line hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                title="Spendable GP wallet — open PXL Shop"
              >
                <span aria-hidden>🪙</span>
                <span className="tabular-nums">{t.shop.balance.toLocaleString("en")} GP</span>
                {t.shop.readyDot && (
                  <>
                    <span aria-hidden className="h-2 w-2 rounded-full bg-phosphor ring-1 ring-line" />
                    <span className="sr-only"> (ready to buy)</span>
                  </>
                )}
              </Link>
            )}
          </div>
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
          {t.shop?.pinned && (
            <Link
              href="/shop"
              className="mt-3 block rounded-[2px] border-2 border-line-soft bg-subtle px-2.5 py-2 transition-colors hover:border-line hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-title">📌 {t.shop.pinned.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-ink/80 tabular-nums">
                  {Math.min(t.shop.balance, t.shop.pinned.cost).toLocaleString("en")} / {t.shop.pinned.cost.toLocaleString("en")} GP
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden border border-line-soft bg-surface">
                <div
                  className={`h-full ${t.shop.balance >= t.shop.pinned.cost ? "bg-phosphor" : "bg-acm"}`}
                  style={{ width: `${Math.min(100, Math.round((t.shop.balance / Math.max(1, t.shop.pinned.cost)) * 100))}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-ink/75">
                {t.shop.balance >= t.shop.pinned.cost
                  ? "✓ Ready to buy in Shop →"
                  : `≈ ${t.shop.pinned.solvesLeft} solve${t.shop.pinned.solvesLeft === 1 ? "" : "s"} left`}
              </p>
            </Link>
          )}
        </>
      ),
    },
    duels: {
      title: "Duels",
      content: initialHidden.has("duels") ? <p className="py-2 text-sm text-ink/60">Loading…</p> : <DuelList t={t} />,
    },
    "next-round": {
      title: "Next Round",
      content: initialHidden.has("next-round") ? <p className="py-2 text-sm text-ink/60">Loading…</p> : <NextRound t={t} />,
    },
    training: {
      title: `Training · ${t.training.semester}`,
      content: initialHidden.has("training") ? (
        <p className="py-2 text-sm text-ink/60">Loading…</p>
      ) : (
        <TrainingBox t={t} handle={handle} />
      ),
    },
    ...(todoBlock ? { todo: todoBlock } : {}),
    updates: updatesBlock,
    "live-feed": liveFeedBlock,
  };

  return (
    <section aria-label={`Today, ${handle}`} className="space-y-6" data-tour="today">
      <PageHeader
        title={`Today, ${handle}`}
        badge={<CatCrewPerch />}
        subtitle={greeting ? `PXL: ${greeting}` : undefined}
        actions={
          <>
            {wrappedYear && <WrappedHomeButton year={wrappedYear} handle={handle} />}
            <TourButton />
            <CustomizeHomeButton />
            <ButtonLink href={next.href} variant="primary">
              <span aria-hidden>▶</span> {next.label}
            </ButtonLink>
          </>
        }
      />
      {quickAccess}
      <CoachNudge
        pending={t.coaching.pending}
        nudge={t.coaching.nudge}
        streak={t.streak}
        weekSolved={t.week.solved}
      />
      {!(t.firstSteps.daily && t.firstSteps.gitgud) && <GettingStarted t={t} />}
      <HomeBlocks
        key={quickAccessConfig?.viewerScope ?? handle}
        blocks={blocks}
        initialLayout={initialLayout}
        globalLayout={globalLayout}
        initialCustomized={userLayout !== null}
        isAdmin={isAdmin}
        quickAccessConfig={quickAccessConfig}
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

