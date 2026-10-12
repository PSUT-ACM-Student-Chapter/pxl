import { Avatar } from "./Avatar";
import { formatValue, unitLabel } from "./format";
import { Handle } from "./Handle";
import { leagueOf } from "@/lib/scoring";
import type { Row } from "@/lib/boards";

const MEDALS = ["bg-amber", "bg-beige", "bg-beige-dark"];

/** Marks a member who hasn't solved in 7+ days. Text + color, never color alone. */
export function SleepChip({ days }: { days: number }) {
  return (
    <span
      className="border border-grape bg-grape px-1 font-pixel text-[7px] text-white"
      title={`No solves in ${days} days: on the ZZZ board`}
    >
      Z<span className="sr-only">zz, asleep</span> {days}D
    </span>
  );
}

function Move({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return <span className="font-pixel text-[7px] text-acm-dark" title="New on the board today">NEW</span>;
  const d = before - now;
  if (d === 0) return <span className="text-ink/30" title="Same as this morning">–</span>;
  return d > 0 ? (
    <span className="font-term text-lg text-acm-dark" title={`Up ${d} since this morning`}>▲{d}</span>
  ) : (
    <span className="font-term text-lg text-signal" title={`Down ${-d} since this morning`}>▼{-d}</span>
  );
}

/** The HIGH SCORES rows. `startRank` lets the podium take 1–3. `moves` = ranks at the start of today. */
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
  moves?: Map<string, number> | null;
}) {
  const shown = limit ? rows.slice(0, limit) : rows;
  if (!shown.length) {
    return <p className="font-term text-xl text-ink/70">&gt; no scores yet. be the first!<span className="blink">_</span></p>;
  }
  return (
    <ol className="divide-y-2 divide-ink/15">
      {shown.map((r, i) => {
        const rank = startRank + i;
        const league = leagueOf(r.rating);
        return (
          <li
            key={r.id}
            id={r.id === highlight ? "me" : undefined}
            className={`flex items-center gap-3 px-1 py-2 ${r.id === highlight ? "bg-sky/70" : r.sleepDays ? "bg-grape/10" : ""}`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center border-2 border-ink font-pixel text-[10px] ${MEDALS[rank - 1] ?? "bg-white"}`}>
              {rank}
            </span>
            {moves && (
              <span className="w-8 shrink-0 text-center">
                <Move now={rank} before={moves.get(r.id)} />
              </span>
            )}
            <Avatar seed={r.handle} size={32} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <Handle handle={r.handle} rating={r.rating} />
                <span className={`border border-ink px-1 font-pixel text-[7px] ${league.color}`} title={`${league.name} league`}>
                  {league.name.toUpperCase()}
                </span>
                {r.kind !== "student" && <span className="font-term text-base text-grape">[{r.kind}]</span>}
                {r.sleepDays != null && <SleepChip days={r.sleepDays} />}
              </div>
              <div className="truncate text-xs text-ink/70">
                {r.name}
                {r.batch ? ` · batch ${r.batch}` : ""}
                {r.detail ? ` · ${r.detail}` : ""}
              </div>
            </div>
            <span className="shrink-0 text-right font-pixel text-xs text-navy sm:text-sm">
              {formatValue(r.value, unit)}
              <span className="ml-1 font-term text-base text-ink/60">{unitLabel(unit)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
