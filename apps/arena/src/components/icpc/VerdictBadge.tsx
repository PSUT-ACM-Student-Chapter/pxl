import { Badge, type BadgeTone } from "@pxl/ui";

const VERDICT_TONE_MAP: Record<string, BadgeTone> = {
  AC: "success",
  ACCEPTED: "success",
  OK: "success",
  WA: "danger",
  WRONG_ANSWER: "danger",
  RE: "danger",
  RTE: "danger",
  RUNTIME_ERROR: "danger",
  TLE: "warning",
  TIME_LIMIT: "warning",
  TIME_LIMIT_EXCEEDED: "warning",
  MLE: "warning",
  MEMORY_LIMIT: "warning",
  MEMORY_LIMIT_EXCEEDED: "warning",
  OLE: "warning",
  OUTPUT_LIMIT: "warning",
  CE: "accent",
  COMPILE_ERROR: "accent",
  COMPILATION_ERROR: "accent",
  PENDING: "info",
  QUEUED: "info",
  JUDGING: "info",
  RUNNING: "info",
  JUDGE_ERROR: "danger",
  JE: "danger",
  SE: "danger",
  SYSTEM_ERROR: "danger",
  IGNORED: "neutral",
};

export function verdictBadgeTone(verdict: string | null | undefined): BadgeTone {
  const key = (verdict ?? "PENDING").trim().toUpperCase().replace(/[\s-]+/g, "_");
  return VERDICT_TONE_MAP[key] ?? "neutral";
}

export function VerdictBadge({
  verdict,
  label,
  size = "sm",
  className = "",
}: {
  verdict: string | null | undefined;
  label?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const display = label ?? (verdict && verdict.trim() ? verdict.trim().toUpperCase() : "PENDING");
  return (
    <Badge tone={verdictBadgeTone(verdict)} size={size} className={className}>
      {display}
    </Badge>
  );
}
