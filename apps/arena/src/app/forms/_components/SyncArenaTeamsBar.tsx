"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { syncFormArenaTeamsAction } from "../actions";

export function SyncArenaTeamsBar({
  formId,
  formTitle,
  syncedTeamsCount,
  autoCreateEnabled,
  teamsWritable,
}: {
  formId: string;
  formTitle: string;
  syncedTeamsCount: number;
  autoCreateEnabled: boolean;
  teamsWritable: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  function handleSync() {
    setFeedback(null);
    startTransition(async () => {
      const res = await syncFormArenaTeamsAction(formId);
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      const parts: string[] = [];
      if (res.created > 0) {
        parts.push(
          `Created ${res.created} Arena team${res.created === 1 ? "" : "s"}${
            res.externalMembersCount > 0
              ? ` (${res.externalMembersCount} non-Arena teammate${res.externalMembersCount === 1 ? "" : "s"} added as external)`
              : ""
          }`,
        );
      } else {
        parts.push("No new Arena teams to create");
      }
      const skipped: string[] = [];
      if (res.skippedExisting > 0) skipped.push(`${res.skippedExisting} already synced`);
      if (res.skippedSolo > 0) skipped.push(`${res.skippedSolo} solo`);
      if (skipped.length > 0) parts.push(`skipped ${skipped.join(", ")}`);

      setFeedback({ kind: "ok", text: `${parts.join(" · ")}.` });
      router.refresh();
    });
  }

  return (
    <div className="mt-4 border-t-2 border-line/20 pt-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-[8px] uppercase text-title">ARENA TEAMS (/TEAMS)</span>
            <span className="border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
              {syncedTeamsCount} synced
            </span>
            {autoCreateEnabled && (
              <span className="border border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[7px] uppercase text-console">
                AUTO ON CLOSE
              </span>
            )}
          </div>
          <p className="text-xs text-ink/75">
            Create <code className="font-mono">/teams</code> rosters from multi-member responses (2+ members) and locked
            teams. Non-Arena teammates are preserved as external entries and auto-link when they sign in.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {syncedTeamsCount > 0 && (
            <Link
              href={`/teams?q=${encodeURIComponent(formTitle.trim().slice(0, 48))}`}
              className="chip text-xs"
            >
              VIEW IN /TEAMS ↗
            </Link>
          )}
          <button
            type="button"
            disabled={pending || !teamsWritable}
            onClick={handleSync}
            className="btn !px-3.5 !py-1.5 !text-[9px] disabled:opacity-50"
          >
            {pending
              ? "SYNCING…"
              : syncedTeamsCount > 0
                ? "SYNC MISSING TEAMS"
                : "CREATE ARENA TEAMS"}
          </button>
        </div>
      </div>

      {feedback && (
        <p
          role="status"
          className={`mt-2.5 border-2 px-3 py-1.5 text-xs ${
            feedback.kind === "ok"
              ? "border-acm bg-surface text-title"
              : "border-rose bg-surface text-rose"
          }`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
