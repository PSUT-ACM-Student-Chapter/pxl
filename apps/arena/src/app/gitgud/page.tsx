import type { Metadata } from "next";
import Link from "next/link";
import { DailyGud } from "@/components/DailyGud";
import { GitGud } from "@/components/GitGud";
import { Pxl } from "@/components/Pxl";
import { Training } from "@/components/Training";
import { Window } from "@/components/Window";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { QuestThis } from "@/components/QuestThis";
import { requireUser } from "@/lib/auth";
import { wakeUpQuest } from "@/lib/boards";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { dailySolvedToday, dailyView } from "@/lib/daily";
import { activeQuest, recentQuests, weekGp } from "@/lib/quests";
import { comboMultiplier, DAILY_TIERS, isDoubleWeek, rankColor, TRAINING_MODES, type TrainingMode } from "@/lib/scoring";
import { activeTraining, trainingHighscores } from "@/lib/training";
import { Gimme, Retry, Upsolve } from "./practice-tabs";
import { type MenuGroup, SideMenu } from "./SideMenu";

export const metadata: Metadata = { title: "Git gud · PXL Arena" };

const TABS = [
  { id: "quest", group: "PLAY", label: "QUEST", hint: "roll, solve, earn GP" },
  { id: "daily", group: "PLAY", label: "DAILY GUD", hint: "same 4 problems for everyone" },
  { id: "training", group: "PLAY", label: "TRAINING", hint: "the adaptive ladder" },
  { id: "gimme", group: "PRACTICE", label: "GIMME", hint: "a problem that fits your filters" },
  { id: "upsolve", group: "PRACTICE", label: "UPSOLVE", hint: "leftovers from your contests" },
  { id: "retry", group: "PRACTICE", label: "RETRY", hint: "tried, never accepted" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const STATUS: Record<string, string> = { solved: "bg-phosphor", abandoned: "bg-signal text-white", expired: "bg-beige", void: "bg-sky" };

export default async function GitGudPage({ searchParams }: PageProps<"/gitgud">) {
  const me = await requireUser();
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "quest") as Tab;
  const myRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));
  // What the side menu and status panel show on every tab.
  const [quest, gp, training, dailySolved] = me.cfHandle
    ? await Promise.all([activeQuest(me.id), weekGp(me.id), activeTraining(me.id), dailySolvedToday(me.id)])
    : [null, { gp: 0, n: 0 }, null, 0];
  const badges: Partial<Record<Tab, string>> = {
    quest: quest ? "ACTIVE" : undefined,
    daily: `${dailySolved}/${DAILY_TIERS.length}`,
    training: training ? "RUN ON" : undefined,
  };
  const groups: MenuGroup[] = [
    ...["PLAY", "PRACTICE"].map((title) => ({
      title,
      items: TABS.filter((t) => t.group === title).map((t) => ({ id: t.id, label: t.label, hint: t.hint, badge: badges[t.id] })),
    })),
    {
      title: "RECORDS",
      items: [
        { id: "daily-calendar", label: "DAILY CALENDAR", hint: "every round's first bloods", href: "/daily" },
        { id: "wrapup", label: "WEEKLY WRAP-UP", hint: "the story of every week", href: "/wrapup" },
      ],
    },
  ];
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Pxl mood="wow" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">GIT GUD</h1>
          <p className="font-term text-xl text-acm-dark">&gt; quests, the daily race, training and practice tools.</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start">
        <aside className="space-y-4 lg:sticky lg:top-4">
          <SideMenu groups={groups} current={tab} />
          {me.cfHandle && <PlayerStatus combo={me.questCombo} week={gp} />}
        </aside>

        <section aria-labelledby="gg-section" className="min-w-0 space-y-6">
          <h2 id="gg-section" className="sr-only">
            {current.label}: {current.hint}
          </h2>
          {!me.cfHandle && tab !== "daily" ? (
            <Window title="NO_HANDLE.ERR">
              <p>
                <Link href="/me" className="underline">Link your Codeforces handle</Link> to play.
              </p>
            </Window>
          ) : tab === "quest" ? (
            <QuestTab userId={me.id} active={quest} combo={me.questCombo} defaultRating={myRating} />
          ) : tab === "daily" ? (
            <DailyTab userId={me.id} signedIn={Boolean(me.cfHandle)} />
          ) : tab === "training" ? (
            <TrainingTab run={training} defaultRating={myRating} mode={sp.mode} />
          ) : tab === "gimme" ? (
            <Gimme sp={sp} userId={me.id} myRating={Math.min(3500, Math.max(800, Math.round((me.cfRating || 800) / 100) * 100))} />
          ) : tab === "upsolve" ? (
            <Upsolve userId={me.id} />
          ) : (
            <Retry userId={me.id} handle={me.cfHandle!} />
          )}
        </section>
      </div>
    </div>
  );
}

/** Combo, this week's GP and (in the month's last week) the double-GP bonus, visible from every tab. */
function PlayerStatus({ combo, week }: { combo: number; week: { gp: number; n: number } }) {
  const doubleWeek = isDoubleWeek();
  const stats = [
    { label: "combo", value: `×${comboMultiplier(combo)}`, detail: `${combo} in a row`, hint: "Quests finished in a row. Abandoning one resets it." },
    { label: "this week", value: `${week.gp} GP`, detail: `${week.n} quest${week.n === 1 ? "" : "s"}` },
  ];
  return (
    <div className="border-[3px] border-ink bg-white p-3 shadow-[3px_3px_0_0_var(--color-ink)]">
      <h2 className="font-pixel text-[8px] tracking-widest text-ink/70">YOUR STATS</h2>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-1">
        {stats.map((s) => (
          <div key={s.label} title={s.hint} className="flex items-baseline justify-between gap-2">
            <dt className="font-term text-lg text-ink/75">{s.label}</dt>
            <dd className="text-right">
              <span className="font-pixel text-[10px] text-navy">{s.value}</span>
              <span className="block font-term text-base leading-tight text-ink/70">{s.detail}</span>
            </dd>
          </div>
        ))}
      </dl>
      {doubleWeek && (
        <p className="mt-2 bg-signal px-2 py-1 text-center font-pixel text-[8px] leading-relaxed text-white" title="Last 7 days of the month: every quest pays double">
          ×2 DOUBLE GP WEEK
        </p>
      )}
      <Link href="/leaderboard" className="btn btn-ghost mt-3 w-full justify-center !px-2 !py-2 !text-[8px]">
        SCOREBOARDS ▶
      </Link>
    </div>
  );
}

async function QuestTab({
  userId,
  active,
  combo,
  defaultRating,
}: {
  userId: string;
  active: Awaited<ReturnType<typeof activeQuest>> | null;
  combo: number;
  defaultRating: number;
}) {
  const [recent, now, me] = await Promise.all([
    recentQuests(userId, 8),
    serverNow(),
    db.select({ rating: users.cfRating }).from(users).where(eq(users.id, userId)),
  ]);
  const wake = active ? null : await wakeUpQuest(userId, me[0]?.rating ?? null);
  return (
    <div className="space-y-6">
      {wake && (
        // A gentle nudge, not a whole window: one line and a warm-up problem.
        <div className="flex flex-wrap items-center gap-3 border-[3px] border-ink bg-amber/30 px-3 py-2">
          <Pxl mood="sleep" size={36} animate={false} />
          <p className="min-w-0 flex-1 font-term text-lg leading-snug">
            zzz… {wake.days == null ? "you haven't solved anything yet." : `${wake.days} days since your last solve.`} PXL missed you.
            {wake.problem && (
              <>
                {" "}Warm-up:{" "}
                <a href={problemUrl(wake.problem.key)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                  {wake.problem.key.replace("-", "")} · {wake.problem.name}
                </a>{" "}
                ({wake.problem.rating})
              </>
            )}
          </p>
          {wake.problem && <QuestThis problemKey={wake.problem.key} compact />}
        </div>
      )}
      <Window title="GIT_GUD.EXE">
        <GitGud
          quest={
            active && {
              problemKey: active.problemKey,
              problemName: active.problemName,
              problemRating: active.problemRating,
              tags: active.tags,
              rolledAt: active.rolledAt.getTime(),
              rerolls: active.rerolls,
              comboBefore: active.comboBefore,
              ratingAtRoll: active.ratingAtRoll,
            }
          }
          combo={combo}
          defaultRating={defaultRating}
          serverNow={now}
        />
      </Window>
      <Window title="QUEST_LOG.TXT">
        {recent.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no finished quests yet.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {recent.map((q) => (
              <li key={q.id} className="flex items-center gap-2 py-1.5 text-sm">
                <span className={`w-16 shrink-0 border-2 border-ink text-center font-pixel text-[8px] ${STATUS[q.status] ?? ""}`}>{q.status.toUpperCase()}</span>
                <a href={problemUrl(q.problemKey)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                  {q.problemKey.replace("-", "")} · {q.problemName}
                </a>
                <span className="shrink-0 font-term text-lg">{q.problemRating}</span>
                <span className="w-12 shrink-0 text-right font-pixel text-[9px] text-acm-dark">{q.gp ? `+${q.gp}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}

async function DailyTab({ userId, signedIn }: { userId: string; signedIn: boolean }) {
  const view = await dailyView(userId);
  return (
    <Window title={`DAILY_GUD #${view.number}`}>
      <DailyGud view={view} signedIn={signedIn} serverNow={view.serverNow} />
    </Window>
  );
}

async function TrainingTab({
  run,
  defaultRating,
  mode,
}: {
  run: Awaited<ReturnType<typeof activeTraining>> | null;
  defaultRating: number;
  mode: string | string[] | undefined;
}) {
  const board = (Object.keys(TRAINING_MODES) as TrainingMode[]).find((m) => m === mode) ?? run?.mode ?? "survival";
  const top = await trainingHighscores(board);
  const now = await serverNow();
  return (
    <div className="space-y-6">
      <Window title="TRAINING.EXE">
        <p className="mb-3 font-term text-xl text-acm-dark">&gt; solve it and the next problem is 100 harder; skip it and it&apos;s 100 easier. how high can you climb?</p>
        <Training
          run={
            run && {
              mode: run.mode,
              score: run.score,
              lives: run.lives,
              timeLeftSec: run.timeLeftSec,
              rating: run.rating,
              problemKey: run.problemKey,
              problemName: run.problemName,
              issuedAt: run.issuedAt.getTime(),
            }
          }
          defaultRating={defaultRating}
          serverNow={now}
        />
      </Window>
      <Window title="HIGHSCORES">
        <nav aria-label="Training modes" className="mb-3 flex flex-wrap gap-1">
          {(Object.keys(TRAINING_MODES) as TrainingMode[]).map((m) => (
            <Link
              key={m}
              href={`/gitgud?tab=training&mode=${m}`}
              aria-current={m === board ? "page" : undefined}
              className={`border-2 border-ink px-2 py-0.5 font-pixel text-[8px] ${m === board ? "bg-navy text-paper" : "bg-paper hover:bg-beige"}`}
            >
              {TRAINING_MODES[m].name.toUpperCase()}
            </Link>
          ))}
        </nav>
        {top.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no runs yet. set the first record!</p>
        ) : (
          <ol className="divide-y-2 divide-ink/10">
            {top.map((t, i) => (
              <li key={t.handle} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="w-6 font-pixel text-[10px]">{i + 1}</span>
                <Link href={`/u/${t.handle}`} className="min-w-0 flex-1 truncate font-semibold hover:underline" style={{ color: rankColor(t.rating) }}>
                  {t.handle}
                </Link>
                <span className="font-term text-lg text-ink/75">peak {t.peak || "-"}</span>
                <span className="w-10 text-right font-pixel text-xs text-navy">{t.score}</span>
              </li>
            ))}
          </ol>
        )}
      </Window>
    </div>
  );
}
