// Codeforces / PC² / S4RIS Ghost `.dat` contest exporter (ICPC Resolver compatible).

export type GhostProblemInput = {
  letter: string;
  title: string;
  penaltyMin?: number;
};

export type GhostTeamInput = {
  teamKey: string;
  name: string;
};

export type GhostSubmissionInput = {
  id: string;
  teamKey: string;
  problemLetter: string;
  timeSec: number;
  verdict: string | null; // DOMjudge judgement_type_id ("AC", "CE", "WA", "TLE", ...)
};

export type GhostExportInput = {
  contestTitle: string;
  durationMin: number;
  problems: readonly GhostProblemInput[];
  teams: readonly GhostTeamInput[];
  submissions: readonly GhostSubmissionInput[];
  /** Include the leading ASCII SUB (0x1A) header expected by Codeforces/NEERC Ghost parsers. */
  includeSubHeader?: boolean;
};

const CONTEST_TIME_RE = /^(-?)(\d+):(\d{2}):(\d{2})(?:\.\d+)?$/;

/** Parse a CLICS `contest_time` string (`"H:MM:SS.mmm"` or `"-0:05:10.000"`) into signed seconds. */
export function parseContestTimeSec(contestTime: string | null | undefined): number | null {
  if (!contestTime) return null;
  const m = CONTEST_TIME_RE.exec(contestTime.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const hours = Number(m[2]);
  const minutes = Number(m[3]);
  const seconds = Number(m[4]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  return sign * (hours * 3600 + minutes * 60 + seconds);
}

/** Map a DOMjudge / CLICS judgement_type_id to Ghost `.dat` verdict (`OK`, `CE`, `RJ`, or null if pending). */
export function mapGhostVerdict(verdict: string | null | undefined): "OK" | "CE" | "RJ" | null {
  if (!verdict) return null;
  const v = verdict.trim().toUpperCase();
  if (!v || v === "PENDING" || v === "QUEUED" || v === "RUNNING") return null;
  if (v === "AC" || v === "OK") return "OK";
  if (v === "CE") return "CE";
  return "RJ";
}

function cleanQuoted(text: string): string {
  return text.replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function cleanCsvField(text: string): string {
  return text.replace(/[,\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Build a Codeforces / PC² / S4RIS compatible Ghost `.dat` file.
 *
 * Format:
 *   \x1a
 *   @contest "<title>"
 *   @contlen <minutes>
 *   @problems <P>
 *   @teams <T>
 *   @submissions <S>
 *   @p <letter>,<title>,20,0
 *   @t <id>,0,1,<name>
 *   @s <team_id>,<letter>,<attempt>,<time_sec>,<OK|CE|RJ>
 */
export function buildGhostDatExport(input: GhostExportInput): string {
  const durationMin = Math.max(1, Math.round(input.durationMin));
  const maxTimeSec = durationMin * 60;

  const sortedProblems = [...input.problems].sort((a, b) => a.letter.localeCompare(b.letter));
  const problemLetters = new Set(sortedProblems.map((p) => p.letter));

  const sortedTeams = [...input.teams].sort((a, b) => a.name.localeCompare(b.name));
  const teamNumByKey = new Map<string, number>();
  sortedTeams.forEach((team, idx) => {
    teamNumByKey.set(team.teamKey, idx + 1);
  });

  // Sort judged in-contest submissions chronologically
  const judged = input.submissions
    .map((s) => ({
      id: s.id,
      teamNum: teamNumByKey.get(s.teamKey) ?? null,
      letter: s.problemLetter,
      timeSec: Math.floor(s.timeSec),
      ghostVerdict: mapGhostVerdict(s.verdict),
    }))
    .filter(
      (s): s is { id: string; teamNum: number; letter: string; timeSec: number; ghostVerdict: "OK" | "CE" | "RJ" } =>
        s.teamNum !== null &&
        problemLetters.has(s.letter) &&
        s.ghostVerdict !== null &&
        s.timeSec >= 0 &&
        s.timeSec <= maxTimeSec,
    )
    .sort((a, b) => {
      if (a.timeSec !== b.timeSec) return a.timeSec - b.timeSec;
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });

  const attemptsByPair = new Map<string, number>();
  const solvedPairs = new Set<string>();
  const submissionLines: string[] = [];

  for (const s of judged) {
    const pairKey = `${s.teamNum}:${s.letter}`;
    if (solvedPairs.has(pairKey)) continue;
    const attempt = (attemptsByPair.get(pairKey) ?? 0) + 1;
    attemptsByPair.set(pairKey, attempt);
    if (s.ghostVerdict === "OK") solvedPairs.add(pairKey);
    submissionLines.push(`@s ${s.teamNum},${s.letter},${attempt},${s.timeSec},${s.ghostVerdict}`);
  }

  const lines: string[] = [];
  if (input.includeSubHeader !== false) {
    lines.push("\x1a");
  }
  lines.push(`@contest "${cleanQuoted(input.contestTitle) || "ICPC Contest"}"`);
  lines.push(`@contlen ${durationMin}`);
  lines.push(`@problems ${sortedProblems.length}`);
  lines.push(`@teams ${sortedTeams.length}`);
  lines.push(`@submissions ${submissionLines.length}`);

  for (const p of sortedProblems) {
    const penalty = p.penaltyMin ?? 20;
    const title = cleanCsvField(p.title) || `Problem ${p.letter}`;
    lines.push(`@p ${p.letter},${title},${penalty},0`);
  }

  sortedTeams.forEach((t, idx) => {
    lines.push(`@t ${idx + 1},0,1,${cleanCsvField(t.name) || `Team ${idx + 1}`}`);
  });

  lines.push(...submissionLines);
  return `${lines.join("\n")}\n`;
}
