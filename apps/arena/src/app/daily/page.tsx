import type { Metadata } from "next";
import { DailyCalendar } from "@/components/DailyCalendar";
import { DailyGud } from "@/components/DailyGud";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { monthLabel, MonthNav } from "@/components/MonthNav";
import { RouteDialog } from "@/components/RouteDialog";
import { Window } from "@/components/Window";
import { PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { dailyMonth, dailyView, ensureDaily } from "@/lib/daily";
import { checkFeature } from "@/lib/policy";
import { dailyWindow, DAILY_EPOCH } from "@/lib/scoring";
import { currentZenPractice } from "@/lib/theme";

export const metadata: Metadata = { title: "Daily Gud · PXL Arena" };

/**
 * The Daily Gud: today's four problems to play at the top, then every round as
 * a month calendar (each day shows its four first bloods). ?month=YYYY-MM picks
 * the month; ?day=YYYY-MM-DD opens that day's full results in a dialog.
 */
export default async function DailyPage({ searchParams }: PageProps<"/daily">) {
  const gate = await checkFeature("daily");
  if (!gate.visible) return <FeatureUnavailable title="Daily Gud" decision={gate} />;
  const [{ day, month }, user, zenPractice] = await Promise.all([searchParams, currentUser(), currentZenPractice()]);
  const today = dailyWindow().day;
  await ensureDaily(); // today's problems are picked on first use

  const chosen = typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && day >= DAILY_EPOCH ? day : null;
  const firstMonth = DAILY_EPOCH.slice(0, 7);
  const thisMonth = today.slice(0, 7);
  const shown =
    chosen?.slice(0, 7) ??
    (typeof month === "string" && /^\d{4}-\d{2}$/.test(month) && month >= firstMonth && month <= thisMonth ? month : thisMonth);
  const monthHref = (m: string) => (m === thisMonth ? "/daily" : `/daily?month=${m}`);

  const [rounds, view, now] = await Promise.all([dailyMonth(shown), chosen ? dailyView(user?.id, chosen) : null, dailyView(user?.id)]);

  return (
    <div className="space-y-6">
      <div data-focus-hide="true">
        <PageHeader
          title="Daily Gud"
          subtitle="Four unseen problems for all of PSUT, refreshed at midnight Amman time."
        />
      </div>

      <DailyGud
        view={now}
        signedIn={Boolean(user?.cfHandle)}
        serverNow={now.serverNow}
        focusEnabled
        defaultFocused={zenPractice && !view}
      />

      <div data-focus-hide="true" className="space-y-6">
        <Window title={`Calendar · ${monthLabel(shown)}`} bodyClassName="space-y-4 p-3 sm:p-4" tour="daily-cal">
          <MonthNav month={shown} first={firstMonth} last={thisMonth} path="/daily" />
          <DailyCalendar month={shown} rounds={rounds} today={today} />
          <p className="font-term text-lg text-ink/75">&gt; each day shows who took FIRST BLOOD on the 800 · 1200 · 1600 · 2000 problems. open a day for the full results.</p>
        </Window>

        <p className="text-xs text-ink/75">
          Problems are picked from ones no PSUT member had solved, so nobody starts ahead. Solves count only within the 24
          hours after the midnight release (Amman time); they&apos;re picked up automatically by the sync, or instantly with the ✔ button.
        </p>
      </div>

      {view && (
        <RouteDialog key={view.day} closeHref={monthHref(shown)} label={`Daily Gud #${view.number} results`}>
          <Window title={`Daily Gud #${view.number} · ${view.day}`} className="max-h-[85vh] overflow-y-auto">
            <DailyGud view={view} signedIn={Boolean(user?.cfHandle)} serverNow={view.serverNow} full />
          </Window>
        </RouteDialog>
      )}
    </div>
  );
}
