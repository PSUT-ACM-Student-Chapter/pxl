import Link from "next/link";
import { BoardTable, SleepChip } from "@/components/BoardTable";
import { formatValue, unitLabel } from "@/components/format";
import { Podium } from "@/components/Podium";
import { Pxl } from "@/components/Pxl";
import { ScopeSelect } from "@/components/ScopeSelect";
import { SCOREBOARDS } from "@/components/sections";
import { SideMenu, WithSideMenu } from "@/components/SideMenu";
import { currentUser } from "@/lib/auth";
import { batches, board, BOARDS, type BoardId, lastSyncedLabel, ranksAtStartOfToday, resetsAt } from "@/lib/boards";
import { syncIfStale } from "@/lib/sync";

const UNITS: Record<BoardId, string> = { "gg-week": "GP", "gg-month": "GP", "gg-all": "GP", streak: "days", improved: "delta", duel: "", rating: "", zzz: "days", pace: "this week" };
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
  await syncIfStale();
  const sp = await searchParams;
  const id = (BOARDS.find((b) => b.id === sp.board)?.id ?? "gg-week") as BoardId;
  const scope = parseScope(sp.scope);
  const filters = { batch: scope.batch };
  const showAll = sp.all === "1";
  const [user, rows, years, synced, moves] = await Promise.all([
    currentUser(),
    board(id, filters),
    batches(),
    lastSyncedLabel(),
    ranksAtStartOfToday(id, filters),
  ]);
  const meta = BOARDS.find((b) => b.id === id)!;
  const unit = UNITS[id];
  const reset = resetsAt(id);
  const usePodium = id !== "zzz" && rows.length > 0;

  const href = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const next = { board: id, scope: scope.value === "all" ? undefined : scope.value, ...patch };
    for (const [k, v] of Object.entries(next)) if (v !== undefined) q.set(k, v);
    return `/leaderboard?${q}`;
  };

  // The viewer's own standing and the gap to the person right above.
  const myIndex = user ? rows.findIndex((r) => r.id === user.id) : -1;
  const me = myIndex >= 0 ? rows[myIndex] : null;
  const above = myIndex > 0 ? rows[myIndex - 1] : null;
  const tableStart = usePodium ? 3 : 0;
  const tableRows = rows.slice(tableStart, showAll ? undefined : PAGE);
  const meHiddenBelow = me && !showAll && myIndex >= PAGE;

  const scopeOptions = [
    { value: "all", label: "All PSUT" },
    ...years.map((y) => ({ value: `batch:${y}`, label: `Batch ${y}`, group: "Batch" })),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">HIGH SCORES</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; {meta.blurb}
            {reset && <span className="text-signal"> resets in {countdown(reset)}.</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Link href="/wrapup" className="btn btn-ghost">
            WEEKLY WRAP-UP ▶
          </Link>
          {years.length > 0 && <ScopeSelect value={scope.value} options={scopeOptions} />}
        </div>
      </div>

      <WithSideMenu
        // Points and classic boards on the left, the habit boards on the right.
        menu={
          <SideMenu
            label="Scoreboards"
            current={id}
            href={(b) => href({ board: b })}
            groups={[
              { title: "GIT GUD POINTS", items: SCOREBOARDS.slice(0, 3) },
              { title: "CLASSIC", items: SCOREBOARDS.slice(3, 5) },
            ]}
          />
        }
        right={<SideMenu label="Habit scoreboards" current={id} href={(b) => href({ board: b })} groups={[{ title: "HABITS", items: SCOREBOARDS.slice(5) }]} />}
      >
        <div>
          <section className="window" aria-labelledby="board-title">
            <header className="window-bar">
              <span aria-hidden>{SCOREBOARDS.find((b) => b.id === id)?.icon}</span>
              <h2 id="board-title">{SCOREBOARDS.find((b) => b.id === id)?.label}</h2>
              <span className="dots" aria-hidden>
                <i />
                <i />
              </span>
            </header>
            <div className="p-4 sm:p-6">
              {id === "zzz" && (
                <div className="mb-4 flex items-end gap-3">
                  <Pxl mood="sleep" size={56} />
                  <span className="zzz font-pixel text-xs text-acm-dark">z z Z</span>
                </div>
              )}

              {usePodium && (
                <div className="mx-auto mb-6 max-w-xl">
                  <Podium rows={rows} unit={unit} highlight={user?.id} />
                </div>
              )}

              {rows.length === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; nobody here yet. be the first!<span className="blink">_</span></p>
              ) : (
                tableRows.length > 0 && (
                  <BoardTable rows={tableRows} unit={unit} highlight={user?.id} startRank={tableStart + 1} moves={moves} />
                )
              )}

              {!showAll && rows.length > PAGE && (
                <Link href={href({ all: "1" })} className="chip mt-4">
                  SHOW ALL {rows.length} ▼
                </Link>
              )}
            </div>

            {/* Your standing, pinned to the bottom of the window */}
            <div className="sticky bottom-0 border-t-[3px] border-ink bg-navy px-4 py-3 font-term text-xl text-paper">
              {!user ? (
                <>
                  &gt; <Link href="/login" className="chip chip-dark align-middle">SIGN IN</Link> to see where you stand
                </>
              ) : !user.cfHandle ? (
                <>
                  &gt; <Link href="/me" className="chip chip-dark align-middle">LINK YOUR HANDLE</Link> to get on the scoreboard
                </>
              ) : me ? (
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-pixel text-xs text-amber">YOU #{myIndex + 1}</span>
                  <span>
                    {formatValue(me.value, unit)} {unitLabel(unit)}
                  </span>
                  <span className="text-sky">
                    {id === "zzz"
                      ? "PXL is worried. solve one problem to escape!"
                      : !above
                        ? "you're on top. defend it!"
                        : above.value === me.value
                          ? `tied with ${above.handle}`
                          : `${formatValue(above.value - me.value, unit === "delta" ? "" : unit)} ${unitLabel(unit)} behind ${above.handle}`}
                  </span>
                  {meHiddenBelow && (
                    <Link href={`${href({ all: "1" })}#me`} className="chip chip-dark ml-auto">
                      FIND ME ▼
                    </Link>
                  )}
                </span>
              ) : id === "zzz" ? (
                <>&gt; you&apos;re wide awake. nice.</>
              ) : (
                <>
                  &gt;{" "}
                  {id === "gg-week" || id === "gg-month" || id === "gg-all"
                    ? "finish a GIT GUD quest to enter. roll one on the home page!"
                    : id === "duel"
                      ? "no duels yet. challenge someone!"
                      : id === "rating"
                        ? "play a rated Codeforces contest to appear here."
                        : "not on this scoreboard yet."}
                </>
              )}
            </div>
          </section>
          {rows.some((r) => r.sleepDays != null) && (
            <p className="mt-3 flex flex-wrap items-center gap-2 font-term text-lg text-ink/70">
              <SleepChip days={7} /> = no solves in that many days.{" "}
              <Link href={href({ board: "zzz" })} className="chip">
                SEE WHO&apos;S ASLEEP ▶
              </Link>
            </p>
          )}
        </div>

        <details className="text-xs text-ink/75">
          <summary className="chip">HOW SCORING WORKS</summary>
          <p className="mt-2">
            GP (GIT GUD points): the problem&apos;s points (10 at your own rating, ×2 per 300 above, ½ per 300 below) × 1.5,
            then × speed (×1.5 within an hour, ×1.25 within a day), × 1.25 if never rerolled, × your combo (up to ×2), and ×2 in
            the month&apos;s last 7 days. ▲▼ = change since
            midnight. <SleepChip days={7} /> = no solves in that many days (they&apos;re on the ZZZ scoreboard). {synced}
          </p>
        </details>
      </WithSideMenu>
    </div>
  );
}
