import Link from "next/link";
import { Meter } from "@/components/Meter";
import { SHEET_URL, type TleSummary } from "@/lib/tle-sheet";

/**
 * Compact TLE CP-31 sheet progress: overall bar + one clean tile per rating
 * (800–1900). When `isMe` is true, each tile links straight to that rating on
 * the sheet so the member can jump in and solve.
 */
export function TleProgress({ summary, isMe }: { summary: TleSummary; isMe: boolean }) {
  const cleared = summary.levels.filter((l) => l.done === l.total).length;
  const pct = summary.total > 0 ? Math.round((summary.done / summary.total) * 100) : 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/75">
        <span>
          <a href={SHEET_URL} target="_blank" rel="noreferrer" className="underline hover:text-ink">
            TLE Eliminators CP-31
          </a>{" "}
          · {cleared}/{summary.levels.length} ratings cleared
        </span>
        {isMe && (
          <Link href="/gitgud?tab=sheet" className="chip">
            OPEN SHEET ▶
          </Link>
        )}
      </div>

      <Meter label="CP-31 overall" value={summary.done} max={summary.total}>
        {summary.done}/{summary.total} ({pct}%)
      </Meter>

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
        {summary.levels.map((l) => {
          const full = l.done === l.total;
          const levelPct = l.total > 0 ? Math.round((l.done / l.total) * 100) : 0;
          const cls = `block border-2 border-line px-2 py-1.5 text-center ${
            full ? "bg-phosphor/35" : l.done > 0 ? "bg-surface" : "bg-surface text-ink/60"
          } ${isMe ? "hover:bg-beige" : ""}`;
          const inner = (
            <>
              <span className="block font-pixel text-[9px] text-ink">{l.rating}</span>
              <span className="mt-0.5 block font-term text-base leading-tight" style={{ fontVariantNumeric: "tabular-nums" }}>
                {full ? `✓ ${l.done}/${l.total}` : `${l.done}/${l.total}`}
              </span>
              <span className="mt-1 block h-1.5 w-full border border-line/40 bg-paper/70" aria-hidden>
                <span className={`block h-full ${full ? "bg-phosphor" : "bg-acm"}`} style={{ width: `${levelPct}%` }} />
              </span>
            </>
          );
          const title = `${l.rating}: ${l.done}/${l.total} solved (${levelPct}%)`;
          return isMe ? (
            <Link key={l.rating} href={`/gitgud?tab=sheet&r=${l.rating}`} className={cls} title={title}>
              {inner}
            </Link>
          ) : (
            <div key={l.rating} className={cls} title={title}>
              {inner}
            </div>
          );
        })}
      </div>
    </div>
  );
}
