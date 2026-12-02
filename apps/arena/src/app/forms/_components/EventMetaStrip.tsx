import { describeDeadline, formatEventSchedule, type FormEventDetails } from "@/lib/form-schema";

type EventMetaStripProps = {
  eventDetails?: FormEventDetails | null;
  closesAt?: Date | string | null;
  now?: Date;
  compact?: boolean;
};

const DEADLINE_STYLE = {
  normal: "border-line/30 bg-panel text-ink",
  soon: "border-amber bg-amber/25 text-ink",
  urgent: "border-signal bg-signal/15 text-signal",
  closed: "border-console bg-console/10 text-ink/70",
} as const;

/**
 * Displays structured dynamic event schedule/location (when enabled) and
 * a prominent deadline + countdown strip for students and visitors.
 */
export function EventMetaStrip({ eventDetails, closesAt, now, compact = false }: EventMetaStripProps) {
  const schedule = formatEventSchedule(eventDetails);
  const deadline = describeDeadline(closesAt, now);
  if (!schedule && !deadline) return null;

  return (
    <div className={`space-y-2 ${compact ? "text-xs" : "text-xs sm:text-sm"}`}>
      {schedule && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-2 border-line/25 bg-panel px-3 py-2 text-ink">
          {schedule.modeLabel && (
            <span className="bg-acm/15 px-2 py-0.5 font-pixel text-[7px] uppercase text-title">
              {schedule.modeLabel}
            </span>
          )}
          {schedule.when && (
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <span aria-hidden>📅</span>
              <span>{schedule.when}</span>
            </span>
          )}
          {schedule.location && (
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <span aria-hidden>📍</span>
              <span>{schedule.location}</span>
            </span>
          )}
          {schedule.url && (
            <a
              href={schedule.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-acm-dark underline hover:text-acm"
            >
              🔗 Event link ↗
            </a>
          )}
        </div>
      )}

      {deadline && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-2 px-3 py-2 ${DEADLINE_STYLE[deadline.urgency]}`}
        >
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <span aria-hidden>{deadline.urgency === "urgent" ? "⏰" : "⏳"}</span>
            <span>{deadline.countdown}</span>
          </span>
          <span className="text-xs opacity-80">Deadline: {deadline.label}</span>
        </div>
      )}
    </div>
  );
}
