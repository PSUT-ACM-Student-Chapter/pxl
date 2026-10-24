import type { Metadata } from "next";
import Link from "next/link";
import { monthLabel, MonthNav } from "@/components/MonthNav";
import { Pxl } from "@/components/Pxl";
import { RouteDialog } from "@/components/RouteDialog";
import { Window } from "@/components/Window";
import { ammanMidnight, dayKey, rankColor, weekStart } from "@/lib/scoring";
import { firstWrapupMonth, weeksInMonth, wrapup } from "@/lib/wrapup";
import { type Wrapup, WrapupReport } from "./Report";

export const metadata: Metadata = { title: "Weekly wrap-up · PXL Arena" };

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });

/** "12 Oct – 18 Oct" for the week starting at `start`. */
function weekRange(w: Wrapup) {
  return `${dayFmt.format(w.start)} – ${dayFmt.format(new Date(w.end.getTime() - 1))}`;
}

/**
 * Every weekly wrap-up as a month of weeks (Sunday → Saturday, like the
 * boards). Each row shows the week's headlines; ?week=YYYY-MM-DD (its Sunday)
 * opens that week's full wrap-up in a dialog, and ?month=YYYY-MM picks the month.
 */
export default async function WrapupPage({ searchParams }: PageProps<"/wrapup">) {
  const { week, month } = await searchParams;
  const thisWeek = dayKey(weekStart());
  const lastWeek = dayKey(weekStart(new Date(weekStart().getTime() - 86400_000)));
  const lastMonth = thisWeek.slice(0, 7);
  const firstMonth = [await firstWrapupMonth(), lastMonth].sort()[0];

  // Any date works for ?week=; it is snapped to the Sunday that starts its week.
  const asked = typeof week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(week) ? dayKey(weekStart(new Date(ammanMidnight(week).getTime() + 3600_000))) : null;
  const chosen = asked && asked <= thisWeek && asked.slice(0, 7) >= firstMonth ? asked : null;
  const shown =
    chosen?.slice(0, 7) ??
    (typeof month === "string" && /^\d{4}-\d{2}$/.test(month) && month >= firstMonth && month <= lastMonth ? month : lastMonth);
  const monthHref = shown === lastMonth ? "/wrapup" : `/wrapup?month=${shown}`;

  const keys = weeksInMonth(shown);
  const weeks = await Promise.all(keys.map((k) => wrapup(ammanMidnight(k))));
  const open = chosen ? weeks[keys.indexOf(chosen)] : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">WEEKLY WRAP-UP</h1>
            <p className="font-term text-xl text-acm-dark">&gt; the story of every PSUT week: who climbed, who solved, who won.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/daily" className="btn btn-ghost">
            DAILY CALENDAR ▶
          </Link>
          <Link href={`/wrapup?week=${lastWeek}`} scroll={false} className="btn">
            ▶ LAST WEEK
          </Link>
        </div>
      </div>

      <Window title={`WRAP_UPS.CAL · ${monthLabel(shown)}`} bodyClassName="space-y-4 p-3 sm:p-4">
        <MonthNav month={shown} first={firstMonth} last={lastMonth} path="/wrapup" />
        {weeks.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no weeks started in this month yet.</p>
        ) : (
          <WeekTable keys={keys} weeks={weeks} thisWeek={thisWeek} />
        )}
        <p className="font-term text-lg text-ink/75">&gt; open a week for its full wrap-up: podiums, hardest solve, daily first bloods, duels and Mini Divs.</p>
      </Window>

      {open && (
        <RouteDialog key={chosen!} closeHref={monthHref} label={`Wrap-up for ${weekRange(open)}`}>
          <Window title={`WRAP_UP · ${weekRange(open).toUpperCase()}${chosen === thisWeek ? " · SO FAR" : ""}`} className="max-h-[85vh] overflow-y-auto">
            <p className="mb-4 font-term text-xl text-acm-dark">
              &gt; {open.totals.solves} problems solved by {open.totals.active} PSUT player{open.totals.active === 1 ? "" : "s"}
              {chosen === thisWeek && <span className="text-signal"> · this week isn&apos;t over yet</span>}
            </p>
            <WrapupReport w={open} />
          </Window>
        </RouteDialog>
      )}
    </div>
  );
}

const COLUMNS = "md:grid-cols-[8.5rem_7rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_1.5rem]";

/** One row per week with its headlines; the whole row opens the full wrap-up. */
function WeekTable({ keys, weeks, thisWeek }: { keys: string[]; weeks: Wrapup[]; thisWeek: string }) {
  return (
    <div>
      <div aria-hidden className={`hidden gap-3 px-3 pb-1.5 font-pixel text-[8px] text-ink/70 md:grid ${COLUMNS}`}>
        <span>WEEK</span>
        <span>ACTIVITY</span>
        <span>TOP GITGUDDER</span>
        <span>MOST SOLVES</span>
        <span>HARDEST SOLVE</span>
        <span />
      </div>
      <ol className="space-y-2">
        {weeks.map((w, i) => {
          const live = keys[i] === thisWeek;
          const top = w.gitgudders[0];
          const solver = w.solvers[0];
          const summary = [
            `${w.totals.solves} solves by ${w.totals.active} players`,
            top && `top gitgudder ${top.handle}`,
            solver && `most solves ${solver.handle}`,
            w.hardest && `hardest solve ${w.hardest.problemRating} by ${w.hardest.handle}`,
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <li key={keys[i]}>
              <Link
                href={`/wrapup?week=${keys[i]}`}
                scroll={false}
                aria-label={`Week of ${weekRange(w)}${live ? " (in progress)" : ""}: ${summary}. Open the full wrap-up.`}
                className={`grid grid-cols-2 items-center gap-x-3 gap-y-1.5 border-2 border-ink px-3 py-2.5 hover:-translate-y-0.5 hover:shadow-[3px_3px_0_0_var(--color-shadow)] focus-visible:-translate-y-0.5 ${COLUMNS} ${
                  live ? "bg-sky" : "bg-surface hover:bg-panel"
                }`}
              >
                <span className="col-span-2 flex items-center gap-2 md:col-span-1 md:block">
                  <span className="font-term text-xl leading-none">{weekRange(w)}</span>
                  {live && <span className="bg-signal px-1 font-pixel text-[7px] leading-relaxed text-white md:mt-1 md:inline-block">IN PROGRESS</span>}
                </span>
                <Cell label="activity">
                  <span className="font-pixel text-[10px] text-title">{w.totals.solves}</span> <span className="text-ink/75">solves · {w.totals.active} players</span>
                </Cell>
                <Cell label="top gitgudder">{top ? <Name handle={top.handle} rating={top.rating} extra={`${top.value} GP`} /> : <None />}</Cell>
                <Cell label="most solves">{solver ? <Name handle={solver.handle} rating={solver.rating} extra={`${solver.n}`} /> : <None />}</Cell>
                <Cell label="hardest solve">
                  {w.hardest ? <Name handle={w.hardest.handle} rating={w.hardest.rating} extra={`${w.hardest.problemRating}`} /> : <None />}
                </Cell>
                <span aria-hidden className="col-span-2 text-right font-pixel text-[10px] text-acm-dark md:col-span-1">
                  <span className="md:hidden">OPEN </span>▶
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A table cell; on phones its column name is shown above it instead of in the header row. */
function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="min-w-0 font-term text-lg leading-tight">
      <span className="block text-base text-ink/70 md:hidden">{label}</span>
      {children}
    </span>
  );
}

function Name({ handle, rating, extra }: { handle: string; rating: number | null; extra: string }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="truncate font-semibold" style={{ color: rankColor(rating) }}>
        {handle}
      </span>
      <span className="shrink-0 text-ink/70">{extra}</span>
    </span>
  );
}

function None() {
  return <span className="text-ink/40">—</span>;
}
