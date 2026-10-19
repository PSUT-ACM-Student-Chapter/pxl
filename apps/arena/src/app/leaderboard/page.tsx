import Link from "next/link";
import { BoardTable, SleepChip } from "@/components/BoardTable";
import { formatValue, unitLabel } from "@/components/format";
import { Podium } from "@/components/Podium";
import { Pxl } from "@/components/Pxl";
import { ScopeSelect } from "@/components/ScopeSelect";
import { currentUser } from "@/lib/auth";
import { batches, board, BOARDS, type BoardId, lastSyncedLabel, ranksAtStartOfToday, resetsAt } from "@/lib/boards";
import { syncIfStale } from "@/lib/sync";

const UNITS: Record<BoardId, string> = { "gg-week": "GP", "gg-month": "GP", "gg-all": "GP", streak: "days", improved: "delta", duel: "", rating: "", zzz: "days", pace: "this week" };
// The gitgudder boards and the classics get tabs; the fun ones are buttons underneath.
const MAIN: { id: BoardId; label: string }[] = [
  { id: "gg-week", label: "WEEKLY GG" },
  { id: "gg-month", label: "MONTHLY GG" },
  { id: "gg-all", label: "ALL-TIME GG" },
  { id: "rating", label: "RATING" },
  { id: "duel", label: "DUELS" },
];
const EXTRA: { id: BoardId; label: string; icon: string; hint: string; color: string }[] = [
  { id: "streak", label: "STREAKS", icon: "▶", hint: "days in a row", color: "bg-signal text-white" },
  { id: "improved", label: "MOST IMPROVED", icon: "⇡", hint: "rating gained this season", color: "bg-phosphor" },
  { id: "pace", label: "BELOW PACE", icon: "↓", hint: "solving less than usual", color: "bg-amber" },
  { id: "zzz", label: "ZZZ SLACKERS", icon: "Z", hint: "no solves in 7+ days", color: "bg-grape text-white" },
];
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

      <div>
        {/* Window tabs */}
        <nav className="flex flex-wrap gap-1" aria-label="Scoreboards">
          {MAIN.map((b) => {
            const active = b.id === id;
            return (
              <Link
                key={b.id}
                href={href({ board: b.id })}
                aria-current={active ? "page" : undefined}
                className={`relative -mb-[3px] border-[3px] border-ink px-3 py-2 font-pixel text-[9px] sm:text-[10px] ${
                  active ? "z-10 border-b-paper bg-paper text-navy" : "bg-navy text-paper hover:bg-acm-dark"
                }`}
              >
                {b.label}
              </Link>
            );
          })}
        </nav>

        <section className="window">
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
              <Link href={href({ all: "1" })} className="mt-4 inline-block font-term text-xl text-acm-dark hover:underline">
                show all {rows.length} ▼
              </Link>
            )}
          </div>

          {/* Your standing, pinned to the bottom of the window */}
          <div className="sticky bottom-0 border-t-[3px] border-ink bg-navy px-4 py-3 font-term text-xl text-paper">
            {!user ? (
              <>
                &gt; <Link href="/login" className="text-phosphor underline">sign in</Link> to see where you stand
              </>
            ) : !user.cfHandle ? (
              <>
                &gt; <Link href="/me" className="text-phosphor underline">link your handle</Link> to get on the scoreboard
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
                  <Link href={`${href({ all: "1" })}#me`} className="ml-auto text-phosphor underline">
                    find me ▼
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
            <Link href={href({ board: "zzz" })} className="text-acm-dark underline">
              see who&apos;s asleep
            </Link>
          </p>
        )}
      </div>

      <nav aria-label="More scoreboards">
        <h2 className="mb-2 font-pixel text-[10px] text-navy">MORE SCOREBOARDS</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {EXTRA.map((b) => {
            const active = b.id === id;
            return (
              <li key={b.id}>
                <Link
                  href={href({ board: b.id })}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-14 items-center gap-3 border-[3px] border-ink px-3 py-2 shadow-[4px_4px_0_0_var(--color-ink)] transition-transform focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber active:translate-x-1 active:translate-y-1 active:shadow-none ${
                    active ? "bg-navy text-paper" : "bg-paper hover:bg-beige"
                  }`}
                >
                  <span className={`grid h-9 w-9 shrink-0 place-items-center border-2 border-ink font-pixel text-xs ${b.color}`} aria-hidden>
                    {b.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-pixel text-[10px]">{b.label}</span>
                    <span className={`block font-term text-lg leading-tight ${active ? "text-sky" : "text-ink/70"}`}>{b.hint}</span>
                  </span>
                  <span className="ml-auto font-term text-xl" aria-hidden>
                    {active ? "●" : "▶"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <details className="text-xs text-ink/75">
        <summary className="cursor-pointer">how scoring works</summary>
        <p className="mt-2">
          GP (GIT GUD points): the problem&apos;s points (10 at your own rating, ×2 per 300 above, ½ per 300 below) × 1.5,
          then × speed (×1.5 within an hour, ×1.25 within a day), × 1.25 if never rerolled, × your combo (up to ×2), and ×2 in
          the month&apos;s last 7 days. ▲▼ = change since
          midnight. <SleepChip days={7} /> = no solves in that many days (they&apos;re on the ZZZ scoreboard). {synced}
        </p>
      </details>
    </div>
  );
}
