import type { Metadata } from "next";
import Link from "next/link";
import { DailyGud } from "@/components/DailyGud";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { dailyView } from "@/lib/daily";
import { dailyNumber, dailyWindow, DAILY_EPOCH } from "@/lib/scoring";

export const metadata: Metadata = { title: "Daily Gud · PXL Arena" };

export default async function DailyPage({ searchParams }: PageProps<"/daily">) {
  const { day } = await searchParams;
  const user = await currentUser();
  const today = dailyWindow().day;
  const chosen = typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && day >= DAILY_EPOCH ? day : today;
  const view = await dailyView(user?.id, chosen);

  // Last 7 rounds to browse.
  const past = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - i);
    return d.toISOString().slice(0, 10);
  }).filter((d) => d >= DAILY_EPOCH);

  return (
    <div className="space-y-6">
      <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">DAILY GUD #{view.number}</h1>
      <nav aria-label="Past rounds" className="flex flex-wrap gap-2">
        {past.map((d) => (
          <Link
            key={d}
            href={d === today ? "/daily" : `/daily?day=${d}`}
            aria-current={d === chosen ? "page" : undefined}
            className={`border-2 border-ink px-2 py-1 font-pixel text-[9px] ${d === chosen ? "bg-navy text-paper" : "bg-paper hover:bg-beige"}`}
          >
            #{dailyNumber(d)}
            {d === today ? " TODAY" : ""}
          </Link>
        ))}
      </nav>
      <Window title={`DAILY_GUD #${view.number} · ${view.day}`}>
        <DailyGud view={view} signedIn={Boolean(user?.cfHandle)} serverNow={view.serverNow} full />
      </Window>
      <p className="text-xs text-ink/75">
        Problems are picked from ones no PSUT member had solved, so nobody starts ahead. Solves count only within the 24
        hours after the 08:00 release; they&apos;re picked up automatically by the sync, or instantly with the ✔ button.
      </p>
    </div>
  );
}
