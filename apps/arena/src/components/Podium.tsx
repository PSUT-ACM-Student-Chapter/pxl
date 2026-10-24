import Link from "next/link";
import { Avatar } from "./Avatar";
import { effectClass } from "./Cosmetics";
import { SleepChip } from "./BoardTable";
import { formatValue, unitLabel } from "./format";
import { rankColor } from "@/lib/scoring";
import type { Row } from "@/lib/boards";

// Pedestal heights and colors for 1st, 2nd, 3rd (arcade trophy colors).
const STEPS = [
  { place: 1, height: "h-24", color: "bg-amber", avatar: 72 },
  { place: 2, height: "h-16", color: "bg-beige", avatar: 60 },
  { place: 3, height: "h-12", color: "bg-beige-dark", avatar: 56 },
];

/** Top three on pixel pedestals, ordered 2 · 1 · 3 like a real podium. */
export function Podium({ rows, unit, highlight }: { rows: Row[]; unit: string; highlight?: string }) {
  const top = rows.slice(0, 3);
  return (
    <div className="grid grid-cols-3 items-end gap-2 sm:gap-4" role="list" aria-label="Top three">
      {[1, 0, 2].map((i) => {
        const r = top[i];
        const step = STEPS[i];
        // Empty spot: an unclaimed pedestal.
        if (!r) {
          return (
            <div key={`empty-${i}`} role="listitem" className="flex flex-col items-center text-center opacity-50">
              <span className="font-pixel text-[10px] text-ink/75">???</span>
              <span className="font-term text-base text-ink/75">up for grabs</span>
              <div className={`mt-2 grid w-full place-items-center border-[3px] border-dashed border-ink ${step.height}`}>
                <span className="font-pixel text-lg text-ink/75">{step.place}</span>
              </div>
            </div>
          );
        }
        return (
          <div key={r.id} role="listitem" className="flex min-w-0 flex-col items-center text-center">
            {step.place === 1 && <span className="font-pixel text-[10px] text-amber [text-shadow:2px_2px_0_var(--color-ink)]">★ 1UP ★</span>}
            <div className={`mt-1 ${r.id === highlight ? "outline-3 outline-offset-2 outline-acm" : ""}`}>
              <Avatar seed={r.handle} size={step.avatar} label={r.handle} equipped={r.equipped} />
            </div>
            <Link
              href={`/u/${r.handle}`}
              className={`mt-2 max-w-full truncate font-semibold hover:underline ${effectClass(r.equipped)}`}
              style={{ color: rankColor(r.rating) }}
            >
              {r.handle}
            </Link>
            {r.sleepDays != null && <SleepChip days={r.sleepDays} />}
            <span className="font-pixel text-[11px] text-title">
              {formatValue(r.value, unit)}
              <span className="ml-1 font-term text-base text-ink/75">{unitLabel(unit)}</span>
            </span>
            <div className={`mt-2 grid w-full place-items-center border-[3px] border-ink ${step.height} ${step.color} shadow-[4px_4px_0_0_var(--color-shadow)]`}>
              <span className="font-pixel text-lg text-ink">{step.place}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
