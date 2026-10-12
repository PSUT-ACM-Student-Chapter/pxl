import { Avatar } from "./Avatar";
import { Handle } from "./Handle";
import { leagueOf } from "@/lib/scoring";
import type { Row } from "@/lib/boards";

const MEDALS = ["bg-amber", "bg-beige", "bg-beige-dark"];

/** The arcade HIGH SCORES table. */
export function BoardTable({ rows, unit, highlight, limit }: { rows: Row[]; unit: string; highlight?: string; limit?: number }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  if (!shown.length) {
    return <p className="font-term text-xl text-ink/70">&gt; no scores yet. be the first!<span className="blink">_</span></p>;
  }
  return (
    <ol className="divide-y-2 divide-ink/15">
      {shown.map((r, i) => {
        const league = leagueOf(r.rating);
        return (
          <li key={r.id} className={`flex items-center gap-3 py-2 ${r.id === highlight ? "bg-sky/60" : ""}`}>
            <span className={`grid h-8 w-8 shrink-0 place-items-center border-2 border-ink font-pixel text-[10px] ${MEDALS[i] ?? "bg-white"}`}>
              {i + 1}
            </span>
            <Avatar seed={r.handle} size={32} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <Handle handle={r.handle} rating={r.rating} />
                <span className={`border border-ink px-1 font-pixel text-[7px] ${league.color}`} title={`${league.name} league`}>
                  {league.name.toUpperCase()}
                </span>
                {r.kind !== "student" && <span className="font-term text-base text-grape">[{r.kind}]</span>}
              </div>
              <div className="truncate text-xs text-ink/70">
                {r.name}
                {r.batch ? ` · batch ${r.batch}` : ""}
                {r.detail ? ` · ${r.detail}` : ""}
              </div>
            </div>
            <span className="shrink-0 text-right font-pixel text-xs text-navy sm:text-sm">
              {unit === "delta" && r.value > 0 ? "+" : ""}
              {r.value}
              <span className="ml-1 font-term text-base text-ink/60">{unit === "delta" ? "" : unit}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
