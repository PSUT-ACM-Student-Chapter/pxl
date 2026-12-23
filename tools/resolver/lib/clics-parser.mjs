// Pure, zero-dependency parser and ICPC Resolver engine for:
// 1. Official ICPC CLICS Event Feed (.ndjson — 2023-06 & 2020-03 formats)
// 2. PXL Arena Contest JSON Export (.json)
// 3. Codeforces / PC² / S4RIS Ghost Export (.dat)

const DEFAULT_BALLOON_COLORS = [
  "#ef4444",
  "#3b82f6",
  "#22c55e",
  "#f59e0b",
  "#a855f7",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#84cc16",
  "#6366f1",
  "#14b8a6",
  "#eab308",
];

function stripBom(text) {
  return String(text ?? "").replace(/^\uFEFF/, "");
}

/**
 * Parse CLICS RELTIME string ("H:MM:SS.mmm" or "MM:SS") to seconds (float), or null.
 */
export function parseClicsRelTimeSec(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  const neg = s.startsWith("-");
  const clean = neg ? s.slice(1) : s;
  const parts = clean.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => (p.trim() === "" ? Number.NaN : Number(p)));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  const sec = parts.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
  return neg ? -sec : sec;
}

function parseNonNegNumber(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function normalizeVerdict(raw) {
  if (!raw || typeof raw !== "string") return null;
  const v = raw.trim().toUpperCase().replace(/-/g, "_");
  if (!v || v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW") return null;
  if (v === "OK" || v === "CORRECT" || v === "ACCEPTED") return "AC";
  if (v === "CE" || v === "COMPILE_ERROR" || v === "COMPILER_ERROR" || v === "COMPILATION_ERROR") return "CE";
  if (v === "JE" || v === "IE" || v === "JUDGE_ERROR" || v === "INTERNAL_ERROR" || v === "SYSTEM_ERROR") return "JE";
  return v;
}

/**
 * Parse an ICPC CLICS `.ndjson` Event Feed (2023-06 or 2020-03).
 */
export function parseClicsNdjson(text) {
  let contest = {
    id: "contest",
    title: "ICPC Contest",
    durationSec: 5 * 3600,
    freezeDurationSec: 0,
    penaltyMin: 20,
    startTimeIso: null,
  };

  const judgementTypes = new Map([
    ["AC", { id: "AC", solved: true, penalty: false }],
    ["WA", { id: "WA", solved: false, penalty: true }],
    ["TLE", { id: "TLE", solved: false, penalty: true }],
    ["MLE", { id: "MLE", solved: false, penalty: true }],
    ["RTE", { id: "RTE", solved: false, penalty: true }],
    ["OLE", { id: "OLE", solved: false, penalty: true }],
    ["PE", { id: "PE", solved: false, penalty: true }],
    ["NO", { id: "NO", solved: false, penalty: true }],
    ["CE", { id: "CE", solved: false, penalty: false }],
    ["JE", { id: "JE", solved: false, penalty: false }],
  ]);

  const groups = new Map();
  const orgs = new Map();
  const problems = new Map();
  const teams = new Map();
  const submissions = new Map();
  // Track judgements by judgement ID so `valid: false` or delete events cleanly revert/replace.
  const judgementsById = new Map();
  let recognizedEvents = 0;
  let seq = 0;

  const lines = stripBom(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!ev || typeof ev !== "object" || typeof ev.type !== "string") continue;
    const type = ev.type.toLowerCase();
    const isDelete = ev.op === "delete" || ev.data === null;
    const data = ev.data && typeof ev.data === "object" ? ev.data : null;
    // Prefer entity ID (`ev.data.id`) over top-level `ev.id` so CLICS 2020-03 event sequence IDs
    // never overwrite entity keys, while 2023-06 deletes (`data: null`) still resolve `ev.id`.
    const id = data?.id != null ? String(data.id) : ev.id != null ? String(ev.id) : null;
    seq += 1;

    if (type === "contest" || type === "contests") {
      if (!data) continue;
      recognizedEvents += 1;
      const dur = parseClicsRelTimeSec(data.duration);
      const freeze = parseClicsRelTimeSec(data.scoreboard_freeze_duration);
      const pen = parseNonNegNumber(data.penalty_time);
      contest = {
        id: String(data.id ?? id ?? contest.id),
        title: String(data.formal_name || data.name || contest.title),
        durationSec: dur && dur > 0 ? dur : contest.durationSec,
        freezeDurationSec: freeze != null && freeze >= 0 ? freeze : contest.freezeDurationSec,
        penaltyMin: pen !== null ? pen : contest.penaltyMin,
        startTimeIso: typeof data.start_time === "string" ? data.start_time : contest.startTimeIso,
      };
    } else if (type === "judgement-types" && id) {
      recognizedEvents += 1;
      if (isDelete) judgementTypes.delete(id.toUpperCase());
      else if (data) {
        const key = String(data.id ?? id).toUpperCase();
        judgementTypes.set(key, {
          id: key,
          solved: Boolean(data.solved),
          penalty: data.penalty !== undefined ? Boolean(data.penalty) : key !== "CE" && key !== "JE" && !data.solved,
        });
      }
    } else if (type === "groups" && id) {
      recognizedEvents += 1;
      if (isDelete) groups.delete(id);
      else if (data) {
        groups.set(id, {
          id,
          name: String(data.name ?? id),
          hidden: Boolean(data.hidden),
        });
      }
    } else if (type === "organizations" && id) {
      recognizedEvents += 1;
      if (isDelete) orgs.delete(id);
      else if (data) {
        orgs.set(id, {
          id,
          name: String(data.formal_name || data.name || id),
          shortName: String(data.shortname || data.name || id),
        });
      }
    } else if (type === "problems" && id) {
      recognizedEvents += 1;
      if (isDelete) problems.delete(id);
      else if (data) {
        const parsedOrd = parseNonNegNumber(data.ordinal);
        const ordinal = parsedOrd !== null && parsedOrd >= 1 ? Math.floor(parsedOrd) : problems.size + 1;
        const label = String(data.label || data.short_name || String.fromCharCode(64 + ((ordinal - 1) % 26) + 1));
        const rgb =
          typeof data.rgb === "string" && /^#[0-9a-fA-F]{6}$/.test(data.rgb)
            ? data.rgb
            : typeof data.color === "string" && /^#[0-9a-fA-F]{6}$/.test(data.color)
              ? data.color
              : DEFAULT_BALLOON_COLORS[(ordinal - 1) % DEFAULT_BALLOON_COLORS.length];
        problems.set(id, {
          id,
          letter: label,
          title: String(data.name || `Problem ${label}`),
          ordinal,
          balloonColor: rgb,
        });
      }
    } else if (type === "teams" && id) {
      recognizedEvents += 1;
      if (isDelete) teams.delete(id);
      else if (data) {
        const groupIds = Array.isArray(data.group_ids) ? data.group_ids.map(String) : [];
        teams.set(id, {
          id,
          name: String(data.display_name || data.name || `Team ${id}`),
          organizationId: data.organization_id != null ? String(data.organization_id) : null,
          groupIds,
          hidden: Boolean(data.hidden),
        });
      }
    } else if (type === "submissions" && id) {
      recognizedEvents += 1;
      if (isDelete) submissions.delete(id);
      else if (data) {
        let timeSec = parseClicsRelTimeSec(data.contest_time);
        if (timeSec === null && typeof data.time === "string" && contest.startTimeIso) {
          const tMs = Date.parse(data.time);
          const sMs = Date.parse(contest.startTimeIso);
          if (Number.isFinite(tMs) && Number.isFinite(sMs)) timeSec = (tMs - sMs) / 1000;
        }
        if (timeSec === null) continue;
        submissions.set(id, {
          id,
          teamId: String(data.team_id ?? ""),
          problemId: String(data.problem_id ?? ""),
          timeSec,
        });
      }
    } else if (type === "judgements" && id) {
      recognizedEvents += 1;
      if (isDelete) {
        judgementsById.delete(id);
      } else if (data && data.submission_id != null) {
        const subId = String(data.submission_id);
        const valid = data.valid !== false;
        const jt = normalizeVerdict(data.judgement_type_id);
        judgementsById.set(id, { id, submissionId: subId, verdict: jt, valid, seq });
      }
    }
  }

  if (recognizedEvents === 0) {
    throw new Error("Input file did not contain any valid CLICS NDJSON events.");
  }

  // Pick the latest valid judgement with a finalized verdict per submission.
  const latestValidBySub = new Map();
  for (const j of judgementsById.values()) {
    if (!j.valid || !j.verdict) continue;
    const prev = latestValidBySub.get(j.submissionId);
    if (!prev || j.seq >= prev.seq) {
      latestValidBySub.set(j.submissionId, j);
    }
  }

  const problemList = [...problems.values()].sort(
    (a, b) => a.ordinal - b.ordinal || a.letter.localeCompare(b.letter),
  );

  const teamList = [...teams.values()].map((t) => {
    const org = t.organizationId ? orgs.get(t.organizationId) : null;
    const isUnofficial = t.groupIds.some((gid) => {
      const g = groups.get(gid);
      const label = (g?.name ?? gid).toLowerCase();
      return label.includes("unofficial") || label.includes("guest") || g?.hidden;
    });
    return {
      id: t.id,
      name: t.name,
      affiliation: org?.name ?? null,
      organizationId: t.organizationId,
      groupIds: t.groupIds,
      category: isUnofficial ? "unofficial" : "official",
      hidden: t.hidden,
    };
  });

  const subList = [...submissions.values()].map((s) => {
    const j = latestValidBySub.get(s.id);
    return {
      id: s.id,
      teamId: s.teamId,
      problemId: s.problemId,
      timeSec: s.timeSec,
      verdict: j?.verdict ?? null,
    };
  });

  return {
    format: "clics-ndjson",
    contest,
    judgementTypes,
    groups: [...groups.values()],
    problems: problemList,
    teams: teamList,
    submissions: subList,
  };
}

/**
 * Parse a PXL Arena JSON Contest Export (`/api/icpc/[slug]/export?format=json`).
 * Supports the real `buildJsonContestExport` schema (`durationMinutes`, `teams[].number`,
 * `submissions[].problem`, `submissions[].teamNumber`/`teamKey`) as well as legacy aliases.
 */
export function parsePxlJsonExport(text) {
  const data = JSON.parse(stripBom(text));
  if (!data || typeof data !== "object" || (!data.contest && !Array.isArray(data.teams) && !Array.isArray(data.problems))) {
    throw new Error("Input JSON is not a valid PXL Arena contest export.");
  }

  const rawDurMin = parseNonNegNumber(data?.contest?.durationMinutes ?? data?.contest?.durationMin);
  const durationMin = Math.max(1, rawDurMin ?? 300);

  const problems = (Array.isArray(data?.problems) ? data.problems : []).map((p, idx) => ({
    id: String(p.letter ?? String.fromCharCode(65 + (idx % 26))),
    letter: String(p.letter ?? String.fromCharCode(65 + (idx % 26))),
    title: String(p.title ?? `Problem ${p.letter ?? idx + 1}`),
    ordinal: idx + 1,
    balloonColor: DEFAULT_BALLOON_COLORS[idx % DEFAULT_BALLOON_COLORS.length],
  }));

  const teamIdByNumber = new Map();
  const teamIdByKey = new Map();
  const teams = (Array.isArray(data?.teams) ? data.teams : []).map((t, idx) => {
    const id = String(t.teamKey ?? t.id ?? `team-${idx + 1}`);
    if (t.number != null) teamIdByNumber.set(Number(t.number), id);
    if (t.teamKey != null) teamIdByKey.set(String(t.teamKey), id);
    if (t.id != null) teamIdByKey.set(String(t.id), id);
    return {
      id,
      name: String(t.name ?? `Team ${idx + 1}`),
      affiliation: typeof t.affiliation === "string" && t.affiliation.trim() ? t.affiliation.trim() : null,
      organizationId: null,
      groupIds: [String(t.category ?? "official")],
      category: t.category === "unofficial" || t.category === "guest" ? t.category : "official",
      hidden: Boolean(t.isDisqualified),
    };
  });

  const submissions = [];
  const rawSubs = Array.isArray(data?.submissions) ? data.submissions : [];
  for (let idx = 0; idx < rawSubs.length; idx++) {
    const s = rawSubs[idx];
    if (!s || typeof s !== "object") continue;
    const timeSec = parseNonNegNumber(s.timeSec);
    if (timeSec === null) continue;
    const resolvedTeamId =
      (s.teamKey != null && teamIdByKey.get(String(s.teamKey))) ||
      (s.teamNumber != null && teamIdByNumber.get(Number(s.teamNumber))) ||
      String(s.teamKey ?? "");
    const problemId = String(s.problem ?? s.problemLetter ?? "");
    submissions.push({
      id: String(s.id ?? `sub-${idx + 1}`),
      teamId: resolvedTeamId,
      problemId,
      timeSec,
      verdict: normalizeVerdict(s.verdict),
    });
  }

  return {
    format: "pxl-json",
    contest: {
      id: String(data?.contest?.slug ?? "contest"),
      title: String(data?.contest?.title ?? "ICPC Contest"),
      durationSec: durationMin * 60,
      freezeDurationSec: durationMin >= 120 ? 3600 : 0,
      penaltyMin: 20,
      startTimeIso: typeof data?.contest?.startsAt === "string" ? data.contest.startsAt : null,
    },
    judgementTypes: new Map([
      ["AC", { id: "AC", solved: true, penalty: false }],
      ["CE", { id: "CE", solved: false, penalty: false }],
      ["JE", { id: "JE", solved: false, penalty: false }],
    ]),
    groups: [{ id: "official", name: "Official Teams", hidden: false }],
    problems,
    teams,
    submissions,
  };
}

/**
 * Parse a Ghost `.dat` contest export (Codeforces / PC² / S4RIS format).
 */
export function parseGhostDat(text) {
  let title = "ICPC Contest";
  let durationSec = 5 * 3600;
  const problems = [];
  const teams = [];
  const submissions = [];
  let subSeq = 0;
  let directives = 0;

  for (const rawLine of stripBom(text).replace(/^\x1a+/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("@")) continue;
    const spaceIdx = line.indexOf(" ");
    if (spaceIdx < 0) continue;
    const directive = line.slice(0, spaceIdx).toLowerCase();
    const rest = line.slice(spaceIdx + 1).trim();

    if (directive === "@contest") {
      directives += 1;
      title = rest.replace(/^"|"$/g, "") || title;
    } else if (directive === "@contlen") {
      directives += 1;
      const mins = Number.parseInt(rest, 10);
      if (Number.isFinite(mins) && mins > 0) durationSec = mins * 60;
    } else if (directive === "@p") {
      directives += 1;
      const m = rest.match(/^([^,]+),([^,]*)/);
      if (m) {
        const letter = m[1].trim();
        const name = m[2].trim().replace(/^"|"$/g, "") || `Problem ${letter}`;
        problems.push({
          id: letter,
          letter,
          title: name,
          ordinal: problems.length + 1,
          balloonColor: DEFAULT_BALLOON_COLORS[problems.length % DEFAULT_BALLOON_COLORS.length],
        });
      }
    } else if (directive === "@t") {
      directives += 1;
      const m = rest.match(/^([^,]+),[^,]*,[^,]*,(.*)$/);
      if (m) {
        const id = m[1].trim();
        const name = m[2].trim().replace(/^"|"$/g, "") || `Team ${id}`;
        teams.push({
          id,
          name,
          affiliation: null,
          organizationId: null,
          groupIds: ["official"],
          category: "official",
          hidden: false,
        });
      }
    } else if (directive === "@s") {
      directives += 1;
      const parts = rest.split(",");
      if (parts.length >= 5) {
        const timeSec = parseNonNegNumber(parts[3].trim());
        if (timeSec === null) continue;
        subSeq += 1;
        submissions.push({
          id: `ghost-${subSeq}`,
          teamId: parts[0].trim(),
          problemId: parts[1].trim(),
          timeSec,
          verdict: normalizeVerdict(parts[4].trim()),
        });
      }
    }
  }

  if (directives === 0) {
    throw new Error("Input file did not contain any valid Ghost .dat directives.");
  }

  return {
    format: "ghost-dat",
    contest: {
      id: "ghost-contest",
      title,
      durationSec,
      freezeDurationSec: durationSec >= 7200 ? 3600 : 0,
      penaltyMin: 20,
      startTimeIso: null,
    },
    judgementTypes: new Map([
      ["AC", { id: "AC", solved: true, penalty: false }],
      ["CE", { id: "CE", solved: false, penalty: false }],
      ["JE", { id: "JE", solved: false, penalty: false }],
    ]),
    groups: [{ id: "official", name: "Official Teams", hidden: false }],
    problems,
    teams,
    submissions,
  };
}

/** Auto-detect and parse CLICS `.ndjson`, PXL `.json`, or Ghost `.dat`. */
export function parseContestFile(text, filename = "") {
  const cleaned = stripBom(text).replace(/^\x1a+/, "").trim();
  if (!cleaned) throw new Error("Contest input file is empty.");
  const lower = filename.toLowerCase();
  if (lower.endsWith(".dat") || cleaned.startsWith("@contest")) {
    return parseGhostDat(cleaned);
  }
  if (lower.endsWith(".json") || (cleaned.startsWith("{") && !cleaned.includes("\n{"))) {
    try {
      const obj = JSON.parse(cleaned);
      if (obj && typeof obj === "object" && !("type" in obj && "data" in obj)) {
        return parsePxlJsonExport(cleaned);
      }
    } catch (err) {
      if (lower.endsWith(".json")) throw err;
    }
  }
  return parseClicsNdjson(cleaned);
}

function sortStandings(rows) {
  return [...rows].sort((a, b) => {
    if (b.solved !== a.solved) return b.solved - a.solved;
    if (a.penalty !== b.penalty) return a.penalty - b.penalty;
    if (a.maxAcMin !== b.maxAcMin) return a.maxAcMin - b.maxAcMin;
    return a.teamName.localeCompare(b.teamName) || a.teamId.localeCompare(b.teamId);
  });
}

/**
 * Assign ICPC ranks honoring (solved, penalty, maxAcMin) tie-breakers.
 * Unofficial/guest teams receive `rank: 0` (displayed as `—`) so they never displace official ranks.
 */
function assignRanks(rows) {
  let officialPos = 0;
  let officialRank = 0;
  let prevOfficial = null;
  return rows.map((row) => {
    if (row.category && row.category !== "official") {
      return { ...row, rank: 0 };
    }
    officialPos += 1;
    if (
      !prevOfficial ||
      row.solved !== prevOfficial.solved ||
      row.penalty !== prevOfficial.penalty ||
      row.maxAcMin !== prevOfficial.maxAcMin
    ) {
      officialRank = officialPos;
    }
    prevOfficial = row;
    return { ...row, rank: officialRank };
  });
}

/**
 * Compute official ICPC Frozen & Final standings from a parsed contest dataset.
 */
export function computeResolverDataset(parsed, opts = {}) {
  const includeUnofficial = Boolean(opts.includeUnofficial);
  const penaltyMin =
    opts.penaltyMin != null && Number.isFinite(opts.penaltyMin) && opts.penaltyMin >= 0
      ? opts.penaltyMin
      : parsed.contest.penaltyMin ?? 20;
  const durationSec = Math.max(60, parsed.contest.durationSec || 5 * 3600);
  const rawFreezeSec =
    opts.freezeMinutes != null && Number.isFinite(opts.freezeMinutes)
      ? opts.freezeMinutes * 60
      : parsed.contest.freezeDurationSec ?? 0;
  const freezeDurationSec = Math.max(0, Math.min(durationSec, rawFreezeSec));
  const freezeCutoffSec = Math.max(0, durationSec - freezeDurationSec);

  const problems = parsed.problems;
  const probById = new Map(problems.map((p) => [p.id, p]));
  const teams = parsed.teams.filter((t) => {
    if (t.hidden) return false;
    if (!includeUnofficial && t.category !== "official") return false;
    return true;
  });
  const teamById = new Map(teams.map((t) => [t.id, t]));

  const validSubs = parsed.submissions
    .filter((s) => teamById.has(s.teamId) && probById.has(s.problemId) && s.timeSec >= 0 && s.timeSec < durationSec)
    .sort((a, b) => a.timeSec - b.timeSec || a.id.localeCompare(b.id));

  const isSolvedVerdict = (v) => {
    if (!v) return false;
    const jt = parsed.judgementTypes.get(v);
    return jt ? jt.solved : v === "AC";
  };
  const isPenaltyVerdict = (v) => {
    if (!v) return false;
    const jt = parsed.judgementTypes.get(v);
    if (jt) return jt.penalty;
    return v !== "AC" && v !== "CE" && v !== "JE";
  };

  function buildBoard(applyFreeze) {
    const cellsByTeam = new Map();
    for (const t of teams) {
      const m = new Map();
      for (const p of problems) {
        m.set(p.id, {
          problemId: p.id,
          letter: p.letter,
          solved: false,
          attempts: 0,
          pending: 0,
          time: null,
          acTimeSec: null,
          firstToSolve: false,
          revealState: "normal",
        });
      }
      cellsByTeam.set(t.id, m);
    }

    // Exact-second earliest official AC per problem (unofficial/guest teams never steal official FTS).
    const earliestOfficialAcSec = new Map();

    for (const s of validSubs) {
      const cell = cellsByTeam.get(s.teamId)?.get(s.problemId);
      if (!cell || cell.solved) continue;

      const minute = Math.floor(s.timeSec / 60);
      const afterFreeze = applyFreeze && freezeDurationSec > 0 && s.timeSec >= freezeCutoffSec;

      if (afterFreeze || s.verdict === null) {
        cell.pending += 1;
        cell.revealState = "pending";
        continue;
      }

      if (isSolvedVerdict(s.verdict)) {
        cell.solved = true;
        cell.time = minute;
        cell.acTimeSec = s.timeSec;
        cell.pending = 0;
        cell.revealState = "normal";
        const team = teamById.get(s.teamId);
        if (!team?.category || team.category === "official") {
          const prevSec = earliestOfficialAcSec.get(s.problemId);
          if (prevSec === undefined || s.timeSec < prevSec) {
            earliestOfficialAcSec.set(s.problemId, s.timeSec);
          }
        }
      } else if (isPenaltyVerdict(s.verdict)) {
        cell.attempts += 1;
      }
    }

    const rows = teams.map((t) => {
      const cellMap = cellsByTeam.get(t.id);
      const isOfficial = !t.category || t.category === "official";
      let solved = 0;
      let penalty = 0;
      let maxAcMin = 0;
      const probCells = problems.map((p) => {
        const c = cellMap.get(p.id);
        if (c.solved && c.time !== null) {
          solved += 1;
          penalty += c.time + c.attempts * penaltyMin;
          if (c.time > maxAcMin) maxAcMin = c.time;
          if (isOfficial && earliestOfficialAcSec.get(p.id) === c.acTimeSec) {
            c.firstToSolve = true;
          }
        }
        return {
          problemId: c.problemId,
          letter: c.letter,
          solved: c.solved,
          attempts: c.attempts,
          pending: c.pending,
          time: c.time,
          firstToSolve: c.firstToSolve,
          revealState: c.revealState,
        };
      });
      return {
        rank: 0,
        teamId: t.id,
        teamName: t.name,
        affiliation: t.affiliation,
        organizationId: t.organizationId,
        groupIds: t.groupIds,
        category: t.category,
        solved,
        penalty,
        maxAcMin,
        finalized: false,
        problems: probCells,
      };
    });

    return assignRanks(sortStandings(rows));
  }

  const frozenRows = buildBoard(true);
  const finalRows = buildBoard(false);

  return {
    contest: {
      id: parsed.contest.id,
      title: parsed.contest.title,
      durationMin: Math.round(durationSec / 60),
      freezeMinutes: Math.round(freezeDurationSec / 60),
      penaltyMin,
    },
    problems,
    groups: parsed.groups,
    frozenRows,
    finalRows,
  };
}

function cloneRows(rows) {
  return rows.map((r) => ({
    ...r,
    problems: r.problems.map((p) => ({ ...p })),
  }));
}

/**
 * Pure official ICPC bottom-to-top Resolver step engine.
 */
export function createResolverState(dataset) {
  return {
    rows: cloneRows(dataset.frozenRows),
    finalByTeam: new Map(dataset.finalRows.map((r) => [r.teamId, r])),
    penaltyMin: dataset.contest.penaltyMin ?? 20,
    highlighted: null,
    lastEvent: null,
    done: dataset.frozenRows.length === 0,
    stepCount: 0,
  };
}

export function stepResolverState(state) {
  if (state.done) return state;

  const rows = cloneRows(state.rows);

  if (state.highlighted) {
    const { teamId, problemId } = state.highlighted;
    const rowIdx = rows.findIndex((r) => r.teamId === teamId);
    if (rowIdx >= 0) {
      const row = rows[rowIdx];
      const cell = row.problems.find((p) => p.problemId === problemId);
      const finalRow = state.finalByTeam.get(teamId);
      const finalCell = finalRow?.problems.find((p) => p.problemId === problemId);

      if (cell && finalCell) {
        const oldRank = row.rank;
        cell.pending = 0;
        if (finalCell.solved) {
          cell.solved = true;
          cell.attempts = finalCell.attempts;
          cell.time = finalCell.time;
          cell.firstToSolve = finalCell.firstToSolve;
          cell.revealState = "revealed_ac";
          row.solved += 1;
          row.penalty += (finalCell.time ?? 0) + finalCell.attempts * state.penaltyMin;
          if ((finalCell.time ?? 0) > row.maxAcMin) row.maxAcMin = finalCell.time ?? 0;

          const reordered = assignRanks(sortStandings(rows));
          const nextRow = reordered.find((r) => r.teamId === teamId);
          return {
            ...state,
            rows: reordered,
            highlighted: null,
            stepCount: state.stepCount + 1,
            lastEvent: {
              kind: "reveal_ac",
              teamId,
              teamName: row.teamName,
              letter: cell.letter,
              firstToSolve: cell.firstToSolve,
              oldRank,
              newRank: nextRow?.rank ?? oldRank,
            },
          };
        }

        cell.solved = false;
        cell.attempts = finalCell.attempts;
        cell.time = null;
        cell.revealState = "revealed_wa";
        return {
          ...state,
          rows,
          highlighted: null,
          stepCount: state.stepCount + 1,
          lastEvent: {
            kind: "reveal_wa",
            teamId,
            teamName: row.teamName,
            letter: cell.letter,
            oldRank,
            newRank: oldRank,
          },
        };
      }
    }
  }

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.finalized) continue;
    const pendingCell = row.problems.find((p) => p.pending > 0);
    if (pendingCell) {
      pendingCell.revealState = "highlighting";
      return {
        ...state,
        rows,
        highlighted: { teamId: row.teamId, problemId: pendingCell.problemId },
        stepCount: state.stepCount + 1,
        lastEvent: {
          kind: "highlight",
          teamId: row.teamId,
          teamName: row.teamName,
          letter: pendingCell.letter,
          rank: row.rank,
        },
      };
    }

    row.finalized = true;
    const anyLeft = rows.some((r) => !r.finalized);
    return {
      ...state,
      rows,
      highlighted: null,
      done: !anyLeft,
      stepCount: state.stepCount + 1,
      lastEvent: {
        kind: "finalize",
        teamId: row.teamId,
        teamName: row.teamName,
        rank: row.rank,
        solved: row.solved,
        penalty: row.penalty,
      },
    };
  }

  return { ...state, done: true };
}

/**
 * Built-in realistic 14-team PSUT ICPC closing-ceremony rehearsal dataset for `--demo`.
 */
export function buildDemoContestData() {
  const startIso = "2026-04-10T09:00:00.000Z";
  const problems = [
    { id: "A", letter: "A", title: "Amman Grid", ordinal: 1, balloonColor: "#ef4444" },
    { id: "B", letter: "B", title: "Binary Bridge", ordinal: 2, balloonColor: "#3b82f6" },
    { id: "C", letter: "C", title: "Cedar Paths", ordinal: 3, balloonColor: "#22c55e" },
    { id: "D", letter: "D", title: "Desert Graph", ordinal: 4, balloonColor: "#f59e0b" },
    { id: "E", letter: "E", title: "Echo Queries", ordinal: 5, balloonColor: "#a855f7" },
    { id: "F", letter: "F", title: "Falcon Flow", ordinal: 6, balloonColor: "#ec4899" },
    { id: "G", letter: "G", title: "Golden DP", ordinal: 7, balloonColor: "#06b6d4" },
    { id: "H", letter: "H", title: "Hash Collisions", ordinal: 8, balloonColor: "#84cc16" },
  ];
  const teams = [
    { id: "t1", name: "PSUT Falcons", affiliation: "PSUT", organizationId: "psut", groupIds: ["official"], category: "official", hidden: false },
    { id: "t2", name: "SegTree Wizards", affiliation: "PSUT", organizationId: "psut", groupIds: ["official"], category: "official", hidden: false },
    { id: "t3", name: "Bitmask Bandits", affiliation: "JUST", organizationId: "just", groupIds: ["official"], category: "official", hidden: false },
    { id: "t4", name: "Amman Automata", affiliation: "UJ", organizationId: "uj", groupIds: ["official"], category: "official", hidden: false },
    { id: "t5", name: "Lazy Propagation", affiliation: "PSUT", organizationId: "psut", groupIds: ["official"], category: "official", hidden: false },
    { id: "t6", name: "Suffix Ninjas", affiliation: "GJU", organizationId: "gju", groupIds: ["official"], category: "official", hidden: false },
    { id: "t7", name: "DP Dreamers", affiliation: "PSUT", organizationId: "psut", groupIds: ["official"], category: "official", hidden: false },
    { id: "t8", name: "Red-Black Knights", affiliation: "JUST", organizationId: "just", groupIds: ["official"], category: "official", hidden: false },
    { id: "t9", name: "Trie Harder", affiliation: "HTU", organizationId: "htu", groupIds: ["official"], category: "official", hidden: false },
    { id: "t10", name: "Graph Walkers", affiliation: "UJ", organizationId: "uj", groupIds: ["official"], category: "official", hidden: false },
    { id: "t11", name: "O(N log N) Club", affiliation: "PSUT", organizationId: "psut", groupIds: ["official"], category: "official", hidden: false },
    { id: "t12", name: "Zero Indexed", affiliation: "YU", organizationId: "yu", groupIds: ["official"], category: "official", hidden: false },
    { id: "t13", name: "Hello TLE", affiliation: "HU", organizationId: "hu", groupIds: ["official"], category: "official", hidden: false },
    { id: "t14", name: "Byte Builders", affiliation: "PSUT", organizationId: "psut", groupIds: ["official"], category: "official", hidden: false },
  ];

  const rawSubs = [
    ["t1", "A", 11, "AC"], ["t1", "B", 38, "AC"], ["t1", "C", 82, "AC"], ["t1", "D", 145, "WA"], ["t1", "D", 162, "AC"], ["t1", "E", 215, "AC"],
    ["t2", "A", 14, "AC"], ["t2", "B", 33, "AC"], ["t2", "C", 96, "AC"], ["t2", "D", 174, "AC"], ["t2", "F", 222, "AC"],
    ["t3", "A", 9, "AC"], ["t3", "B", 49, "AC"], ["t3", "C", 110, "WA"], ["t3", "C", 124, "AC"], ["t3", "E", 198, "AC"],
    ["t4", "A", 18, "AC"], ["t4", "B", 55, "AC"], ["t4", "C", 130, "AC"], ["t4", "D", 205, "AC"],
    ["t5", "A", 20, "AC"], ["t5", "B", 61, "AC"], ["t5", "C", 140, "AC"], ["t5", "E", 230, "AC"],
    ["t6", "A", 15, "AC"], ["t6", "B", 72, "AC"], ["t6", "D", 190, "AC"],
    ["t7", "A", 24, "AC"], ["t7", "B", 84, "AC"], ["t7", "C", 178, "AC"],
    ["t8", "A", 27, "AC"], ["t8", "B", 95, "AC"], ["t8", "C", 210, "AC"],
    ["t9", "A", 31, "AC"], ["t9", "B", 118, "AC"],
    ["t10", "A", 36, "AC"], ["t10", "B", 132, "AC"],
    ["t11", "A", 42, "AC"], ["t11", "B", 154, "AC"],
    ["t12", "A", 51, "AC"],
    ["t13", "A", 65, "AC"],
    ["t14", "A", 78, "AC"],
    ["t5", "D", 252, "AC"], ["t5", "F", 278, "WA"], ["t5", "F", 291, "AC"], ["t5", "G", 297, "AC"],
    ["t3", "D", 248, "AC"], ["t3", "F", 285, "AC"],
    ["t2", "E", 261, "AC"], ["t2", "G", 294, "TLE"],
    ["t1", "F", 255, "WA"], ["t1", "F", 271, "AC"], ["t1", "H", 296, "WA"],
    ["t4", "E", 268, "AC"], ["t4", "F", 292, "WA"],
    ["t6", "C", 249, "AC"], ["t6", "E", 282, "AC"],
    ["t7", "D", 259, "AC"], ["t7", "E", 295, "WA"],
    ["t8", "D", 275, "TLE"],
    ["t9", "C", 254, "AC"], ["t9", "D", 288, "AC"],
    ["t10", "C", 264, "WA"], ["t10", "C", 283, "AC"],
    ["t11", "C", 279, "WA"],
    ["t12", "B", 247, "AC"], ["t12", "C", 289, "AC"],
    ["t13", "B", 266, "AC"],
    ["t14", "B", 290, "WA"],
  ];

  const submissions = rawSubs.map(([teamId, problemId, min, verdict], idx) => ({
    id: `demo-${idx + 1}`,
    teamId,
    problemId,
    timeSec: Number(min) * 60 + ((idx * 17) % 50),
    verdict,
  }));

  return {
    format: "demo",
    contest: {
      id: "psut-demo-2026",
      title: "PSUT Spring ICPC 2026 (Stage Rehearsal)",
      durationSec: 5 * 3600,
      freezeDurationSec: 3600,
      penaltyMin: 20,
      startTimeIso: startIso,
    },
    judgementTypes: new Map([
      ["AC", { id: "AC", solved: true, penalty: false }],
      ["WA", { id: "WA", solved: false, penalty: true }],
      ["TLE", { id: "TLE", solved: false, penalty: true }],
      ["CE", { id: "CE", solved: false, penalty: false }],
    ]),
    groups: [{ id: "official", name: "Official Teams", hidden: false }],
    problems,
    teams,
    submissions,
  };
}
