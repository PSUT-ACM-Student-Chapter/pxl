import { Avatar } from "./Avatar";
import { effectClass, TitleChip } from "./Cosmetics";
import { Empty } from "./Empty";
import { formatValue, unitLabel } from "./format";
import { Handle } from "./Handle";
import type { Row } from "@/lib/boards";

const MEDALS = ["bg-amber", "bg-beige", "bg-beige-dark"];

function Move({ now, before, since }: { now: number; before: number | undefined; since: string }) {
  if (before === undefined) return <span className="text-xs font-semibold text-acm-dark" title={`New on the board since ${since}`}>NEW</span>;
  const d = before - now;
  if (d === 0) return <span className="text-ink/40" title={`Same as ${since}`}>–<span className="sr-only">no change</span></span>;
  return d > 0 ? (
    <span className="text-sm font-semibold text-acm-dark" title={`Up ${d} since ${since}`}>▲{d}<span className="sr-only"> up since {since}</span></span>
  ) : (
    <span className="text-sm font-semibold text-signal" title={`Down ${-d} since ${since}`}>▼{-d}<span className="sr-only"> down since {since}</span></span>
  );
}

/**
 * The scoreboard rows: rank, movement, player, a detail line, and the score.
 * Big type and plenty of room; your own row is highlighted. `startRank` lets
 * the podium take 1–3; `moves` are earlier ranks (see rankMoves).
 */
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
  if (!shown.length) return <Empty action={{ href: "/gitgud", label: "ROLL A GITGUD ▶" }}>no scores yet. be the first!</Empty>;
  return (
    <ol className="divide-y-2 divide-ink/10">
      {shown.map((r, i) => {
        const rank = startRank + i;
        const me = r.id === highlight;
        return (
          <li key={r.id} id={me ? "me" : undefined} className={`flex items-center gap-3 px-2 py-3 sm:gap-4 ${me ? "bg-sky/70" : i % 2 ? "bg-ink/[0.03]" : ""}`}>
            <span className={`grid h-9 w-9 shrink-0 place-items-center border-2 border-line font-pixel text-[11px] ${MEDALS[rank - 1] ?? "bg-surface"}`}>{rank}</span>
            {moves && (
              <span className="hidden w-9 shrink-0 text-center sm:block">
                <Move now={rank} before={moves.ranks.get(r.id)} since={moves.since} />
              </span>
            )}
            <Avatar seed={r.handle} size={36} equipped={r.equipped} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 text-base">
                <Handle handle={r.handle} rating={r.rating} className={`font-semibold ${effectClass(r.equipped)}`} />
                <TitleChip equipped={r.equipped} />
                {me && <span className="text-xs font-semibold text-acm-dark">(you)</span>}
              </div>
              <div className="truncate text-sm text-ink/75">
                {r.name}
                {r.batch ? ` · batch ${r.batch}` : ""}
                {r.kind !== "student" ? ` · ${r.kind}` : ""}
                {r.detail ? ` · ${r.detail}` : ""}
              </div>
            </div>
            <span className="shrink-0 text-right">
              <span className="font-pixel text-sm text-title sm:text-base">{formatValue(r.value, unit)}</span>
              {unitLabel(unit) && <span className="ml-1 text-sm text-ink/75">{unitLabel(unit)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
