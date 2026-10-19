import type { Metadata } from "next";
import Link from "next/link";
import { DailyCalendar } from "@/components/DailyCalendar";
import { DailyGud } from "@/components/DailyGud";
import { RouteDialog } from "@/components/RouteDialog";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { dailyMonth, dailyView, ensureDaily } from "@/lib/daily";
import { dailyNumber, dailyWindow, DAILY_EPOCH } from "@/lib/scoring";

export const metadata: Metadata = { title: "Daily Gud · PXL Arena" };

/** "2026-10" → "2026-09" or "2026-11". */
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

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
  const monthName = new Date(`${shown}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const prev = shiftMonth(shown, -1);
  const next = shiftMonth(shown, 1);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">DAILY GUD</h1>
        <Link href={`/daily?day=${today}`} scroll={false} className="btn">
          ▶ TODAY · #{dailyNumber(today)}
        </Link>
      </div>

      <Window title="DAILY_GUD.CAL" bodyClassName="space-y-4 p-3 sm:p-4">
        <nav aria-label="Month" className="flex items-center justify-between gap-2 font-pixel text-[9px]">
          {prev >= firstMonth ? (
            <Link href={monthHref(prev)} scroll={false} className="border-2 border-ink bg-paper px-2 py-1 hover:bg-beige">
              ◀ PREV
            </Link>
          ) : (
            <span />
          )}
          <span className="text-navy">{monthName.toUpperCase()}</span>
          {next <= thisMonth ? (
            <Link href={monthHref(next)} scroll={false} className="border-2 border-ink bg-paper px-2 py-1 hover:bg-beige">
              NEXT ▶
            </Link>
          ) : (
            <span />
          )}
        </nav>
        <DailyCalendar month={shown} rounds={rounds} today={today} />
        <p className="font-term text-lg text-ink/75">&gt; each day shows who took FIRST BLOOD on the 800 · 1200 · 1600 · 2000 problems. open a day for the full results.</p>
      </Window>

      <p className="text-xs text-ink/75">
        Problems are picked from ones no PSUT member had solved, so nobody starts ahead. Solves count only within the 24
        hours after the 08:00 release; they&apos;re picked up automatically by the sync, or instantly with the ✔ button.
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
