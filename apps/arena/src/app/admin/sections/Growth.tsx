import Link from "next/link";
import { GrowthAnalyticsCharts } from "@/components/GrowthAnalyticsCharts";
import { platformAnalytics } from "@/lib/analytics";
import { ANALYTICS_RANGES, type AnalyticsRange } from "@/lib/analytics-math";

const LABELS: Record<AnalyticsRange, string> = {
  "7d": "7 DAYS",
  "30d": "30 DAYS",
  "90d": "90 DAYS",
  "6m": "6 MONTHS",
  all: "ALL TIME",
};

/** Growth & platform analytics tab under Overview: 5-step duration switcher + 4 interactive analytics pillars. */
export async function Growth({ range }: { range: AnalyticsRange }) {
  const data = await platformAnalytics(range);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-line bg-panel px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <p className="font-term text-lg text-ink/85">
          &gt; duration: <strong className="text-title">{LABELS[range]}</strong> ({data.granularity}) · real members only
        </p>
        <nav aria-label="Analytics duration" className="flex flex-wrap gap-1.5">
          {ANALYTICS_RANGES.map((r) => (
            <Link
              key={r}
              href={`/admin?section=overview&tab=growth&range=${r}`}
              aria-current={range === r ? "page" : undefined}
              className={range === r ? "btn !py-1.5 !text-[9px]" : "chip"}
            >
              {LABELS[r]}
            </Link>
          ))}
        </nav>
      </div>

      <GrowthAnalyticsCharts data={data} />
    </div>
  );
}
