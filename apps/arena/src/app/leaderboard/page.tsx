import Link from "next/link";
import { redirect } from "next/navigation";
import { ArenaDeltaText, ArenaTierBadge } from "@/components/ArenaRatingUi";
import { Avatar } from "@/components/Avatar";
import { BoardTable } from "@/components/BoardTable";
import { Empty } from "@/components/Empty";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { formatValue, unitLabel } from "@/components/format";
import { PaginationLinks } from "@/components/PaginationLinks";
import { Podium } from "@/components/Podium";
import { PostHogTrackMount } from "@/components/PostHogTrackMount";
import { ScopeSelect } from "@/components/ScopeSelect";
import { GP_PERIODS as PERIODS, LEADERBOARD_VIEWS as VIEWS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, FilterBar, PageHeader } from "@/components/ui";
import { getArenaLeaderboard } from "@/lib/arena-rating";
import { currentUser } from "@/lib/auth";
import { arenaMembers, batches, board, type BoardId, lastSyncedLabel, rankMoves, resetsAt, seasonGains, semesterBoard } from "@/lib/boards";
import { paginate, parsePageParam } from "@/lib/pagination";
import { checkFeature } from "@/lib/policy";
import { rankInk } from "@/lib/scoring";
import { allSemesters } from "@/lib/semesters";
import { syncIfStale } from "@/lib/sync";
import { WeeklyWrapupView } from "./WeeklyWrapupView";

// Scoreboards plus the weekly wrap-up archive, one page: GIT GUD points,
// PXL Arena Rating (All-Time & Semester), Codeforces rating, streaks, duels,
// and the weekly wrap-up calendar.

type View = keyof typeof VIEWS;
type BoardView = Exclude<View, "weekly" | "arena">;
type Period = keyof typeof PERIODS;

// Older links (?board=gg-month, improved, zzz…) land on the matching view.
const OLD: Record<string, { view: BoardView; period?: Period }> = {
  "gg-day": { view: "gp", period: "day" },
  "gg-week": { view: "gp", period: "week" },
  "gg-month": { view: "gp", period: "month" },
  "gg-all": { view: "gp", period: "all" },
  improved: { view: "rating" },
  pace: { view: "gp" },
  zzz: { view: "gp" },
};

const PAGE = 25;

function countdown(to: Date) {
  const s = Math.max(0, Math.floor((to.getTime() - Date.now()) / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : `${h}h ${m}m`;
}

function parseScope(scope: unknown): { batch?: number; value: string } {
  if (typeof scope !== "string") return { value: "all" };
  const [kind, v] = scope.split(":");
  if (kind === "batch" && Number(v)) return { batch: Number(v), value: scope };
  return { value: "all" };
}

export default async function LeaderboardPage({ searchParams }: PageProps<"/leaderboard">) {
  const sp = await searchParams;
  const old = typeof sp.board === "string" && Object.hasOwn(OLD, sp.board) ? OLD[sp.board] : undefined;
  if (old) {
    const q = new URLSearchParams({ view: old.view, ...(old.period ? { period: old.period } : {}), ...(typeof sp.scope === "string" ? { scope: sp.scope } : {}) });
    redirect(`/leaderboard?${q}`);
  }
  const view: View =
    typeof sp.view === "string" && Object.hasOwn(VIEWS, sp.view)
      ? (sp.view as View)
      : typeof sp.board === "string" && Object.hasOwn(VIEWS, sp.board)
        ? (sp.board as View)
        : "gp";
  const period: Period = typeof sp.period === "string" && Object.hasOwn(PERIODS, sp.period) ? (sp.period as Period) : "week";
  const scope = parseScope(sp.scope);
  const meta = VIEWS[view];

  const tabHref = (v: View) => {
    const q = new URLSearchParams({ view: v });
    if (v === "gp") q.set("period", period);
    if (v !== "weekly" && scope.value !== "all") q.set("scope", scope.value);
    return `/leaderboard?${q}`;
  };

  if (view === "weekly") {
    return (
      <div className="space-y-5">
        <PageHeader title="High Scores" subtitle={meta.blurb} />

        <Tabs
          label="Scoreboards"
          tour="lb-tabs"
          wrap
          tabs={(Object.keys(VIEWS) as View[]).map((v) => ({
            icon: VIEWS[v].icon,
            label: VIEWS[v].label,
            href: tabHref(v),
            current: v === view,
          }))}
        />

        <WeeklyWrapupView
          week={typeof sp.week === "string" ? sp.week : undefined}
          month={typeof sp.month === "string" ? sp.month : undefined}
        />
      </div>
    );
  }

  if (view === "arena") {
    const [gate, semesterList, years, user] = await Promise.all([
      checkFeature("arena_ratings"),
      allSemesters(),
      batches(),
      currentUser(),
    ]);
    if (!gate.visible) return <FeatureUnavailable title="Arena Ratings" decision={gate} />;

    const track = sp.track === "semester" ? "semester" : "all_time";
    const activeSemester =
      track === "semester"
        ? (typeof sp.semester === "string"
            ? semesterList.find((s) => s.slug === sp.semester)
            : undefined) ??
          semesterList.find((s) => s.isCurrent) ??
          semesterList[0] ??
          null
        : null;
    const hideProvisional = sp.provisional === "0";
    const requestedPage = parsePageParam(sp.page);

    const { rows: arenaRows, config } = await getArenaLeaderboard({
      track,
      semesterId: activeSemester?.id ?? null,
      batch: scope.batch,
      hideProvisional,
    });

    const paged = paginate(arenaRows, requestedPage, PAGE);
    const scopeOptions = [
      { value: "all", label: "All PSUT" },
      ...years.map((y) => ({ value: `batch:${y}`, label: `Batch ${y}`, group: "Batch" })),
    ];

    const arenaHref = (patch: Record<string, string | undefined>) => {
      const q = new URLSearchParams();
      const next: Record<string, string | undefined> = {
        view: "arena",
        track,
        semester: track === "semester" ? activeSemester?.slug : undefined,
        scope: scope.value === "all" ? undefined : scope.value,
        provisional: hideProvisional ? "0" : undefined,
        ...patch,
      };
      for (const [k, v] of Object.entries(next)) if (v !== undefined) q.set(k, v);
      return `/leaderboard?${q}`;
    };

    const myRow = user ? arenaRows.find((r) => r.userId === user.id) ?? null : null;

    return (
      <div className="space-y-5">
        <PageHeader
          title="High Scores"
          subtitle={meta.blurb}
          actions={years.length > 0 ? <ScopeSelect value={scope.value} options={scopeOptions} /> : undefined}
        />

        <Tabs
          label="Scoreboards"
          tour="lb-tabs"
          wrap
          tabs={(Object.keys(VIEWS) as View[]).map((v) => ({
            icon: VIEWS[v].icon,
            label: VIEWS[v].label,
            href: tabHref(v),
            current: v === view,
          }))}
        />

        <section className="window" aria-labelledby="arena-board-title" data-tour="lb-board">
          <header className="window-bar flex-wrap gap-2">
            <h2 id="arena-board-title">
              PXL Arena Rating · {track === "semester" && activeSemester ? activeSemester.name : "All-Time"}
            </h2>
            <span role="group" aria-label="Arena Rating track" className="ml-auto flex flex-wrap gap-1 font-sans">
              <Link
                href={arenaHref({ track: "all_time", semester: undefined, page: undefined })}
                aria-current={track === "all_time" ? "page" : undefined}
                className={`inline-flex min-h-7 items-center rounded-[2px] border-2 px-2.5 py-0.5 font-mono text-xs font-semibold tracking-normal transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
                  track === "all_time"
                    ? "border-control bg-acm text-white"
                    : "border-line-soft bg-surface text-ink hover:bg-beige/40"
                }`}
              >
                All-Time
              </Link>
              <Link
                href={arenaHref({
                  track: "semester",
                  semester: (semesterList.find((s) => s.isCurrent) ?? semesterList[0])?.slug,
                  page: undefined,
                })}
                aria-current={track === "semester" ? "page" : undefined}
                className={`inline-flex min-h-7 items-center rounded-[2px] border-2 px-2.5 py-0.5 font-mono text-xs font-semibold tracking-normal transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
                  track === "semester"
                    ? "border-control bg-acm text-white"
                    : "border-line-soft bg-surface text-ink hover:bg-beige/40"
                }`}
              >
                Semester
              </Link>
            </span>
          </header>

          <div className="space-y-4 p-4 sm:p-5">
            <FilterBar className="justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {track === "semester" && semesterList.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs uppercase text-ink/65">Semester:</span>
                    {semesterList.map((s) => (
                      <Link
                        key={s.id}
                        href={arenaHref({ track: "semester", semester: s.slug, page: undefined })}
                        aria-current={activeSemester?.id === s.id ? "page" : undefined}
                        className={`inline-flex items-center rounded-[2px] border px-2 py-0.5 font-mono text-xs font-semibold transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
                          activeSemester?.id === s.id
                            ? "border-control bg-acm text-white"
                            : "border-line-soft bg-surface text-ink/75 hover:bg-beige/40"
                        }`}
                      >
                        {s.name}
                      </Link>
                    ))}
                  </div>
                ) : (
                  <span className="font-mono text-xs text-ink/70">
                    Ranked by Elo-MMR · {arenaRows.length} rated member{arenaRows.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>

              <Link
                href={arenaHref({ provisional: hideProvisional ? undefined : "0", page: undefined })}
                className={`inline-flex items-center rounded-[2px] border px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
                  hideProvisional
                    ? "border-control bg-acm text-white"
                    : "border-line-soft bg-surface text-ink/75 hover:bg-beige/40"
                }`}
              >
                {hideProvisional ? "✓ Hiding provisional" : `Hide provisional (< ${config.provisionalCount} events)`}
              </Link>
            </FilterBar>

            {myRow ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-2 border-acm/50 bg-acm/10 px-3.5 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="info">YOUR RANK #{myRow.rank}</Badge>
                  <ArenaTierBadge
                    rating={myRow.rating}
                    rankLadder={config.rankLadder}
                    provisional={myRow.provisional}
                    showRating
                  />
                  <span className="font-mono text-ink/75">
                    Peak {myRow.maxRating} · {myRow.ratedCount} event{myRow.ratedCount === 1 ? "" : "s"}
                  </span>
                </div>
                {myRow.lastDelta != null ? (
                  <span className="font-mono text-ink/75">
                    Last: <ArenaDeltaText delta={myRow.lastDelta} oldRating={myRow.lastOldRating} />
                  </span>
                ) : null}
              </div>
            ) : null}

            {paged.items.length === 0 ? (
              <Empty action={{ href: "/icpc", label: "Explore Solo ICPC Contests ▶" }}>
                {track === "semester" && activeSemester
                  ? `No rated Solo ICPC contests or Tournaments have been published for ${activeSemester.name} yet.`
                  : "Play a rated Solo ICPC round or Tournament to appear on the PXL Arena Rating leaderboard."}
              </Empty>
            ) : (
              <>
                {/* Mobile stacked cards (< md) */}
                <ol className="space-y-2.5 md:hidden">
                  {paged.items.map((r) => {
                    const isMe = user?.id === r.userId;
                    return (
                      <li
                        key={r.userId}
                        className={`rounded-[2px] border-2 p-3 shadow-[2px_2px_0_0_var(--color-shadow)] ${
                          isMe ? "border-acm bg-acm/10" : "border-line-soft bg-surface"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="grid h-8 min-w-8 shrink-0 place-items-center rounded-[2px] border-2 border-line bg-panel px-1 font-mono text-xs font-bold tabular-nums text-title">
                              {r.rank <= 3 ? (
                                <>
                                  <span aria-hidden="true">{r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : "🥉"}</span>
                                  <span className="sr-only">Rank {r.rank}</span>
                                </>
                              ) : (
                                `#${r.rank}`
                              )}
                            </span>
                            <Avatar seed={r.handle ?? r.name} size={32} />
                            <div className="min-w-0">
                              {r.handle ? (
                                <Link href={`/u/${encodeURIComponent(r.handle)}`} className="block truncate text-sm font-semibold text-title hover:underline">
                                  {r.name}
                                </Link>
                              ) : (
                                <span className="block truncate text-sm font-semibold text-title">{r.name}</span>
                              )}
                              <div className="truncate font-mono text-[11px] text-ink/65">
                                {r.handle ?? "No CF handle"}
                                {r.batch ? ` · Batch ${r.batch}` : ""}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono text-base font-bold tabular-nums text-title">{r.rating}</div>
                            <div className="text-[11px]">
                              {r.lastDelta != null ? (
                                <ArenaDeltaText delta={r.lastDelta} oldRating={r.lastOldRating} />
                              ) : (
                                <span className="font-mono text-ink/45">—</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2 text-xs">
                          <ArenaTierBadge rating={r.rating} rankLadder={config.rankLadder} provisional={r.provisional} />
                          <span className="font-mono text-[11px] tabular-nums text-ink/75">
                            Peak {r.maxRating} · {r.ratedCount} event{r.ratedCount === 1 ? "" : "s"}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ol>

                {/* Desktop table (md+) */}
                <div className="hidden overflow-x-auto rounded-[2px] border border-line-soft bg-surface md:block">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-line-soft bg-beige/30 font-mono text-xs uppercase text-ink/70">
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">Member</th>
                        <th className="px-3 py-2">Tier</th>
                        <th className="px-3 py-2 text-right">Rating</th>
                        <th className="px-3 py-2 text-right">Peak</th>
                        <th className="px-3 py-2 text-right">Events</th>
                        <th className="px-3 py-2 text-right">Last Δ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft/60">
                      {paged.items.map((r) => {
                        const isMe = user?.id === r.userId;
                        return (
                          <tr key={r.userId} className={isMe ? "bg-acm/10" : "hover:bg-beige/20"}>
                            <td className="px-3 py-2.5 font-mono text-xs font-bold tabular-nums text-ink/75">
                              {r.rank <= 3 ? (r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : "🥉") : r.rank}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2.5">
                                <Avatar seed={r.handle ?? r.name} size={28} />
                                <div className="min-w-0">
                                  {r.handle ? (
                                    <Link href={`/u/${encodeURIComponent(r.handle)}`} className="font-semibold text-ink hover:underline">
                                      {r.name}
                                    </Link>
                                  ) : (
                                    <span className="font-semibold text-ink">{r.name}</span>
                                  )}
                                  <div className="font-mono text-[11px] text-ink/60">
                                    {r.handle ?? "No CF handle"}
                                    {r.batch ? ` · Batch ${r.batch}` : ""}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <ArenaTierBadge rating={r.rating} rankLadder={config.rankLadder} provisional={r.provisional} />
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-sm font-bold tabular-nums text-title">
                              {r.rating}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-ink/70">
                              {r.maxRating}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-ink/70">
                              {r.ratedCount}
                            </td>
                            <td className="px-3 py-2.5 text-right text-xs">
                              {r.lastDelta != null ? (
                                <ArenaDeltaText delta={r.lastDelta} oldRating={r.lastOldRating} />
                              ) : (
                                <span className="font-mono text-ink/40">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {paged.totalPages > 1 ? (
                  <PaginationLinks
                    page={paged.page}
                    total={arenaRows.length}
                    pageSize={PAGE}
                    itemLabel="members"
                    hrefFor={(p) => arenaHref({ page: p > 1 ? String(p) : undefined })}
                  />
                ) : null}
              </>
            )}
          </div>
        </section>
      </div>
    );
  }

  const boardView: BoardView = view;
  const id: BoardId = boardView === "gp" ? PERIODS[period].board : boardView;
  const filters = { batch: scope.batch };
  const requestedPage = parsePageParam(sp.page);

  // ?semester=<slug> on the GP and rating views: that semester's points or
  // rating gains, so every semester's scoreboard stays readable later on.
  const [, semesterList] = await Promise.all([
    syncIfStale(),
    boardView === "gp" || boardView === "rating" ? allSemesters() : Promise.resolve([]),
  ]);
  const semester = typeof sp.semester === "string" ? (semesterList.find((s) => s.slug === sp.semester) ?? null) : null;
  const [user, rawRows, years, synced, moves, members, gains] = await Promise.all([
    currentUser(),
    semester ? semesterBoard(boardView === "gp" ? "gp" : "rating", semester, filters) : board(id, filters),
    batches(),
    lastSyncedLabel(),
    semester ? null : rankMoves(id, filters),
    arenaMembers(filters),
    boardView === "rating" && !semester ? seasonGains() : null,
  ]);
  // The rating board shows this season's gain next to each rating.
  const rows = gains
    ? rawRows.map((r) => {
        const g = gains.get(r.id);
        return g ? { ...r, detail: `${r.detail} · ${g >= 0 ? "+" : ""}${g} this season` } : r;
      })
    : rawRows;
  const unit = meta.unit;
  const reset = semester ? null : resetsAt(id);
  const onBoard = new Set(rows.map((r) => r.id));
  const notYet = members.filter((m) => !onBoard.has(m.id));

  const href = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const next = { view: boardView, period: boardView === "gp" ? period : undefined, scope: scope.value === "all" ? undefined : scope.value, semester: semester?.slug, ...patch };
    for (const [k, v] of Object.entries(next)) if (v !== undefined) q.set(k, v);
    return `/leaderboard?${q}`;
  };

  const myIndex = user ? rows.findIndex((r) => r.id === user.id) : -1;
  const me = myIndex >= 0 ? rows[myIndex] : null;
  const above = myIndex > 0 ? rows[myIndex - 1] : null;
  const nonPodium = rows.slice(3);
  const paged = paginate(nonPodium, requestedPage, PAGE);
  const usePodium = rows.length > 0 && paged.page === 1;
  const tableStart = 3 + (paged.page - 1) * PAGE;
  const tableRows = paged.items;
  const mePage = myIndex >= 3 ? Math.floor((myIndex - 3) / PAGE) + 1 : 1;
  const meHiddenElsewhere = Boolean(me && mePage !== paged.page);
  const scopeOptions = [{ value: "all", label: "All PSUT" }, ...years.map((y) => ({ value: `batch:${y}`, label: `Batch ${y}`, group: "Batch" }))];
  const howToEnter =
    boardView === "gp" ? "Solve a gitgud to get on this board." : boardView === "rating" ? "Play a rated Codeforces round." : boardView === "streak" ? "Solve a problem today." : "Finish a duel.";

  return (
    <div className="space-y-5">
      <PostHogTrackMount
        key={`lb:${view}:${scope.value}`}
        event="leaderboard_tab_switched"
        properties={{ tab: view, scope: scope.batch ? "batch" : "all" }}
      />
      <PageHeader
        title="High Scores"
        subtitle={meta.blurb}
        actions={years.length > 0 ? <ScopeSelect value={scope.value} options={scopeOptions} /> : undefined}
      />

      {sp.joined === "1" && scope.batch && (
        // Arrived from saving your batch in settings.
        <p role="status" className="rounded-[2px] border-2 border-line bg-phosphor px-4 py-3 text-sm font-semibold text-console">
          🎯 You&apos;re on the Batch {scope.batch} board now
          {me ? `, at #${myIndex + 1}` : ""}. {me && myIndex === 0 ? "Defend the top spot!" : "Time to climb it: roll a gitgud!"}
        </p>
      )}

      <Tabs
        label="Scoreboards"
        tour="lb-tabs"
        wrap
        tabs={(Object.keys(VIEWS) as View[]).map((v) => ({
          icon: VIEWS[v].icon,
          label: VIEWS[v].label,
          href:
            v === "weekly"
              ? "/leaderboard?view=weekly"
              : href({
                  view: v,
                  period: v === "gp" ? period : undefined,
                  semester: v === "gp" || v === "rating" ? semester?.slug : undefined,
                }),
          current: v === view,
        }))}
      />

      <section className="window" aria-labelledby="board-title" data-tour="lb-board">
        <header className="window-bar flex-wrap gap-2">
          <h2 id="board-title">
            {semester ? (view === "gp" ? "Gitgud Points" : "Rating Gained") : meta.label}
            {semester ? ` · ${semester.name}` : view === "gp" ? ` · ${PERIODS[period].label}` : ""}
          </h2>
          {view === "gp" && !semester && (
            <span role="group" aria-label="Period" className="ml-auto flex flex-wrap gap-1 font-sans">
              {(Object.keys(PERIODS) as Period[]).map((p) => (
                <Link
                  key={p}
                  href={href({ period: p, semester: undefined })}
                  aria-current={p === period ? "page" : undefined}
                  className={`inline-flex min-h-7 items-center rounded-[2px] border-2 px-2.5 py-0.5 font-mono text-xs font-semibold tracking-normal transition-colors pointer-coarse:min-h-11 ${
                    p === period
                      ? "border-control bg-acm text-white"
                      : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                  }`}
                >
                  {PERIODS[p].label}
                </Link>
              ))}
            </span>
          )}
        </header>
        <div className="p-4 sm:p-6">
          {semesterList.length > 0 && (
            <FilterBar className="mb-4 items-center">
              <nav aria-label="Semesters" data-tour="lb-semesters" className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-mono text-[11px] font-semibold uppercase text-ink/70">By semester</span>
                {semester && (
                  <Link
                    href={href({ semester: undefined })}
                    className="inline-flex min-h-8 items-center rounded-[2px] border-2 border-line-soft bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-ink hover:border-control hover:bg-subtle pointer-coarse:min-h-11"
                  >
                    ◀ Live
                  </Link>
                )}
                {semesterList.map((s) => (
                  <Link
                    key={s.id}
                    href={href({ semester: s.slug })}
                    aria-current={s.id === semester?.id ? "page" : undefined}
                    className={`inline-flex min-h-8 items-center rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                      s.id === semester?.id
                        ? "border-control bg-acm text-white"
                        : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                    }`}
                  >
                    {s.name}
                    {s.isCurrent ? " · now" : ""}
                  </Link>
                ))}
              </nav>
            </FilterBar>
          )}
          {semester && (
            <p className="mb-4 text-sm text-ink/80">
              {view === "gp" ? "Gitgud points earned" : "Codeforces rating gained"} during {semester.name}
              {semester.isCurrent ? " so far" : ", kept for the record"}.
            </p>
          )}
          {reset && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-ink/80">
              <span>Resets in {countdown(reset)}.</span>
              {boardView === "gp" && period === "week" && (
                <ButtonLink href="/leaderboard?view=weekly" variant="secondary" size="sm">
                  📰 Weekly wrap-up ▶
                </ButtonLink>
              )}
            </div>
          )}
          {usePodium && (
            <div className="mx-auto mb-6 max-w-xl">
              <Podium rows={rows} unit={unit} highlight={user?.id} />
            </div>
          )}
          {rows.length === 0 ? (
            <Empty action={view === "gp" ? { href: "/gitgud", label: "Roll a gitgud" } : undefined}>Nobody here yet. {howToEnter}</Empty>
          ) : (
            tableRows.length > 0 && <BoardTable rows={tableRows} unit={unit} highlight={user?.id} startRank={tableStart + 1} moves={moves} />
          )}
          <PaginationLinks
            page={paged.page}
            total={paged.total}
            pageSize={PAGE}
            hrefFor={(p) => href({ page: p > 1 ? String(p) : undefined })}
            rangeLabel={`Showing #${usePodium ? 1 : tableStart + 1}–#${tableStart + tableRows.length} of ${rows.length} players`}
            itemLabel="players"
          />
        </div>

        {/* Your standing, pinned to the bottom while you scroll the board. */}
        <div data-tour="lb-you" className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] border-t-2 border-line bg-navy px-4 py-3 text-sm text-paper md:bottom-0">
          {!user ? (
            <>
              <Link href="/login" className="chip chip-dark align-middle">
                SIGN IN
              </Link>{" "}
              to see where you stand.
            </>
          ) : !user.cfHandle ? (
            <>
              <Link href="/me?tab=accounts" className="chip chip-dark align-middle">
                LINK YOUR HANDLE
              </Link>{" "}
              to get on the scoreboards.
            </>
          ) : me ? (
            <span className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-pixel text-xs text-amber">YOU #{myIndex + 1}</span>
              <span>
                {formatValue(me.value, unit)} {unitLabel(unit)}
              </span>
              <span className="text-glow">
                {!above
                  ? "you're on top. defend it!"
                  : above.value === me.value
                    ? `tied with ${above.handle}`
                    : `${formatValue(above.value - me.value, unit)} ${unitLabel(unit)} behind ${above.handle}`}
              </span>
              {meHiddenElsewhere && (
                <Link href={`${href({ page: mePage > 1 ? String(mePage) : undefined })}#me`} className="chip chip-dark ml-auto">
                  FIND ME (PAGE {mePage}) ▼
                </Link>
              )}
            </span>
          ) : (
            <>Not on this board yet. {howToEnter}</>
          )}
        </div>
      </section>

      {notYet.length > 0 && (
        <details className="window" data-tour="lb-notyet">
          <summary className="window-bar cursor-pointer list-none justify-between">
            <span id="not-yet">Not on this board yet ({notYet.length})</span>
            <span aria-hidden className="font-sans text-xs font-normal text-ink/60">
              Show / hide ▾
            </span>
          </summary>
          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-sm text-ink/75">Everyone in the arena counts. {howToEnter}</p>
            <ul className="flex flex-wrap gap-2">
              {notYet.map((m) => (
                <li key={m.id}>
                  <Link href={`/u/${encodeURIComponent(m.handle)}`} className="flex items-center gap-2 rounded-[2px] border border-line-soft bg-surface px-2.5 py-1 text-sm font-semibold hover:border-control">
                    <Avatar seed={m.handle} size={20} />
                    <span style={{ color: rankInk(m.rating) }}>{m.handle}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}

      <details className="text-sm text-ink/80">
        <summary className="chip">How scoring works</summary>
        <p className="mt-2 max-w-prose">
          GP (Gitgud points): the problem&apos;s points (10 at your own rating, ×2 per 300 above, ½ per 300 below) × 1.5, then × speed (×1.5 within an hour,
          ×1.25 within a day), × 1.25 if never rerolled, × your combo (up to ×2), and ×2 in the month&apos;s last 7 days. ▲▼ = rank change since midnight this
          week, since a week ago for the month and all time. {synced}
        </p>
      </details>
    </div>
  );
}
