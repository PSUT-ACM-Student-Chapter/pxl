// Pure ICPC contest export policy, team category filtering, and XML / JSON serializers.
// Complements `icpc-ghost-export.ts` (Codeforces / PC² / S4RIS Ghost `.dat`).

import {
  mapGhostVerdict,
  type GhostProblemInput,
  type GhostSubmissionInput,
} from "./icpc-ghost-export";

export type IcpcTeamCategory = "official" | "unofficial" | "guest";

export type IcpcExportFormat = "ghost" | "xml" | "json" | "event-feed";

export type IcpcExportPolicy = {
  allowJudges: boolean;
  allowBalloonRunners: boolean;
  allowParticipantsAfterEnd: boolean;
  allowPublicAfterEnd: boolean;
  grantedUserEmails: string[];
  defaultIncludeUnofficial: boolean;
  defaultIncludeGuests: boolean;
  defaultIncludeDisqualified: boolean;
};

export const DEFAULT_ICPC_EXPORT_POLICY: IcpcExportPolicy = {
  allowJudges: true,
  allowBalloonRunners: false,
  allowParticipantsAfterEnd: false,
  allowPublicAfterEnd: false,
  grantedUserEmails: [],
  defaultIncludeUnofficial: false,
  defaultIncludeGuests: false,
  defaultIncludeDisqualified: false,
};

export type ExportFilterOptions = {
  includeUnofficial: boolean;
  includeGuests: boolean;
  includeDisqualified: boolean;
};

export type ExportTeamInput = {
  id: string;
  teamKey: string;
  name: string;
  affiliation: string | null;
  category: IcpcTeamCategory;
  isDisqualified: boolean;
  penaltyAdjustmentMin?: number;
};

export type ExportStandingRow = {
  rank: number;
  teamKey: string;
  teamName: string;
  affiliation: string | null;
  category: IcpcTeamCategory;
  isDisqualified: boolean;
  solved: number;
  penalty: number;
};

export type StructuredExportInput = {
  contestSlug: string;
  contestTitle: string;
  status: string;
  isFrozen: boolean;
  startsAtIso: string;
  endsAtIso: string;
  durationMin: number;
  filters: ExportFilterOptions;
  problems: readonly GhostProblemInput[];
  teams: readonly ExportTeamInput[];
  standings: readonly ExportStandingRow[];
  submissions: readonly GhostSubmissionInput[];
  exportedAtIso?: string;
};

export function normalizeEmailList(raw: readonly string[] | string | null | undefined): string[] {
  const parts = typeof raw === "string" ? raw.split(/[\s,;]+/) : Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parts) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().toLowerCase();
    if (!cleaned || !cleaned.includes("@") || cleaned.length > 200) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 100) break;
  }
  return out;
}

export function parseIcpcExportPolicy(raw: string | null | undefined): IcpcExportPolicy {
  if (!raw) return { ...DEFAULT_ICPC_EXPORT_POLICY, grantedUserEmails: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<IcpcExportPolicy>;
    return {
      allowJudges:
        typeof parsed.allowJudges === "boolean"
          ? parsed.allowJudges
          : DEFAULT_ICPC_EXPORT_POLICY.allowJudges,
      allowBalloonRunners: Boolean(parsed.allowBalloonRunners),
      allowParticipantsAfterEnd: Boolean(parsed.allowParticipantsAfterEnd),
      allowPublicAfterEnd: Boolean(parsed.allowPublicAfterEnd),
      grantedUserEmails: Array.isArray(parsed.grantedUserEmails)
        ? normalizeEmailList(parsed.grantedUserEmails.map(String))
        : [],
      defaultIncludeUnofficial: Boolean(parsed.defaultIncludeUnofficial),
      defaultIncludeGuests: Boolean(parsed.defaultIncludeGuests),
      defaultIncludeDisqualified: Boolean(parsed.defaultIncludeDisqualified),
    };
  } catch {
    return { ...DEFAULT_ICPC_EXPORT_POLICY, grantedUserEmails: [] };
  }
}

export type ExportViewerContext = {
  isAdmin: boolean;
  isJudge: boolean;
  isBalloonRunner: boolean;
  isParticipant: boolean;
  userEmail: string | null;
  contestStatus: string;
  isFrozen: boolean;
};

/**
 * Pure access-control check for contest data exports.
 * Admins (`icpc.manage`), judges (when allowed), and explicitly granted emails follow
 * the contest's configured policy. Volunteer balloon runners, participants, and public
 * access are ONLY honored once the contest has ended/archived AND is unfrozen
 * (prevents mid-contest / Blind Hour freeze leaks).
 */
export function canAccessIcpcExport(
  policy: IcpcExportPolicy,
  viewer: ExportViewerContext,
): boolean {
  if (viewer.isAdmin) return true;
  if (viewer.isJudge && policy.allowJudges) return true;

  if (viewer.userEmail) {
    const normalized = viewer.userEmail.trim().toLowerCase();
    if (policy.grantedUserEmails.some((e) => e.toLowerCase() === normalized)) {
      return true;
    }
  }

  const isPubliclyOver =
    (viewer.contestStatus === "ended" || viewer.contestStatus === "archived") && !viewer.isFrozen;
  if (!isPubliclyOver) return false;

  if (viewer.isBalloonRunner && policy.allowBalloonRunners) return true;
  if (policy.allowPublicAfterEnd) return true;
  if (policy.allowParticipantsAfterEnd && viewer.isParticipant) return true;
  return false;
}

export function filterExportTeams<
  T extends { category: IcpcTeamCategory; isDisqualified: boolean },
>(teams: readonly T[], opts: ExportFilterOptions): T[] {
  return teams.filter((t) => {
    if (t.isDisqualified && !opts.includeDisqualified) return false;
    if (t.category === "unofficial" && !opts.includeUnofficial) return false;
    if (t.category === "guest" && !opts.includeGuests) return false;
    return true;
  });
}

export function resolveFilterOptions(
  searchParams: URLSearchParams,
  policy: IcpcExportPolicy,
): ExportFilterOptions {
  const readBool = (key: string, fallback: boolean): boolean => {
    const v = searchParams.get(key);
    if (v === null) return fallback;
    return v === "1" || v.toLowerCase() === "true";
  };
  return {
    includeUnofficial: readBool("includeUnofficial", policy.defaultIncludeUnofficial),
    includeGuests: readBool("includeGuests", policy.defaultIncludeGuests),
    includeDisqualified: readBool("includeDisqualified", policy.defaultIncludeDisqualified),
  };
}

const XML_ILLEGAL_CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function escapeXml(value: string): string {
  return value
    .replace(XML_ILLEGAL_CTRL_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Build a clean, self-contained JSON export of the contest, teams, standings, and judged runs.
 */
export function buildJsonContestExport(input: StructuredExportInput): string {
  const durationMin = Math.max(1, Math.round(input.durationMin));
  const maxTimeSec = durationMin * 60;
  const sortedProblems = [...input.problems].sort((a, b) => a.letter.localeCompare(b.letter));
  const problemLetters = new Set(sortedProblems.map((p) => p.letter));
  const sortedTeams = [...input.teams].sort((a, b) => a.name.localeCompare(b.name));
  const teamNumByKey = new Map<string, number>();
  sortedTeams.forEach((t, idx) => teamNumByKey.set(t.teamKey, idx + 1));

  const runs = input.submissions
    .map((s) => ({
      id: s.id,
      teamNumber: teamNumByKey.get(s.teamKey) ?? null,
      teamKey: s.teamKey,
      problem: s.problemLetter,
      timeSec: Math.floor(s.timeSec),
      verdict: s.verdict?.trim().toUpperCase() ?? null,
      result: mapGhostVerdict(s.verdict),
    }))
    .filter(
      (r) =>
        r.teamNumber !== null &&
        problemLetters.has(r.problem) &&
        r.result !== null &&
        r.timeSec >= 0 &&
        r.timeSec <= maxTimeSec,
    )
    .sort((a, b) => {
      if (a.timeSec !== b.timeSec) return a.timeSec - b.timeSec;
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });

  const payload = {
    schema: "pxl-icpc-export/v1",
    exportedAt: input.exportedAtIso ?? new Date().toISOString(),
    contest: {
      slug: input.contestSlug,
      title: input.contestTitle,
      status: input.status,
      isFrozen: input.isFrozen,
      startsAt: input.startsAtIso,
      endsAt: input.endsAtIso,
      durationMinutes: durationMin,
    },
    filters: input.filters,
    problems: sortedProblems.map((p, idx) => ({
      index: idx + 1,
      letter: p.letter,
      title: p.title,
      penaltyMinutes: p.penaltyMin ?? 20,
    })),
    teams: sortedTeams.map((t, idx) => ({
      number: idx + 1,
      id: t.id,
      name: t.name,
      affiliation: t.affiliation,
      category: t.category,
      isDisqualified: t.isDisqualified,
    })),
    standings: input.standings.map((r) => ({
      rank: r.rank,
      teamNumber: teamNumByKey.get(r.teamKey) ?? null,
      teamName: r.teamName,
      affiliation: r.affiliation,
      category: r.category,
      isDisqualified: r.isDisqualified,
      solved: r.solved,
      penalty: r.penalty,
    })),
    submissions: runs,
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Build a standard ICPC / PC² compatible XML contest export (`<contest>`).
 */
export function buildXmlContestExport(input: StructuredExportInput): string {
  const durationMin = Math.max(1, Math.round(input.durationMin));
  const maxTimeSec = durationMin * 60;
  const sortedProblems = [...input.problems].sort((a, b) => a.letter.localeCompare(b.letter));
  const problemIdByLetter = new Map<string, number>();
  sortedProblems.forEach((p, idx) => problemIdByLetter.set(p.letter, idx + 1));

  const sortedTeams = [...input.teams].sort((a, b) => a.name.localeCompare(b.name));
  const teamNumByKey = new Map<string, number>();
  sortedTeams.forEach((t, idx) => teamNumByKey.set(t.teamKey, idx + 1));

  const runs = input.submissions
    .map((s) => ({
      id: s.id,
      teamNum: teamNumByKey.get(s.teamKey) ?? null,
      probId: problemIdByLetter.get(s.problemLetter) ?? null,
      letter: s.problemLetter,
      timeSec: Math.floor(s.timeSec),
      rawVerdict: s.verdict?.trim().toUpperCase() ?? "",
      ghostVerdict: mapGhostVerdict(s.verdict),
    }))
    .filter(
      (r) =>
        r.teamNum !== null &&
        r.probId !== null &&
        r.ghostVerdict !== null &&
        r.timeSec >= 0 &&
        r.timeSec <= maxTimeSec,
    )
    .sort((a, b) => {
      if (a.timeSec !== b.timeSec) return a.timeSec - b.timeSec;
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<contest>",
    "  <info>",
    `    <title>${escapeXml(input.contestTitle)}</title>`,
    `    <short-title>${escapeXml(input.contestSlug)}</short-title>`,
    `    <length>${Math.floor(durationMin / 60)}:${String(durationMin % 60).padStart(2, "0")}:00</length>`,
    `    <starttime>${escapeXml(input.startsAtIso)}</starttime>`,
    "    <penalty>20</penalty>",
    "  </info>",
  ];

  sortedProblems.forEach((p, idx) => {
    lines.push("  <problem>");
    lines.push(`    <id>${idx + 1}</id>`);
    lines.push(`    <letter>${escapeXml(p.letter)}</letter>`);
    lines.push(`    <name>${escapeXml(p.title)}</name>`);
    lines.push("  </problem>");
  });

  sortedTeams.forEach((t, idx) => {
    lines.push("  <team>");
    lines.push(`    <id>${idx + 1}</id>`);
    lines.push(`    <name>${escapeXml(t.name)}</name>`);
    if (t.affiliation) {
      lines.push(`    <university>${escapeXml(t.affiliation)}</university>`);
    }
    lines.push(`    <category>${escapeXml(t.category)}</category>`);
    if (t.isDisqualified) {
      lines.push("    <disqualified>true</disqualified>");
    }
    lines.push("  </team>");
  });

  runs.forEach((r, idx) => {
    const solved = r.ghostVerdict === "OK" ? "true" : "false";
    const penalty = r.ghostVerdict === "RJ" ? "true" : "false";
    lines.push("  <run>");
    lines.push(`    <id>${idx + 1}</id>`);
    lines.push(`    <problem>${r.probId}</problem>`);
    lines.push(`    <letter>${escapeXml(r.letter)}</letter>`);
    lines.push(`    <team>${r.teamNum}</team>`);
    lines.push("    <judged>true</judged>");
    lines.push(`    <result>${escapeXml(r.rawVerdict || r.ghostVerdict!)}</result>`);
    lines.push(`    <solved>${solved}</solved>`);
    lines.push(`    <penalty>${penalty}</penalty>`);
    lines.push(`    <time>${r.timeSec}</time>`);
    lines.push("  </run>");
  });

  lines.push("  <standings>");
  for (const row of input.standings) {
    const teamNum = teamNumByKey.get(row.teamKey);
    if (!teamNum) continue;
    lines.push(
      `    <standing rank="${row.rank}" team="${teamNum}" solved="${row.solved}" penalty="${row.penalty}" category="${escapeXml(row.category)}">${escapeXml(row.teamName)}</standing>`,
    );
  }
  lines.push("  </standings>");
  lines.push("</contest>");
  return `${lines.join("\n")}\n`;
}
