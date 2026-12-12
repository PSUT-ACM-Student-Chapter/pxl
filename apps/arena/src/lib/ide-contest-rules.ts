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

/** Configurable PXL IDE features that admins or judges can disable during Contest Mode. */
export type IdeContestRestrictions = {
  disableShare: boolean;
  disableUpload: boolean;
  disableDownload: boolean;
  disableTemplates: boolean;
  disableExternalPaste: boolean;
  disablePresent: boolean;
};

export const DEFAULT_IDE_CONTEST_RESTRICTIONS: IdeContestRestrictions = {
  disableShare: true,
  disableUpload: true,
  disableDownload: false,
  disableTemplates: false,
  disableExternalPaste: false,
  disablePresent: false,
};

export const IDE_RESTRICTION_OPTIONS: ReadonlyArray<{
  key: keyof IdeContestRestrictions;
  label: string;
  hint: string;
}> = [
  { key: "disableShare", label: "Disable Share & Live Rooms", hint: "Hides Share button, Alt+S, snapshot links & multi-user rooms" },
  { key: "disableUpload", label: "Disable File Upload", hint: "Blocks uploading local .cpp/.java/.py files and drag-and-drop" },
  { key: "disableDownload", label: "Disable File Download", hint: "Blocks downloading source files from the IDE" },
  { key: "disableTemplates", label: "Disable Templates", hint: "Locks custom templates tab & template save/reset" },
  { key: "disableExternalPaste", label: "Block External Paste", hint: "Prevents pasting code copied outside PXL IDE (internal copy/paste still works)" },
  { key: "disablePresent", label: "Disable Presentation Mode", hint: "Hides Presentation Mode button & Alt+P" },
];

export function normalizeIdeRestrictions(raw: Partial<IdeContestRestrictions> | null | undefined): IdeContestRestrictions {
  return {
    disableShare: typeof raw?.disableShare === "boolean" ? raw.disableShare : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableShare,
    disableUpload: typeof raw?.disableUpload === "boolean" ? raw.disableUpload : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableUpload,
    disableDownload: typeof raw?.disableDownload === "boolean" ? raw.disableDownload : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableDownload,
    disableTemplates: typeof raw?.disableTemplates === "boolean" ? raw.disableTemplates : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableTemplates,
    disableExternalPaste:
      typeof raw?.disableExternalPaste === "boolean"
        ? raw.disableExternalPaste
        : DEFAULT_IDE_CONTEST_RESTRICTIONS.disableExternalPaste,
    disablePresent: typeof raw?.disablePresent === "boolean" ? raw.disablePresent : DEFAULT_IDE_CONTEST_RESTRICTIONS.disablePresent,
  };
}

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

function diceSimilarity(
  gA: Map<string, number>,
  totalA: number,
  gB: Map<string, number>,
  totalB: number,
  minSimilarity = 0,
): number {
  if (totalA === 0 || totalB === 0) return 0;
  const denom = totalA + totalB;
  // O(1) upper-bound check: even if the smaller set is a 100% subset of the larger,
  // can it reach minSimilarity?
  const maxPossible = Math.min(totalA, totalB);
  if (minSimilarity > 0 && Math.round((2 * maxPossible * 100) / denom) < minSimilarity) {
    return 0;
  }
  const [small, large] = gA.size <= gB.size ? [gA, gB] : [gB, gA];
  let intersection = 0;
  for (const [gram, countSmall] of small.entries()) {
    const countLarge = large.get(gram);
    if (countLarge) intersection += Math.min(countSmall, countLarge);
  }
  return Math.min(100, Math.round((2 * intersection * 100) / denom));
}

/** Returns normalized token 5-gram Sørensen–Dice similarity in [0, 100]. */
export function computeCodeSimilarity(codeA: string, codeB: string): number {
  const tokA = tokenizeNormalized(codeA);
  const tokB = tokenizeNormalized(codeB);
  if (tokA.length < 12 || tokB.length < 12) return 0;
  const gA = buildNgrams(tokA, 5);
  const gB = buildNgrams(tokB, 5);
  return diceSimilarity(gA, tokA.length - 4, gB, tokB.length - 4);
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
  // 1. Pre-tokenize and build 5-gram maps ONCE per entry, grouped by language.
  type Prepared = {
    entry: (typeof entries)[number];
    grams: Map<string, number>;
    totalGrams: number;
  };
  const byLang = new Map<string, Prepared[]>();
  for (const entry of entries) {
    if (entry.code.replace(/\s+/g, "").length < 120) continue;
    const tokens = tokenizeNormalized(entry.code);
    if (tokens.length < 12) continue;
    const grams = buildNgrams(tokens, 5);
    const totalGrams = Math.max(1, tokens.length - 4);
    const lang = entry.language.toLowerCase();
    const list = byLang.get(lang) ?? [];
    list.push({ entry, grams, totalGrams });
    byLang.set(lang, list);
  }

  // 2. Compare within each language group, keeping only the highest-similarity pair per (userA, userB).
  const bestByUserPair = new Map<string, SimilarityPair>();
  for (const group of byLang.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j];
        if (a.entry.userId === b.entry.userId) continue;
        const sim = diceSimilarity(a.grams, a.totalGrams, b.grams, b.totalGrams, minSimilarity);
        if (sim < minSimilarity) continue;
        const [u1, u2] = a.entry.userId < b.entry.userId ? [a.entry, b.entry] : [b.entry, a.entry];
        const key = `${u1.userId}:${u2.userId}`;
        const prev = bestByUserPair.get(key);
        if (!prev || sim > prev.similarity) {
          bestByUserPair.set(key, {
            userA: { userId: u1.userId, handle: u1.handle, name: u1.name, fileName: u1.fileName },
            userB: { userId: u2.userId, handle: u2.handle, name: u2.name, fileName: u2.fileName },
            language: u1.language,
            similarity: sim,
            codeA: u1.code,
            codeB: u2.code,
          });
        }
      }
    }
  }

  return Array.from(bestByUserPair.values())
    .sort((x, y) => y.similarity - x.similarity)
    .slice(0, 30);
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
