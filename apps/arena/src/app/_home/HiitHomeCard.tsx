import { Badge, ButtonLink } from "@/components/ui";
import { HiitCountdown } from "@/components/HiitCountdown";

export type HiitSpotlightData = {
  slug: string;
  name: string;
  subtitle: string;
  startsOn: string;
  dayNumber: number;
  totalDays: number;
  title: string | null;
  deadlineAtIso: string | null;
  solversToday: number;
  myStreak: number;
  solvedToday: boolean;
};

/**
 * Unified Home HIIT spotlight content shared by verified Home (`TodayRetro`) and public Home (`page.tsx`).
 * Before solving: shows Day #, title, live 24h on-time countdown, today's solver count, streak pill, and primary CTA.
 * Once solved: collapses to a calm, low-noise green done bar.
 */
export function HiitHomeCard({ hiit, nowMs }: { hiit: HiitSpotlightData; nowMs: number }) {
  // Link to this exact edition: several can be live at once (#823).
  const href = `/hiit?edition=${encodeURIComponent(hiit.slug)}`;
  if (hiit.dayNumber <= 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-semibold text-title">
            Starts {hiit.startsOn} — {hiit.subtitle}
          </p>
          <p className="text-xs text-ink/75">Daily curated problems, progressive hints, and next-day editorials.</p>
        </div>
        <ButtonLink href={href} variant="primary" size="sm">
          Preview HIIT <span aria-hidden>→</span>
        </ButtonLink>
      </div>
    );
  }

  if (hiit.solvedToday) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <Badge tone="success">✓ Day #{hiit.dayNumber} done</Badge>
          <span className="max-w-full truncate text-sm font-semibold text-title">{hiit.title ?? "Today's problem"}</span>
          {hiit.myStreak > 0 && <Badge tone="warning">🔥 {hiit.myStreak}d streak</Badge>}
          <span className="text-xs text-ink/70">
            · {hiit.solversToday} solver{hiit.solversToday === 1 ? "" : "s"} today
          </span>
        </div>
        <ButtonLink href={href} variant="ghost" size="sm">
          View HIIT <span aria-hidden>→</span>
        </ButtonLink>
      </div>
    );
  }

  const deadlineMs = hiit.deadlineAtIso ? new Date(hiit.deadlineAtIso).getTime() : NaN;
  const hasLiveDeadline = Number.isFinite(deadlineMs) && deadlineMs > nowMs;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 max-w-full space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent">
            Day #{hiit.dayNumber}/{hiit.totalDays}
          </Badge>
          {hiit.deadlineAtIso && hasLiveDeadline && (
            <Badge tone="warning">
              ⏱ <HiitCountdown deadlineAtIso={hiit.deadlineAtIso} initialNowMs={nowMs} />
            </Badge>
          )}
          {hiit.myStreak > 0 && <Badge tone="warning">🔥 {hiit.myStreak}d streak</Badge>}
        </div>
        <p className="max-w-full truncate text-sm font-semibold text-title">{hiit.title ?? "Today's problem"}</p>
        <p className="text-xs text-ink/75">
          {hiit.solversToday > 0
            ? `${hiit.solversToday} member${hiit.solversToday === 1 ? "" : "s"} solved today — keep your habit going!`
            : "Be the first to crack today's question!"}
        </p>
      </div>
      <ButtonLink href={href} variant="primary" size="sm">
        Solve today&apos;s HIIT <span aria-hidden>▶</span>
      </ButtonLink>
    </div>
  );
}
