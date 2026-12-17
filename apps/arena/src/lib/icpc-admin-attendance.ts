// Pure helpers for Admin Control Room attendance tracking & missing-desk summaries.

export type AttendanceTeamInput = {
  id: string;
  name: string;
  lab: string | null;
  seat: string | null;
  lastSeenAt: string | null;
  isDisqualified?: boolean;
};

export type LabAttendanceRow = {
  lab: string;
  total: number;
  signedIn: number;
  missing: number;
};

export type TeamAttendanceSummary = {
  total: number;
  signedInCount: number;
  missingCount: number;
  pctSignedIn: number;
  byLab: LabAttendanceRow[];
  missingTeams: Array<{
    id: string;
    name: string;
    lab: string | null;
    seat: string | null;
  }>;
};

/**
 * Summarize pre-start / live attendance from team `lastSeenAt` + optional live `seenTeamIds`
 * refreshed from `/api/icpc/[slug]/admin/live`. Excludes disqualified teams.
 */
export function summarizeTeamAttendance(
  teams: readonly AttendanceTeamInput[],
  liveSeenTeamIds?: ReadonlySet<string> | null,
): TeamAttendanceSummary {
  const active = teams.filter((t) => !t.isDisqualified);
  const byLabMap = new Map<string, LabAttendanceRow>();
  const missingTeams: TeamAttendanceSummary["missingTeams"] = [];
  let signedInCount = 0;

  for (const t of active) {
    const labName = t.lab?.trim() || "Unassigned";
    let labRow = byLabMap.get(labName);
    if (!labRow) {
      labRow = { lab: labName, total: 0, signedIn: 0, missing: 0 };
      byLabMap.set(labName, labRow);
    }
    labRow.total++;

    const isSeen = Boolean(t.lastSeenAt) || Boolean(liveSeenTeamIds?.has(t.id));
    if (isSeen) {
      signedInCount++;
      labRow.signedIn++;
    } else {
      labRow.missing++;
      missingTeams.push({
        id: t.id,
        name: t.name,
        lab: t.lab?.trim() || null,
        seat: t.seat?.trim() || null,
      });
    }
  }

  const byLab = Array.from(byLabMap.values()).sort((a, b) => {
    if (a.lab === "Unassigned" && b.lab !== "Unassigned") return 1;
    if (b.lab === "Unassigned" && a.lab !== "Unassigned") return -1;
    return a.lab.localeCompare(b.lab, undefined, { numeric: true });
  });

  missingTeams.sort((a, b) => {
    if (!a.lab && b.lab) return 1;
    if (a.lab && !b.lab) return -1;
    if (a.lab && b.lab) {
      const labCmp = a.lab.localeCompare(b.lab, undefined, { numeric: true });
      if (labCmp !== 0) return labCmp;
    }
    if (!a.seat && b.seat) return 1;
    if (a.seat && !b.seat) return -1;
    if (a.seat && b.seat) {
      const seatCmp = a.seat.localeCompare(b.seat, undefined, { numeric: true });
      if (seatCmp !== 0) return seatCmp;
    }
    return a.name.localeCompare(b.name);
  });

  const total = active.length;
  const missingCount = total - signedInCount;
  const pctSignedIn = total > 0 ? Math.round((signedInCount / total) * 100) : 0;

  return {
    total,
    signedInCount,
    missingCount,
    pctSignedIn,
    byLab,
    missingTeams,
  };
}
