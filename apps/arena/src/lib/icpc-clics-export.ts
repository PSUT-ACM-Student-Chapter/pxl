// Pure ICPC CLICS Contest API (2023-06) Event Feed (.ndjson) serializer.
// Compatible with official ICPC Tools (`resolver.sh`, `awards.sh`), DOMjudge,
// and our standalone offline `tools/resolver/pxl-resolver.mjs`.

import type { IcpcTeamCategory } from "./icpc-export-formats";

export type ClicsProblemInput = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  timeLimitMs?: number;
};

export type ClicsTeamInput = {
  id: string;
  name: string;
  affiliation: string | null;
  category: IcpcTeamCategory;
  isDisqualified: boolean;
};

export type ClicsSubmissionInput = {
  id: string;
  teamId: string;
  problemId: string;
  language: string;
  submittedAtMs: number;
  verdict: string | null;
  judgedAtMs?: number | null;
  maxRunTimeMs?: number | null;
};

export type ClicsEventFeedInput = {
  contestId: string;
  contestSlug: string;
  contestTitle: string;
  status: string;
  startsAtMs: number;
  endsAtMs: number;
  freezeStartsAtMs: number | null;
  isFrozen: boolean;
  penaltyTimeMin?: number;
  problems: readonly ClicsProblemInput[];
  teams: readonly ClicsTeamInput[];
  submissions: readonly ClicsSubmissionInput[];
};

const CLICS_JUDGEMENT_TYPES = [
  { id: "AC", name: "Accepted", penalty: false, solved: true },
  { id: "WA", name: "Wrong Answer", penalty: true, solved: false },
  { id: "TLE", name: "Time Limit Exceeded", penalty: true, solved: false },
  { id: "MLE", name: "Memory Limit Exceeded", penalty: true, solved: false },
  { id: "RTE", name: "Run-Time Error", penalty: true, solved: false },
  { id: "OLE", name: "Output Limit Exceeded", penalty: true, solved: false },
  { id: "PE", name: "Presentation Error", penalty: true, solved: false },
  { id: "NO", name: "No Output", penalty: true, solved: false },
  { id: "CE", name: "Compiler Error", penalty: false, solved: false },
  { id: "JE", name: "Judge Error", penalty: false, solved: false },
] as const;

const CLICS_LANGUAGES = [
  { id: "cpp", name: "C++", extensions: ["cpp", "cc", "cxx"] },
  { id: "java", name: "Java", extensions: ["java"] },
  { id: "python", name: "Python 3", extensions: ["py"] },
] as const;

const VALID_CLICS_VERDICTS = new Set<string>(CLICS_JUDGEMENT_TYPES.map((j) => j.id));

/**
 * Format a duration or contest-relative offset in milliseconds as CLICS RELTIME (`H:MM:SS.mmm`).
 * Supports negative offsets (e.g. `-0:00:05.000`) and clamps non-finite values to `0:00:00.000`.
 */
export function formatClicsRelTime(ms: number): string {
  if (!Number.isFinite(ms)) return "0:00:00.000";
  const neg = ms < 0;
  const abs = Math.round(Math.abs(ms));
  const totalSec = Math.floor(abs / 1000);
  const millis = abs % 1000;
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const pad3 = (n: number) => String(n).padStart(3, "0");
  return `${neg ? "-" : ""}${hours}:${pad2(minutes)}:${pad2(seconds)}.${pad3(millis)}`;
}

/** Map Arena / DOMjudge / native verdict strings to canonical CLICS judgement_type_id (or null if pending). */
export function normalizeClicsVerdict(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toUpperCase().replace(/-/g, "_");
  if (!v || v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW") {
    return null;
  }
  if (v === "OK" || v === "CORRECT" || v === "ACCEPTED") return "AC";
  if (v === "WRONG_ANSWER") return "WA";
  if (v === "TIME_LIMIT" || v === "TIMELIMIT" || v === "TL") return "TLE";
  if (v === "MEMORY_LIMIT" || v === "ML") return "MLE";
  if (v === "RUNTIME_ERROR" || v === "RUN_ERROR" || v === "RE") return "RTE";
  if (v === "OUTPUT_LIMIT" || v === "OL") return "OLE";
  if (v === "COMPILE_ERROR" || v === "COMPILER_ERROR" || v === "COMPILATION_ERROR") return "CE";
  if (v === "NO_OUTPUT") return "NO";
  if (v === "PRESENTATION_ERROR") return "PE";
  if (v === "JUDGE_ERROR" || v === "JE" || v === "IE" || v === "INTERNAL_ERROR" || v === "SYSTEM_ERROR") return "JE";
  return VALID_CLICS_VERDICTS.has(v) ? v : "WA";
}

function normalizeHexColor(color: string | null | undefined): string {
  const c = (color ?? "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : "#0085ca";
}

function normalizeLanguageId(raw: string | null | undefined): string {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "java") return "java";
  if (v === "python" || v === "python3" || v === "py") return "python";
  return "cpp";
}

/**
 * Build a complete ICPC CLICS 2023-06 Event Feed (`.ndjson`) snapshot.
 * Every line is a standalone JSON object `{ token, id, type, data }`, terminated with `\n`.
 */
export function buildClicsEventFeedNdjson(input: ClicsEventFeedInput): string {
  const lines: string[] = [];
  let seq = 0;

  const emit = (type: string, id: string | null, data: Record<string, unknown>) => {
    seq += 1;
    lines.push(
      JSON.stringify({
        token: `pxl-${seq}`,
        id,
        type,
        data,
      }),
    );
  };

  const safeStartsAtMs = Number.isFinite(input.startsAtMs) ? input.startsAtMs : Date.now();
  const safeEndsAtMs =
    Number.isFinite(input.endsAtMs) && input.endsAtMs > safeStartsAtMs
      ? input.endsAtMs
      : safeStartsAtMs + 5 * 3600_000;
  const durationMs = Math.max(60_000, safeEndsAtMs - safeStartsAtMs);
  const freezeDurationMs =
    input.freezeStartsAtMs != null &&
    Number.isFinite(input.freezeStartsAtMs) &&
    input.freezeStartsAtMs < safeEndsAtMs
      ? Math.max(0, Math.min(durationMs, safeEndsAtMs - input.freezeStartsAtMs))
      : 0;

  // 1. Contest metadata (singleton event uses id: null per CLICS 2023-06)
  emit("contest", null, {
    id: input.contestSlug,
    name: input.contestTitle,
    formal_name: input.contestTitle,
    start_time: new Date(safeStartsAtMs).toISOString(),
    duration: formatClicsRelTime(durationMs),
    scoreboard_freeze_duration: formatClicsRelTime(freezeDurationMs),
    scoreboard_type: "pass-fail",
    penalty_time: input.penaltyTimeMin ?? 20,
  });

  // 2. Judgement types
  for (const jt of CLICS_JUDGEMENT_TYPES) {
    emit("judgement-types", jt.id, { ...jt });
  }

  // 3. Languages
  for (const lang of CLICS_LANGUAGES) {
    emit("languages", lang.id, {
      id: lang.id,
      name: lang.name,
      extensions: [...lang.extensions],
      entry_point_required: lang.id === "java",
    });
  }

  // 4. Groups (official always present; unofficial/guest emitted if teams exist)
  const usedCategories = new Set<IcpcTeamCategory>(["official"]);
  for (const t of input.teams) usedCategories.add(t.category);

  const groupDefs: Array<{ id: IcpcTeamCategory; name: string; hidden: boolean }> = [
    { id: "official", name: "Official Teams", hidden: false },
    { id: "unofficial", name: "Unofficial Teams", hidden: false },
    { id: "guest", name: "Guest Teams", hidden: false },
  ];
  for (const g of groupDefs) {
    if (!usedCategories.has(g.id)) continue;
    emit("groups", g.id, {
      id: g.id,
      icpc_id: g.id,
      name: g.name,
      hidden: g.hidden,
    });
  }

  // 5. Organizations (deduplicated affiliations in deterministic sorted order)
  const affSet = new Set<string>();
  for (const t of input.teams) {
    const aff = t.affiliation?.trim();
    if (aff) affSet.add(aff);
  }
  const orgIdByName = new Map<string, string>();
  const sortedAffs = [...affSet].sort((a, b) => a.localeCompare(b));
  sortedAffs.forEach((name, idx) => {
    const orgId = `org-${idx + 1}`;
    orgIdByName.set(name, orgId);
    emit("organizations", orgId, {
      id: orgId,
      icpc_id: orgId,
      name,
      formal_name: name,
    });
  });

  // 6. Problems (sorted by letter)
  const sortedProblems = [...input.problems].sort((a, b) => a.letter.localeCompare(b.letter));
  const validProblemIds = new Set<string>();
  sortedProblems.forEach((p, idx) => {
    validProblemIds.add(p.id);
    emit("problems", p.id, {
      id: p.id,
      label: p.letter,
      name: p.title || `Problem ${p.letter}`,
      ordinal: idx + 1,
      rgb: normalizeHexColor(p.balloonColor),
      color: normalizeHexColor(p.balloonColor),
      time_limit: Math.max(0.5, Math.round(((p.timeLimitMs ?? 2000) / 1000) * 100) / 100),
      test_data_count: 1,
    });
  });

  // 7. Teams (deterministic sort by name then id)
  const sortedTeams = [...input.teams].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  const validTeamIds = new Set<string>();
  for (const t of sortedTeams) {
    validTeamIds.add(t.id);
    const aff = t.affiliation?.trim() || null;
    emit("teams", t.id, {
      id: t.id,
      icpc_id: t.id,
      name: t.name,
      display_name: t.name,
      group_ids: [t.category],
      organization_id: aff ? (orgIdByName.get(aff) ?? null) : null,
      hidden: t.isDisqualified,
    });
  }

  // 8 & 9. Chronological in-window submissions + finalized judgements
  const sortedSubs = [...input.submissions]
    .filter((s) => {
      if (!validTeamIds.has(s.teamId) || !validProblemIds.has(s.problemId)) return false;
      if (!Number.isFinite(s.submittedAtMs)) return false;
      return s.submittedAtMs >= safeStartsAtMs && s.submittedAtMs < safeEndsAtMs;
    })
    .sort((a, b) => a.submittedAtMs - b.submittedAtMs || a.id.localeCompare(b.id));

  for (const sub of sortedSubs) {
    const relMs = Math.max(0, sub.submittedAtMs - safeStartsAtMs);
    const timeIso = new Date(sub.submittedAtMs).toISOString();
    const contestTime = formatClicsRelTime(relMs);

    emit("submissions", sub.id, {
      id: sub.id,
      language_id: normalizeLanguageId(sub.language),
      problem_id: sub.problemId,
      team_id: sub.teamId,
      time: timeIso,
      contest_time: contestTime,
    });

    const clicsVerdict = normalizeClicsVerdict(sub.verdict);
    if (clicsVerdict) {
      const judgedAtMs =
        sub.judgedAtMs != null && Number.isFinite(sub.judgedAtMs) && sub.judgedAtMs >= sub.submittedAtMs
          ? sub.judgedAtMs
          : sub.submittedAtMs + 1000;
      const judgedRelMs = Math.max(relMs, judgedAtMs - safeStartsAtMs);
      const judgedIso = new Date(judgedAtMs).toISOString();
      const judgedContestTime = formatClicsRelTime(judgedRelMs);

      emit("judgements", `j-${sub.id}`, {
        id: `j-${sub.id}`,
        submission_id: sub.id,
        judgement_type_id: clicsVerdict,
        start_time: timeIso,
        start_contest_time: contestTime,
        end_time: judgedIso,
        end_contest_time: judgedContestTime,
        valid: true,
        ...(sub.maxRunTimeMs != null && Number.isFinite(sub.maxRunTimeMs)
          ? { max_run_time: Math.max(0, Math.round(sub.maxRunTimeMs)) / 1000 }
          : {}),
      });
    }
  }

  // 10. Contest state
  const isOver = input.status === "ended" || input.status === "archived";
  const isStarted = input.status === "running" || isOver;
  const startedIso = isStarted ? new Date(safeStartsAtMs).toISOString() : null;
  const frozenIso =
    isStarted && freezeDurationMs > 0 && input.freezeStartsAtMs != null && (input.isFrozen || isOver)
      ? new Date(input.freezeStartsAtMs).toISOString()
      : null;
  const endedIso = isOver ? new Date(safeEndsAtMs).toISOString() : null;
  const thawedIso = isOver && !input.isFrozen ? endedIso : null;

  emit("state", null, {
    started: startedIso,
    frozen: frozenIso,
    ended: endedIso,
    thawed: thawedIso,
    finalized: thawedIso,
    end_of_updates: thawedIso,
  });

  return `${lines.join("\n")}\n`;
}
