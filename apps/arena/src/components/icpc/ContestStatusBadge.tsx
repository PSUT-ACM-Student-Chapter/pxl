import { Badge, type BadgeTone } from "@pxl/ui";

export type IcpcContestStatus = "upcoming" | "running" | "paused" | "ended" | string;

const STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  scheduled: "info",
  upcoming: "info",
  running: "live",
  paused: "warning",
  ended: "warning",
  archived: "neutral",
};

export function ContestStatusBadge({
  status,
  isFrozen = false,
  upsolvingActive = false,
  size = "sm",
  className = "",
}: {
  status: IcpcContestStatus;
  isFrozen?: boolean;
  upsolvingActive?: boolean;
  size?: "sm" | "md";
  className?: string;
}) {
  const normalized = status.toLowerCase();
  const tone = STATUS_TONE[normalized] ?? "neutral";
  const label = normalized === "running" ? "● LIVE" : normalized.toUpperCase();

  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`.trim()}>
      <Badge tone={tone} size={size} className="uppercase">
        {label}
      </Badge>
      {isFrozen && (
        <Badge tone="info" size={size}>
          ❄ Frozen
        </Badge>
      )}
      {upsolvingActive && (
        <Badge tone="success" size={size}>
          🎓 Upsolving
        </Badge>
      )}
    </span>
  );
}
