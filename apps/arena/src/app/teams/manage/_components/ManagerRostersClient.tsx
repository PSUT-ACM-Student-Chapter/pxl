"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  managerBulkArchiveAction,
  managerBulkContestLabelAction,
  managerSetContestLabelAction,
  managerSetTeamArchivedAction,
  type ActionState,
} from "../../actions";
import type { SerializedManagerTeamRow } from "./ManagerAnalysisView";

const ISSUE_LABELS: Record<string, { label: string; cls: string }> = {
  incomplete: { label: "INCOMPLETE", cls: "bg-amber text-console" },
  missing_cf: { label: "NO CF", cls: "bg-signal text-white" },
  has_external: { label: "EXTERNAL", cls: "bg-panel text-ink" },
  no_coach: { label: "NO COACH", cls: "bg-sky text-ink" },
  overdue_coaching: { label: "OVERDUE", cls: "bg-signal text-white" },
  inactive_14d: { label: "INACTIVE 14D", cls: "bg-beige text-console" },
  multi_team: { label: "MULTI-TEAM", cls: "bg-signal text-white" },
};

function InlineContestLabelEditor({
  teamId,
  currentLabel,
  onFeedback,
}: {
  teamId: string;
  currentLabel: string | null;
  onFeedback: (state: ActionState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="chip !px-2 !py-0.5 !text-[10px]"
        title="Edit contest label"
      >
        ✎ Label
      </button>
    );
  }

  return (
    <form
      action={(fd) => {
        startTransition(async () => {
          const res = await managerSetContestLabelAction(undefined, fd);
          if (res?.error) {
            setError(res.error);
          } else {
            setError(null);
            setOpen(false);
            onFeedback(res);
          }
        });
      }}
      className="flex flex-wrap items-center gap-1.5"
    >
      <input type="hidden" name="teamId" value={teamId} />
      <input
        type="text"
        name="contestLabel"
        aria-label="Edit team contest label"
        defaultValue={currentLabel ?? ""}
        list="manager-contest-labels"
        maxLength={48}
        placeholder="e.g. ICPC 2026 (blank clears)"
        className="field !w-44 !py-1 text-xs"
      />
      <button type="submit" disabled={pending} className="btn !px-2.5 !py-1 !text-[9px]">
        {pending ? "..." : "SAVE"}
      </button>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(false);
        }}
        className="chip !px-2 !py-0.5 !text-[10px]"
      >
        Cancel
      </button>
      {error && <span className="text-xs font-semibold text-signal">{error}</span>}
    </form>
  );
}

function RowArchiveControl({
  teamId,
  teamName,
  archived,
  onFeedback,
}: {
  teamId: string;
  teamName: string;
  archived: boolean;
  onFeedback: (state: ActionState) => void;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <form
      action={(fd) => {
        startTransition(async () => {
          const res = await managerSetTeamArchivedAction(undefined, fd);
          onFeedback(res);
        });
      }}
    >
      <input type="hidden" name="teamId" value={teamId} />
      <input type="hidden" name="archived" value={archived ? "false" : "true"} />
      {archived ? (
        <button type="submit" disabled={pending} className="chip !px-2 !py-0.5 !text-[10px]">
          {pending ? "..." : "Restore"}
        </button>
      ) : (
        <ConfirmButton
          title="ARCHIVE TEAM"
          message={`Archive "${teamName}"? It will stop accepting new members and IDE rooms until restored.`}
          confirmLabel="ARCHIVE TEAM"
          danger
          className="chip chip-danger !px-2 !py-0.5 !text-[10px]"
        >
          {pending ? "..." : "Archive"}
        </ConfirmButton>
      )}
    </form>
  );
}

export function ManagerRostersClient({
  teams,
  contestLabels,
  writable,
}: {
  teams: SerializedManagerTeamRow[];
  contestLabels: string[];
  writable: boolean;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkLabel, setBulkLabel] = useState("");
  const [feedback, setFeedback] = useState<ActionState>(undefined);
  const [bulkPending, startBulkTransition] = useTransition();

  const visibleIdSet = new Set(teams.map((t) => t.id));
  const activeSelected = selectedIds.filter((id) => visibleIdSet.has(id));
  const activeSelectedSet = new Set(activeSelected);
  const allSelected = teams.length > 0 && activeSelected.length === teams.length;

  function toggleOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(teams.map((t) => t.id));
    }
  }

  const feedbackText = feedback?.error ?? feedback?.ok;
  const isError = Boolean(feedback?.error);

  return (
    <div className="space-y-4">
      <datalist id="manager-contest-labels">
        {contestLabels.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>

      {/* Bulk actions bar */}
      {writable && teams.length > 0 && (
        <div className="border-2 border-line bg-panel/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-title">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleAll}
                className="h-4 w-4 accent-acm"
              />
              <span>
                {activeSelected.length > 0
                  ? `${activeSelected.length} of ${teams.length} selected`
                  : `Select all (${teams.length})`}
              </span>
            </label>

            {activeSelected.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {/* Bulk contest label */}
                <form
                  action={(fd) => {
                    startBulkTransition(async () => {
                      const res = await managerBulkContestLabelAction(undefined, fd);
                      setFeedback(res);
                      if (res?.ok) setSelectedIds([]);
                    });
                  }}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {activeSelected.map((id) => (
                    <input key={id} type="hidden" name="teamId" value={id} />
                  ))}
                  <input
                    type="text"
                    name="contestLabel"
                    aria-label="Bulk contest label for selected teams"
                    value={bulkLabel}
                    onChange={(e) => setBulkLabel(e.target.value)}
                    list="manager-contest-labels"
                    maxLength={48}
                    placeholder="Contest label (empty clears)"
                    className="field !w-48 !py-1 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={bulkPending}
                    className="btn !px-3 !py-1.5 !text-[9px]"
                  >
                    {bulkPending ? "..." : bulkLabel.trim() ? "SET LABEL" : "CLEAR LABEL"}
                  </button>
                </form>

                {/* Bulk archive (with confirmation) */}
                <form
                  action={(fd) => {
                    startBulkTransition(async () => {
                      const res = await managerBulkArchiveAction(undefined, fd);
                      setFeedback(res);
                      if (res?.ok) setSelectedIds([]);
                    });
                  }}
                >
                  {activeSelected.map((id) => (
                    <input key={id} type="hidden" name="teamId" value={id} />
                  ))}
                  <input type="hidden" name="archived" value="true" />
                  <ConfirmButton
                    title="BULK ARCHIVE TEAMS"
                    message={`Archive ${activeSelected.length} selected team${activeSelected.length === 1 ? "" : "s"}? They will stop accepting new members and IDE rooms until restored.`}
                    confirmLabel={`ARCHIVE ${activeSelected.length}`}
                    danger
                    className="chip chip-danger"
                  >
                    {bulkPending ? "..." : `Archive (${activeSelected.length})`}
                  </ConfirmButton>
                </form>

                {/* Bulk restore */}
                <form
                  action={(fd) => {
                    startBulkTransition(async () => {
                      const res = await managerBulkArchiveAction(undefined, fd);
                      setFeedback(res);
                      if (res?.ok) setSelectedIds([]);
                    });
                  }}
                >
                  {activeSelected.map((id) => (
                    <input key={id} type="hidden" name="teamId" value={id} />
                  ))}
                  <input type="hidden" name="archived" value="false" />
                  <ConfirmButton
                    title="BULK RESTORE TEAMS?"
                    message={`Restore ${activeSelected.length} selected team${activeSelected.length === 1 ? "" : "s"}? They will re-open for invites and IDE rooms.`}
                    confirmLabel={`RESTORE ${activeSelected.length}`}
                    danger={false}
                    disabled={bulkPending}
                    className="chip"
                  >
                    {bulkPending ? "..." : `Restore (${activeSelected.length})`}
                  </ConfirmButton>
                </form>

                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs text-ink/70 hover:underline"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {feedbackText && (
            <p className={`mt-2 text-xs font-semibold ${isError ? "text-signal" : "text-acm-dark"}`}>
              {feedbackText}
            </p>
          )}
        </div>
      )}

      {teams.length === 0 ? (
        <p className="font-term text-lg text-ink/75">No teams match the current filter.</p>
      ) : (
        <div className="space-y-4">
          {teams.map((team) => {
            const isSelected = activeSelectedSet.has(team.id);
            return (
              <div
                key={team.id}
                className={`border-[3px] border-line bg-surface p-4 ${
                  isSelected ? "ring-2 ring-acm" : ""
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/20 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {writable && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleOne(team.id)}
                        aria-label={`Select ${team.name}`}
                        className="h-4 w-4 cursor-pointer accent-acm"
                      />
                    )}
                    <Link href={`/teams/${team.slug}`} className="font-pixel text-xs text-title hover:underline">
                      {team.name}
                    </Link>
                    {team.contestLabel && (
                      <span className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
                        {team.contestLabel}
                      </span>
                    )}
                    <span
                      className={`border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${
                        team.visibility === "private" ? "bg-console text-paper" : "bg-sky text-ink"
                      }`}
                    >
                      {team.visibility.toUpperCase()}
                    </span>
                    {team.archivedAt && (
                      <span className="border-2 border-line bg-beige px-1.5 py-0.5 font-pixel text-[8px] text-console">
                        ARCHIVED
                      </span>
                    )}
                    {team.avgRating !== null && (
                      <span className="border border-line/60 bg-panel px-1.5 py-0.5 font-mono text-[11px] font-semibold text-title">
                        Avg {team.avgRating}
                      </span>
                    )}
                    <span className="border border-line/60 bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink/80">
                      30d: {team.uniqueSolves30d} solves
                    </span>
                    {team.issues.map((iss) => {
                      const badge = ISSUE_LABELS[iss];
                      if (!badge) return null;
                      return (
                        <span
                          key={iss}
                          className={`border border-line px-1.5 py-0.5 font-pixel text-[7px] ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-pixel text-[9px] text-ink/80">
                      {team.members.length}/{team.maxSize} MEMBERS
                    </span>
                    <Link href={`/teams/${team.slug}?tab=analysis`} className="chip !px-2 !py-0.5 !text-[10px]">
                      📈 Analysis
                    </Link>
                    {writable && (
                      <>
                        <InlineContestLabelEditor
                          teamId={team.id}
                          currentLabel={team.contestLabel}
                          onFeedback={setFeedback}
                        />
                        <RowArchiveControl
                          teamId={team.id}
                          teamName={team.name}
                          archived={Boolean(team.archivedAt)}
                          onFeedback={setFeedback}
                        />
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-line/30 font-pixel text-[8px] text-ink/70">
                        <th className="py-1 pr-3">Role</th>
                        <th className="py-1 pr-3">Name</th>
                        <th className="py-1 pr-3">Student ID</th>
                        <th className="py-1 pr-3">Email</th>
                        <th className="py-1 pr-3">CF Handle</th>
                        <th className="py-1 pr-3">Rating</th>
                        <th className="py-1 pr-3">Batch</th>
                        <th className="py-1">Discord</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/15">
                      {team.members.map((m, idx) => (
                        <tr key={`${team.slug}-${m.email || m.name}-${idx}`}>
                          <td className="py-1.5 pr-3 font-pixel text-[8px]">
                            {m.role === "captain" ? "★ CAPTAIN" : "MEMBER"}
                          </td>
                          <td className="py-1.5 pr-3 font-medium">
                            {m.name}
                            {m.isExternal && (
                              <span className="ml-1.5 border border-line/60 bg-panel px-1 py-px font-pixel text-[7px] text-ink/75">
                                EXT
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 pr-3 font-mono font-semibold text-title">
                            {m.studentId ?? "—"}
                          </td>
                          <td className="py-1.5 pr-3 font-mono">{m.email || "—"}</td>
                          <td className="py-1.5 pr-3 font-mono">
                            {m.cfHandle ? (
                              m.isExternal ? (
                                <span>{m.cfHandle}</span>
                              ) : (
                                <Link href={`/u/${encodeURIComponent(m.cfHandle)}`} className="text-acm-dark hover:underline">
                                  {m.cfHandle}
                                </Link>
                              )
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-1.5 pr-3 font-mono">{m.cfRating ?? "—"}</td>
                          <td className="py-1.5 pr-3 font-mono">{m.batch ?? "—"}</td>
                          <td className="py-1.5">
                            {m.discordLinked ? (
                              <span className="border border-line bg-phosphor px-1 py-px font-pixel text-[7px] text-console">
                                OK
                              </span>
                            ) : (
                              <span className="text-ink/50">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
