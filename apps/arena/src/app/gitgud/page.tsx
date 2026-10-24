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
import { GIT_GUD_SECTIONS, STORE_SECTION } from "@/components/sections";
import { wallet } from "@/lib/store";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { requireUser } from "@/lib/auth";
import { wakeUpQuest } from "@/lib/boards";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { dailySolvedToday, dailyView } from "@/lib/daily";
import { activeQuest, recentQuests, weekGp } from "@/lib/quests";
import { comboMultiplier, DAILY_TIERS, isDoubleWeek, rankColor, TRAINING_MODES, type TrainingMode } from "@/lib/scoring";
import { activeTraining, trainingHighscores } from "@/lib/training";
import { Gimme, Retry, Upsolve } from "./practice-tabs";
import { StoreTab } from "./StoreTab";
import { Empty } from "@/components/Empty";

export const metadata: Metadata = { title: "Git gud · PXL Arena" };

// The tabs (labels, hints, icons) live in components/sections.ts.
const TABS = [...GIT_GUD_SECTIONS, STORE_SECTION];
type Tab = "quest" | "daily" | "training" | "gimme" | "upsolve" | "retry" | "store";

const MENU: MenuGroup[] = [
  { title: "PLAY", items: GIT_GUD_SECTIONS.slice(0, 3) },
  {
    title: "PRACTICE",
    items: [...GIT_GUD_SECTIONS.slice(3), { id: "ide", label: "PXL IDE", hint: "write, run and test code", icon: "⌨", color: "bg-crt text-phosphor", href: "/ide" }],
  },
  { title: "REWARDS", items: [STORE_SECTION] },
];

const STATUS: Record<string, string> = { solved: "bg-phosphor", abandoned: "bg-signal text-white", expired: "bg-beige", void: "bg-sky" };

export default async function GitGudPage({ searchParams }: PageProps<"/gitgud">) {
  const me = await requireUser();
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "quest") as Tab;
  const myRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));
  // What the side menu and status panel show on every tab.
  const [quest, gp, training, dailySolved, purse] = me.cfHandle
    ? await Promise.all([activeQuest(me.id), weekGp(me.id), activeTraining(me.id), dailySolvedToday(me.id), wallet(me.id)])
    : [null, { gp: 0, n: 0 }, null, 0, null];
  const badges = {
    quest: quest ? "ACTIVE" : undefined,
    daily: `${dailySolved}/${DAILY_TIERS.length}`,
    training: training ? "RUN ON" : undefined,
    wallet: purse ? `${purse.balance} GP` : undefined,
  };
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Pxl mood="wow" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">GIT GUD</h1>
            <p className="font-term text-xl text-acm-dark">&gt; gitguds, the daily race, training and practice tools.</p>
          </div>
        </div>
        {/* The records live on their own pages: plain buttons, not menu items. */}
        <div className="flex flex-wrap gap-3">
          <Link href="/daily" className="btn btn-ghost">
            DAILY CALENDAR ▶
          </Link>
          <Link href="/wrapup" className="btn btn-ghost">
            WEEKLY WRAP-UP ▶
          </Link>
        </div>
      </div>

      <WithSideMenu
        menu={
          <>
            <SideMenu label="Git gud sections" groups={MENU} current={tab} href={(id) => `/gitgud?tab=${id}`} badges={badges} />
            {me.cfHandle && <PlayerStatus combo={me.questCombo} week={gp} />}
          </>
        }
      >
        <section aria-labelledby="gg-section" className="min-w-0 space-y-6">
            <h2 id="gg-section" className="sr-only">
              {current.label}: {current.hint}
            </h2>
            {!me.cfHandle && tab !== "daily" ? (
              <Window title="NO_HANDLE.ERR">
                <p className="flex flex-wrap items-center gap-3">
                  <Link href="/me" className="btn">LINK YOUR HANDLE ▶</Link> to play.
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
            ) : tab === "store" ? (
              <StoreTab me={{ id: me.id, cfHandle: me.cfHandle!, cfRating: me.cfRating, equipped: me.equipped }} />
            ) : (
              <Retry userId={me.id} handle={me.cfHandle!} />
            )}
        </section>
      </WithSideMenu>
    </div>
  );
}

/** Combo, this week's GP and (in the month's last week) the double-GP bonus, visible from every tab. */
function PlayerStatus({ combo, week }: { combo: number; week: { gp: number; n: number } }) {
  const doubleWeek = isDoubleWeek();
  const stats = [
    { label: "combo", value: `×${comboMultiplier(combo)}`, detail: `${combo} in a row`, hint: "Gitguds solved in a row. Abandoning one resets it." },
    { label: "this week", value: `${week.gp} GP`, detail: `${week.n} gitgud${week.n === 1 ? "" : "s"}` },
  ];
  return (
    <div className="min-w-0">
      <h2 className="mb-1.5 font-pixel text-[8px] tracking-widest text-ink/70">YOUR STATS</h2>
      <div className="border-[3px] border-ink bg-surface p-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <dl className="space-y-1">
          {stats.map((s) => (
            <div key={s.label} title={s.hint} className="flex flex-wrap items-baseline justify-between gap-x-2">
              <dt className="font-term text-lg text-ink/75">{s.label}</dt>
              <dd>
                <span className="font-pixel text-[10px] text-title">{s.value}</span>{" "}
                <span className="font-term text-base text-ink/70">· {s.detail}</span>
              </dd>
            </div>
          ))}
        </dl>
        {doubleWeek && (
          <p className="mt-1.5 bg-signal px-2 py-1 text-center font-pixel text-[8px] leading-relaxed text-white" title="Last 7 days of the month: every gitgud pays double">
            ×2 DOUBLE GP WEEK
          </p>
        )}
        <Link href="/leaderboard" className="chip mt-2 w-full justify-center">
          SCOREBOARDS ▶
        </Link>
      </div>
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
      <Window title="GITGUD_LOG.TXT">
        {recent.length === 0 ? (
          <Empty>no finished gitguds yet. roll one above and solve it on Codeforces.</Empty>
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
              className={`border-2 border-ink px-2 py-0.5 font-pixel text-[8px] ${m === board ? "bg-navy text-paper" : "bg-panel hover:bg-beige"}`}
            >
              {TRAINING_MODES[m].name.toUpperCase()}
            </Link>
          ))}
        </nav>
        {top.length === 0 ? (
          <Empty mood="happy">no runs yet. set the first record!</Empty>
        ) : (
          <ol className="divide-y-2 divide-ink/10">
            {top.map((t, i) => (
              <li key={t.handle} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="w-6 font-pixel text-[10px]">{i + 1}</span>
                <Link href={`/u/${t.handle}`} className="min-w-0 flex-1 truncate font-semibold hover:underline" style={{ color: rankColor(t.rating) }}>
                  {t.handle}
                </Link>
                <span className="font-term text-lg text-ink/75">peak {t.peak || "-"}</span>
                <span className="w-10 text-right font-pixel text-xs text-title">{t.score}</span>
              </li>
            ))}
          </ol>
        )}
      </Window>
    </div>
  );
}
