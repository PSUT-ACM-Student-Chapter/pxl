/**
 * Pure validation, parsing, and status helpers for Arena Team Coaching (Phase 2).
 * Zero DB or Next.js imports so unit tests run directly via `node --test`.
 */

export type TeamAssignmentKind = "problem" | "gym" | "link";
export type TeamNoteVisibility = "shared" | "coach_only";
export type TeamAssignmentState = "done" | "overdue" | "open";

const MAX_TITLE_LEN = 120;
const MAX_NOTE_LEN = 1200;
const MAX_GOAL_LEN = 160;
const MAX_ASSIGNMENT_NOTE_LEN = 400;

/** Allow only http(s) URLs; reject javascript:, data:, etc. */
export function normalizeSafeHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Parse a Codeforces problem key or URL into Arena's canonical `"<contestId>-<index>"`
 * format (matching `solves.problemKey`) plus a canonical URL.
 *
 * Accepts:
 * - `1950E` or `1950-E` or `104128C2`
 * - `https://codeforces.com/contest/1950/problem/E`
 * - `https://codeforces.com/problemset/problem/1950/E`
 * - `https://codeforces.com/gym/104128/problem/A`
 */
export function parseCodeforcesProblemRef(raw: string | null | undefined): {
  problemKey: string;
  url: string;
  isGym: boolean;
} | null {
  const s = (raw ?? "").trim();
  if (!s) return null;

  const urlMatch = s.match(
    /^https?:\/\/(?:www\.)?codeforces\.com\/(?:(contest|gym)\/(\d+)\/problem\/([A-Za-z]\d?)|problemset\/problem\/(\d+)\/([A-Za-z]\d?))(?:[/?#].*)?$/i,
  );
  if (urlMatch) {
    const contestId = Number(urlMatch[2] ?? urlMatch[4]);
    const index = (urlMatch[3] ?? urlMatch[5]).toUpperCase();
    const isGym = urlMatch[1]?.toLowerCase() === "gym" || contestId >= 100000;
    const url = isGym
      ? `https://codeforces.com/gym/${contestId}/problem/${index}`
      : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
    return { problemKey: `${contestId}-${index}`, url, isGym };
  }

  const keyMatch = s.match(/^(\d{1,7})[-\s]?([A-Za-z]\d?)$/);
  if (keyMatch) {
    const contestId = Number(keyMatch[1]);
    const index = keyMatch[2].toUpperCase();
    if (!Number.isFinite(contestId) || contestId <= 0) return null;
    const isGym = contestId >= 100000;
    const url = isGym
      ? `https://codeforces.com/gym/${contestId}/problem/${index}`
      : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
    return { problemKey: `${contestId}-${index}`, url, isGym };
  }

  return null;
}

export interface ValidatedTeamAssignment {
  kind: TeamAssignmentKind;
  title: string;
  problemKey: string | null;
  url: string | null;
  note: string | null;
  dueAt: Date | null;
}

export function validateTeamAssignmentInput(raw: {
  kind?: string | null;
  title?: string | null;
  problemOrUrl?: string | null;
  note?: string | null;
  dueDate?: string | null;
}): { ok: true; data: ValidatedTeamAssignment } | { ok: false; error: string } {
  const kind: TeamAssignmentKind =
    raw.kind === "gym" ? "gym" : raw.kind === "link" ? "link" : "problem";

  const rawRef = (raw.problemOrUrl ?? "").trim();
  const rawTitle = (raw.title ?? "").trim();
  const rawNote = (raw.note ?? "").trim();

  if (rawNote.length > MAX_ASSIGNMENT_NOTE_LEN) {
    return { ok: false, error: `Instructions must be at most ${MAX_ASSIGNMENT_NOTE_LEN} characters.` };
  }

  let dueAt: Date | null = null;
  const dueStr = (raw.dueDate ?? "").trim();
  if (dueStr) {
    // HTML <input type="date"> produces YYYY-MM-DD; set end-of-day UTC so deadlines feel fair.
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dueStr)
      ? new Date(`${dueStr}T23:59:59Z`)
      : new Date(dueStr);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: "Invalid due date." };
    }
    dueAt = parsed;
  }

  if (kind === "problem") {
    const parsed = parseCodeforcesProblemRef(rawRef);
    if (!parsed) {
      return {
        ok: false,
        error: "Enter a Codeforces problem key (e.g. 1950E, 104128A) or Codeforces problem URL.",
      };
    }
    const title = (rawTitle || `CF ${parsed.problemKey}`).slice(0, MAX_TITLE_LEN);
    return {
      ok: true,
      data: {
        kind: "problem",
        title,
        problemKey: parsed.problemKey,
        url: parsed.url,
        note: rawNote || null,
        dueAt,
      },
    };
  }

  const safeUrl = rawRef ? normalizeSafeHttpUrl(rawRef) : null;
  if (rawRef && !safeUrl) {
    return { ok: false, error: "URL must start with http:// or https://." };
  }
  if (rawTitle.length < 2) {
    return { ok: false, error: "Title must be at least 2 characters." };
  }
  if (rawTitle.length > MAX_TITLE_LEN) {
    return { ok: false, error: `Title must be at most ${MAX_TITLE_LEN} characters.` };
  }

  return {
    ok: true,
    data: {
      kind,
      title: rawTitle,
      problemKey: null,
      url: safeUrl,
      note: rawNote || null,
      dueAt,
    },
  };
}

export function validateTeamGoalInput(raw: {
  title?: string | null;
  dueDate?: string | null;
}): { ok: true; data: { title: string; dueAt: Date | null } } | { ok: false; error: string } {
  const title = (raw.title ?? "").trim();
  if (title.length < 2) return { ok: false, error: "Goal must be at least 2 characters." };
  if (title.length > MAX_GOAL_LEN) {
    return { ok: false, error: `Goal must be at most ${MAX_GOAL_LEN} characters.` };
  }
  let dueAt: Date | null = null;
  const dueStr = (raw.dueDate ?? "").trim();
  if (dueStr) {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dueStr)
      ? new Date(`${dueStr}T23:59:59Z`)
      : new Date(dueStr);
    if (Number.isNaN(parsed.getTime())) return { ok: false, error: "Invalid due date." };
    dueAt = parsed;
  }
  return { ok: true, data: { title, dueAt } };
}

export function validateTeamNoteInput(raw: {
  body?: string | null;
  visibility?: string | null;
}): { ok: true; data: { body: string; visibility: TeamNoteVisibility } } | { ok: false; error: string } {
  const body = (raw.body ?? "").trim();
  if (body.length < 2) return { ok: false, error: "Note must be at least 2 characters." };
  if (body.length > MAX_NOTE_LEN) {
    return { ok: false, error: `Note must be at most ${MAX_NOTE_LEN} characters.` };
  }
  const visibility: TeamNoteVisibility = raw.visibility === "coach_only" ? "coach_only" : "shared";
  return { ok: true, data: { body, visibility } };
}

/**
 * Determine whether a team assignment is done, overdue, or open.
 * A team problem is considered done if manually marked done OR at least one teammate solved it.
 */
export function computeTeamAssignmentState(params: {
  doneAt: Date | null;
  dueAt: Date | null;
  solvedCount: number;
  nowMs: number;
}): TeamAssignmentState {
  if (params.doneAt || params.solvedCount > 0) return "done";
  if (params.dueAt && params.dueAt.getTime() < params.nowMs) return "overdue";
  return "open";
}
