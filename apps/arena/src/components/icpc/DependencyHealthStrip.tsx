"use client";

import { useState } from "react";
import { Badge, type BadgeTone } from "@pxl/ui";
import type {
  ContestReadinessSnapshot,
  ReadinessSeverity,
} from "@/lib/icpc-readiness-rules";
import type { CampusLanProbeResult } from "@/lib/icpc-lan-probe";

const SEVERITY_TONE: Record<ReadinessSeverity, BadgeTone> = {
  ok: "success",
  warn: "warning",
  blocked: "danger",
  fail: "danger",
};

const SEVERITY_ICON: Record<ReadinessSeverity, string> = {
  ok: "✓",
  warn: "⚠",
  blocked: "⛔",
  fail: "✕",
};

/**
 * Calm, compact Dependency Health Strip (`DB · VPS · Workers · LAN · IDE · Canary`) for #832.
 * Quiet when all pillars are green; auto-expands only WARN / FAIL / BLOCKED details
 * and surfaces the browser-side Campus LAN probe result when configured.
 */
export function DependencyHealthStrip({
  readiness,
  lanProbe,
  compact = false,
}: {
  readiness: ContestReadinessSnapshot | null;
  lanProbe?: CampusLanProbeResult | null;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState<boolean | null>(null);

  if (!readiness && (!lanProbe || lanProbe.status === "not_configured")) {
    return null;
  }

  const attentionChecks = readiness
    ? readiness.checks.filter((c) => c.status !== "ok")
    : [];
  const hasAttention =
    attentionChecks.length > 0 || lanProbe?.status === "blocked";
  const showDetails = expanded ?? (!compact && hasAttention);

  return (
    <div className="space-y-2 border-2 border-line/40 bg-panel px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {readiness?.pillars.map((pillar) => {
            const effectiveStatus: ReadinessSeverity =
              pillar.id === "lan" && lanProbe?.status === "blocked" && pillar.status === "ok"
                ? "blocked"
                : pillar.status;
            const titleText =
              pillar.id === "lan" && lanProbe && lanProbe.status !== "not_configured"
                ? `${pillar.label}: ${lanProbe.label}`
                : `${pillar.label}: ${pillar.summary}`;
            return (
              <span key={pillar.id} title={titleText}>
                <Badge tone={SEVERITY_TONE[effectiveStatus]} size="sm">
                  {SEVERITY_ICON[effectiveStatus]} {pillar.label}
                </Badge>
              </span>
            );
          })}
          {lanProbe && lanProbe.status !== "not_configured" && (
            <Badge
              tone={
                lanProbe.status === "reachable"
                  ? "success"
                  : lanProbe.status === "blocked"
                    ? "danger"
                    : "info"
              }
              size="sm"
            >
              {lanProbe.label}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          {lanProbe && lanProbe.status !== "not_configured" && (
            <button
              type="button"
              onClick={lanProbe.reprobe}
              className="font-mono text-[11px] font-semibold text-title underline hover:opacity-80"
            >
              Re-probe LAN
            </button>
          )}
          {readiness && (
            <button
              type="button"
              aria-expanded={showDetails}
              onClick={() => setExpanded(!showDetails)}
              className="font-mono text-[11px] font-semibold text-ink/75 underline hover:text-title"
            >
              {showDetails ? "Hide details" : hasAttention ? `Details (${attentionChecks.length})` : "All OK"}
            </button>
          )}
        </div>
      </div>

      {showDetails && (
        <div className="space-y-1.5 border-t border-line/20 pt-2 font-mono text-xs">
          {readiness && (
            <p className="text-[11px] text-ink/75">
              <strong>{readiness.dbEngineLabel}</strong>
            </p>
          )}
          {lanProbe?.status === "blocked" && (
            <div className="border border-signal/50 bg-signal/10 px-2.5 py-1.5 text-ink">
              <span className="font-bold text-signal">⛔ Campus LAN Blocked:</span>{" "}
              {lanProbe.label} ({lanProbe.lanUrl}) — browser could not reach the local LAN node within 500ms (VLAN/Wi-Fi isolation or firewall).
            </div>
          )}
          {attentionChecks.map((check) => (
            <div
              key={check.id}
              className={`border px-2.5 py-1.5 ${
                check.status === "fail" || check.status === "blocked"
                  ? "border-signal/55 bg-signal/10"
                  : "border-amber/60 bg-amber/15"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-title">
                  {SEVERITY_ICON[check.status]} {check.label}
                </span>
                <Badge tone={SEVERITY_TONE[check.status]} size="sm">
                  {check.value}
                </Badge>
              </div>
              <p className="mt-0.5 text-[11px] text-ink/85">{check.detail}</p>
              {check.remediation && (
                <p className="mt-0.5 text-[11px] font-semibold text-title">Fix: {check.remediation}</p>
              )}
            </div>
          ))}
          {attentionChecks.length === 0 && lanProbe?.status !== "blocked" && (
            <p className="text-[11px] text-ink/70">All dependency pillars verified healthy.</p>
          )}
        </div>
      )}
    </div>
  );
}
