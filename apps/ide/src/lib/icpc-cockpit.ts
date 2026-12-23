// Client-side ICPC Contest Cockpit helpers for PXL IDE:
// URL hash handoff (#icpc=<slug>&icpc-token=<token>), countdown formatting,
// problem verdict mapping, and resilient typed Arena ICPC API calls.

import type { IdeContestRestrictions } from "./contest-mode";
import type { IcpcProblemStatement } from "./icpc-statement";

export const ICPC_SESSION_KEY = "pxl-ide:icpc-session";

export type IcpcSessionCreds = {
  slug: string;
  token: string;
  initialProblemLetter?: string;
};

export type IcpcSample = {
  name: string;
  input: string;
  output: string;
};

export type IcpcProblemInfo = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  statementVersion: number;
  hasStatementPdf: boolean;
  hasStatementText?: boolean;
  samples: IcpcSample[];
  solvedCount?: number | null;
  attemptedCount?: number | null;
};

export type IcpcSubmissionInfo = {
  id: string;
  problemId: string;
  problemLetter: string;
  language: string;
  verdict: string;
  maxRunTimeMs: number | null;
  contestTime: string;
  time: string;
};

export type IcpcAnnouncementItem = {
  id: string;
  severity: "info" | "warning" | "urgent";
  text: string;
  createdAt: string;
};

export type IcpcContestState = {
  ok: true;
  degraded?: boolean;
  solveStatsDegraded?: boolean;
  serverNowMs: number;
  contest: {
    id: string;
    slug: string;
    shortCode: string;
    title: string;
    status: string;
    isFrozen: boolean;
    contestLockdown?: boolean;
    idePolicy: "strict_ide" | "open_ide";
    ideRestrictions?: Partial<IdeContestRestrictions>;
    judgingMode?: "auto" | "auto_manual";
    allowScoreboard?: boolean;
    allowClarifications?: boolean;
    upsolving?: {
      active: boolean;
      enabled: boolean;
      codeforcesUrl: string | null;
      note: string | null;
    };
    blockPostAcSubmissions?: boolean;
    showSubmissionDetails?: boolean;
    submissionCooldownSec?: number;
    announcements?: IcpcAnnouncementItem[];
    startsAt: string;
    endsAt: string;
  };
  actor: {
    teamId: string | null;
    teamName: string | null;
    lab: string | null;
    seat: string | null;
    isStaff: boolean;
    canViewSubmissionDetails?: boolean;
  };
  problems: IcpcProblemInfo[];
  problemVerdicts?: Record<string, "AC" | "PENDING" | "ATTEMPTED">;
  submissions: IcpcSubmissionInfo[];
};

export type IcpcStateFetchResult =
  | { ok: true; notModified: true; etag: string | null; serverNowMs: number | null }
  | { ok: true; notModified: false; etag: string | null; serverNowMs: number | null; data: IcpcContestState }
  | { ok: false; status: "unauthorized" | "error" };

export type IcpcClarificationsFetchResult =
  | { ok: true; notModified: true; etag: string | null; serverNowMs: number | null }
  | {
      ok: true;
      notModified: false;
      etag: string | null;
      serverNowMs: number | null;
      data: IcpcClarificationItem[];
      degraded?: boolean;
    }
  | { ok: false };

export type IcpcScoreboardFetchResult =
  | { ok: true; notModified: true; etag: string | null; serverNowMs: number | null }
  | { ok: true; notModified: false; etag: string | null; serverNowMs: number | null; data: IcpcScoreboardData }
  | { ok: false };

export type IcpcClarificationItem = {
  id: string;
  fromJudge: boolean;
  isBroadcast: boolean;
  problemLetter: string | null;
  text: string;
  time: string;
  contestTime: string;
  replyToId: string | null;
};

export type IcpcScoreboardData = {
  ok: true;
  degraded?: boolean;
  isFrozen: boolean;
  contestTime?: string;
  problems: Array<{ id: string; letter: string; balloonColor: string }>;
  rows: Array<{
    rank: number;
    teamId: string;
    teamName: string;
    affiliation: string | null;
    isMe: boolean;
    solved: number;
    penalty: number;
    problems: Array<{
      letter: string;
      solved: boolean;
      attempts: number;
      pending: number;
      time: number | null;
      firstToSolve: boolean;
    }>;
  }>;
};

/** Parse `#icpc=<slug>&icpc-token=<token>[&icpc-problem=<letter>]` from location.hash if present. */
export function parseIcpcHash(hash: string): IcpcSessionCreds | null {
  const clean = hash.replace(/^#/, "");
  if (!clean.includes("icpc=") || !clean.includes("icpc-token=")) return null;
  const params = new URLSearchParams(clean);
  const slug = params.get("icpc")?.trim().toLowerCase();
  const token = params.get("icpc-token")?.trim();
  const initialProblemLetter = params
    .get("icpc-problem")
    ?.trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  if (!slug || !token) return null;
  return initialProblemLetter ? { slug, token, initialProblemLetter } : { slug, token };
}

/** Extract the problem letter from an IDE virtual folder path like `icpc/<slug>/<letter>`. */
export function extractIcpcProblemLetterFromFolder(slug: string, folder: string | null | undefined): string | null {
  if (!folder) return null;
  const prefix = `icpc/${slug.trim().toLowerCase()}/`;
  const normalized = folder.replace(/^\/+|\/+$/g, "");
  if (!normalized.toLowerCase().startsWith(prefix)) return null;
  const rest = normalized.slice(prefix.length).split("/")[0]?.trim();
  return rest ? rest.toUpperCase() : null;
}

export function loadSavedIcpcSession(): IcpcSessionCreds | null {
  try {
    const raw = localStorage.getItem(ICPC_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IcpcSessionCreds>;
    if (typeof parsed.slug === "string" && typeof parsed.token === "string" && parsed.slug && parsed.token) {
      return { slug: parsed.slug, token: parsed.token };
    }
  } catch {}
  return null;
}

export function saveIcpcSession(creds: IcpcSessionCreds | null): void {
  try {
    if (!creds) localStorage.removeItem(ICPC_SESSION_KEY);
    else localStorage.setItem(ICPC_SESSION_KEY, JSON.stringify({ slug: creds.slug, token: creds.token }));
  } catch {}
}

/** Map problemId -> aggregate status ("AC" | "PENDING" | "ATTEMPTED"). */
export function problemVerdictMap(
  submissions: readonly Pick<IcpcSubmissionInfo, "problemId" | "verdict">[],
): Map<string, "AC" | "PENDING" | "ATTEMPTED"> {
  const map = new Map<string, "AC" | "PENDING" | "ATTEMPTED">();
  for (const s of submissions) {
    const prev = map.get(s.problemId);
    if (prev === "AC") continue;
    const v = s.verdict.toUpperCase();
    if (v === "AC") {
      map.set(s.problemId, "AC");
    } else if (v === "PENDING" || v === "QUEUED" || v === "RUNNING" || v === "AWAITING_REVIEW") {
      map.set(s.problemId, "PENDING");
    } else if (!prev) {
      map.set(s.problemId, "ATTEMPTED");
    }
  }
  return map;
}

/** Format remaining milliseconds as HH:MM:SS (clamped at 00:00:00). */
export function formatCountdownMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

function authHeaders(token: string, json = false, etag?: string | null): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(etag ? { "If-None-Match": etag } : {}),
  };
}

function parseServerNowMs(res: Response): number | null {
  const raw = res.headers.get("X-Server-Now-Ms");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function readEtag(res: Response, fallback?: string | null): string | null {
  return res.headers.get("ETag") ?? fallback ?? null;
}

export const ICPC_STATE_CACHE_PREFIX = "pxl:icpc:state:";
export const ICPC_STMT_CACHE_PREFIX = "pxl:icpc:stmt:";
export const MAX_CACHED_STATEMENTS = 20;
export const MAX_CACHED_STATEMENT_CHARS = 256 * 1024;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function getSessionStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function getLocalStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Non-secret 8-char hex tag of the team session token so shared lab PCs isolate cached state per team. */
export function icpcTokenScope(token?: string | null): string {
  if (!token) return "anon";
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function icpcStateCacheKey(slug: string, token?: string | null): string {
  const base = `${ICPC_STATE_CACHE_PREFIX}${slug.trim().toLowerCase()}`;
  return token ? `${base}:${icpcTokenScope(token)}` : base;
}

export function icpcLastSubCacheKey(slug: string, token?: string | null): string {
  return `pxl:icpc:lastsub:${slug.trim().toLowerCase()}:${icpcTokenScope(token)}`;
}

export function loadCachedIcpcState(
  slug: string,
  storage?: StorageLike | null,
  token?: string | null,
): IcpcContestState | null {
  const store = getSessionStorage(storage);
  if (!store || !slug.trim()) return null;
  try {
    const raw = store.getItem(icpcStateCacheKey(slug, token));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IcpcContestState> | null;
    if (
      parsed &&
      parsed.ok === true &&
      parsed.contest &&
      typeof parsed.contest.slug === "string" &&
      Array.isArray(parsed.problems) &&
      Array.isArray(parsed.submissions)
    ) {
      return parsed as IcpcContestState;
    }
  } catch {
    // ignore malformed or inaccessible storage
  }
  return null;
}

export function saveCachedIcpcState(
  slug: string,
  state: IcpcContestState,
  storage?: StorageLike | null,
  token?: string | null,
): boolean {
  const store = getSessionStorage(storage);
  if (!store || !slug.trim() || state.degraded) return false;
  try {
    store.setItem(icpcStateCacheKey(slug, token), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearCachedIcpcState(slug: string, storage?: StorageLike | null, token?: string | null): void {
  const store = getSessionStorage(storage);
  if (!store || !slug.trim()) return;
  try {
    store.removeItem(icpcStateCacheKey(slug, token));
    store.removeItem(icpcLastSubCacheKey(slug, token));
  } catch {
    // ignore
  }
}

export function icpcStatementCacheKey(slug: string, problemId: string, statementVersion: number): string {
  return `${ICPC_STMT_CACHE_PREFIX}${slug.trim().toLowerCase()}:${problemId.trim()}:v${statementVersion}`;
}

type CachedStatementRecord = {
  cachedAtMs: number;
  statement: IcpcProblemStatement;
};

export function loadCachedIcpcStatement(
  slug: string,
  problemId: string,
  statementVersion: number,
  storage?: StorageLike | null,
): IcpcProblemStatement | null {
  const store = getLocalStorage(storage);
  if (!store || !slug.trim() || !problemId.trim()) return null;
  try {
    const raw = store.getItem(icpcStatementCacheKey(slug, problemId, statementVersion));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedStatementRecord> | null;
    if (parsed && parsed.statement && typeof parsed.statement === "object") {
      return parsed.statement;
    }
  } catch {
    // ignore malformed or inaccessible storage
  }
  return null;
}

function listCachedStatementKeys(store: StorageLike): Array<{ key: string; cachedAtMs: number }> {
  const entries: Array<{ key: string; cachedAtMs: number }> = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key || !key.startsWith(ICPC_STMT_CACHE_PREFIX)) continue;
    let cachedAtMs = 0;
    try {
      const raw = store.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { cachedAtMs?: unknown } | null;
        if (typeof parsed?.cachedAtMs === "number" && Number.isFinite(parsed.cachedAtMs)) {
          cachedAtMs = parsed.cachedAtMs;
        }
      }
    } catch {
      cachedAtMs = 0;
    }
    entries.push({ key, cachedAtMs });
  }
  entries.sort((a, b) => a.cachedAtMs - b.cachedAtMs);
  return entries;
}

export function saveCachedIcpcStatement(
  slug: string,
  problemId: string,
  statementVersion: number,
  statement: IcpcProblemStatement,
  nowMs = Date.now(),
  storage?: StorageLike | null,
): boolean {
  const store = getLocalStorage(storage);
  if (!store || !slug.trim() || !problemId.trim()) return false;
  const targetKey = icpcStatementCacheKey(slug, problemId, statementVersion);
  const problemPrefix = `${ICPC_STMT_CACHE_PREFIX}${slug.trim().toLowerCase()}:${problemId.trim()}:v`;
  const serialized = JSON.stringify({ cachedAtMs: nowMs, statement } satisfies CachedStatementRecord);
  if (serialized.length > MAX_CACHED_STATEMENT_CHARS) return false;

  try {
    // Evict older statement versions for this same problem first.
    const existing = listCachedStatementKeys(store);
    const remaining: Array<{ key: string; cachedAtMs: number }> = [];
    for (const entry of existing) {
      if (entry.key !== targetKey && entry.key.startsWith(problemPrefix)) {
        store.removeItem(entry.key);
      } else if (entry.key !== targetKey) {
        remaining.push(entry);
      }
    }
    // Enforce bounded cache size by evicting oldest cached statements.
    while (remaining.length >= MAX_CACHED_STATEMENTS) {
      const oldest = remaining.shift();
      if (oldest) store.removeItem(oldest.key);
    }
    try {
      store.setItem(targetKey, serialized);
      return true;
    } catch {
      // On QuotaExceededError, evict half of remaining cached statements and retry once.
      const toDrop = Math.max(1, Math.ceil(remaining.length / 2));
      for (let i = 0; i < toDrop && remaining.length > 0; i++) {
        const oldest = remaining.shift();
        if (oldest) store.removeItem(oldest.key);
      }
      store.setItem(targetKey, serialized);
      return true;
    }
  } catch {
    return false;
  }
}

export function buildIcpcStatementUrl(
  arenaOrigin: string,
  slug: string,
  problemId: string,
  statementVersion: number,
  format?: "json" | "pdf",
): string {
  const base = `${arenaOrigin}/api/icpc/${encodeURIComponent(slug)}/problems/${encodeURIComponent(problemId)}/statement`;
  const v = encodeURIComponent(String(statementVersion));
  return format === "json" ? `${base}?format=json&v=${v}` : `${base}?v=${v}`;
}

export async function fetchIcpcState(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  etag?: string | null,
): Promise<IcpcStateFetchResult> {
  try {
    const res = await fetch(`${arenaOrigin}/api/icpc/${encodeURIComponent(creds.slug)}/state`, {
      headers: authHeaders(creds.token, false, etag),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, status: "unauthorized" };
    if (res.status === 304) {
      return {
        ok: true,
        notModified: true,
        etag: readEtag(res, etag),
        serverNowMs: parseServerNowMs(res),
      };
    }
    if (!res.ok) return { ok: false, status: "error" };
    const data = (await res.json()) as IcpcContestState;
    return data.ok
      ? {
          ok: true,
          notModified: false,
          etag: readEtag(res),
          serverNowMs: parseServerNowMs(res) ?? data.serverNowMs,
          data,
        }
      : { ok: false, status: "error" };
  } catch {
    return { ok: false, status: "error" };
  }
}

export async function fetchIcpcStatementBlobUrl(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  problemId: string,
  version: number,
): Promise<string | null> {
  try {
    const res = await fetch(buildIcpcStatementUrl(arenaOrigin, creds.slug, problemId, version, "pdf"), {
      headers: authHeaders(creds.token),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function fetchIcpcStatementJson(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  problemId: string,
  version: number,
): Promise<IcpcProblemStatement | null> {
  try {
    const res = await fetch(buildIcpcStatementUrl(arenaOrigin, creds.slug, problemId, version, "json"), {
      headers: authHeaders(creds.token),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; statement?: IcpcProblemStatement };
    return data.ok && data.statement ? data.statement : null;
  } catch {
    return null;
  }
}

export async function submitIcpcSolution(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  payload: {
    problemId: string;
    language: "cpp" | "java" | "python";
    code: string;
    filename?: string;
    allowDuplicate?: boolean;
    clientDedupKey?: string;
  },
): Promise<
  | { ok: true; submission: IcpcSubmissionInfo; cooldownSec?: number; deduplicated?: boolean }
  | { ok: false; error: string; retryAfterSec?: number; networkError?: boolean }
> {
  const clientDedupKey =
    payload.clientDedupKey ||
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `ide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  try {
    const res = await fetch(`${arenaOrigin}/api/icpc/${encodeURIComponent(creds.slug)}/submit`, {
      method: "POST",
      headers: authHeaders(creds.token, true),
      body: JSON.stringify({ ...payload, clientDedupKey }),
    });
    const data = (await res.json().catch(() => null)) as
      | { ok: true; submission: IcpcSubmissionInfo; cooldownSec?: number; deduplicated?: boolean }
      | { ok: false; error?: string; retryAfterSec?: number }
      | null;
    if (!res.ok || !data || !data.ok) {
      const isGatewayErr = res.status >= 502 && res.status <= 504;
      return {
        ok: false,
        error:
          (data && !data.ok && typeof data.error === "string" && data.error) ||
          `Server returned ${res.status}.`,
        ...(data && !data.ok && data.retryAfterSec !== undefined ? { retryAfterSec: data.retryAfterSec } : {}),
        ...(isGatewayErr ? { networkError: true } : {}),
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      networkError: true,
      error: "Network error — could not reach Arena to submit.",
    };
  }
}

export async function fetchIcpcClarifications(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  etag?: string | null,
): Promise<IcpcClarificationsFetchResult> {
  try {
    const res = await fetch(`${arenaOrigin}/api/icpc/${encodeURIComponent(creds.slug)}/clarifications`, {
      headers: authHeaders(creds.token, false, etag),
    });
    if (res.status === 304) {
      return {
        ok: true,
        notModified: true,
        etag: readEtag(res, etag),
        serverNowMs: parseServerNowMs(res),
      };
    }
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as {
      ok: boolean;
      degraded?: boolean;
      clarifications?: IcpcClarificationItem[];
    };
    return data.ok
      ? {
          ok: true,
          notModified: false,
          etag: readEtag(res),
          serverNowMs: parseServerNowMs(res),
          data: data.clarifications ?? [],
          degraded: Boolean(data.degraded),
        }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function postIcpcClarification(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  payload: { text: string; problemId?: string | null },
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${arenaOrigin}/api/icpc/${encodeURIComponent(creds.slug)}/clarifications`, {
      method: "POST",
      headers: authHeaders(creds.token, true),
      body: JSON.stringify(payload),
    });
    return (await res.json().catch(() => ({ ok: false, error: `Server returned ${res.status}.` }))) as {
      ok: boolean;
      error?: string;
    };
  } catch {
    return { ok: false, error: "Network error — could not send clarification." };
  }
}

export async function fetchIcpcScoreboard(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  etag?: string | null,
): Promise<IcpcScoreboardFetchResult> {
  try {
    const res = await fetch(`${arenaOrigin}/api/icpc/${encodeURIComponent(creds.slug)}/scoreboard`, {
      headers: authHeaders(creds.token, false, etag),
    });
    if (res.status === 304) {
      return {
        ok: true,
        notModified: true,
        etag: readEtag(res, etag),
        serverNowMs: parseServerNowMs(res),
      };
    }
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as IcpcScoreboardData;
    return data.ok
      ? {
          ok: true,
          notModified: false,
          etag: readEtag(res),
          serverNowMs: parseServerNowMs(res),
          data,
        }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

export type IcpcClarificationThread = {
  id: string;
  kind: "question" | "broadcast";
  problemLetter: string | null;
  text: string;
  time: string;
  contestTime: string;
  isBroadcast: boolean;
  replies: IcpcClarificationItem[];
};

function parseIsoMs(iso: string): number {
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
}

/** Group team questions with their judge answer(s) into unified Q&A pairs + standalone broadcasts. */
export function groupIcpcClarifications(
  items: readonly IcpcClarificationItem[],
): IcpcClarificationThread[] {
  const questionsById = new Map<string, IcpcClarificationItem>();
  for (const c of items) {
    if (!c.fromJudge) questionsById.set(c.id, c);
  }

  const repliesByQ = new Map<string, IcpcClarificationItem[]>();
  const standalone: IcpcClarificationItem[] = [];

  for (const c of items) {
    if (!c.fromJudge) continue;
    if (c.replyToId && questionsById.has(c.replyToId)) {
      const list = repliesByQ.get(c.replyToId) ?? [];
      list.push(c);
      repliesByQ.set(c.replyToId, list);
    } else {
      standalone.push(c);
    }
  }

  const threads: IcpcClarificationThread[] = [];
  for (const q of questionsById.values()) {
    const replies = (repliesByQ.get(q.id) ?? []).sort((a, b) => parseIsoMs(a.time) - parseIsoMs(b.time));
    threads.push({
      id: q.id,
      kind: "question",
      problemLetter: q.problemLetter,
      text: q.text,
      time: q.time,
      contestTime: q.contestTime,
      isBroadcast: false,
      replies,
    });
  }
  for (const s of standalone) {
    threads.push({
      id: s.id,
      kind: "broadcast",
      problemLetter: s.problemLetter,
      text: s.text,
      time: s.time,
      contestTime: s.contestTime,
      isBroadcast: s.isBroadcast,
      replies: [],
    });
  }
  return threads.sort((a, b) => parseIsoMs(b.time) - parseIsoMs(a.time));
}

export async function requestIcpcCodePrint(
  arenaOrigin: string,
  creds: IcpcSessionCreds,
  payload: { code: string; language: string; filename?: string },
): Promise<
  | {
      ok: true;
      cooldownSec?: number;
      job: { id: string; filename: string; lineCount: number; pages: number; status: string };
    }
  | { ok: false; error: string; retryAfterSec?: number }
> {
  try {
    const res = await fetch(`${arenaOrigin}/api/icpc/${encodeURIComponent(creds.slug)}/print-jobs`, {
      method: "POST",
      headers: authHeaders(creds.token, true),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      cooldownSec?: number;
      retryAfterSec?: number;
      job?: { id: string; filename: string; lineCount: number; pages: number; status: string };
    };
    if (res.ok && data.ok && data.job) {
      return { ok: true, cooldownSec: data.cooldownSec, job: data.job };
    }
    return {
      ok: false,
      error: data.error || `Print request failed (HTTP ${res.status}).`,
      retryAfterSec: data.retryAfterSec,
    };
  } catch {
    return { ok: false, error: "Network error sending print request." };
  }
}

export function sortIdeProblems<T extends { letter: string; solvedCount?: number | null }>(
  problems: ReadonlyArray<T>,
  sort: "letter" | "solves_desc",
  allowSolveCounts: boolean,
): T[] {
  const copy = [...problems];
  const byLetter = (a: T, b: T) =>
    a.letter.localeCompare(b.letter, undefined, { numeric: true, sensitivity: "base" });
  if (!allowSolveCounts || sort === "letter") {
    return copy.sort(byLetter);
  }
  return copy.sort((a, b) => {
    const diff = (b.solvedCount ?? 0) - (a.solvedCount ?? 0);
    return diff !== 0 ? diff : byLetter(a, b);
  });
}
