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
import { dailyView } from "@/lib/daily";
import { activeQuest, recentQuests, weekGp } from "@/lib/quests";
import { rankColor, TRAINING_MODES, type TrainingMode } from "@/lib/scoring";
import { activeTraining, trainingHighscores } from "@/lib/training";
import { Gimme, Retry, Upsolve } from "./practice-tabs";

export const metadata: Metadata = { title: "Git gud · PXL Arena" };

const TABS = [
  { id: "quest", label: "QUEST", hint: "roll, solve, earn GP" },
  { id: "daily", label: "DAILY GUD", hint: "same 4 problems for all" },
  { id: "training", label: "TRAINING", hint: "the adaptive ladder" },
  { id: "gimme", label: "GIMME", hint: "pick with filters" },
  { id: "upsolve", label: "UPSOLVE", hint: "your contests' leftovers" },
  { id: "retry", label: "RETRY", hint: "tried, never accepted" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const STATUS: Record<string, string> = { solved: "bg-phosphor", abandoned: "bg-signal text-white", expired: "bg-beige", void: "bg-sky" };

export default async function GitGudPage({ searchParams }: PageProps<"/gitgud">) {
  const me = await requireUser();
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "quest") as Tab;
  const myRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="wow" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">GIT GUD</h1>
          <p className="font-term text-xl text-acm-dark">&gt; everything to get better: quests, the daily race, training, and the TLE practice tools.</p>
        </div>
      </div>

      <nav aria-label="Git gud sections" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/gitgud?tab=${t.id}`}
            aria-current={t.id === tab ? "page" : undefined}
            className={`border-[3px] border-ink px-3 py-2 shadow-[3px_3px_0_0_var(--color-ink)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
              t.id === tab ? "bg-navy text-paper" : "bg-paper hover:bg-beige"
            }`}
          >
            <span className="block font-pixel text-[9px]">{t.label}</span>
            <span className={`block truncate font-term text-base ${t.id === tab ? "text-sky" : "text-ink/70"}`}>{t.hint}</span>
          </Link>
        ))}
      </nav>

      {!me.cfHandle && tab !== "daily" ? (
        <Window title="NO_HANDLE.ERR">
          <p>
            <Link href="/me" className="underline">Link your Codeforces handle</Link> to play.
          </p>
        </Window>
      ) : tab === "quest" ? (
        <QuestTab userId={me.id} combo={me.questCombo} defaultRating={myRating} />
      ) : tab === "daily" ? (
        <DailyTab userId={me.id} signedIn={Boolean(me.cfHandle)} />
      ) : tab === "training" ? (
        <TrainingTab userId={me.id} defaultRating={myRating} mode={sp.mode} />
      ) : tab === "gimme" ? (
        <Gimme sp={sp} userId={me.id} myRating={Math.min(3500, Math.max(800, Math.round((me.cfRating || 800) / 100) * 100))} />
      ) : tab === "upsolve" ? (
        <Upsolve userId={me.id} />
      ) : (
        <Retry userId={me.id} handle={me.cfHandle!} />
      )}
    </div>
  );
}

async function QuestTab({ userId, combo, defaultRating }: { userId: string; combo: number; defaultRating: number }) {
  const [active, gp, recent, now, me] = await Promise.all([
    activeQuest(userId),
    weekGp(userId),
    recentQuests(userId, 8),
    serverNow(),
    db.select({ rating: users.cfRating }).from(users).where(eq(users.id, userId)),
  ]);
  const wake = active ? null : await wakeUpQuest(userId, me[0]?.rating ?? null);
  return (
    <div className="space-y-6">
      {wake && (
        <Window title="WAKE_UP.EXE">
          <div className="flex flex-wrap items-center gap-4">
            <Pxl mood="sleep" size={56} animate={false} />
            <div className="min-w-0 flex-1">
              <p className="font-term text-xl">
                &gt; zzz… oh! {wake.days == null ? "you haven't solved anything yet." : `${wake.days} days since your last solve.`} PXL missed you.
              </p>
              {wake.problem && (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <span>
                    Warm-up:{" "}
                    <a href={problemUrl(wake.problem.key)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                      {wake.problem.key.replace("-", "")} · {wake.problem.name}
                    </a>{" "}
                    ({wake.problem.rating})
                  </span>
                  <QuestThis problemKey={wake.problem.key} compact />
                </div>
              )}
            </div>
          </div>
        </Window>
      )}
    <div className="grid gap-6 lg:grid-cols-[3fr_2fr] [&>*]:min-w-0">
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
          weekGp={gp}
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
        <Link href="/leaderboard" className="mt-3 inline-block font-term text-lg text-acm-dark underline">gitgudder scoreboards ▶</Link>
      </Window>
    </div>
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

async function TrainingTab({ userId, defaultRating, mode }: { userId: string; defaultRating: number; mode: string | string[] | undefined }) {
  const run = await activeTraining(userId);
  const board = (Object.keys(TRAINING_MODES) as TrainingMode[]).find((m) => m === mode) ?? run?.mode ?? "survival";
  const top = await trainingHighscores(board);
  const now = await serverNow();
  return (
    <div className="grid gap-6 lg:grid-cols-[3fr_2fr] [&>*]:min-w-0">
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
