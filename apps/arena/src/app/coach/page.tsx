import type { Metadata } from "next";
import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { dateTimeFmt, dayMonthFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { Pxl } from "@pxl/ui/pxl";
import { COACHING_TABS } from "@/components/sections";
import { Tabs, type TabLink } from "@/components/Tabs";
import { Badge, Button, ButtonLink, Card, Inset, PageHeader } from "@/components/ui";
import { UserText } from "@/components/UserText";
import { Window } from "@pxl/ui/window";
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
  mySelfCoaching,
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
  teamPoolCountsFor,
  teamPoolFor,
} from "@/lib/team-coaching";
import { ConfirmSubmit } from "../training/forms";
import {
  answerRenewalAction,
  declineOfferAction,
  endPairAction,
  leavePoolAction,
  startSelfCoachingAction,
  stopCoachingAction,
  stopSelfCoachingAction,
} from "./actions";
import { CoachHelpDialog } from "./_components/CoachHelpDialog";
import { UnifiedPoolClient, type UnifiedPoolCandidate } from "./_components/UnifiedPoolClient";
import { UnifiedRosterClient, type UnifiedRosterItem } from "./_components/UnifiedRosterClient";
import { CoachingModeSwitch } from "./CoachingModeSwitch";
import { AcceptOffer, PoolForm, VolunteerForm } from "./forms";
import { TraineeCoachesClient } from "./TraineeCoachesClient";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

type Tab = keyof typeof COACHING_TABS;
const TABS = Object.keys(COACHING_TABS) as Tab[];

/**
 * Unified, uncrowded Coaching Hub (/coach) for students, self-coaches, teams, coaches, and managers:
 * - Approved coaches: 3 clean tabs (`Coaching`, `Pool`, `My Plan`) + header `⚙ Settings`.
 * - Students: calm My Plan landing with side-by-side Self-Coach & Find-a-Coach paths + My Teams.
 */
export default async function CoachPage({ searchParams }: PageProps<"/coach">) {
  const me = await requireMember();
  const gate = await checkFeature("coaching");
  if (!gate.visible) return <FeatureUnavailable title="Coaching" decision={gate} />;
  const now = new Date(await serverNow());

  const [row, manager, teamCoachCap, teamCoachingMgr, coach, selfPlan, pool, questions] = await Promise.all([
    coachRow(me.id),
    isManager(me),
    canCoachTeams(me),
    canManageTeamCoaching(me),
    myCoach(me.id),
    mySelfCoaching(me.id),
    poolEntry(me.id),
    renewalQuestions(me.id),
  ]);

  const volunteered = Boolean(row && !row.leftAt);
  const activeCoach = isActiveCoach(row);
  const asked = (await searchParams).tab;
  const askedTeamsAlias = asked === "teams";
  const tab: Tab = askedTeamsAlias
    ? "coach"
    : TABS.includes(asked as Tab)
      ? (asked as Tab)
      : activeCoach
        ? "coach"
        : "trainee";

  const isRosterView = tab === "coach";
  const needCapacityConfig = tab === "settings" || (tab === "coach" && !activeCoach);
  const needCoachLoad = activeCoach && (isRosterView || tab === "pool" || tab === "settings");

  const [
    coachesOpen,
    offers,
    soloPoolSeen,
    teamPoolSeen,
    soloPoolCounts,
    teamPoolCounts,
    sentSolo,
    trainees,
    myLoad,
    capacityConfig,
    pendingApprovals,
    coachedTeams,
    myTeams,
  ] = await Promise.all([
    tab === "trainee" && pool && !coach ? openCoaches(me.id) : [],
    (!activeCoach || tab === "trainee") && pool && !coach ? offersFor(me.id) : [],
    activeCoach && tab === "pool" ? poolFor(me.id) : [],
    activeCoach && tab === "pool" ? teamPoolFor(me.id) : [],
    activeCoach && tab !== "pool" ? poolCountsFor(me.id) : null,
    activeCoach && tab !== "pool" ? teamPoolCountsFor(me.id) : null,
    activeCoach && tab === "pool" ? sentOffers(me.id) : new Map<string, string>(),
    activeCoach && isRosterView ? myTrainees(me.id) : [],
    needCoachLoad ? coachLoad(me.id) : Promise.resolve(EMPTY_COACH_LOAD),
    needCapacityConfig ? getCoachCapacityConfig() : Promise.resolve(DEFAULT_COACH_CAPACITY_CONFIG),
    manager ? pendingCoachCount() : 0,
    (activeCoach && isRosterView) || (!activeCoach && teamCoachCap)
      ? listTeamsCoachedByUser(me.id)
      : Promise.resolve([]),
    tab === "trainee" || askedTeamsAlias ? listMyTeamsWithCoaching(me.id) : Promise.resolve([]),
  ]);

  const activePlanId = coach?.id ?? selfPlan?.id ?? null;
  const needCoachMetrics = activeCoach && isRosterView;
  const needMySummary = tab === "trainee" && Boolean(activePlanId);

  const [pulses, coachSummaries, mySummaryMap] = await Promise.all([
    needCoachMetrics
      ? traineePulses(trainees.map((t) => t.traineeId).filter((id): id is string => Boolean(id)))
      : Promise.resolve(new Map<string, TraineePulse>()),
    needCoachMetrics ? pairSummaries(trainees.map((t) => t.id), now) : Promise.resolve(new Map()),
    needMySummary && activePlanId ? pairSummaries([activePlanId], now) : Promise.resolve(new Map()),
  ]);

  const freeSlots = row && activeCoach ? Math.max(0, row.capacity - myLoad.total) : 0;
  const loadBreakdown = formatLoadBreakdown(myLoad);
  const soloPoolTotal = soloPoolCounts ? soloPoolCounts.total : soloPoolSeen.length;
  const teamPoolTotal = teamPoolCounts ? teamPoolCounts.total : teamPoolSeen.length;
  const poolTotal = soloPoolTotal + teamPoolTotal;
  const starredMeCount =
    (soloPoolCounts ? soloPoolCounts.starredMe : soloPoolSeen.filter((m) => m.starredMe).length) +
    (teamPoolCounts ? teamPoolCounts.starredMe : teamPoolSeen.filter((t) => t.starredMe).length);

  // Unified roster items (1:1 trainees + coached teams)
  const rosterItems: UnifiedRosterItem[] = [
    ...trainees.map((t) => {
      const pulse = t.traineeId ? (pulses.get(t.traineeId) ?? null) : null;
      const sum = coachSummaries.get(t.id) ?? null;
      return {
        kind: "solo" as const,
        id: t.id,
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
              activeBlockCount: sum.activeBlocks.length,
              nextDueLabel: sum.nextDue ? dateTimeFmt.format(sum.nextDue.dueAt) : null,
            }
          : null,
      };
    }),
    ...coachedTeams.map((team) => ({
      kind: "team" as const,
      id: team.id,
      slug: team.slug,
      name: team.name,
      contestLabel: team.contestLabel,
      members: team.members.map((m) => ({ name: m.name, cfHandle: m.cfHandle })),
      open: team.openAssignments,
      overdue: team.overdueAssignments,
      done: team.doneAssignments,
      total: team.openAssignments + team.overdueAssignments + team.doneAssignments,
      activeRooms: team.activeRooms,
      coachId: me.id,
    })),
  ];

  const attentionCount = rosterItems.filter((item) => {
    if (item.kind === "team") return item.overdue > 0;
    const p = item.pulse;
    const overdue = (item.summary?.overdue ?? 0) > 0;
    const inactive = p ? p.daysSinceLast === null || p.daysSinceLast >= 7 : false;
    const lowSolo = p?.soloShare != null && p.soloShare < 0.5;
    return overdue || inactive || Boolean(p?.threeDrops) || lowSolo;
  }).length;

  // Unified pool candidates (Students + Teams)
  const poolCandidates: UnifiedPoolCandidate[] = [
    ...soloPoolSeen.map((m) => ({
      kind: "solo" as const,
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
      offerId: sentSolo.get(m.id) ?? null,
    })),
    ...teamPoolSeen.map((t) => ({
      kind: "team" as const,
      id: t.teamId,
      slug: t.slug,
      name: t.name,
      contestLabel: t.contestLabel,
      note: t.note,
      joinedLabel: dayMonthFmt.format(t.joinedAt),
      joinedMs: t.joinedAt.getTime(),
      starredMe: t.starredMe,
      avgRating: t.avgRating,
      members: t.members,
      weak: t.weak,
      offerId: t.offerId,
    })),
  ];

  const mySummary = activePlanId ? (mySummaryMap.get(activePlanId) ?? null) : null;
  const myPlanHref = me.cfHandle ? `/coach/${encodeURIComponent(me.cfHandle)}` : null;

  // Clean, uncrowded top navigation: max 3 main tabs for coaches (Settings lives in header!).
  const navTabs: TabLink[] = activeCoach
    ? [
        {
          icon: "🧑‍🏫",
          label: "Coaching",
          href: "/coach?tab=coach",
          current: tab === "coach",
          count: isRosterView ? rosterItems.length : undefined,
        },
        {
          icon: "🏊",
          label: "Pool",
          href: "/coach?tab=pool",
          current: tab === "pool",
          count: poolTotal > 0 ? poolTotal : undefined,
        },
        {
          icon: "🎯",
          label: "My Plan",
          href: "/coach?tab=trainee",
          current: tab === "trainee",
          count: offers.length > 0 ? offers.length : undefined,
        },
      ]
    : [
        {
          icon: "🎯",
          label: "My Plan",
          href: "/coach?tab=trainee",
          current: tab === "trainee",
          count: offers.length > 0 ? offers.length : undefined,
        },
        ...(teamCoachCap && coachedTeams.length > 0
          ? [{ icon: "👥", label: "Teams I Coach", href: "/coach?tab=teams", current: askedTeamsAlias }]
          : []),
        ...(volunteered || (tab === "coach" && !askedTeamsAlias) || tab === "settings"
          ? [
              {
                icon: "🧑‍🏫",
                label: volunteered ? "Coach Application" : "Become a Coach",
                href: "/coach?tab=coach",
                current: (tab === "coach" && !askedTeamsAlias) || tab === "settings",
              },
            ]
          : []),
      ];

  const subtitle = activeCoach
    ? "Track your 1:1 trainees and coached teams, browse the unified pool, or open your own plan."
    : coach
      ? "Follow your coaching plan, personal goals, and team workspaces."
      : selfPlan
        ? "Coach yourself with auto-tracked HIIT, TLE, and contest goals — or join the pool anytime."
        : "Start self-coaching immediately or get matched with a PSUT ACM coach for 1:1 or team prep.";

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="Coaching" decision={gate} />
      <PageHeader
        icon={<Pxl mood="happy" size={56} />}
        title="Coaching"
        subtitle={subtitle}
        actions={
          <>
            <CoachHelpDialog defaultSection={activeCoach ? "coach" : "student"} />
            {activeCoach && (
              <ButtonLink
                href="/coach?tab=settings"
                variant={tab === "settings" ? "primary" : "secondary"}
                size="sm"
              >
                ⚙ Settings
              </ButtonLink>
            )}
            {!activeCoach && !volunteered && gate.writable && tab !== "coach" && tab !== "settings" && (
              <ButtonLink href="/coach?tab=coach" variant="secondary" size="sm">
                Volunteer to coach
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

      {/* ======================== UNIFIED COACH ROSTER (1:1 + TEAMS) ======================== */}
      {isRosterView && (
        <div className="space-y-5">
          {activeCoach || (askedTeamsAlias && coachedTeams.length > 0) ? (
            <>
              {activeCoach && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-tour="coach">
                  <Card padding="sm">
                    <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Slots</div>
                    <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                      {myLoad.total} / {row!.capacity}
                    </div>
                    <div className="mt-2">
                      <Meter label="Capacity" value={myLoad.total} max={row!.capacity} color="bg-acm">
                        {freeSlots} free
                      </Meter>
                    </div>
                    {loadBreakdown && <p className="mt-1 text-[11px] text-ink/65">{loadBreakdown}</p>}
                  </Card>

                  <Card padding="sm" tone={attentionCount > 0 ? "danger" : "default"}>
                    <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Needs Attention</div>
                    <div
                      className={`mt-1 font-term text-3xl leading-none font-bold ${
                        attentionCount > 0 ? "text-signal" : "text-title"
                      }`}
                    >
                      {attentionCount}
                    </div>
                    <p className="mt-1 text-xs text-ink/75">
                      {attentionCount > 0 ? "overdue, idle 7d+, or low solo" : "everyone is on track"}
                    </p>
                  </Card>

                  <Link href="/coach?tab=pool" className="block">
                    <Card padding="sm" className="h-full transition-colors hover:border-control hover:bg-subtle">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Unified Pool ▶</div>
                      <div className="mt-1 font-term text-3xl leading-none font-bold text-title">{poolTotal}</div>
                      <p className="mt-1 text-xs text-ink/75">
                        {starredMeCount > 0
                          ? `★ ${starredMeCount} starred you`
                          : `${soloPoolTotal} solo · ${teamPoolTotal} team${teamPoolTotal === 1 ? "" : "s"}`}
                      </p>
                    </Card>
                  </Link>
                </div>
              )}

              <Window
                title={`Your Coaching Roster (${rosterItems.length})`}
                barRight={
                  activeCoach && freeSlots > 0 ? (
                    <ButtonLink href="/coach?tab=pool" variant="primary" size="sm">
                      + Pick from pool ({poolTotal})
                    </ButtonLink>
                  ) : undefined
                }
              >
                <UnifiedRosterClient
                  items={rosterItems}
                  writable={gate.writable}
                  defaultKind={askedTeamsAlias ? "team" : "all"}
                />
              </Window>
            </>
          ) : (
            <Window title={volunteered ? "Coach Application Pending" : "Become a Coach"} tour="coach">
              <div className="space-y-4">
                {volunteered ? (
                  <>
                    <Inset tone="warning" className="space-y-1">
                      <Badge tone="warning">⏳ Pending approval</Badge>
                      <p className="text-sm text-ink">
                        Thanks for volunteering! The head of training will review and approve your application soon.
                      </p>
                    </Inset>
                    {gate.writable && (
                      <VolunteerForm
                        capacity={row?.capacity ?? capacityConfig.defaultCapacity}
                        bio={row?.bio ?? ""}
                        acceptsSolo={row?.acceptsSolo ?? true}
                        acceptsTeams={row?.acceptsTeams ?? false}
                        max={Math.max(capacityConfig.maxSelfCapacity, row!.capacity)}
                        saved
                      />
                    )}
                    <div className="border-t border-line-soft pt-3">
                      <ButtonLink href="/coach?tab=settings" variant="ghost" size="sm">
                        Withdraw application →
                      </ButtonLink>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-ink/85">
                      Coach 1:1 students, competition teams, or both from one workspace. Set one shared slot cap and choose who can match with you.
                    </p>
                    {gate.writable && (
                      <VolunteerForm
                        capacity={capacityConfig.defaultCapacity}
                        bio=""
                        acceptsSolo
                        acceptsTeams={false}
                        max={capacityConfig.maxSelfCapacity}
                        saved={false}
                      />
                    )}
                  </>
                )}
              </div>
            </Window>
          )}
        </div>
      )}

      {/* ======================== UNIFIED POOL (STUDENTS + TEAMS) ======================== */}
      {tab === "pool" && (
        <Window
          title={`Coaching Pool (${poolCandidates.length})`}
          tour="coach"
          barRight={
            activeCoach ? (
              <Badge tone={freeSlots > 0 ? "success" : "warning"}>
                {freeSlots > 0 ? `${freeSlots} free slot${freeSlots === 1 ? "" : "s"}` : "Roster full"}
              </Badge>
            ) : undefined
          }
        >
          {!activeCoach ? (
            <div className="space-y-3">
              <p className="text-sm text-ink/80">Only approved coaches can browse the pool and send offers.</p>
              <div className="flex flex-wrap gap-2">
                {gate.writable && (
                  <ButtonLink href="/coach?tab=coach" variant="primary" size="sm">
                    Volunteer to coach ▶
                  </ButtonLink>
                )}
                <ButtonLink href="/coach?tab=trainee" variant="secondary" size="sm">
                  ← Back to My Plan
                </ButtonLink>
              </div>
            </div>
          ) : (
            <UnifiedPoolClient
              candidates={poolCandidates}
              freeSlots={freeSlots}
              acceptsSolo={row!.acceptsSolo}
              acceptsTeams={row!.acceptsTeams}
              writable={gate.writable}
            />
          )}
        </Window>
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

              {gate.writable && (
                <VolunteerForm
                  capacity={volunteered ? row!.capacity : capacityConfig.defaultCapacity}
                  bio={volunteered ? (row?.bio ?? "") : ""}
                  acceptsSolo={volunteered ? row!.acceptsSolo : true}
                  acceptsTeams={volunteered ? row!.acceptsTeams : false}
                  max={Math.max(capacityConfig.maxSelfCapacity, volunteered ? row!.capacity : 0)}
                  saved={volunteered}
                />
              )}
            </div>
          </Window>

          {volunteered && gate.writable && (
            <Window title="Step Down" className="border-signal/60">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-title">Stop coaching</p>
                  <p className="text-xs text-ink/75">
                    Ends your active 1:1 pairs and team assignments, withdraws pending offers, and removes you from the roster.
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

      {/* ======================== MY PLAN (STUDENT / SELF-COACH / MY TEAMS) ======================== */}
      {tab === "trainee" && (
        <div className="space-y-6">
          {/* Incoming 1:1 offers always sit cleanly at the top when present */}
          {!coach && offers.length > 0 && (
            <Window title={`Incoming Coach Offers (${offers.length})`} className="border-phosphor">
              <div className="space-y-3">
                {offers.map((o) => (
                  <Card key={o.id} padding="md" className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-sm">
                        {o.handle && <Handle handle={o.handle} rating={o.rating} />}{" "}
                        <span className="text-ink/70">wants to coach you</span>
                      </p>
                      {o.message && (
                        <div className="border-l-2 border-acm bg-panel px-3 py-1.5 text-sm">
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
                          <Button type="submit" variant="ghost" size="sm">
                            Decline
                          </Button>
                        </form>
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            </Window>
          )}

          {/* Active 1:1 Coach OR Active Self-Coach Plan */}
          {coach || selfPlan ? (
            <Window title={coach ? "My Coaching Plan" : "My Self-Coaching Plan"} tour="coach">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border border-line-soft bg-subtle p-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {coach ? (
                        <>
                          <Badge tone="accent">1:1 Coached</Badge>
                          {coach.handle ? <Handle handle={coach.handle} rating={coach.rating} /> : "Deleted member"}
                        </>
                      ) : (
                        <>
                          <Badge tone="info">⚡ Self-Coach Mode</Badge>
                          <span className="text-sm font-semibold text-title">Personal Workspace</span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-ink/65">
                      {coach
                        ? `Coaching together since ${dayMonthFmt.format(coach.startedAt)} · you can also add your own Self goals & problems.`
                        : `Active since ${dayMonthFmt.format(selfPlan!.startedAt)} · set HIIT, TLE, contest, or custom goals anytime.`}
                    </p>
                  </div>
                  {myPlanHref && (
                    <ButtonLink href={myPlanHref} variant="primary" size="sm">
                      Open my plan ▶
                    </ButtonLink>
                  )}
                </div>

                {mySummary && (
                  <div className="grid grid-cols-3 gap-3">
                    <Card padding="sm">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Open</div>
                      <div className="mt-1 font-term text-2xl font-bold text-title">
                        {mySummary.open + mySummary.overdue}
                      </div>
                      {mySummary.overdue > 0 && (
                        <p className="text-xs font-semibold text-signal">{mySummary.overdue} overdue</p>
                      )}
                    </Card>
                    <Card padding="sm">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">Solved</div>
                      <div className="mt-1 font-term text-2xl font-bold text-title">
                        {mySummary.done}/{mySummary.total}
                      </div>
                    </Card>
                    <Card padding="sm">
                      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">
                        {mySummary.activeBlocks.length > 1
                          ? `Active Blocks (${mySummary.activeBlocks.length})`
                          : "Active Block"}
                      </div>
                      {mySummary.activeBlock ? (
                        <div className="mt-1.5 space-y-1">
                          <Meter
                            label={mySummary.activeBlock.name}
                            value={mySummary.activeBlock.done}
                            max={Math.max(1, mySummary.activeBlock.total)}
                            color="bg-acm"
                          >
                            {mySummary.activeBlock.done}/{mySummary.activeBlock.total}
                          </Meter>
                          {mySummary.activeBlocks.length > 1 && (
                            <p className="font-mono text-[11px] text-ink/65">
                              +{mySummary.activeBlocks.length - 1} more running
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-ink/65">None yet</p>
                      )}
                    </Card>
                  </div>
                )}

                {gate.writable && (
                  <details className="border-t border-line-soft pt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-ink/65 hover:text-ink">
                      {coach ? "Manage coaching relationship…" : "Pause self-coaching…"}
                    </summary>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-signal/40 bg-signal/5 p-3">
                      <p className="text-xs text-ink/80">
                        {coach
                          ? "Ending coaching returns you to the pool so another coach can pick you."
                          : "Pausing archives your current self-plan (your notebook stays safe)."}
                      </p>
                      {coach ? (
                        <form action={endPairAction}>
                          <input type="hidden" name="pair" value={coach.id} />
                          <ConfirmSubmit message="Stop being coached? You go back to the pool.">
                            End coaching
                          </ConfirmSubmit>
                        </form>
                      ) : (
                        <form action={stopSelfCoachingAction}>
                          <ConfirmSubmit message="Pause self-coaching mode?">Pause self-coach</ConfirmSubmit>
                        </form>
                      )}
                    </div>
                  </details>
                )}
              </div>
            </Window>
          ) : !canTakePart(me) ? (
            <Window title="Get Started with Coaching" tour="coach">
              <p className="text-sm text-ink/80">
                Link your Codeforces handle (and make sure your profile isn&apos;t hidden) to start self-coaching or join the coaching pool.
              </p>
              <div className="mt-4">
                <ButtonLink href="/me?tab=accounts" variant="primary" size="sm">
                  Open account settings ▶
                </ButtonLink>
              </div>
            </Window>
          ) : (
            /* Zero-dead-end dual choice: Start Self-Coaching OR Find a Coach */
            <div className="grid gap-4 lg:grid-cols-2" data-tour="coach">
              <Window title="Coach Yourself Now">
                <div className="flex h-full flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <Badge tone="info">⚡ Instant · No waiting</Badge>
                    <p className="text-sm text-ink/85">
                      Open your personal workspace right away to set auto-tracked <strong>HIIT</strong>, <strong>TLE CP-31</strong>, rating, streak, or contest goals, organize training blocks, and time your practice.
                    </p>
                  </div>
                  {gate.writable && (
                    <form action={startSelfCoachingAction}>
                      <Button type="submit" variant="primary" size="sm">
                        Start self-coaching ▶
                      </Button>
                    </form>
                  )}
                </div>
              </Window>

              <Window title={pool ? "In the Coaching Pool" : "Find a 1:1 Coach"}>
                <div className="space-y-3">
                  {pool ? (
                    <Inset tone="info" className="text-xs">
                      You&apos;re in the pool! Star coaches below so they see you first — and feel free to start self-coaching while you wait.
                    </Inset>
                  ) : (
                    <p className="text-sm text-ink/85">
                      Get paired with a senior PSUT ACM member who picks problems for your level and reviews your progress.
                    </p>
                  )}
                  {gate.writable && <PoolForm note={pool?.note ?? ""} saved={Boolean(pool)} />}
                  {pool && gate.writable && (
                    <div className="border-t border-line-soft pt-2.5">
                      <form action={leavePoolAction}>
                        <ConfirmSubmit message="Leave the pool? Your stars and offers go too.">
                          Leave the pool
                        </ConfirmSubmit>
                      </form>
                    </div>
                  )}
                </div>
              </Window>
            </div>
          )}

          {/* If self-coaching (without a human coach), still let them join/manage the pool quietly */}
          {!coach && selfPlan && canTakePart(me) && (
            <Window title={pool ? "Also in the Coaching Pool" : "Want a Human Coach Too?"}>
              <div className="space-y-3">
                <p className="text-sm text-ink/80">
                  {pool
                    ? "You're waiting in the pool while self-coaching. When you accept a coach, your active Self goals and open problems carry over automatically."
                    : "Join the pool anytime — your self-coaching goals carry right into your paired workspace when matched."}
                </p>
                {gate.writable && <PoolForm note={pool?.note ?? ""} saved={Boolean(pool)} />}
                {pool && gate.writable && (
                  <div className="border-t border-line-soft pt-2.5">
                    <form action={leavePoolAction}>
                      <ConfirmSubmit message="Leave the pool? Your stars and offers go too.">
                        Leave the pool
                      </ConfirmSubmit>
                    </form>
                  </div>
                )}
              </div>
            </Window>
          )}

          {/* Available Coaches directory (only while in the pool) */}
          {!coach && pool && (
            <Window title={`Available 1:1 Coaches (${coachesOpen.length})`}>
              <TraineeCoachesClient coaches={coachesOpen} writable={gate.writable} />
            </Window>
          )}

          {/* My Competition Teams (both coached and self-coached!) */}
          {myTeams.length > 0 && (
            <Window
              title={`My Teams (${myTeams.length})`}
              barRight={
                <ButtonLink href="/teams" variant="ghost" size="sm">
                  All teams ↗
                </ButtonLink>
              }
            >
              <div className="grid gap-3 md:grid-cols-2">
                {myTeams.map((team) => {
                  const hasTeamCoach = team.coaches.length > 0;
                  return (
                    <Card key={team.id} padding="sm" className="flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/coach/teams/${team.slug}`}
                            className="text-sm font-bold text-title hover:underline"
                          >
                            {team.name}
                          </Link>
                          {team.contestLabel && <Badge tone="warning">{team.contestLabel}</Badge>}
                          {hasTeamCoach ? (
                            <Badge tone="success">Coached</Badge>
                          ) : team.pendingOfferCount && team.pendingOfferCount > 0 ? (
                            <Badge tone="success">{team.pendingOfferCount} offer{team.pendingOfferCount === 1 ? "" : "s"}</Badge>
                          ) : team.inPool ? (
                            <Badge tone="info">In pool</Badge>
                          ) : (
                            <Badge tone="neutral">Self-coached</Badge>
                          )}
                        </div>
                        <p className="text-xs text-ink/70">
                          {hasTeamCoach
                            ? `Coach: ${team.coaches.map((c) => (c.cfHandle ? `@${c.cfHandle}` : c.name)).join(", ")}`
                            : `${team.members.map((m) => (m.cfHandle ? `@${m.cfHandle}` : m.name)).join(" · ")}`}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2.5">
                        <span className="font-mono text-xs text-ink/70">
                          {team.openAssignments + team.overdueAssignments} open · {team.doneAssignments} done
                        </span>
                        <ButtonLink href={`/coach/teams/${team.slug}`} variant="primary" size="sm">
                          Open workspace ▶
                        </ButtonLink>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </Window>
          )}
        </div>
      )}
    </div>
  );
}
