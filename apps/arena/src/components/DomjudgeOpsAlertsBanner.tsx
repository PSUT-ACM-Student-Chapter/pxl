"use client";

import Link from "next/link";
import type { DomjudgeOpsAlert } from "@/lib/icpc-ops-alerts";

export function DomjudgeOpsAlertsBanner({
  alerts,
  adminHref,
}: {
  alerts: readonly DomjudgeOpsAlert[];
  adminHref?: string;
}) {
  if (alerts.length === 0) return null;

  const hasCritical = alerts.some((a) => a.severity === "critical");

  return (
    <div
      role="alert"
      className={`border-2 px-4 py-3 space-y-2 shadow-hard ${
        hasCritical
          ? "border-signal bg-signal/15 text-ink"
          : "border-amber bg-amber/15 text-ink"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`font-mono text-xs font-black uppercase ${hasCritical ? "text-signal" : "text-title"}`}>
          {hasCritical
            ? `🚨 DOMJUDGE CRITICAL ALERT (${alerts.length})`
            : `⚠ DOMJUDGE WARNING (${alerts.length})`}
        </p>
        {adminHref && (
          <Link
            href={adminHref}
            className="border border-line bg-surface px-2.5 py-0.5 font-mono text-[11px] font-bold hover:border-line"
          >
            OPEN ADMIN STUDIO →
          </Link>
        )}
      </div>
      <div className="space-y-1.5">
        {alerts.map((a) => (
          <div
            key={`${a.code}:${a.severity}`}
            className={`border px-3 py-1.5 ${
              a.severity === "critical"
                ? "border-signal/60 bg-surface"
                : "border-amber/60 bg-surface"
            }`}
          >
            <p className="font-mono text-xs font-bold text-ink">
              {a.severity === "critical" ? "🔴" : "🟡"} {a.title}
            </p>
            <p className="font-term text-sm text-ink/80">{a.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
