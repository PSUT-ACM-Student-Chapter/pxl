"use client";

import type { JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";

/**
 * Shared approval-queue row for pending ICPC judge onboarding requests
 * (used across Admin Studio, AdminLiveBar, and Judge Console).
 */
export function PendingJudgeRequestRow({
  req,
  canGrantDomjudge,
  includeDomjudge,
  onToggleDomjudge,
  pending,
  onApprove,
  onDeny,
  compact = false,
}: {
  req: JudgeRequestItem;
  canGrantDomjudge: boolean;
  includeDomjudge: boolean;
  onToggleDomjudge: (next: boolean) => void;
  pending: boolean;
  onApprove: () => void;
  onDeny: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={
        compact
          ? "flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-panel px-3 py-2"
          : "flex flex-wrap items-center justify-between gap-3 border-2 border-line/50 bg-panel px-3.5 py-2.5"
      }
    >
      <div className={compact ? "flex flex-wrap items-center gap-2 min-w-0" : "min-w-0 space-y-1"}>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={
              compact
                ? "border border-line bg-console px-1.5 py-0.5 font-mono text-xs font-bold tracking-widest text-paper"
                : "border-2 border-line bg-console px-2 py-0.5 font-mono text-xs font-bold tracking-widest text-paper"
            }
          >
            {req.pairingCode}
          </span>
          <span
            className={
              compact
                ? "font-term text-sm font-bold text-title truncate"
                : "font-term text-base font-bold text-title truncate"
            }
          >
            {req.displayName}
          </span>
          {req.mode === "lab_pass" ? (
            <span className="border border-sky-500/60 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-sky-900 dark:text-sky-200">
              🖥️ Lab PC Pass
            </span>
          ) : req.isExternalGuest ? (
            <span className="border border-amber-500/70 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-900 dark:text-amber-200">
              🌐 External Guest
            </span>
          ) : (
            <span className="border border-emerald-600/60 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-900 dark:text-emerald-200">
              🔐 Google
            </span>
          )}
          {req.mode === "google" && req.grantDomjudge && !canGrantDomjudge && (
            <span className="border border-amber-500/60 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200">
              Arena only (Admin needed for DOMjudge)
            </span>
          )}
        </div>
        {compact ? (
          req.email && <span className="font-mono text-[11px] text-ink/70 truncate">{req.email}</span>
        ) : (
          <p className="font-mono text-[11px] text-ink/70 truncate">
            {req.email ? req.email : "No Google account · Contest-scoped Judge Console only"}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {req.mode === "google" && canGrantDomjudge && (
          <label className="inline-flex min-h-9 items-center gap-1.5 border border-line/40 bg-surface px-2.5 py-1 font-mono text-[11px] text-ink cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeDomjudge}
              onChange={(e) => onToggleDomjudge(e.target.checked)}
              className="accent-acm"
            />
            <span>+ DOMjudge</span>
          </label>
        )}
        <button
          type="button"
          disabled={pending}
          aria-label={`Approve ${req.displayName}`}
          onClick={onApprove}
          className={`min-h-9 bg-emerald-700 px-3 py-1.5 font-mono font-bold uppercase text-white hover:opacity-90 disabled:opacity-50 ${
            compact ? "border border-line text-[11px]" : "border-2 border-line text-xs"
          }`}
        >
          ✓ Approve
        </button>
        <button
          type="button"
          disabled={pending}
          aria-label={`Deny ${req.displayName}`}
          onClick={onDeny}
          className={`min-h-9 bg-surface px-2.5 py-1.5 font-mono font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50 ${
            compact ? "border border-signal/70 text-[11px]" : "border-2 border-signal/70 text-xs"
          }`}
        >
          ✕ Deny
        </button>
      </div>
    </div>
  );
}
