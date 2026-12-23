import type { Metadata } from "next";
import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { dateTimeFmt, dayMonthFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { Pxl } from "@/components/Pxl";
import { COACHING_TABS } from "@/components/sections";
import { Tabs, type TabLink } from "@/components/Tabs";
import { Badge, Button, ButtonLink, PageHeader } from "@/components/ui";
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
 * Role-adaptive Coaching (/coach) for students, coaches, and managers:
 * - Pure students see their 1:1 plan / find-a-coach flow directly with a quiet "Volunteer to coach" CTA
 *   (plus a Team Coaching tab when relevant).
 * - Approved coaches see Trainees, Pool, Team Coaching, My Coach / Get Coached, and Settings tabs.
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
  const needCoachLoad = activeCoach && (tab === "coach" || tab === "pool" || tab === "settings");
  const [coachesOpen, offers, poolSeen, poolCounts, sent, trainees, myLoad, capacityConfig, pendingApprovals, coachedTeams, myTeamsCoached] =
    await Promise.all([
      tab === "trainee" && pool && !coach ? openCoaches(me.id) : [],
      (!activeCoach || tab === "trainee") && pool && !coach ? offersFor(me.id) : [],
      activeCoach && tab === "pool" ? poolFor(me.id) : [],
      activeCoach && tab !== "pool" ? poolCountsFor(me.id) : null,
      activeCoach && tab === "pool" ? sentOffers(me.id) : new Map<string, string>(),
      activeCoach && tab === "coach" ? myTrainees(me.id) : [],
      needCoachLoad ? coachLoad(me.id) : Promise.resolve(EMPTY_COACH_LOAD),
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

  const mySummary = coach ? (mySummaryMap.get(coach.id) ?? null) : null;
  const myPlanHref = me.cfHandle ? `/coach/${encodeURIComponent(me.cfHandle)}` : null;

  // Build clean, role-adaptive tab strip so students aren't overwhelmed by coach-only menus.
  const navTabs: TabLink[] = activeCoach
    ? [
        { icon: "🧑‍🏫", label: "Trainees", href: "/coach?tab=coach", current: tab === "coach", count: tab === "coach" ? trainees.length : undefined },
        { icon: "🏊", label: "Pool", href: "/coach?tab=pool", current: tab === "pool", count: poolTotal },
        { icon: "👥", label: "Team Coaching", href: "/coach?tab=teams", current: tab === "teams" },
        { icon: "🎯", label: coach ? "My Coach" : "Get Coached", href: "/coach?tab=trainee", current: tab === "trainee" },
        { icon: "⚙", label: "Coach Settings", href: "/coach?tab=settings", current: tab === "settings" },
      ]
    : [
        {
          icon: "🎯",
          label: coach ? "My Coach" : "1:1 Coaching",
          href: "/coach?tab=trainee",
          current: tab === "trainee",
          count: offers.length > 0 ? offers.length : undefined,
        },
        ...(teamCoachCap || tab === "teams"
          ? [{ icon: "👥", label: "Team Coaching", href: "/coach?tab=teams", current: tab === "teams" }]
          : []),
        ...(volunteered || tab === "coach" || tab === "settings"
          ? [
              {
                icon: "🧑‍🏫",
                label: volunteered ? "Coach Application" : "Become a Coach",
                href: "/coach?tab=coach",
                current: tab === "coach" || tab === "settings",
              },
            ]
          : []),
      ];

  const subtitle = activeCoach
    ? "Track your trainees, review the student pool, and manage your coaching slots."
    : coach
      ? "Follow your personalized problem plan, training blocks, and coach notes."
      : "Get paired with a senior PSUT ACM member who picks problems for your level and tracks your progress.";

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="1:1 Coaching" decision={gate} />
      <PageHeader
        icon={<Pxl mood="happy" size={56} />}
        title="Coaching"
        subtitle={subtitle}
        actions={
          <>
            {!activeCoach && !teamCoachCap && tab !== "teams" && (
              <ButtonLink href="/coach?tab=teams" variant="ghost" size="sm">
                Team coaching
              </ButtonLink>
            )}
            {!activeCoach && !volunteered && gate.writable && tab !== "coach" && tab !== "settings" && tab !== "pool" && (
              <ButtonLink href="/coach?tab=coach" variant="secondary" size="sm">
                Volunteer to coach
              </ButtonLink>
            )}
            {coach && myPlanHref && (
              <ButtonLink href={myPlanHref} variant="primary" size="sm">
                Open my plan ▶
              </ButtonLink>
            )}
            {(manager || teamCoachingMgr) && (
              <CoachingModeSwitch mode="personal" pendingApprovals={manager ? pendingApprovals : 0} />
            )}
          </>
        }
      />

      {/* Semester renewal prompt */}
      {questions.length > 0 && (
        <Window title="Semester Check-in" className="border-amber">
          <ul className="divide-y divide-line-soft">
            {questions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0 text-sm">
                <span className="min-w-0 flex-1">
                  Keep coaching together this semester? {q.side === "coach" ? "Your trainee" : "Your coach"}:{" "}
                  {q.handle ? <Handle handle={q.handle} rating={q.rating} /> : "deleted member"}
                </span>
                {gate.writable && (
                  <div className="flex items-center gap-2">
                    <form action={answerRenewalAction}>
                      <input type="hidden" name="pair" value={q.id} />
                      <input type="hidden" name="answer" value="keep" />
                      <Button type="submit" variant="primary" size="sm">
                        ✓ Keep
                      </Button>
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
                        End
                      </ConfirmSubmit>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Window>
      )}

      {navTabs.length > 1 && <Tabs label="Coaching sections" tabs={navTabs} />}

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
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-tour="coach">
                <div className="rounded-[2px] border-2 border-line-soft bg-surface p-3.5 shadow-[var(--shadow-pixel-sm)]">
                  <div className="font-mono text-[11px] font-semibold uppercase text-ink/70">Capacity</div>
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
                  className={`rounded-[2px] border-2 p-3.5 shadow-[var(--shadow-pixel-sm)] ${
                    attentionCount > 0 ? "border-signal/50 bg-signal/10" : "border-line-soft bg-phosphor/15"
                  }`}
                >
                  <div className="font-mono text-[11px] font-semibold uppercase text-ink/70">Needs Attention</div>
                  <div className={`mt-1 font-term text-3xl leading-none font-bold ${attentionCount > 0 ? "text-signal" : "text-title"}`}>
                    {attentionCount}
                  </div>
                  <p className="mt-1 text-xs text-ink/75">
                    {attentionCount > 0 ? "overdue, idle 7d+, or low solo" : "everyone is on track"}
                  </p>
                </div>

                <div className="rounded-[2px] border-2 border-line-soft bg-surface p-3.5 shadow-[var(--shadow-pixel-sm)]">
                  <div className="font-mono text-[11px] font-semibold uppercase text-ink/70">Roster Activity</div>
                  <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                    {totalSolves30d}
                  </div>
                  <p className="mt-1 text-xs text-ink/75">
                    solves (30d) · {totalOpen} open{totalOverdue > 0 ? ` (${totalOverdue} late)` : ""}
                  </p>
                </div>

                <Link
                  href="/coach?tab=pool"
                  className="block rounded-[2px] border-2 border-line-soft bg-surface p-3.5 shadow-[var(--shadow-pixel-sm)] transition-colors hover:border-control hover:bg-subtle"
                >
                  <div className="font-mono text-[11px] font-semibold uppercase text-ink/70">Student Pool ▶</div>
                  <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                    {poolTotal}
                  </div>
                  <p className="mt-1 text-xs text-ink/75">
                    {starredMeCount > 0 ? `★ ${starredMeCount} starred you` : "students waiting"}
                  </p>
                </Link>
              </div>

              <Window
                title={
                  loadBreakdown
                    ? `Your Trainees (${trainees.length}) · ${myLoad.total}/${row!.capacity} slots`
                    : `Your Trainees (${trainees.length}/${row!.capacity})`
                }
                barRight={
                  <div className="flex flex-wrap items-center gap-2">
                    {freeSlots > 0 && (
                      <ButtonLink href="/coach?tab=pool" variant="primary" size="sm">
                        + Pick from pool ({poolTotal})
                      </ButtonLink>
                    )}
                    <ButtonLink href="/coach?tab=settings" variant="ghost" size="sm">
                      ⚙ Settings
                    </ButtonLink>
                  </div>
                }
              >
                <CoachDashboardClient trainees={traineeItems} />
              </Window>
            </>
          ) : (
            <Window title={volunteered ? "Application Pending" : "Become a Coach"} tour="coach">
              <div className="space-y-4">
                {volunteered ? (
                  <>
                    <div className="rounded-[2px] border-2 border-amber bg-amber/15 p-4">
                      <Badge tone="warning">⏳ Pending approval</Badge>
                      <p className="mt-2 text-sm text-ink">
                        Thanks for volunteering! The head of training will review and approve your application soon.
                      </p>
                    </div>
                    {gate.writable && (
                      <VolunteerForm
                        capacity={row?.capacity ?? capacityConfig.defaultCapacity}
                        bio={row?.bio ?? ""}
                        max={Math.max(capacityConfig.maxSelfCapacity, row!.capacity)}
                        saved
                      />
                    )}
                    <div className="border-t border-line-soft pt-3">
                      <ButtonLink href="/coach?tab=settings" variant="ghost" size="sm">
                        Manage application or withdraw →
                      </ButtonLink>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-ink/85">
                      Coach someone in the club: pick problems with timed hints, organize 2–4 week training blocks, set goals and contest rules, and follow their progress from one dashboard. You can coach and have your own coach at the same time.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                        <div className="font-mono text-xs font-semibold text-title">1. Volunteer</div>
                        <p className="mt-1 text-xs text-ink/75">Pick how many slots you can take and write a short bio.</p>
                      </div>
                      <div className="rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                        <div className="font-mono text-xs font-semibold text-title">2. Get Approved</div>
                        <p className="mt-1 text-xs text-ink/75">The head of training approves new coaches from the Coaching Panel.</p>
                      </div>
                      <div className="rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                        <div className="font-mono text-xs font-semibold text-title">3. Pick &amp; Coach</div>
                        <p className="mt-1 text-xs text-ink/75">Send offers to students in the pool and track everyone together.</p>
                      </div>
                    </div>
                    {gate.writable && (
                      <VolunteerForm
                        capacity={capacityConfig.defaultCapacity}
                        bio=""
                        max={capacityConfig.maxSelfCapacity}
                        saved={false}
                      />
                    )}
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
            <Window title="Student Pool" tour="coach">
              <p className="text-sm text-ink/80">
                Only approved coaches can browse the student pool and send offers.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {gate.writable && (
                  <ButtonLink href="/coach?tab=coach" variant="primary" size="sm">
                    Volunteer to coach ▶
                  </ButtonLink>
                )}
                <ButtonLink href="/coach?tab=trainee" variant="secondary" size="sm">
                  ← Back to 1:1 Coaching
                </ButtonLink>
              </div>
            </Window>
          ) : (
            <Window
              title={`Student Pool (${poolSeen.length})`}
              tour="coach"
              barRight={
                <Badge tone={freeSlots > 0 ? "success" : "warning"}>
                  {freeSlots > 0 ? `${freeSlots} free slot${freeSlots === 1 ? "" : "s"}` : "Roster full"}
                </Badge>
              }
            >
              <CoachPoolClient members={poolCandidates} freeSlots={freeSlots} writable={gate.writable} />
            </Window>
          )}
        </div>
      )}

      {/* ======================== COACH SETTINGS ======================== */}
      {tab === "settings" && (
        <div className="space-y-6">
          <Window title={volunteered ? "Coach Settings" : "Volunteer to Coach"} tour="coach">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {activeCoach ? (
                  <Badge tone="success">
                    ✓ Approved coach · {myLoad.total}/{row!.capacity} slots{loadBreakdown ? ` (${loadBreakdown})` : ""}
                  </Badge>
                ) : volunteered ? (
                  <Badge tone="warning">⏳ Waiting for approval</Badge>
                ) : (
                  <Badge tone="neutral">Not coaching yet</Badge>
                )}
              </div>

              {!volunteered && (
                <p className="text-sm text-ink/80">
                  Volunteer to coach other members. The head of training approves new coaches, and you can update your capacity or bio any time.
                </p>
              )}

              {gate.writable && (
                <VolunteerForm
                  capacity={volunteered ? row!.capacity : capacityConfig.defaultCapacity}
                  bio={volunteered ? (row?.bio ?? "") : ""}
                  max={Math.max(capacityConfig.maxSelfCapacity, volunteered ? row!.capacity : 0)}
                  saved={volunteered}
                />
              )}
            </div>
          </Window>

          {volunteered && gate.writable && (
            <Window title="Stop Coaching" className="border-signal/60">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-title">Step down from coaching</p>
                  <p className="text-xs text-ink/75">
                    Ends all pairs where you are the coach (your trainees return to the pool), withdraws open offers, and removes you from the coach roster. Returning later requires approval again.
                  </p>
                </div>
                <form action={stopCoachingAction}>
                  <ConfirmSubmit message="Stop coaching? Coming back later needs approving again.">
                    Stop coaching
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
            <Window title="My Coach" tour="coach">
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border-2 border-line-soft bg-subtle p-4">
                  <div>
                    <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Your Coach</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-lg">
                      {coach.handle ? <Handle handle={coach.handle} rating={coach.rating} /> : "deleted member"}
                      <Badge tone="info">{coach.rating ?? "Unrated"}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-ink/65">Coaching together since {dayMonthFmt.format(coach.startedAt)}</p>
                  </div>
                  {myPlanHref && (
                    <ButtonLink href={myPlanHref} variant="primary" size="sm">
                      Open my plan ▶
                    </ButtonLink>
                  )}
                </div>

                {mySummary && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="rounded-[2px] border-2 border-line-soft bg-surface p-3">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">To Do</div>
                      <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                        {mySummary.open + mySummary.overdue}
                      </div>
                      <p className={`mt-1 text-xs ${mySummary.overdue > 0 ? "font-semibold text-signal" : "text-ink/70"}`}>
                        {mySummary.overdue > 0 ? `${mySummary.overdue} overdue` : "none overdue"}
                      </p>
                    </div>
                    <div className="rounded-[2px] border-2 border-line-soft bg-surface p-3">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Solved in Set</div>
                      <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                        {mySummary.done} / {mySummary.total}
                      </div>
                      <p className="mt-1 text-xs text-ink/70">assigned problems</p>
                    </div>
                    <div className="col-span-2 rounded-[2px] border-2 border-line-soft bg-surface p-3 sm:col-span-1">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Active Block</div>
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
                        <p className="mt-1 text-sm text-ink/65">No active block</p>
                      )}
                    </div>
                  </div>
                )}

                {myPlanHref && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-ink/65">Jump to:</span>
                    <ButtonLink href={`${myPlanHref}?tab=next`} variant="secondary" size="sm">▶ Next</ButtonLink>
                    <ButtonLink href={`${myPlanHref}?tab=plan`} variant="secondary" size="sm"># Plan</ButtonLink>
                    <ButtonLink href={`${myPlanHref}?tab=targets`} variant="secondary" size="sm">★ Targets</ButtonLink>
                    <ButtonLink href={`${myPlanHref}?tab=progress`} variant="secondary" size="sm">↗ Progress</ButtonLink>
                    <ButtonLink href={`${myPlanHref}?tab=notes`} variant="secondary" size="sm">✎ Notes</ButtonLink>
                  </div>
                )}

                {gate.writable && (
                  <details className="border-t border-line-soft pt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-ink/65 hover:text-ink">
                      Manage coaching relationship…
                    </summary>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-signal/40 bg-signal/5 p-3">
                      <p className="text-xs text-ink/80">
                        Need to switch coaches? Ending coaching returns you to the pool so another coach can pick you.
                      </p>
                      <form action={endPairAction}>
                        <input type="hidden" name="pair" value={coach.id} />
                        <ConfirmSubmit message="Stop being coached? You go back to the pool.">
                          End coaching
                        </ConfirmSubmit>
                      </form>
                    </div>
                  </details>
                )}
              </div>
            </Window>
          ) : !canTakePart(me) ? (
            <Window title="Find a Coach" tour="coach">
              <p className="text-sm text-ink/80">
                Link your Codeforces handle (and make sure your profile isn&apos;t hidden) before joining the coaching pool.
              </p>
              <div className="mt-4">
                <ButtonLink href="/me?tab=accounts" variant="primary" size="sm">
                  Open account settings ▶
                </ButtonLink>
              </div>
            </Window>
          ) : (
            <>
              {offers.length > 0 && (
                <Window title={`Incoming Offers (${offers.length})`} className="border-phosphor">
                  <div className="space-y-3">
                    {offers.map((o) => (
                      <div
                        key={o.id}
                        className="flex flex-wrap items-start justify-between gap-3 rounded-[2px] border-2 border-line-soft bg-surface p-4 shadow-[var(--shadow-pixel-sm)]"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <p className="text-sm">
                            {o.handle && <Handle handle={o.handle} rating={o.rating} />}{" "}
                            <span className="text-ink/70">{o.rating ?? "unrated"} wants to coach you</span>
                          </p>
                          {o.message && (
                            <div className="border-l-2 border-acm bg-subtle px-3 py-1.5 text-sm">
                              <UserText text={`“${o.message}”`} />
                            </div>
                          )}
                          {o.bio && <UserText className="text-xs text-ink/70" text={o.bio} />}
                        </div>
                        {gate.writable && (
                          <div className="flex flex-wrap items-center gap-2">
                            <AcceptOffer offer={o.id} />
                            <form action={declineOfferAction}>
                              <input type="hidden" name="offer" value={o.id} />
                              <Button type="submit" variant="danger-outline" size="sm">
                                Decline
                              </Button>
                            </form>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Window>
              )}

              <Window title={pool ? "In the Pool" : "Find a Coach"} tour="coach">
                <div className="space-y-4">
                  {pool ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-2 border-acm/50 bg-sky/35 px-3.5 py-2.5 text-sm">
                      <span>
                        <strong>You&apos;re in the pool!</strong> Star the coaches you&apos;d like below — they see you at the top of their list and can send you an offer.
                      </span>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm text-ink/85">
                        Join the coaching pool to get matched with a senior club member who picks problems for your level, sets goals, and reviews your progress.
                      </p>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                          <div className="font-mono text-xs font-semibold text-title">1. Join the Pool</div>
                          <p className="mt-1 text-xs text-ink/75">Tell coaches what you want to improve and your weekly pace.</p>
                        </div>
                        <div className="rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                          <div className="font-mono text-xs font-semibold text-title">2. Star Coaches</div>
                          <p className="mt-1 text-xs text-ink/75">Browse available coaches and star the ones you&apos;d like to work with.</p>
                        </div>
                        <div className="rounded-[2px] border-2 border-line-soft bg-subtle p-3">
                          <div className="font-mono text-xs font-semibold text-title">3. Accept Offer</div>
                          <p className="mt-1 text-xs text-ink/75">Accept an offer to unlock your personal coaching workspace.</p>
                        </div>
                      </div>
                    </>
                  )}

                  {gate.writable && <PoolForm note={pool?.note ?? ""} saved={Boolean(pool)} />}

                  {pool && gate.writable && (
                    <div className="border-t border-line-soft pt-3">
                      <form action={leavePoolAction}>
                        <ConfirmSubmit message="Leave the pool? Your stars and offers go too.">
                          Leave the pool
                        </ConfirmSubmit>
                      </form>
                    </div>
                  )}
                </div>
              </Window>

              {pool && (
                <Window title={`Available Coaches (${coachesOpen.length})`}>
                  <TraineeCoachesClient coaches={coachesOpen} writable={gate.writable} />
                </Window>
              )}
            </>
          )}
          <CoachGuide role="trainee" defaultOpen={!coach} />
        </div>
      )}
    </div>
  );
}
