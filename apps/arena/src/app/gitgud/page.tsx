import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GitGud } from "@/components/GitGud";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { QuestThis } from "@/components/QuestThis";
import { GIT_GUD_SECTIONS } from "@/components/sections";
import { GIT_GUD_TAGS, matchingPositions, parsePositions, positionsLabel, ratingLabel } from "@/lib/gitgud";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { requireUser } from "@/lib/auth";
import { wakeUpQuest } from "@/lib/boards";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { activeQuest, recentQuests, versionsOf, weekGp } from "@/lib/quests";
import { comboMultiplier, isDoubleWeek, PROBLEM_RATINGS } from "@/lib/scoring";
import { Suspense } from "react";
import { Gimme, Retry, RetryLoading, Upsolve } from "./practice-tabs";
import { Sheet } from "./sheet-tab";
import { Empty } from "@/components/Empty";

export const metadata: Metadata = { title: "Git gud · PXL Arena" };

// The tabs (labels, hints, icons) live in components/sections.ts. Everything
// else (Daily Gud, the IDE) has its own page in the top bar's menus.
type Tab = "quest" | "gimme" | "upsolve" | "sheet";
const MENU: MenuGroup[] = [{ title: "PLAY", items: GIT_GUD_SECTIONS }];

// Old ?tab= links (Discord messages, bookmarks) go where those sections live now.
const MOVED: Record<string, string> = { daily: "/daily", training: "/gitgud", retry: "/gitgud?tab=upsolve" };

const STATUS: Record<string, string> = { solved: "bg-phosphor", abandoned: "bg-signal text-white", expired: "bg-beige", void: "bg-sky" };

export default async function GitGudPage({ searchParams }: PageProps<"/gitgud">) {
  const sp = await searchParams;
  if (typeof sp.tab === "string" && MOVED[sp.tab]) redirect(MOVED[sp.tab]);
  const me = await requireUser();
  const tab = (GIT_GUD_SECTIONS.find((t) => t.id === sp.tab)?.id ?? "quest") as Tab;
  const myRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));
  // ?rating=1400&topic=dp: preset the picker (PROGRESS links here).
  const askedRating = Number(sp.rating);
  const presetRating = (PROBLEM_RATINGS as readonly number[]).includes(askedRating) ? askedRating : myRating;
  const presetTag = (GIT_GUD_TAGS as readonly string[]).includes(String(sp.topic)) ? String(sp.topic) : "";
  // What the side menu and status panel show on every tab.
  const [quest, gp] = me.cfHandle ? await Promise.all([activeQuest(me.id), weekGp(me.id)]) : [null, { gp: 0, n: 0 }];
  const badges = { quest: quest ? "ACTIVE" : undefined };
  const current = GIT_GUD_SECTIONS.find((t) => t.id === tab)!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Pxl mood="wow" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">GIT GUD</h1>
            <p className="font-term text-xl text-acm-dark">&gt; roll a gitgud, or find practice that fits you.</p>
          </div>
        </div>
      </div>

      <WithSideMenu
        menu={
          <>
            <div data-tour="gg-menu">
              <SideMenu label="Git gud sections" groups={MENU} current={tab} href={(id) => `/gitgud?tab=${id}`} badges={badges} />
            </div>
            {me.cfHandle && (
              <div data-tour="gg-stats">
                <PlayerStatus combo={me.questCombo} week={gp} />
              </div>
            )}
          </>
        }
      >
        <section aria-labelledby="gg-section" className="min-w-0 space-y-6">
            <h2 id="gg-section" className="sr-only">
              {current.label}: {current.hint}
            </h2>
            {!me.cfHandle ? (
              <Window title="NO_HANDLE.ERR">
                <p className="flex flex-wrap items-center gap-3">
                  <Link href="/me" className="btn">LINK YOUR HANDLE ▶</Link> to play.
                </p>
              </Window>
            ) : tab === "quest" ? (
              <QuestTab userId={me.id} active={quest} combo={me.questCombo} defaultRating={presetRating} defaultTag={presetTag} />
            ) : tab === "sheet" ? (
              <Sheet sp={sp} userId={me.id} cfRating={me.cfRating} />
            ) : tab === "gimme" ? (
              <Gimme sp={sp} userId={me.id} myRating={Math.min(3500, Math.max(800, Math.round((me.cfRating || 800) / 100) * 100))} />
            ) : (
              // Contest leftovers, then problems you tried and never got accepted.
              <>
                <Upsolve userId={me.id} />
                {/* Codeforces can be slow: show the rest of the page first, then stream this in. */}
                <Suspense fallback={<RetryLoading />}>
                  <Retry userId={me.id} handle={me.cfHandle!} />
                </Suspense>
              </>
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
      <div className="border-[3px] border-line bg-surface p-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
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
      </div>
    </div>
  );
}

async function QuestTab({
  userId,
  active,
  combo,
  defaultRating,
  defaultTag,
}: {
  userId: string;
  active: Awaited<ReturnType<typeof activeQuest>> | null;
  combo: number;
  defaultRating: number;
  defaultTag: string;
}) {
  const [recent, now, me, versions] = await Promise.all([
    recentQuests(userId, 8),
    serverNow(),
    db.select({ rating: users.cfRating }).from(users).where(eq(users.id, userId)),
    // BY LETTER on a split problem: its versions, to switch between.
    active && parsePositions(active.chosenTag) ? versionsOf(active.problemKey) : [],
  ]);
  const wake = active ? null : await wakeUpQuest(userId, me[0]?.rating ?? null);
  return (
    <div className="space-y-6">
      {wake && (
        // A gentle nudge, not a whole window: one line and a warm-up problem.
        <div className="flex flex-wrap items-center gap-3 border-[3px] border-line bg-amber/30 px-3 py-2">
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
      <Window title="GIT_GUD.EXE" tour="gg-roll">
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
              position: parsePositions(active.chosenTag) ? positionsLabel(matchingPositions(parsePositions(active.chosenTag)!, active.problemKey.split("-")[1])) : null,
              ratingRange: active.chosenRatingTo ? ratingLabel(active.chosenRating, active.chosenRatingTo) : null,
              versions: versions.map((v) => ({ key: v.key, index: v.index, rating: v.rating })),
            }
          }
          combo={combo}
          defaultRating={defaultRating}
          defaultTag={defaultTag}
          serverNow={now}
        />
      </Window>
      <Window title="GITGUD_LOG.TXT" tour="gg-log">
        {recent.length === 0 ? (
          <Empty>no finished gitguds yet. roll one above and solve it on Codeforces.</Empty>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {recent.map((q) => (
              <li key={q.id} className="flex items-center gap-2 py-1.5 text-sm">
                <span className={`w-16 shrink-0 border-2 border-line text-center font-pixel text-[8px] ${STATUS[q.status] ?? ""}`}>{q.status.toUpperCase()}</span>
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

