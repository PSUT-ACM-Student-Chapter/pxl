import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { dayMonthFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { Pxl } from "@/components/Pxl";
import { MANAGE_TABS } from "@/components/sections";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { Badge } from "@/components/ui";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { EMPTY_COACH_LOAD, formatLoadBreakdown, sortTrainees, traineeFlags, treeRoots } from "@/lib/coach-stats";
import { coachingTree, coachList, coachLoads, getCoachCapacityConfig, isManager, managerPoolList, traineeTable } from "@/lib/coaching";
import { checkFeature } from "@/lib/policy";
import { rankInk } from "@/lib/scoring";
import {
  canManageTeamCoaching,
  listAllTeamsForCoachingManager,
  listEligibleTeamCoaches,
  managerTeamPoolList,
} from "@/lib/team-coaching";
import { ConfirmSubmit } from "../../training/forms";
import { approveCoachAction, endPairAction, removeCoachAction, setCapacityAction } from "../actions";
import { CoachingModeSwitch } from "../CoachingModeSwitch";
import { CapacityConfigForm, PairForm } from "../forms";
import { TeamCoachingManageTab } from "../teams/_components/TeamCoachingTab";
import { ManagerTraineesClient } from "./ManagerTraineesClient";

export const metadata: Metadata = { title: "Coaching manager · PXL Arena" };

type Pair = Awaited<ReturnType<typeof coachingTree>>[number];
type CoachRow = Awaited<ReturnType<typeof coachList>>[number];

type Tab = keyof typeof MANAGE_TABS;

const APPROVE_BTN =
  "inline-flex min-h-9 items-center justify-center border-2 border-control bg-acm px-3.5 py-1.5 font-pixel text-[8px] text-white shadow-[2px_2px_0_0_var(--color-shadow)] cursor-pointer hover:bg-acm-dark active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";
const DECLINE_BTN =
  "inline-flex min-h-9 items-center justify-center border-2 border-control bg-panel px-3.5 py-1.5 font-pixel text-[8px] text-signal shadow-[2px_2px_0_0_var(--color-shadow)] cursor-pointer hover:bg-signal/10 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";

function PendingApprovalsList({ waiting }: { waiting: CoachRow[] }) {
  return (
    <ul className="divide-y-2 divide-ink/10">
      {waiting.map((c) => (
        <li key={c.id} className="flex flex-wrap items-start gap-3 py-2.5 text-sm">
          <div className="min-w-0 flex-1">
            <p>
              {c.handle && <Handle handle={c.handle} rating={c.rating} />}{" "}
              <span className="text-ink/70">
                {c.name} · {c.rating ?? "unrated"} · wants {c.capacity} · since {dayMonthFmt.format(c.createdAt)}
              </span>
            </p>
            {c.bio && <UserText className="mt-1 text-ink/80" text={c.bio} />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <form action={approveCoachAction}>
              <input type="hidden" name="user" value={c.id} />
              <button className={APPROVE_BTN}>✓ APPROVE</button>
            </form>
            <form action={removeCoachAction}>
              <input type="hidden" name="user" value={c.id} />
              <ConfirmSubmit message={`Turn ${c.handle ?? c.name} down as a coach?`} className={DECLINE_BTN}>
                DECLINE
              </ConfirmSubmit>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One coach's trainees, each with their own trainees nested below (the tree has no loops; `seen` guards anyway). */
function Branch({
  coachId,
  pairs,
  trainees,
  seen,
}: {
  coachId: string;
  pairs: Map<string, Pair>;
  trainees: Map<string, string[]>;
  seen: Set<string>;
}) {
  const below = (trainees.get(coachId) ?? []).filter((id) => !seen.has(id));
  if (!below.length) return null;
  return (
    <ul className="ml-4 mt-2 space-y-2 border-l-2 border-line/30 pl-4">
      {below.map((id) => {
        const p = pairs.get(id)!;
        const hasOwn = (trainees.get(id) ?? []).length > 0;
        return (
          <li key={p.id}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3 py-2 text-sm shadow-[2px_2px_0_0_var(--color-shadow)]">
              <div className="flex flex-wrap items-center gap-2">
                {p.traineeHandle ? (
                  <Link
                    href={`/coach/${encodeURIComponent(p.traineeHandle)}`}
                    className="font-semibold hover:underline"
                    style={{ color: rankInk(p.traineeRating ?? 0) }}
                  >
                    {p.traineeHandle}
                  </Link>
                ) : (
                  <span>deleted member</span>
                )}
                {p.traineeRating != null && <span className="font-term text-base text-ink/70">{p.traineeRating}</span>}
                {hasOwn && (
                  <span className="border border-line bg-sky px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                    ALSO COACHES
                  </span>
                )}
                <span className="text-xs text-ink/65">since {dayMonthFmt.format(p.startedAt)}</span>
              </div>
              <div className="flex items-center gap-2">
                {p.traineeHandle && (
                  <Link href={`/coach/${encodeURIComponent(p.traineeHandle)}`} className="chip text-xs">
                    PLAN ▶
                  </Link>
                )}
                <form action={endPairAction}>
                  <input type="hidden" name="pair" value={p.id} />
                  <ConfirmSubmit message={`End ${p.coachHandle ?? "this coach"} coaching ${p.traineeHandle ?? "this member"}?`}>
                    END
                  </ConfirmSubmit>
                </form>
              </div>
            </div>
            <Branch coachId={id} pairs={pairs} trainees={trainees} seen={new Set([...seen, id])} />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The Coaching Manager Panel (/coach/manage) for coaching managers and team coaching managers:
 * - overview / trainees / coaches / tree: solo coaching management (`coaching.manage`)
 * - teams: team coaching assignment & monitoring (`team_coaching.manage`)
 */
export default async function ManageCoachingPage({ searchParams }: PageProps<"/coach/manage">) {
  const me = await requireUser();
  const [gate, soloMgr, teamMgr] = await Promise.all([
    checkFeature("coaching"),
    isManager(me),
    canManageTeamCoaching(me),
  ]);
  if (!gate.visible) return <FeatureUnavailable title="Coaching" decision={gate} />;
  if (!soloMgr && !teamMgr) notFound();

  const writable = gate.access === "full";
  const { tab: asked, sort } = await searchParams;
  const allowedTabs: Tab[] = [
    ...(soloMgr ? (["overview", "trainees", "coaches", "tree"] as Tab[]) : []),
    ...(teamMgr ? (["teams"] as Tab[]) : []),
  ];
  const defaultTab: Tab = soloMgr ? "overview" : "teams";
  const tab: Tab = allowedTabs.includes(asked as Tab) ? (asked as Tab) : defaultTab;
  const now = new Date(await serverNow());

  const needTable = soloMgr && (tab === "overview" || tab === "trainees");
  const needPool = soloMgr && (tab === "overview" || tab === "coaches");

  const [list, tree, loadMap, capacityConfig, pool, managedTeams, eligibleTeamCoaches, teamPool] = await Promise.all([
    soloMgr ? coachList() : Promise.resolve([]),
    soloMgr ? coachingTree() : Promise.resolve([]),
    soloMgr ? coachLoads() : Promise.resolve(new Map()),
    soloMgr && tab === "coaches" ? getCoachCapacityConfig() : Promise.resolve(null),
    needPool ? managerPoolList() : Promise.resolve([]),
    teamMgr && tab === "teams" ? listAllTeamsForCoachingManager() : Promise.resolve([]),
    teamMgr && tab === "teams" ? listEligibleTeamCoaches() : Promise.resolve([]),
    teamMgr && (tab === "teams" || tab === "overview") ? managerTeamPoolList() : Promise.resolve([]),
  ]);
  const table = needTable ? await traineeTable(now, tree) : [];

  const waiting = list.filter((c) => !c.approvedAt);
  const active = list.filter((c) => c.approvedAt);

  // Per-coach active trainee lists computed directly from `tree`
  const traineesByCoach = new Map<string, Pair[]>();
  for (const p of tree) {
    if (!p.coachId) continue;
    const arr = traineesByCoach.get(p.coachId) ?? [];
    arr.push(p);
    traineesByCoach.set(p.coachId, arr);
  }

  const totalCapacity = active.reduce((n, c) => n + c.capacity, 0);
  const filledSlots = active.reduce((n, c) => n + (loadMap.get(c.id)?.total ?? 0), 0);
  const freeSlots = active.reduce((n, c) => n + Math.max(0, c.capacity - (loadMap.get(c.id)?.total ?? 0)), 0);

  const flaggedRows = table.filter((r) => {
    const f = traineeFlags(r);
    return f.last || f.solves || f.overdue || f.fails;
  });
  const topFlagged = sortTrainees(flaggedRows, "").slice(0, 8);
  const unmatchedPool = pool.filter((m) => m.pendingOffers === 0);

  const known = tree.flatMap((p) => (p.coachId && p.traineeId ? [{ coachId: p.coachId, traineeId: p.traineeId }] : []));
  const { roots, trainees: treeTrainees } = treeRoots(known);
  const pairByTrainee = new Map(tree.flatMap((p) => (p.traineeId ? [[p.traineeId, p] as const] : [])));
  const rootPair = (id: string) => tree.find((p) => p.coachId === id)!;

  const coachHandles = active.flatMap((c) => (c.handle ? [c.handle] : []));
  const poolHandles = pool.map((m) => m.handle);

  const groups: MenuGroup[] = [
    {
      title: "COACHING MANAGER",
      items: [
        ...(soloMgr
          ? [
              {
                id: "overview",
                label: "OVERVIEW",
                hint: "club health & to-dos",
                icon: "◉",
                color: "bg-navy text-paper",
              },
              {
                id: "trainees",
                label: "TRAINEES",
                hint: `${tree.filter((p) => p.traineeId).length} active pairs`,
                icon: "🚩",
                color: "bg-signal text-white",
              },
              {
                id: "coaches",
                label: "COACHES & POOL",
                hint: waiting.length > 0 ? `${waiting.length} waiting approval` : `${active.length} coaches · cap & pair`,
                icon: "🧑‍🏫",
                color: "bg-acm text-white",
              },
              {
                id: "tree",
                label: "TREE",
                hint: `${roots.length} root${roots.length === 1 ? "" : "s"} · ${tree.length} pairs`,
                icon: "🌳",
                color: "bg-phosphor text-console",
              },
            ]
          : []),
        ...(teamMgr
          ? [
              {
                id: "teams",
                label: "TEAM COACHING",
                hint: teamPool.length > 0 ? `${teamPool.length} in pool` : "assign coaches to teams",
                icon: "👥",
                color: "bg-amber text-console",
              },
            ]
          : []),
      ],
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">COACHING MANAGER</h1>
            <p className="font-term text-xl text-acm-dark">
              {soloMgr ? (
                <>
                  &gt; {active.length} coach{active.length === 1 ? "" : "es"} · {waiting.length} waiting · {tree.length} pair
                  {tree.length === 1 ? "" : "s"} · {freeSlots} free slot{freeSlots === 1 ? "" : "s"}
                </>
              ) : (
                <>&gt; assign team coaches and monitor competition teams.</>
              )}
            </p>
          </div>
        </div>
        <CoachingModeSwitch mode="manage" pendingApprovals={waiting.length} />
      </div>

      {!writable && <FeatureReadOnlyBanner title="Coaching" decision={gate} />}

      <WithSideMenu
        menu={
          <SideMenu
            label="Coaching panel sections"
            groups={groups}
            current={tab}
            href={(id) => `/coach/manage?tab=${id}`}
          />
        }
      >
        {/* ======================== TEAM COACHING ======================== */}
        {tab === "teams" && teamMgr && (
          <TeamCoachingManageTab
            teams={managedTeams}
            eligibleCoaches={eligibleTeamCoaches}
            teamPool={teamPool}
            writable={writable}
          />
        )}

        {/* ======================== OVERVIEW ======================== */}
        {tab === "overview" && soloMgr && (
          <div className="space-y-6">
            {/* Program KPI cards */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="font-pixel text-[8px] text-ink/70">ACTIVE PAIRS</div>
                <div className="mt-1 font-term text-3xl leading-none font-bold text-title">{tree.length}</div>
                <p className="mt-1 text-xs text-ink/70">{roots.length} coaching trees</p>
              </div>

              <div className="border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="font-pixel text-[8px] text-ink/70">COACH CAPACITY</div>
                <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                  {filledSlots}/{totalCapacity}
                </div>
                <div className="mt-1.5">
                  <Meter label="Used" value={filledSlots} max={Math.max(1, totalCapacity)} color="bg-acm">
                    {freeSlots} free
                  </Meter>
                </div>
              </div>

              <Link
                href="/coach/manage?tab=coaches"
                className={`block border-2 border-line p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] transition-colors hover:bg-amber/30 ${
                  waiting.length > 0 ? "bg-amber/20" : "bg-panel"
                }`}
              >
                <div className="font-pixel text-[8px] text-ink/70">APPROVALS ▶</div>
                <div className="mt-1 font-term text-3xl leading-none font-bold text-title">{waiting.length}</div>
                <p className="mt-1 text-xs text-ink/75">{waiting.length > 0 ? "waiting review" : "all caught up"}</p>
              </Link>

              <Link
                href="/coach/manage?tab=coaches#pool"
                className="block border-2 border-line bg-panel p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] transition-colors hover:bg-sky/40"
              >
                <div className="font-pixel text-[8px] text-ink/70">IN THE POOL ▶</div>
                <div className="mt-1 font-term text-3xl leading-none font-bold text-title">
                  {pool.length + teamPool.length}
                </div>
                <p className="mt-1 text-xs text-ink/75">
                  {teamPool.length > 0
                    ? `${pool.length} solo · ${teamPool.length} team${teamPool.length === 1 ? "" : "s"}`
                    : unmatchedPool.length > 0
                      ? `${unmatchedPool.length} with 0 offers`
                      : "all have offers"}
                </p>
              </Link>

              <Link
                href="/coach/manage?tab=trainees"
                className={`col-span-2 block border-2 border-line p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] transition-colors hover:bg-signal/20 sm:col-span-1 ${
                  flaggedRows.length > 0 ? "bg-signal/10" : "bg-phosphor/15"
                }`}
              >
                <div className="font-pixel text-[8px] text-ink/70">FLAGGED ▶</div>
                <div
                  className={`mt-1 font-term text-3xl leading-none font-bold ${
                    flaggedRows.length > 0 ? "text-signal" : "text-acm-dark"
                  }`}
                >
                  {flaggedRows.length}
                </div>
                <p className="mt-1 text-xs text-ink/75">
                  {flaggedRows.length > 0 ? "need check-in" : "no red flags"}
                </p>
              </Link>
            </div>

            {/* Pending Coach Approvals (actionable right here!) */}
            {waiting.length > 0 && (
              <Window title={`WAITING_FOR_APPROVAL (${waiting.length})`} className="border-amber">
                <PendingApprovalsList waiting={waiting} />
              </Window>
            )}

            {/* Two-column operational breakdown: Flagged Trainees + Waiting Pool */}
            <div className="grid gap-6 xl:grid-cols-2">
              <Window
                title={`FLAGGED_TRAINEES (${flaggedRows.length})`}
                barRight={
                  <Link href="/coach/manage?tab=trainees" className="chip text-xs">
                    ALL TRAINEES ▶
                  </Link>
                }
              >
                {topFlagged.length === 0 ? (
                  <p className="font-term text-xl text-acm-dark">&gt; no red flags right now.</p>
                ) : (
                  <ul className="divide-y-2 divide-ink/10">
                    {topFlagged.map((r) => {
                      const f = traineeFlags(r);
                      return (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {r.trainee ? (
                                <Link
                                  href={`/coach/${encodeURIComponent(r.trainee)}`}
                                  className="font-semibold hover:underline"
                                  style={{ color: rankInk(r.traineeRating ?? 0) }}
                                >
                                  {r.trainee}
                                </Link>
                              ) : (
                                "no handle"
                              )}
                              <span className="text-xs text-ink/60">
                                coached by {r.coach ?? "deleted"}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {f.overdue && (
                                <span className="border border-signal/60 bg-signal/15 px-1.5 py-0.5 font-pixel text-[7px] text-signal">
                                  {r.overdue} OVERDUE
                                </span>
                              )}
                              {f.last && (
                                <span className="border border-signal/60 bg-signal/15 px-1.5 py-0.5 font-pixel text-[7px] text-signal">
                                  {r.daysSince === null ? "NEVER SOLVED" : `${r.daysSince}D IDLE`}
                                </span>
                              )}
                              {f.solves && (
                                <span className="border border-amber bg-amber/20 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                                  {r.solves14} SOLVES 14D
                                </span>
                              )}
                              {f.fails && (
                                <span className="border border-signal/60 bg-signal/15 px-1.5 py-0.5 font-pixel text-[7px] text-signal">
                                  {r.fails} RULE FAIL{r.fails === 1 ? "" : "S"}
                                </span>
                              )}
                            </div>
                          </div>
                          {r.trainee && (
                            <Link href={`/coach/${encodeURIComponent(r.trainee)}`} className="chip text-xs">
                              OPEN ▶
                            </Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Window>

              <Window
                title={`WAITING_IN_POOL (${pool.length})`}
                barRight={
                  <Link href="/coach/manage?tab=coaches#pool" className="chip text-xs">
                    PAIR / MANAGE ▶
                  </Link>
                }
              >
                {pool.length === 0 ? (
                  <p className="font-term text-xl text-ink/70">&gt; nobody is waiting in the pool.</p>
                ) : (
                  <ul className="divide-y-2 divide-ink/10">
                    {pool.slice(0, 8).map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Handle handle={m.handle} rating={m.rating} />
                            <span className="text-xs text-ink/65">
                              {m.rating ?? "unrated"} · since {dayMonthFmt.format(m.joinedAt)}
                            </span>
                          </div>
                          {m.note && <UserText className="truncate text-xs text-ink/75" text={m.note} />}
                        </div>
                        <div className="text-right">
                          <span
                            className={`inline-block border px-1.5 py-0.5 font-pixel text-[7px] ${
                              m.pendingOffers === 0
                                ? "border-amber bg-amber/20 text-ink"
                                : "border-acm/60 bg-sky/40 text-acm-dark"
                            }`}
                          >
                            {m.pendingOffers === 0 ? "NO OFFERS YET" : `OFFERED BY ${m.pendingCoaches.join(", ")}`}
                          </span>
                          {m.pendingOffers > 0 && (
                            <p className="mt-0.5 text-[11px] text-ink/60">waiting on student to accept</p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Window>
            </div>
          </div>
        )}

        {/* ======================== TRAINEES TABLE ======================== */}
        {tab === "trainees" && (
          <Window title={`ALL_TRAINEES (${table.length})`} tour="coach-manage-trainees">
            <ManagerTraineesClient rows={table} initialSort={String(sort ?? "")} />
          </Window>
        )}

        {/* ======================== COACHES & POOL ======================== */}
        {tab === "coaches" && (
          <div className="space-y-6">
            <Window title={`WAITING_FOR_APPROVAL (${waiting.length})`}>
              {waiting.length === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; nobody waiting.</p>
              ) : (
                <PendingApprovalsList waiting={waiting} />
              )}
            </Window>

            <Window title={`APPROVED_COACHES (${active.length}) · ${filledSlots}/${totalCapacity} SLOTS USED`}>
              {active.length === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; no approved coaches yet.</p>
              ) : (
                <div className="space-y-3">
                  {active.map((c) => {
                    const mine = traineesByCoach.get(c.id) ?? [];
                    const load = loadMap.get(c.id) ?? EMPTY_COACH_LOAD;
                    const free = Math.max(0, c.capacity - load.total);
                    const breakdown = formatLoadBreakdown(load);
                    const capSelectMax = Math.max(capacityConfig?.maxManagerCapacity ?? c.capacity, c.capacity);
                    return (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-4 border-2 border-line bg-surface p-3.5 text-sm"
                      >
                        <div className="min-w-52 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {c.handle && <Handle handle={c.handle} rating={c.rating} />}
                            <span className="text-ink/70">
                              {c.name} · {c.rating ?? "unrated"}
                            </span>
                            {c.acceptsSolo && <Badge tone="info">1:1</Badge>}
                            {c.acceptsTeams && <Badge tone="warning">Teams</Badge>}
                          </div>
                          <div className="max-w-xs space-y-1">
                            <Meter
                              label="Load"
                              value={load.total}
                              max={c.capacity}
                              color={free === 0 ? "bg-amber" : "bg-acm"}
                            >
                              {load.total}/{c.capacity} ({free} free)
                            </Meter>
                            {breakdown && <p className="text-[11px] text-ink/65">{breakdown}</p>}
                          </div>
                          {mine.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-ink/65">Trainees:</span>
                              {mine.map((p) =>
                                p.traineeHandle ? (
                                  <Link
                                    key={p.id}
                                    href={`/coach/${encodeURIComponent(p.traineeHandle)}`}
                                    className="border border-line/50 bg-panel px-1.5 py-0.5 font-semibold hover:bg-sky/50"
                                    style={{ color: rankInk(p.traineeRating ?? 0) }}
                                  >
                                    {p.traineeHandle}
                                  </Link>
                                ) : null,
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <form action={setCapacityAction} className="flex items-center gap-1.5">
                            <input type="hidden" name="user" value={c.id} />
                            <select
                              name="capacity"
                              defaultValue={c.capacity}
                              aria-label={`${c.handle ?? c.name}'s cap`}
                              className="field w-auto py-1"
                            >
                              {Array.from({ length: capSelectMax }, (_, i) => i + 1).map((n) => (
                                <option key={n} value={n}>
                                  {n}
                                </option>
                              ))}
                            </select>
                            <button className="chip">SET CAP</button>
                          </form>
                          <form action={removeCoachAction}>
                            <input type="hidden" name="user" value={c.id} />
                            <ConfirmSubmit message={`Remove ${c.handle ?? c.name} as a coach?`}>REMOVE</ConfirmSubmit>
                          </form>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Window>

            <div className="grid gap-4 lg:grid-cols-2">
              {capacityConfig && (
                <details className="group rounded-[2px] border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 hover:bg-panel/60">
                    <span className="font-pixel text-[10px] text-title">CAPACITY SETTINGS</span>
                    <span className="inline-block font-mono text-xs text-ink/65 transition-transform group-open:rotate-180" aria-hidden>
                      ▾
                    </span>
                  </summary>
                  <div className="space-y-3 border-t-2 border-line-soft p-4">
                    <p className="text-xs text-ink/80">
                      Each active coached team counts as 1 slot; each solo trainee counts as 1 slot.
                    </p>
                    <CapacityConfigForm config={capacityConfig} />
                  </div>
                </details>
              )}

              <details className="group rounded-[2px] border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 hover:bg-panel/60">
                  <span className="font-pixel text-[10px] text-title">PAIR DIRECTLY</span>
                  <span className="inline-block font-mono text-xs text-ink/65 transition-transform group-open:rotate-180" aria-hidden>
                    ▾
                  </span>
                </summary>
                <div className="space-y-3 border-t-2 border-line-soft p-4">
                  <p className="text-xs text-ink/80">
                    Pair an approved coach with any public member who has no coach.
                  </p>
                  <PairForm coachHandles={coachHandles} traineeHandles={poolHandles} />
                </div>
              </details>
            </div>

            <div id="pool" className="scroll-mt-4">
              <Window title={`POOL_DIRECTORY (${pool.length})`}>
                {pool.length === 0 ? (
                  <p className="font-term text-xl text-ink/70">&gt; nobody is waiting in the pool right now.</p>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-ink/70">
                      Coaches send offers to students in the pool. A pending offer means a coach invited them and it&apos;s waiting for the student to accept or decline on their Coaching page.
                    </p>
                    <ul className="divide-y-2 divide-ink/10">
                      {pool.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5 text-sm">
                          <div className="min-w-0 flex-1 space-y-1">
                            <p>
                              <Handle handle={m.handle} rating={m.rating} />{" "}
                              <span className="text-ink/70">
                                {m.name} · {m.rating ?? "unrated"} · waiting since {dayMonthFmt.format(m.joinedAt)}
                              </span>
                            </p>
                            {m.note && <UserText className="text-ink/80" text={m.note} />}
                          </div>
                          <div className="text-right">
                            <span
                              className={`inline-block border px-2 py-0.5 font-pixel text-[8px] ${
                                m.pendingOffers === 0
                                  ? "border-amber bg-amber/20 text-ink"
                                  : "border-acm/60 bg-sky/40 text-acm-dark"
                              }`}
                            >
                              {m.pendingOffers === 0
                                ? "NO OFFERS YET"
                                : `OFFERED BY ${m.pendingCoaches.join(", ")}`}
                            </span>
                            {m.pendingOffers > 0 && (
                              <p className="mt-0.5 text-xs text-ink/65">waiting on student to accept or decline</p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Window>
            </div>
          </div>
        )}

        {/* ======================== COACHING TREE ======================== */}
        {tab === "tree" && (
          <Window title={`THE_TREE (${tree.length} PAIR${tree.length === 1 ? "" : "S"})`} tour="coach-manage-tree">
            {tree.length === 0 ? (
              <p className="font-term text-xl text-ink/70">&gt; nobody is paired yet.</p>
            ) : (
              <ul className="space-y-4 text-sm">
                {roots.map((id) => {
                  const p = rootPair(id);
                  const directCount = (treeTrainees.get(id) ?? []).length;
                  return (
                    <li key={id} className="border-2 border-line bg-panel/60 p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="border border-line bg-navy px-1.5 py-0.5 font-pixel text-[7px] text-paper">
                          ROOT COACH
                        </span>
                        {p.coachHandle ? (
                          <Handle handle={p.coachHandle} rating={p.coachRating} />
                        ) : (
                          <span>deleted member</span>
                        )}
                        {p.coachRating != null && (
                          <span className="font-term text-base text-ink/70">{p.coachRating}</span>
                        )}
                        <span className="text-xs text-ink/65">
                          · {directCount} direct trainee{directCount === 1 ? "" : "s"}
                        </span>
                      </div>
                      <Branch coachId={id} pairs={pairByTrainee} trainees={treeTrainees} seen={new Set([id])} />
                    </li>
                  );
                })}
                {tree
                  .filter((p) => !p.coachId || !p.traineeId)
                  .map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface p-3">
                      <span>
                        {p.coachHandle ?? "deleted member"} → {p.traineeHandle ?? "deleted member"}
                      </span>
                      <form action={endPairAction}>
                        <input type="hidden" name="pair" value={p.id} />
                        <ConfirmSubmit message="End this pair?">END</ConfirmSubmit>
                      </form>
                    </li>
                  ))}
              </ul>
            )}
          </Window>
        )}
      </WithSideMenu>
    </div>
  );
}
