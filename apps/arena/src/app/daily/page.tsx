import type { Metadata } from "next";
import Link from "next/link";
import { DailyCalendar } from "@/components/DailyCalendar";
import { DailyGud } from "@/components/DailyGud";
import { monthLabel, MonthNav } from "@/components/MonthNav";
import { RouteDialog } from "@/components/RouteDialog";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { dailyMonth, dailyView, ensureDaily } from "@/lib/daily";
import { dailyNumber, dailyWindow, DAILY_EPOCH } from "@/lib/scoring";

export const metadata: Metadata = { title: "Daily Gud · PXL Arena" };

/**
 * Every Daily Gud round as a month calendar (each day shows its four first
 * bloods). ?month=YYYY-MM picks the month; ?day=YYYY-MM-DD opens that day's
 * full results in a dialog (the home page and shared links point here).
 */
export default async function DailyPage({ searchParams }: PageProps<"/daily">) {
  const { day, month } = await searchParams;
  const user = await currentUser();
  const today = dailyWindow().day;
  await ensureDaily(); // today's problems are picked on first use

  const chosen = typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && day >= DAILY_EPOCH ? day : null;
  const firstMonth = DAILY_EPOCH.slice(0, 7);
  const thisMonth = today.slice(0, 7);
  const shown =
    chosen?.slice(0, 7) ??
    (typeof month === "string" && /^\d{4}-\d{2}$/.test(month) && month >= firstMonth && month <= thisMonth ? month : thisMonth);
  const monthHref = (m: string) => (m === thisMonth ? "/daily" : `/daily?month=${m}`);

  const [rounds, view] = await Promise.all([dailyMonth(shown), chosen ? dailyView(user?.id, chosen) : null]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">DAILY GUD</h1>
        <div className="flex flex-wrap gap-3">
          <Link href="/wrapup" className="btn btn-ghost">
            WEEKLY WRAP-UP ▶
          </Link>
          <Link href={`/daily?day=${today}`} scroll={false} className="btn">
            ▶ TODAY · #{dailyNumber(today)}
          </Link>
        </div>
      </div>

      <Window title={`DAILY_GUD.CAL · ${monthLabel(shown)}`} bodyClassName="space-y-4 p-3 sm:p-4">
        <MonthNav month={shown} first={firstMonth} last={thisMonth} path="/daily" />
        <DailyCalendar month={shown} rounds={rounds} today={today} />
        <p className="font-term text-lg text-ink/75">&gt; each day shows who took FIRST BLOOD on the 800 · 1200 · 1600 · 2000 problems. open a day for the full results.</p>
      </Window>

      <p className="text-xs text-ink/75">
        Problems are picked from ones no PSUT member had solved, so nobody starts ahead. Solves count only within the 24
        hours after the midnight release (Amman time); they&apos;re picked up automatically by the sync, or instantly with the ✔ button.
      </p>

      {view && (
        <RouteDialog key={view.day} closeHref={monthHref(shown)} label={`Daily Gud #${view.number} results`}>
          <Window title={`DAILY_GUD #${view.number} · ${view.day}`} className="max-h-[85vh] overflow-y-auto">
            <DailyGud view={view} signedIn={Boolean(user?.cfHandle)} serverNow={view.serverNow} full />
          </Window>
        </RouteDialog>
      )}
    </div>
  );
}
