import Link from "next/link";
import type { DailyMonth, DailyRoundTier } from "@/lib/daily";
import { dailyNumber, DAILY_EPOCH, DAILY_TIERS, rankColor } from "@/lib/scoring";
import { hms } from "./format";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/**
 * One month of Daily Gud rounds as a calendar (weeks start on Sunday, like the
 * weekly boards). Each day shows the first blood of its four problems and
 * links to the full results. On phones the days simply stack.
 */
export function DailyCalendar({ month, rounds, today }: { month: string; rounds: DailyMonth; today: string }) {
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const leadingBlanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);

  return (
    <div>
      <div aria-hidden className="hidden grid-cols-7 gap-1.5 pb-1.5 lg:grid">
        {WEEKDAYS.map((d) => (
          <span key={d} className="text-center font-pixel text-[8px] text-ink/70">
            {d}
          </span>
        ))}
      </div>
      <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-7">
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <li key={`blank-${i}`} aria-hidden className="hidden lg:block" />
        ))}
        {days.map((day) =>
          day < DAILY_EPOCH || day > today ? (
            // Before Daily Gud existed, or still to come.
            <li key={day} aria-hidden className="hidden min-h-28 border-2 border-dashed border-ink/20 p-1.5 font-term text-base text-ink/40 lg:block">
              {Number(day.slice(8))}
            </li>
          ) : (
            <li key={day}>
              <DayCell day={day} tiers={rounds.get(day) ?? []} live={day === today} />
            </li>
          ),
        )}
      </ol>
    </div>
  );
}

function DayCell({ day, tiers, live }: { day: string; tiers: DailyRoundTier[]; live: boolean }) {
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const summary = tiers.map((t) => `${t.tier}: ${t.first ? `${t.first.handle} in ${hms(t.first.seconds)}` : "no solver"}`).join(", ");

  return (
    <Link
      href={`/daily?day=${day}`}
      scroll={false}
      aria-label={`Daily Gud #${dailyNumber(day)}, ${date}${summary ? `. First bloods: ${summary}` : ""}. Open full results.`}
      className={`flex h-full min-h-28 flex-col gap-1 border-2 border-ink p-1.5 hover:-translate-y-0.5 hover:shadow-[3px_3px_0_0_var(--color-shadow)] focus-visible:-translate-y-0.5 ${live ? "bg-sky" : "bg-surface hover:bg-panel"}`}
    >
      <span className="flex items-baseline justify-between gap-1">
        <span className="font-term text-lg leading-none">
          <span className="hidden lg:inline">{Number(day.slice(8))}</span>
          <span className="lg:hidden">{date}</span>
        </span>
        {live ? (
          <span className="bg-signal px-1 font-pixel text-[7px] leading-relaxed text-white">LIVE</span>
        ) : (
          <span className="font-pixel text-[7px] text-ink/70">#{dailyNumber(day)}</span>
        )}
      </span>
      {tiers.length === 0 ? (
        <span className="font-term text-base text-ink/70">no round</span>
      ) : (
        <span className="grid gap-px">
          {DAILY_TIERS.map((tier) => {
            const t = tiers.find((x) => x.tier === tier);
            return (
              <span
                key={tier}
                title={t ? `${tier} · ${t.problemName}${t.first ? ` · first blood ${t.first.handle} in ${hms(t.first.seconds)}` : ""} · ${t.solvers} solved` : undefined}
                className="flex min-w-0 items-baseline gap-1 font-term text-base leading-tight"
              >
                <span className="w-8 shrink-0 font-pixel text-[7px] text-ink/70">{tier}</span>
                {t?.first ? (
                  <span className="truncate font-semibold" style={{ color: rankColor(t.first.rating) }}>
                    {t.first.handle}
                  </span>
                ) : (
                  <span className="text-ink/40">—</span>
                )}
              </span>
            );
          })}
        </span>
      )}
    </Link>
  );
}
