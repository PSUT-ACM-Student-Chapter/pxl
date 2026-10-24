import { Avatar } from "./Avatar";
import { effectClass, TitleChip } from "./Cosmetics";
import { formatValue, unitLabel } from "./format";
import { Handle } from "./Handle";
import type { Row } from "@/lib/boards";
import { Empty } from "./Empty";

const MEDALS = ["bg-amber", "bg-beige", "bg-beige-dark"];

/** Marks a member who hasn't solved in 7+ days. Text + color, never color alone. */
export function SleepChip({ days }: { days: number }) {
  return (
    <span
      className="border border-grape bg-grape px-1 font-pixel text-[8px] text-white"
      title={`No solves in ${days} days: on the ZZZ board`}
    >
      Z<span className="sr-only">zz, asleep</span> {days}D
    </span>
  );
}

function Move({ now, before, since }: { now: number; before: number | undefined; since: string }) {
  if (before === undefined) return <span className="font-pixel text-[8px] text-acm-dark" title={`New on the board since ${since}`}>NEW</span>;
  const d = before - now;
  if (d === 0) return <span className="text-ink/40" title={`Same as ${since}`}>–<span className="sr-only">no change</span></span>;
  return d > 0 ? (
    <span className="font-term text-lg text-acm-dark" title={`Up ${d} since ${since}`}>▲{d}<span className="sr-only"> up since {since}</span></span>
  ) : (
    <span className="font-term text-lg text-signal" title={`Down ${-d} since ${since}`}>▼{-d}<span className="sr-only"> down since {since}</span></span>
  );
}

/** The HIGH SCORES rows. `startRank` lets the podium take 1–3. `moves` = earlier ranks (see rankMoves). */
export function BoardTable({
  rows,
  unit,
  highlight,
  limit,
  startRank = 1,
  moves,
}: {
  rows: Row[];
  unit: string;
  highlight?: string;
  limit?: number;
  startRank?: number;
  moves?: { ranks: Map<string, number>; since: string } | null;
}) {
  const shown = limit ? rows.slice(0, limit) : rows;
  if (!shown.length) {
    return <Empty action={{ href: "/gitgud", label: "ROLL A GITGUD ▶" }}>no scores yet. be the first!</Empty>;
  }
  return (
    <ol className="divide-y-2 divide-ink/15">
      {shown.map((r, i) => {
        const rank = startRank + i;
        return (
          <li
            key={r.id}
            id={r.id === highlight ? "me" : undefined}
            className={`flex items-center gap-3 px-1 py-2 ${r.id === highlight ? "bg-sky/70" : r.sleepDays ? "bg-grape/10" : ""}`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center border-2 border-ink font-pixel text-[10px] ${MEDALS[rank - 1] ?? "bg-surface"}`}>
              {rank}
            </span>
            {moves && (
              <span className="w-8 shrink-0 text-center">
                <Move now={rank} before={moves.ranks.get(r.id)} since={moves.since} />
              </span>
            )}
            <Avatar seed={r.handle} size={32} equipped={r.equipped} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <Handle handle={r.handle} rating={r.rating} className={effectClass(r.equipped)} />
                <TitleChip equipped={r.equipped} />
                {r.kind !== "student" && <span className="font-term text-base text-grape">[{r.kind}]</span>}
                {r.sleepDays != null && <SleepChip days={r.sleepDays} />}
              </div>
              <div className="truncate text-xs text-ink/70">
                {r.name}
                {r.batch ? ` · batch ${r.batch}` : ""}
                {r.detail ? ` · ${r.detail}` : ""}
              </div>
            </div>
            <span className="shrink-0 text-right font-pixel text-xs text-title sm:text-sm">
              {formatValue(r.value, unit)}
              <span className="ml-1 font-term text-base text-ink/75">{unitLabel(unit)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
