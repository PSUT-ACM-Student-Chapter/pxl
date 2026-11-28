import { gunzipSync, gzipSync } from "node:zlib";

// Pure rules for PXL IDE Contest Mode: event types, calibrated anti-cheat
// suspicion scoring (green / yellow / red), plain-English explanations, and
// compact gzip archival serialization.

export const IDE_CONTEST_EVENT_TYPES = [
  "external_paste",
  "cross_tab_ide_paste",
  "internal_paste",
  "code_burst",
  "tab_switch",
  "window_blur",
  "upload_attempt",
  "share_import",
  "devtools_open",
  "template_insert",
  "code_run",
  "session_join",
] as const;

export type IdeContestEventType = (typeof IDE_CONTEST_EVENT_TYPES)[number];
export type IdeContestSeverity = "info" | "low" | "medium" | "high" | "critical";
export type IdeContestVerdict = "green" | "yellow" | "red";

export type IdeContestEventMeta = {
  chars?: number;
  lines?: number;
  snippet?: string;
  blurGapMs?: number;
  awayMs?: number;
  fileName?: string;
  language?: string;
  templateName?: string;
  reason?: string;
};

export type IdeContestEventInput = {
  type: IdeContestEventType;
  at?: string;
  meta?: IdeContestEventMeta;
};

export type ScoredEvent = {
  type: IdeContestEventType;
  severity: IdeContestSeverity;
  points: number;
  meta: IdeContestEventMeta;
  at: string;
};

export type ParticipantAuditSummary = {
  score: number;
  verdict: IdeContestVerdict;
  counts: Record<string, number>;
  reasons: string[];
  totalExternalPasteChars: number;
  totalCrossTabPasteChars: number;
  totalAwayMs: number;
  runCount: number;
  blurCorrelatedPastes: number;
};

const BLUR_CORRELATION_MS = 30_000;
const TAB_SWITCH_GRACE = 10;

/** Classify a single event's base severity and point value (before per-category caps). */
export function classifyEvent(input: IdeContestEventInput): { severity: IdeContestSeverity; points: number } {
  const m = input.meta ?? {};
  const chars = Math.max(0, Math.round(m.chars ?? 0));
  const lines = Math.max(0, Math.round(m.lines ?? 0));
  const blurCorrelated = typeof m.blurGapMs === "number" && m.blurGapMs >= 0 && m.blurGapMs <= BLUR_CORRELATION_MS;

  switch (input.type) {
    case "external_paste": {
      if (chars >= 250 || lines >= 10) {
        return { severity: "critical", points: blurCorrelated ? 55 : 42 };
      }
      if (chars >= 120 || lines >= 5) {
        return { severity: "high", points: blurCorrelated ? 40 : 30 };
      }
      if (chars >= 30 || lines >= 2) {
        return { severity: "medium", points: blurCorrelated ? 20 : 14 };
      }
      if (chars >= 15) {
        return { severity: "low", points: 4 };
      }
      return { severity: "info", points: 0 };
    }
    case "cross_tab_ide_paste": {
      if (chars >= 100 || lines >= 4) return { severity: "critical", points: 34 };
      if (chars >= 25 || lines >= 2) return { severity: "high", points: 20 };
      if (chars >= 15) return { severity: "medium", points: 8 };
      return { severity: "info", points: 0 };
    }
    case "code_burst": {
      if (chars >= 200 || lines >= 8) return { severity: "critical", points: 40 };
      if (chars >= 60 || lines >= 3) return { severity: "high", points: 28 };
      return { severity: "medium", points: 12 };
    }
    case "share_import":
      return { severity: "high", points: 28 };
    case "upload_attempt":
      return { severity: "high", points: 15 };
    case "devtools_open":
      return { severity: "medium", points: 8 };
    case "tab_switch":
    case "window_blur": {
      const away = Math.max(0, Math.round(m.awayMs ?? 0));
      if (away >= 180_000) return { severity: "low", points: 4 };
      return { severity: "info", points: 0 };
    }
    case "internal_paste":
    case "template_insert":
    case "code_run":
    case "session_join":
      return { severity: "info", points: 0 };
  }
}

/**
 * Evaluate a participant's full event history + device count into a 0-100
 * suspicion score, a red/yellow/green verdict, and plain-English reasons.
 *
 * Design principles:
 * - Normal Codeforces workflow (switching tabs to read problems/submit, copying
 *   inside the same file, inserting starter templates) should stay GREEN.
 * - Large external pastes (especially right after returning from another tab),
 *   cross-tab PXL IDE pastes, extension code bursts, and multi-device token
 *   sharing carry the heaviest weight.
 */
export function evaluateParticipantAudit(
  events: readonly IdeContestEventInput[],
  opts: { deviceCount?: number } = {},
): ParticipantAuditSummary {
  const counts: Record<string, number> = {};
  let totalExternalPasteChars = 0;
  let totalCrossTabPasteChars = 0;
  let totalAwayMs = 0;
  let runCount = 0;
  let blurCorrelatedPastes = 0;

  let externalPastePts = 0;
  let smallExternalPastePts = 0;
  let crossTabPts = 0;
  let burstPts = 0;
  let uploadPts = 0;
  let sharePts = 0;
  let devtoolsPts = 0;
  let longAwayPts = 0;
  let tabSwitches = 0;
  let hasCriticalBlurPaste = false;

  for (const ev of events) {
    counts[ev.type] = (counts[ev.type] ?? 0) + 1;
    const m = ev.meta ?? {};
    const chars = Math.max(0, Math.round(m.chars ?? 0));
    const lines = Math.max(0, Math.round(m.lines ?? 0));
    const awayMs = Math.max(0, Math.round(m.awayMs ?? 0));
    const blurCorrelated = typeof m.blurGapMs === "number" && m.blurGapMs >= 0 && m.blurGapMs <= BLUR_CORRELATION_MS;
    const { points } = classifyEvent(ev);

    if (ev.type === "external_paste") {
      totalExternalPasteChars += chars;
      if (blurCorrelated && (chars >= 30 || lines >= 2)) blurCorrelatedPastes++;
      if ((chars >= 250 || lines >= 10) && blurCorrelated) hasCriticalBlurPaste = true;
      if (chars < 30 && lines < 2) {
        smallExternalPastePts = Math.min(12, smallExternalPastePts + points);
      } else {
        externalPastePts += points;
      }
    } else if (ev.type === "cross_tab_ide_paste") {
      totalCrossTabPasteChars += chars;
      crossTabPts += points;
    } else if (ev.type === "code_burst") {
      burstPts += points;
    } else if (ev.type === "upload_attempt") {
      uploadPts = Math.min(30, uploadPts + points);
    } else if (ev.type === "share_import") {
      sharePts = Math.min(40, sharePts + points);
    } else if (ev.type === "devtools_open") {
      devtoolsPts = Math.min(16, devtoolsPts + points);
    } else if (ev.type === "tab_switch" || ev.type === "window_blur") {
      tabSwitches++;
      totalAwayMs += awayMs;
      if (awayMs >= 180_000) longAwayPts = Math.min(12, longAwayPts + 4);
    } else if (ev.type === "code_run") {
      runCount++;
    }
  }

  // First TAB_SWITCH_GRACE switches are free (reading problems & submitting).
  const excessSwitches = Math.max(0, tabSwitches - TAB_SWITCH_GRACE);
  const tabSwitchPts = Math.min(20, Math.round(excessSwitches * 1.5));

  const deviceCount = Math.max(1, opts.deviceCount ?? 1);
  const multiDevicePts = deviceCount >= 3 ? 60 : deviceCount === 2 ? 40 : 0;

  // Close the line-by-line paste bypass: repeated small external pastes that
  // add up to a substantial block of code still escalate the score.
  const cumulativePasteBonus =
    totalExternalPasteChars >= 400
      ? Math.max(0, 45 - externalPastePts)
      : totalExternalPasteChars >= 150
        ? Math.max(0, 24 - externalPastePts)
        : 0;

  let score =
    externalPastePts +
    smallExternalPastePts +
    cumulativePasteBonus +
    crossTabPts +
    burstPts +
    uploadPts +
    sharePts +
    devtoolsPts +
    longAwayPts +
    tabSwitchPts +
    multiDevicePts;

  if (hasCriticalBlurPaste) score = Math.max(score, 60);
  score = Math.min(100, Math.max(0, Math.round(score)));

  const verdict: IdeContestVerdict = score >= 55 ? "red" : score >= 25 ? "yellow" : "green";

  // Build concise, ordered plain-English reasons (highest-signal first).
  const reasons: string[] = [];
  if (deviceCount > 1) {
    reasons.push(`Active on ${deviceCount} devices/browsers simultaneously`);
  }
  const extCount = counts.external_paste ?? 0;
  if (extCount > 0 && totalExternalPasteChars >= 15) {
    const corrNote = blurCorrelatedPastes > 0 ? `, ${blurCorrelatedPastes} right after tab switch` : "";
    reasons.push(`${extCount} external paste${extCount === 1 ? "" : "s"} (${totalExternalPasteChars} chars${corrNote})`);
  }
  const crossCount = counts.cross_tab_ide_paste ?? 0;
  if (crossCount > 0) {
    reasons.push(`${crossCount} paste${crossCount === 1 ? "" : "s"} from another PXL IDE tab (${totalCrossTabPasteChars} chars)`);
  }
  const burstCount = counts.code_burst ?? 0;
  if (burstCount > 0) {
    reasons.push(`${burstCount} sudden code burst${burstCount === 1 ? "" : "s"} (non-clipboard injection)`);
  }
  const shareCount = counts.share_import ?? 0;
  if (shareCount > 0) {
    reasons.push(`${shareCount} shared link import${shareCount === 1 ? "" : "s"} during contest`);
  }
  const uploadCount = counts.upload_attempt ?? 0;
  if (uploadCount > 0) {
    reasons.push(`${uploadCount} blocked file upload attempt${uploadCount === 1 ? "" : "s"}`);
  }
  const devCount = counts.devtools_open ?? 0;
  if (devCount > 0) {
    reasons.push(`DevTools opened ${devCount}×`);
  }
  if (excessSwitches > 0) {
    reasons.push(`${tabSwitches} tab switches / window blurs (${Math.round(totalAwayMs / 1000)}s away)`);
  } else if (reasons.length === 0) {
    reasons.push(tabSwitches > 0 ? `Normal activity (${tabSwitches} tab switches, ${runCount} runs)` : `Clean activity (${runCount} runs)`);
  }

  return {
    score,
    verdict,
    counts,
    reasons: reasons.slice(0, 5),
    totalExternalPasteChars,
    totalCrossTabPasteChars,
    totalAwayMs,
    runCount,
    blurCorrelatedPastes,
  };
}

// ---------------------------------------------------------------------------
// Compact DB archival (gzip + base64) so old audits take ~90% less storage
// while remaining 100% pullable later with the exact same timeline UI.
// ---------------------------------------------------------------------------

export type SnapshotReason = "periodic" | "run" | "paste" | "final";

export type IdeContestSnapshotInput = {
  fileName: string;
  language: string;
  code: string;
  reason?: SnapshotReason;
  at?: string;
};

export type ArchivedSnapshot = {
  id: string;
  fileName: string;
  language: string;
  code: string;
  charCount: number;
  reason: SnapshotReason;
  at: string;
};

/**
 * Strict mode check: does this code look like a real contest solution written
 * in the IDE rather than an empty/blank file?
 */
export function isRealContestFile(code: string): boolean {
  const nonWs = code.replace(/\s+/g, "");
  if (nonWs.length < 80) return false;
  const nonEmptyLines = code.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  return nonEmptyLines >= 4;
}

// ---------------------------------------------------------------------------
// Final-code similarity check (identifier-normalized token 5-gram Dice).
// Catches copied solutions even when variable names, formatting, or comments
// have been changed, with zero external dependencies.
// ---------------------------------------------------------------------------

const PRESERVED_KEYWORDS = new Set([
  "if", "else", "for", "while", "do", "switch", "case", "break", "continue", "return",
  "int", "long", "double", "float", "char", "bool", "void", "auto", "const", "struct", "class",
  "vector", "map", "set", "unordered_map", "unordered_set", "queue", "stack", "priority_queue",
  "pair", "string", "sort", "lower_bound", "upper_bound", "push_back", "emplace_back",
  "cin", "cout", "scanf", "printf", "main", "include", "using", "namespace", "std",
  "def", "elif", "in", "not", "and", "or", "import", "from", "try", "except", "lambda", "range", "len", "print",
  "public", "private", "static", "final", "new", "boolean", "System", "Scanner",
]);

function stripCommentsAndStrings(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/#(?!(?:\s*include|\s*define|\s*pragma|\s*ifdef|\s*ifndef|\s*endif))[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, " STR ")
    .replace(/'(?:\\.|[^'\\])*'/g, " CHR ");
}

function tokenizeNormalized(code: string): string[] {
  const cleaned = stripCommentsAndStrings(code);
  const raw = cleaned.match(/[A-Za-z_][A-Za-z0-9_]*|\d+|==|!=|<=|>=|&&|\|\||<<|>>|->|[{}()[\];,.:?+\-*/%<>=!&|^~]/g);
  if (!raw) return [];
  return raw.map((tok) => {
    if (/^\d+$/.test(tok)) return "NUM";
    if (/^[A-Za-z_]/.test(tok)) {
      if (tok === "STR" || tok === "CHR") return tok;
      return PRESERVED_KEYWORDS.has(tok) ? tok : "ID";
    }
    return tok;
  });
}

function buildNgrams(tokens: string[], k = 5): Map<string, number> {
  const map = new Map<string, number>();
  if (tokens.length < k) {
    if (tokens.length > 0) map.set(tokens.join(" "), 1);
    return map;
  }
  for (let i = 0; i <= tokens.length - k; i++) {
    const gram = tokens.slice(i, i + k).join(" ");
    map.set(gram, (map.get(gram) ?? 0) + 1);
  }
  return map;
}

/** Returns normalized token 5-gram Sørensen–Dice similarity in [0, 100]. */
export function computeCodeSimilarity(codeA: string, codeB: string): number {
  const tokA = tokenizeNormalized(codeA);
  const tokB = tokenizeNormalized(codeB);
  if (tokA.length < 12 || tokB.length < 12) return 0;
  const gA = buildNgrams(tokA, 5);
  const gB = buildNgrams(tokB, 5);
  let totalA = 0;
  let totalB = 0;
  let intersection = 0;
  for (const c of gA.values()) totalA += c;
  for (const c of gB.values()) totalB += c;
  if (totalA === 0 || totalB === 0) return 0;
  for (const [gram, countA] of gA.entries()) {
    const countB = gB.get(gram);
    if (countB) intersection += Math.min(countA, countB);
  }
  return Math.min(100, Math.round((2 * intersection * 100) / (totalA + totalB)));
}

export type SimilarityPair = {
  userA: { userId: string; handle: string | null; name: string; fileName: string };
  userB: { userId: string; handle: string | null; name: string; fileName: string };
  language: string;
  similarity: number;
  codeA: string;
  codeB: string;
};

export function findSimilarFinalCodes(
  entries: { userId: string; handle: string | null; name: string; fileName: string; language: string; code: string }[],
  minSimilarity = 60,
): SimilarityPair[] {
  const eligible = entries.filter((e) => e.code.replace(/\s+/g, "").length >= 120);
  const pairs: SimilarityPair[] = [];
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const a = eligible[i];
      const b = eligible[j];
      if (a.userId === b.userId) continue;
      if (a.language.toLowerCase() !== b.language.toLowerCase()) continue;
      const sim = computeCodeSimilarity(a.code, b.code);
      if (sim >= minSimilarity) {
        pairs.push({
          userA: { userId: a.userId, handle: a.handle, name: a.name, fileName: a.fileName },
          userB: { userId: b.userId, handle: b.handle, name: b.name, fileName: b.fileName },
          language: a.language,
          similarity: sim,
          codeA: a.code,
          codeB: b.code,
        });
      }
    }
  }
  pairs.sort((x, y) => y.similarity - x.similarity);
  return pairs.slice(0, 30);
}

export type ArchivedParticipant = {
  userId: string;
  handle: string | null;
  name: string;
  email: string;
  deviceCount: number;
  hasRealContestFile?: boolean;
  joinedAt: string;
  lastSeenAt: string;
  score: number;
  verdict: IdeContestVerdict;
  summary: ParticipantAuditSummary;
  reviewStatus: "pending" | "cleared" | "confirmed";
  reviewNote: string | null;
  events: ScoredEvent[];
  snapshots?: ArchivedSnapshot[];
};

export type ArchivedAuditBundle = {
  v: 1;
  sessionId: string;
  title: string;
  archivedAt: string;
  participants: ArchivedParticipant[];
};

export function compressAuditArchive(bundle: ArchivedAuditBundle): {
  payloadGzip: string;
  rawBytes: number;
  compressedBytes: number;
} {
  const raw = Buffer.from(JSON.stringify(bundle), "utf8");
  const gz = gzipSync(raw, { level: 9 });
  return {
    payloadGzip: gz.toString("base64"),
    rawBytes: raw.byteLength,
    compressedBytes: gz.byteLength,
  };
}

export function decompressAuditArchive(payloadGzip: string): ArchivedAuditBundle | null {
  try {
    const buf = Buffer.from(payloadGzip, "base64");
    const json = gunzipSync(buf).toString("utf8");
    return JSON.parse(json) as ArchivedAuditBundle;
  } catch {
    return null;
  }
}
