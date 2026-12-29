import { Avatar } from "./Avatar";
import { Empty } from "./Empty";
import { formatValue, unitLabel } from "./format";
import { Handle, TitleChip } from "./Handle";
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
    <ol className="space-y-2 sm:space-y-0 sm:divide-y-2 sm:divide-ink/10">
      {shown.map((r, i) => {
        const rank = startRank + i;
        const me = r.id === highlight;
        return (
          <li
            key={r.id}
            id={me ? "me" : undefined}
            className={`rounded-[2px] border-2 p-2.5 shadow-[2px_2px_0_0_var(--color-shadow)] sm:flex sm:items-center sm:gap-4 sm:rounded-none sm:border-0 sm:px-2 sm:py-3 sm:shadow-none ${
              me
                ? "border-acm bg-sky/70"
                : i % 2
                  ? "border-line-soft bg-surface sm:bg-ink/[0.03]"
                  : "border-line-soft bg-surface sm:bg-transparent"
            }`}
          >
            <div className="flex items-center gap-2.5 sm:contents">
              <span
                className={`grid h-9 min-w-9 shrink-0 place-items-center border-2 border-line px-1 font-pixel text-[11px] tabular-nums ${
                  MEDALS[rank - 1] ? `${MEDALS[rank - 1]} text-console` : "bg-surface text-title"
                }`}
              >
                {rank}
              </span>
              {moves && (
                <span className="hidden w-9 shrink-0 text-center sm:block">
                  <Move now={rank} before={moves.ranks.get(r.id)} since={moves.since} />
                </span>
              )}
              <Avatar seed={r.handle} size={36} equipped={r.equipped} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 text-base">
                  <Handle handle={r.handle} rating={r.rating} className="font-semibold" equipped={r.equipped} />
                  <TitleChip equipped={r.equipped} />
                  {me && <span className="text-xs font-semibold text-acm-dark">(you)</span>}
                </div>
                <div className="truncate text-xs text-ink/75 sm:text-sm">
                  {r.name}
                  {r.batch ? ` · batch ${r.batch}` : ""}
                  {r.kind !== "student" ? ` · ${r.kind}` : ""}
                  {r.detail ? ` · ${r.detail}` : ""}
                </div>
              </div>
              <span className="hidden shrink-0 text-right sm:block">
                <span className="font-pixel text-base text-title tabular-nums">{formatValue(r.value, unit)}</span>
                {unitLabel(unit) && <span className="ml-1 text-sm text-ink/75">{unitLabel(unit)}</span>}
              </span>
            </div>

            {/* Mobile footer strip: movement delta + prominent score */}
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-line-soft pt-1.5 sm:hidden">
              <span className="text-xs text-ink/75">
                {moves ? (
                  <Move now={rank} before={moves.ranks.get(r.id)} since={moves.since} />
                ) : (
                  <span>Rank #{rank}</span>
                )}
              </span>
              <span className="shrink-0 text-right">
                <span className="font-pixel text-sm text-title tabular-nums">{formatValue(r.value, unit)}</span>
                {unitLabel(unit) && <span className="ml-1 text-xs text-ink/75">{unitLabel(unit)}</span>}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
