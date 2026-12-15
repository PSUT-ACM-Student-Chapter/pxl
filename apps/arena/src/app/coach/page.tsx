import type { Metadata } from "next";
import Link from "next/link";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { dayMonthFmt, dateTimeFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { Pxl } from "@/components/Pxl";
import { COACHING_TABS } from "@/components/sections";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { type TraineePulse, traineePulses } from "@/lib/coach-pulse";
import { DEFAULT_COACH_CAPACITY_CONFIG, EMPTY_COACH_LOAD, formatLoadBreakdown } from "@/lib/coach-stats";
import {
  canTakePart,
  coachLoad,
  coachRow,
  getCoachCapacityConfig,
  isActiveCoach,
  isManager,
  myCoach,
  myTrainees,
  offersFor,
  openCoaches,
  pairSummaries,
  pendingCoachCount,
  poolCountsFor,
  poolEntry,
  poolFor,
  renewalQuestions,
  sentOffers,
} from "@/lib/coaching";
import { checkFeature } from "@/lib/policy";
import {
  canCoachTeams,
  canManageTeamCoaching,
  listMyTeamsWithCoaching,
  listTeamsCoachedByUser,
} from "@/lib/team-coaching";
import { ConfirmSubmit } from "../training/forms";
import { answerRenewalAction, declineOfferAction, endPairAction, leavePoolAction, stopCoachingAction } from "./actions";
import { CoachDashboardClient, type CoachTraineeItem } from "./CoachDashboardClient";
import { CoachingModeSwitch } from "./CoachingModeSwitch";
import { CoachGuide } from "./CoachNudges";
import { CoachPoolClient, type PoolCandidate } from "./CoachPoolClient";
import { AcceptOffer, PoolForm, VolunteerForm } from "./forms";
import { TeamCoachingPersonalTab } from "./teams/_components/TeamCoachingTab";
import { TraineeCoachesClient } from "./TraineeCoachesClient";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

type Tab = keyof typeof COACHING_TABS;
const TABS = Object.keys(COACHING_TABS) as Tab[];

/**
 * Coaching (/coach) for students, coaches, and managers:
 * - ?tab=coach: Coach Dashboard (all trainees together, KPIs, triage, quick workspace links)
 * - ?tab=teams: Team Coaching (teams I coach + my competition teams)
 * - ?tab=pool: Searchable pool of students looking for a coach
 * - ?tab=settings: Volunteer / capacity / bio / stop coaching (kept out of the dashboard)
 * - ?tab=trainee: Get coached (my coaching snapshot, incoming offers, browse coaches, pool note)
 */
export default async function CoachPage({ searchParams }: PageProps<"/coach">) {
  const me = await requireMember();
  const gate = await checkFeature("coaching");
  if (!gate.visible) return <FeatureUnavailable title="1:1 Coaching" decision={gate} />;
  const now = new Date(await serverNow());
  const [row, manager, teamCoachCap, teamCoachingMgr, coach, pool, questions] = await Promise.all([
    coachRow(me.id),
    isManager(me),
    canCoachTeams(me),
    canManageTeamCoaching(me),
    myCoach(me.id),
    poolEntry(me.id),
    renewalQuestions(me.id),
  ]);

  const volunteered = Boolean(row && !row.leftAt);
  const activeCoach = isActiveCoach(row);
  const asked = (await searchParams).tab;
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : activeCoach ? "coach" : "trainee";

  const needCapacityConfig = tab === "settings" || (tab === "coach" && !activeCoach);
  const [coachesOpen, offers, poolSeen, poolCounts, sent, trainees, myLoad, capacityConfig, pendingApprovals, coachedTeams, myTeamsCoached] =
    await Promise.all([
      tab === "trainee" && pool && !coach ? openCoaches(me.id) : [],
      pool && !coach ? offersFor(me.id) : [],
      activeCoach && tab === "pool" ? poolFor(me.id) : [],
      activeCoach && tab !== "pool" ? poolCountsFor(me.id) : null,
      activeCoach && tab === "pool" ? sentOffers(me.id) : new Map<string, string>(),
      activeCoach ? myTrainees(me.id) : [],
      activeCoach ? coachLoad(me.id) : Promise.resolve(EMPTY_COACH_LOAD),
      needCapacityConfig ? getCoachCapacityConfig() : Promise.resolve(DEFAULT_COACH_CAPACITY_CONFIG),
      manager ? pendingCoachCount() : 0,
      tab === "teams" ? listTeamsCoachedByUser(me.id) : Promise.resolve([]),
      tab === "teams" ? listMyTeamsWithCoaching(me.id) : Promise.resolve([]),
    ]);

  const needCoachMetrics = activeCoach && tab === "coach";
  const needTraineeSummary = tab === "trainee" && Boolean(coach);

  const [pulses, coachSummaries, mySummaryMap] = await Promise.all([
    needCoachMetrics
      ? traineePulses(trainees.map((t) => t.traineeId).filter((id): id is string => Boolean(id)))
      : Promise.resolve(new Map<string, TraineePulse>()),
    needCoachMetrics ? pairSummaries(trainees.map((t) => t.id), now) : Promise.resolve(new Map()),
    needTraineeSummary && coach ? pairSummaries([coach.id], now) : Promise.resolve(new Map()),
  ]);

  const freeSlots = row && activeCoach ? Math.max(0, row.capacity - myLoad.total) : 0;
  const loadBreakdown = formatLoadBreakdown(myLoad);
  const poolTotal = poolCounts ? poolCounts.total : poolSeen.length;
  const starredMeCount = poolCounts ? poolCounts.starredMe : poolSeen.filter((m) => m.starredMe).length;

  // Build CoachDashboardClient items + KPIs
  const traineeItems: CoachTraineeItem[] = trainees.map((t) => {
    const pulse = t.traineeId ? (pulses.get(t.traineeId) ?? null) : null;
    const sum = coachSummaries.get(t.id) ?? null;
    return {
      pairId: t.id,
      traineeId: t.traineeId,
      handle: t.handle,
      rating: t.rating,
      startedLabel: dayMonthFmt.format(t.startedAt),
      pulse,
      summary: sum
        ? {
            open: sum.open,
            overdue: sum.overdue,
            done: sum.done,
            total: sum.total,
            activeBlock: sum.activeBlock,
            nextDueLabel: sum.nextDue ? dateTimeFmt.format(sum.nextDue.dueAt) : null,
          }
        : null,
    };
  });

  const attentionCount = traineeItems.filter((t) => {
    const p = t.pulse;
    const overdue = (t.summary?.overdue ?? 0) > 0;
    const inactive = p ? p.daysSinceLast === null || p.daysSinceLast >= 7 : false;
    const lowSolo = p?.soloShare != null && p.soloShare < 0.5;
    return overdue || inactive || Boolean(p?.threeDrops) || lowSolo;
  }).length;
  const totalOverdue = traineeItems.reduce((n, t) => n + (t.summary?.overdue ?? 0), 0);
  const totalOpen = traineeItems.reduce((n, t) => n + (t.summary?.open ?? 0) + (t.summary?.overdue ?? 0), 0);
  const totalSolves30d = traineeItems.reduce((n, t) => n + (t.pulse?.solves30d ?? 0), 0);

  // Build PoolCandidate items for CoachPoolClient
  const poolCandidates: PoolCandidate[] = poolSeen.map((m) => ({
    id: m.id,
    handle: m.handle,
    name: m.name,
    rating: m.rating,
    note: m.note,
    joinedLabel: dayMonthFmt.format(m.joinedAt),
    joinedMs: m.joinedAt.getTime(),
    starredMe: m.starredMe,
    recent: m.recent,
    weak: m.weak,
    offerId: sent.get(m.id) ?? null,
  }));

  // Build SideMenu groups (coaches see COACHING first; non-coaches see AS A STUDENT first)
  const coachingGroup: MenuGroup = {
    title: "COACHING",
    items: [
      {
        id: "coach",
        label: activeCoach ? "DASHBOARD" : "BE A COACH",
        hint: activeCoach ? `${myLoad.total}/${row!.capacity} slots` : volunteered ? "approval pending" : "volunteer to coach",
        icon: "🧑‍🏫",
        color: "bg-acm text-white",
      },
      ...(activeCoach
        ? [
            {
              id: "pool",
              label: "THE POOL",
              hint: starredMeCount > 0 ? `${starredMeCount} starred you · ${poolTotal} total` : `${poolTotal} waiting for a coach`,
              icon: "🏊",
              color: "bg-sky",
            },
          ]
        : []),
      ...(volunteered
        ? [
            {
              id: "settings",
              label: "SETTINGS",
              hint: activeCoach ? `cap ${row!.capacity} · bio & status` : "edit application",
              icon: "⚙",
              color: "bg-beige",
            },
          ]
        : []),
    ],
  };

  const studentGroup: MenuGroup = {
    title: "AS A STUDENT",
    items: [
      {
        id: "trainee",
        label: coach ? "MY COACH" : "GET COACHED",
        hint: coach ? `with ${coach.handle ?? "coach"}` : pool ? `${offers.length} offer${offers.length === 1 ? "" : "s"} · in pool` : "find a coach",
        icon: "🎯",
        color: "bg-phosphor",
      },
      ...(coach && me.cfHandle
        ? [
            {
              id: "my-plan",
              label: "MY PLAN",
              hint: "open your coaching workspace",
              icon: "▶",
              color: "bg-signal text-white",
              href: `/coach/${encodeURIComponent(me.cfHandle)}`,
            },
          ]
        : []),
    ],
  };

  const teamCoachingGroup: MenuGroup = {
    title: "TEAM COACHING",
    items: [
      {
        id: "teams",
        label: "TEAMS",
        hint: teamCoachCap ? "teams you coach & your teams" : "your team coaching workspaces",
        icon: "👥",
        color: "bg-amber text-console",
      },
    ],
  };

  const groups: MenuGroup[] = activeCoach
    ? [coachingGroup, teamCoachingGroup, studentGroup]
    : [studentGroup, teamCoachingGroup, coachingGroup];

  const mySummary = coach ? (mySummaryMap.get(coach.id) ?? null) : null;
  const myPlanHref = me.cfHandle ? `/coach/${encodeURIComponent(me.cfHandle)}` : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">COACHING</h1>
            <p className="font-term text-xl text-acm-dark">
              &gt; get a coach who picks your problems and tracks your progress, or coach individuals and teams.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {coach && myPlanHref && (
            <Link href={myPlanHref} className="btn">
              MY PLAN ▶
            </Link>
          )}
          {(manager || teamCoachingMgr) && (
            <CoachingModeSwitch mode="personal" pendingApprovals={manager ? pendingApprovals : 0} />
          )}
        </div>
      </div>

      {/* Semester renewal prompt */}
      {questions.length > 0 && (
        <Window title="NEW_SEMESTER.EXE" className="border-amber">
          <ul className="divide-y-2 divide-ink/10">
            {questions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  Keep coaching together this semester? {q.side === "coach" ? "Your trainee" : "Your coach"}:{" "}
                  {q.handle ? <Handle handle={q.handle} rating={q.rating} /> : "deleted member"}
                </span>
                <form action={answerRenewalAction}>
                  <input type="hidden" name="pair" value={q.id} />
                  <input type="hidden" name="answer" value="keep" />
                  <button className="chip">✓ KEEP</button>
                </form>
                <form action={answerRenewalAction}>
                  <input type="hidden" name="pair" value={q.id} />
                  <input type="hidden" name="answer" value="end" />
                  <ConfirmSubmit
                    message={
                      q.side === "coach"
                        ? `Stop coaching ${q.handle ?? "them"}? They go back to the pool.`
                        : "Stop being coached? You go back to the pool."
                    }
                  >
                    END
                  </ConfirmSubmit>
                </form>
              </li>
            ))}
          </ul>
        </Window>
      )}

      <WithSideMenu
        menu={
          <SideMenu
            label="Coaching sections"
            groups={groups}
            current={tab}
            href={(id) => `/coach?tab=${id}`}
          />
        }
      >
        {/* ======================== TEAM COACHING ======================== */}
        {tab === "teams" && (
          <TeamCoachingPersonalTab
            coachedTeams={coachedTeams}
            myTeams={myTeamsCoached}
            canCoach={teamCoachCap}
          />
        )}

        {/* ======================== COACH DASHBOARD ======================== */}
        {tab === "coach" && (
          <div className="space-y-6">
            {activeCoach ? (
              <>
                {/* Coach KPI summary strip */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-tour="coach">
                  <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                    <div className="font-pixel text-[8px] text-ink/70">CAPACITY</div>
                    <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                      {myLoad.total} / {row!.capacity}
                    </div>
                    <div className="mt-2">
                      <Meter label="Slots" value={myLoad.total} max={row!.capacity} color="bg-acm">
                        {freeSlots} free
                      </Meter>
                    </div>
                    {loadBreakdown && <p className="mt-1 text-[11px] text-ink/65">{loadBreakdown}</p>}
                  </div>

                  <div
                    className={`border-2 border-line p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] ${
                      attentionCount > 0 ? "bg-signal/10" : "bg-phosphor/15"
                    }`}
                  >
                    <div className="font-pixel text-[8px] text-ink/70">NEEDS ATTENTION</div>
                    <div className={`mt-1 font-term text-3xl leading-none font-bold ${attentionCount > 0 ? "text-signal" : "text-acm-dark"}`}>
                      {attentionCount}
                    </div>
                    <p className="mt-1 text-xs text-ink/75">
                      {attentionCount > 0 ? "overdue, idle 7d+, or low solo" : "everyone is on track"}
                    </p>
                  </div>

                  <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                    <div className="font-pixel text-[8px] text-ink/70">ROSTER ACTIVITY</div>
                    <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                      {totalSolves30d}
                    </div>
                    <p className="mt-1 text-xs text-ink/75">
                      solves (30d) · {totalOpen} open{totalOverdue > 0 ? ` (${totalOverdue} late)` : ""}
                    </p>
                  </div>

                  <Link
                    href="/coach?tab=pool"
                    className="block border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] transition-colors hover:bg-sky/40"
                  >
                    <div className="font-pixel text-[8px] text-ink/70">THE POOL ▶</div>
                    <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                      {poolTotal}
                    </div>
                    <p className="mt-1 text-xs text-ink/75">
                      {starredMeCount > 0 ? `★ ${starredMeCount} starred you` : "students waiting"}
                    </p>
                  </Link>
                </div>

                {/* All trainees dashboard */}
                <Window
                  title={
                    loadBreakdown
                      ? `YOUR_TRAINEES (${trainees.length}) · ${myLoad.total}/${row!.capacity} SLOTS`
                      : `YOUR_TRAINEES (${trainees.length}/${row!.capacity})`
                  }
                  barRight={
                    <div className="flex items-center gap-2">
                      {freeSlots > 0 && (
                        <Link href="/coach?tab=pool" className="chip text-xs">
                          + PICK FROM POOL ({poolTotal})
                        </Link>
                      )}
                      <Link href="/coach?tab=settings" className="chip text-xs">
                        ⚙ SETTINGS
                      </Link>
                    </div>
                  }
                >
                  <CoachDashboardClient trainees={traineeItems} />
                </Window>
              </>
            ) : (
              <Window title={volunteered ? "APPROVAL_PENDING.EXE" : "BECOME_A_COACH.EXE"} tour="coach">
                <div className="space-y-4">
                  {volunteered ? (
                    <>
                      <div className="border-2 border-amber bg-amber/15 p-4">
                        <p className="font-pixel text-[9px] text-ink">⏳ PENDING APPROVAL</p>
                        <p className="mt-2 font-term text-xl text-ink">
                          &gt; thanks for volunteering! the head of training will review and approve your application soon.
                        </p>
                      </div>
                      <VolunteerForm
                        capacity={row?.capacity ?? capacityConfig.defaultCapacity}
                        bio={row?.bio ?? ""}
                        max={Math.max(capacityConfig.maxSelfCapacity, row!.capacity)}
                        saved
                      />
                    </>
                  ) : (
                    <>
                      <p className="text-sm">
                        Coach someone in the club: pick problems with timed hints, organize 2–4 week training blocks, set goals and contest rules, and follow their progress from one dashboard. You can coach and have your own coach at the same time.
                      </p>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="border-2 border-line bg-surface p-3">
                          <div className="font-pixel text-[8px] text-acm-dark">1. VOLUNTEER</div>
                          <p className="mt-1 text-xs text-ink/75">Pick how many slots you can take and write a short bio.</p>
                        </div>
                        <div className="border-2 border-line bg-surface p-3">
                          <div className="font-pixel text-[8px] text-acm-dark">2. GET APPROVED</div>
                          <p className="mt-1 text-xs text-ink/75">The head of training approves new coaches from the Coaching Panel.</p>
                        </div>
                        <div className="border-2 border-line bg-surface p-3">
                          <div className="font-pixel text-[8px] text-acm-dark">3. PICK & COACH</div>
                          <p className="mt-1 text-xs text-ink/75">Send offers to students in the pool and track everyone together.</p>
                        </div>
                      </div>
                      <VolunteerForm
                        capacity={capacityConfig.defaultCapacity}
                        bio=""
                        max={capacityConfig.maxSelfCapacity}
                        saved={false}
                      />
                    </>
                  )}
                </div>
              </Window>
            )}
            <CoachGuide role="coach" defaultOpen={!volunteered || trainees.length === 0} />
          </div>
        )}

        {/* ======================== THE POOL (FOR COACHES) ======================== */}
        {tab === "pool" && (
          <div className="space-y-4">
            {!activeCoach ? (
              <Window title="THE_POOL.EXE" tour="coach">
                <p className="font-term text-xl text-ink/75">
                  &gt; only approved coaches can browse the student pool and send offers.
                </p>
                <div className="mt-3">
                  <Link href="/coach?tab=settings" className="btn">
                    VOLUNTEER TO COACH ▶
                  </Link>
                </div>
              </Window>
            ) : (
              <Window
                title={`THE_POOL (${poolSeen.length})`}
                tour="coach"
                barRight={
                  <span
                    className={`border border-line px-2 py-0.5 font-pixel text-[8px] ${
                      freeSlots > 0 ? "bg-phosphor text-console" : "bg-amber text-console"
                    }`}
                  >
                    {freeSlots > 0 ? `${freeSlots} FREE SLOT${freeSlots === 1 ? "" : "S"}` : "ROSTER FULL"}
                  </span>
                }
              >
                <CoachPoolClient members={poolCandidates} freeSlots={freeSlots} />
              </Window>
            )}
          </div>
        )}

        {/* ======================== COACH SETTINGS ======================== */}
        {tab === "settings" && (
          <div className="space-y-6">
            <Window title={volunteered ? "COACH_SETTINGS.EXE" : "VOLUNTEER.EXE"} tour="coach">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {activeCoach ? (
                    <span className="border-2 border-line bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-console">
                      ✓ APPROVED COACH · {myLoad.total}/{row!.capacity} SLOTS{loadBreakdown ? ` (${loadBreakdown})` : ""}
                    </span>
                  ) : volunteered ? (
                    <span className="border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[8px] text-console">
                      ⏳ WAITING FOR APPROVAL
                    </span>
                  ) : (
                    <span className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] text-ink/75">
                      NOT COACHING YET
                    </span>
                  )}
                </div>

                {!volunteered && (
                  <p className="text-sm text-ink/80">
                    Volunteer to coach other members. The head of training approves new coaches, and you can update your capacity or bio any time.
                  </p>
                )}

                <VolunteerForm
                  capacity={volunteered ? row!.capacity : capacityConfig.defaultCapacity}
                  bio={volunteered ? (row?.bio ?? "") : ""}
                  max={Math.max(capacityConfig.maxSelfCapacity, volunteered ? row!.capacity : 0)}
                  saved={volunteered}
                />
              </div>
            </Window>

            {volunteered && (
              <Window title="DANGER_ZONE.EXE" className="border-signal/60">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-sm">Stop coaching</p>
                    <p className="text-xs text-ink/75">
                      Ends all pairs where you are the coach (your trainees return to the pool), withdraws open offers, and removes you from the coach roster. Returning later requires approval again.
                    </p>
                  </div>
                  <form action={stopCoachingAction}>
                    <ConfirmSubmit message="Stop coaching? Coming back later needs approving again.">
                      STOP COACHING
                    </ConfirmSubmit>
                  </form>
                </div>
              </Window>
            )}
          </div>
        )}

        {/* ======================== GET COACHED / STUDENT VIEW ======================== */}
        {tab === "trainee" && (
          <div className="space-y-6">
            {coach ? (
              <>
                <Window title="MY_COACH.EXE" tour="coach">
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-2 border-line bg-surface p-4">
                      <div>
                        <div className="font-pixel text-[8px] text-ink/65">YOUR COACH</div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-lg">
                          {coach.handle ? <Handle handle={coach.handle} rating={coach.rating} /> : "deleted member"}
                          <span className="font-term text-xl text-ink/70">{coach.rating ?? "unrated"}</span>
                        </div>
                        <p className="text-xs text-ink/65">Coaching together since {dayMonthFmt.format(coach.startedAt)}</p>
                      </div>
                      {myPlanHref && (
                        <Link href={myPlanHref} className="btn">
                          OPEN MY PLAN ▶
                        </Link>
                      )}
                    </div>

                    {/* Student plan snapshot */}
                    {mySummary && (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        <div className="border-2 border-line bg-surface p-3">
                          <div className="font-pixel text-[8px] text-ink/65">TO DO</div>
                          <div className="mt-1 font-term text-3xl leading-none font-bold">
                            {mySummary.open + mySummary.overdue}
                          </div>
                          <p className={`mt-1 text-xs ${mySummary.overdue > 0 ? "text-signal font-semibold" : "text-ink/70"}`}>
                            {mySummary.overdue > 0 ? `${mySummary.overdue} overdue` : "none overdue"}
                          </p>
                        </div>
                        <div className="border-2 border-line bg-surface p-3">
                          <div className="font-pixel text-[8px] text-ink/65">SOLVED IN SET</div>
                          <div className="mt-1 font-term text-3xl leading-none font-bold text-acm-dark">
                            {mySummary.done} / {mySummary.total}
                          </div>
                          <p className="mt-1 text-xs text-ink/70">assigned problems</p>
                        </div>
                        <div className="col-span-2 border-2 border-line bg-surface p-3 sm:col-span-1">
                          <div className="font-pixel text-[8px] text-ink/65">ACTIVE BLOCK</div>
                          {mySummary.activeBlock ? (
                            <div className="mt-1.5">
                              <Meter
                                label={mySummary.activeBlock.name}
                                value={mySummary.activeBlock.done}
                                max={Math.max(1, mySummary.activeBlock.total)}
                                color="bg-acm"
                              >
                                {mySummary.activeBlock.done}/{mySummary.activeBlock.total}
                              </Meter>
                            </div>
                          ) : (
                            <p className="mt-1 font-term text-lg text-ink/65">No active block</p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Quick workspace links */}
                    {myPlanHref && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-pixel text-[8px] text-ink/65">JUMP TO:</span>
                        <Link href={`${myPlanHref}?tab=next`} className="chip">▶ NEXT</Link>
                        <Link href={`${myPlanHref}?tab=plan`} className="chip"># PLAN</Link>
                        <Link href={`${myPlanHref}?tab=targets`} className="chip">★ TARGETS</Link>
                        <Link href={`${myPlanHref}?tab=progress`} className="chip">↗ PROGRESS</Link>
                        <Link href={`${myPlanHref}?tab=notes`} className="chip">✎ NOTES</Link>
                      </div>
                    )}

                    {/* Danger zone tucked safely away */}
                    <details className="border-t-2 border-ink/10 pt-3">
                      <summary className="cursor-pointer text-xs font-semibold text-ink/65 hover:text-ink">
                        Manage coaching relationship…
                      </summary>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-2 border-signal/40 bg-signal/5 p-3">
                        <p className="text-xs text-ink/80">
                          Need to switch coaches? Ending coaching returns you to the pool so another coach can pick you.
                        </p>
                        <form action={endPairAction}>
                          <input type="hidden" name="pair" value={coach.id} />
                          <ConfirmSubmit message="Stop being coached? You go back to the pool.">
                            END COACHING
                          </ConfirmSubmit>
                        </form>
                      </div>
                    </details>
                  </div>
                </Window>
              </>
            ) : !canTakePart(me) ? (
              <Window title="GET_COACHED.EXE" tour="coach">
                <p className="font-term text-xl text-ink/70">
                  &gt; link your Codeforces handle (and make sure your profile isn&apos;t hidden) to get a coach.
                </p>
                <div className="mt-4">
                  <Link href="/me" className="btn">
                    OPEN ACCOUNT SETTINGS ▶
                  </Link>
                </div>
              </Window>
            ) : (
              <>
                {/* Incoming offers (highest priority when in pool) */}
                {offers.length > 0 && (
                  <Window title={`INCOMING_OFFERS (${offers.length})`} className="border-phosphor">
                    <div className="space-y-3">
                      {offers.map((o) => (
                        <div
                          key={o.id}
                          className="flex flex-wrap items-start justify-between gap-3 border-2 border-line bg-surface p-4 shadow-[2px_2px_0_0_var(--color-shadow)]"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p className="text-sm">
                              {o.handle && <Handle handle={o.handle} rating={o.rating} />}{" "}
                              <span className="text-ink/70">{o.rating ?? "unrated"} wants to coach you</span>
                            </p>
                            {o.message && (
                              <div className="border-l-2 border-acm bg-panel/60 px-3 py-1.5 text-sm">
                                <UserText text={`“${o.message}”`} />
                              </div>
                            )}
                            {o.bio && <UserText className="text-xs text-ink/70" text={o.bio} />}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <AcceptOffer offer={o.id} />
                            <form action={declineOfferAction}>
                              <input type="hidden" name="offer" value={o.id} />
                              <button className="inline-flex min-h-9 items-center justify-center border-2 border-control bg-panel px-3.5 py-1.5 font-pixel text-[8px] text-signal shadow-[2px_2px_0_0_var(--color-shadow)] cursor-pointer hover:bg-signal/10 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none">
                                DECLINE
                              </button>
                            </form>
                          </div>
                        </div>
                      ))}
                    </div>
                  </Window>
                )}

                {/* Pool status & note */}
                <Window title={pool ? "IN_THE_POOL.EXE" : "GET_COACHED.EXE"} tour="coach">
                  <div className="space-y-4">
                    {pool ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-acm bg-sky/35 px-3.5 py-2.5 text-sm">
                        <span>
                          <strong>You&apos;re in the pool!</strong> Star the coaches you&apos;d like below — they see you at the top of their list and can send you an offer.
                        </span>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm">
                          Join the coaching pool to get matched with a senior club member who picks problems for your level, sets goals, and reviews your progress.
                        </p>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="border-2 border-line bg-surface p-3">
                            <div className="font-pixel text-[8px] text-acm-dark">1. JOIN THE POOL</div>
                            <p className="mt-1 text-xs text-ink/75">Tell coaches what you want to improve and your weekly pace.</p>
                          </div>
                          <div className="border-2 border-line bg-surface p-3">
                            <div className="font-pixel text-[8px] text-acm-dark">2. STAR COACHES</div>
                            <p className="mt-1 text-xs text-ink/75">Browse available coaches and star the ones you&apos;d like to work with.</p>
                          </div>
                          <div className="border-2 border-line bg-surface p-3">
                            <div className="font-pixel text-[8px] text-acm-dark">3. ACCEPT OFFER</div>
                            <p className="mt-1 text-xs text-ink/75">Accept an offer to unlock your personal coaching workspace.</p>
                          </div>
                        </div>
                      </>
                    )}

                    <PoolForm note={pool?.note ?? ""} saved={Boolean(pool)} />

                    {pool && (
                      <div className="border-t-2 border-ink/10 pt-3">
                        <form action={leavePoolAction}>
                          <ConfirmSubmit message="Leave the pool? Your stars and offers go too.">
                            LEAVE THE POOL
                          </ConfirmSubmit>
                        </form>
                      </div>
                    )}
                  </div>
                </Window>

                {/* Available coaches directory */}
                {pool && (
                  <Window title={`AVAILABLE_COACHES (${coachesOpen.length})`}>
                    <TraineeCoachesClient coaches={coachesOpen} />
                  </Window>
                )}
              </>
            )}
            <CoachGuide role="trainee" defaultOpen={!coach} />
          </div>
        )}
      </WithSideMenu>
    </div>
  );
}
