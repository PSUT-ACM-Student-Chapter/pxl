// Zero-dependency ZIP reader/writer + ICPC CDP & Codeforces Polygon package engine.
// Supports reading native ICPC/Kattis/DOMjudge zips, auto-converting Polygon Linux zips
// to DOMjudge-compatible CDP zips, and fast surgical mid-contest patching.

import { open, rm, type FileHandle } from "node:fs/promises";
import { promisify } from "node:util";
import { deflateRaw, deflateRawSync, inflateRaw, inflateRawSync } from "node:zlib";
import type { IcpcProblemSample } from "@/db/schema";
import {
  parseLatexStatement,
  parsePolygonPropertiesJson,
  sanitizeIcpcProblemStatement,
  sanitizeStatementHtml,
  type IcpcProblemStatement,
} from "./icpc-statement";

const inflateRawAsync = promisify(inflateRaw);
const deflateRawAsync = promisify(deflateRaw);

const MAX_ZIP_ENTRIES = 8000;
const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB guard against zip bombs
const MAX_CD_BYTES = 16 * 1024 * 1024; // 16 MB guard against crafted huge Central Directory allocations
const MAX_TEXT_ENTRY_BYTES = 4 * 1024 * 1024; // 4 MB cap for XML/JSON/TeX/HTML/sample/solution text
const MAX_PDF_ENTRY_BYTES = 48 * 1024 * 1024; // 48 MB cap for statement PDFs
const MAX_MODEL_SOLUTIONS = 64;

const STD_POLYGON_DEFAULT_CHECKERS = new Set([
  "std::wcmp.cpp",
  "std::ncmp.cpp",
  "std::lcmp.cpp",
  "std::hcmp.cpp",
  "std::icmp.cpp",
  "std::yesno.cpp",
  "std::nyesno.cpp",
  "std::fcmp.cpp",
]);

const FLOAT_TOLERANCE_BY_CHECKER = new Map<string, string>([
  ["std::rcmp4.cpp", "float_tolerance 1e-4"],
  ["std::rcmp6.cpp", "float_tolerance 1e-6"],
  ["std::rcmp9.cpp", "float_tolerance 1e-9"],
]);

const POLYGON_CHECKER_BUILD_SCRIPT = "#!/bin/sh\nset -e\ng++ -O2 -std=c++17 -I. checker.cpp -o checker_bin\n";
const POLYGON_CHECKER_RUN_SCRIPT = [
  "#!/bin/sh",
  'INPUT="$1"',
  'ANSWER="$2"',
  'FEEDBACK="$3"',
  'TEAM_OUT="$(mktemp)"',
  'trap \'rm -f "$TEAM_OUT"\' EXIT',
  'cat > "$TEAM_OUT"',
  'DIR="$(dirname "$0")"',
  'if "$DIR/checker_bin" "$INPUT" "$TEAM_OUT" "$ANSWER" 2>"$FEEDBACK/judgemessage.txt"; then',
  "  exit 42",
  "else",
  "  exit 43",
  "fi",
  "",
].join("\n");

export type RawZipPayload = {
  method: 0 | 8;
  crc: number;
  uncompSize: number;
  compData: Uint8Array;
};

export type ZipEntry =
  | {
      path: string;
      data: Uint8Array;
      executable?: boolean;
    }
  | {
      path: string;
      raw: RawZipPayload;
      executable?: boolean;
    };

type IndexedZipEntry = {
  path: string;
  method: 0 | 8;
  crc: number;
  compSize: number;
  uncompSize: number;
  executable: boolean;
  compData: Uint8Array;
};

type InflateBudget = {
  remainingBytes: number;
};

function createInflateBudget(): InflateBudget {
  return { remainingBytes: MAX_UNCOMPRESSED_BYTES };
}

export type ParsedModelSolution = {
  name: string;
  language: "cpp" | "java" | "python";
  sourceCode: string;
  expectedVerdict: "AC" | "TLE" | "WA" | "MLE" | "RTE";
};

export type ParsedProblemPackage = {
  format: "cdp" | "polygon";
  title: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  balloonColor?: string;
  samples: IcpcProblemSample[];
  statementPdf: Uint8Array | null;
  statement: IcpcProblemStatement | null;
  modelSolutions: ParsedModelSolution[];
  cdpZip: Uint8Array;
};

// Standard IEEE 802.3 CRC32 table (computed once).
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Normalize a ZIP entry path and block zip-slip traversal. */
export function normalizeZipPath(raw: string): string {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0")) {
    throw new RangeError(`Unsafe ZIP path: ${JSON.stringify(raw)}`);
  }
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) {
    throw new RangeError(`Path traversal in ZIP entry: ${JSON.stringify(raw)}`);
  }
  return parts.join("/");
}

/**
 * Index a ZIP archive's Central Directory without decompressing any file payloads.
 * Enforces entry count, path-traversal, ZIP64, and total declared uncompressed size guards.
 */
function indexZipEntries(bytes: Uint8Array): Map<string, IndexedZipEntry> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End of Central Directory (EOCD) signature 0x06054b50 verifying exact comment length.
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP archive: missing End of Central Directory");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0xffff || cdOffset === 0xffffffff) {
    throw new Error("ZIP64 archives are not supported");
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES})`);
  }
  if (cdOffset > buf.length) {
    throw new Error("Corrupted ZIP archive: central directory offset out of bounds");
  }

  const map = new Map<string, IndexedZipEntry>();
  let pos = cdOffset;
  let totalDeclaredUncompressed = 0;
  const maxMb = Math.round(MAX_UNCOMPRESSED_BYTES / (1024 * 1024));

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory");
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const externalAttrs = buf.readUInt32LE(pos + 38);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error("ZIP64 entries are not supported");
    }
    if (pos + 46 + nameLen + extraLen + commentLen > buf.length) {
      throw new Error("Corrupted ZIP central directory entry bounds");
    }
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue;
    const path = normalizeZipPath(rawName);

    if ((flags & 0x01) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported (${path})`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${method} on ${path}`);
    }
    if (method === 0 && compSize !== uncompSize) {
      throw new Error(`Corrupted stored entry size for ${path}`);
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupted local file header for ${path}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) {
      throw new Error(`Corrupted compressed data bounds for ${path}`);
    }

    totalDeclaredUncompressed += uncompSize;
    if (totalDeclaredUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxMb}MB)`);
    }

    map.set(path, {
      path,
      method,
      crc,
      compSize,
      uncompSize,
      executable: ((externalAttrs >>> 16) & 0o111) !== 0,
      compData: buf.subarray(dataStart, dataStart + compSize),
    });
  }

  return map;
}

function inflateIndexedEntry(
  entry: IndexedZipEntry,
  budget: InflateBudget,
  maxEntryBytes?: number,
): Uint8Array {
  const maxMb = Math.round(MAX_UNCOMPRESSED_BYTES / (1024 * 1024));
  const limit =
    maxEntryBytes !== undefined
      ? Math.min(budget.remainingBytes, Math.max(0, maxEntryBytes))
      : budget.remainingBytes;
  if (limit <= 0) {
    throw new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxMb}MB)`);
  }
  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compData.byteLength > limit) {
      throw new Error(`ZIP entry ${entry.path} exceeds maximum uncompressed size limit`);
    }
    data = entry.compData;
  } else {
    try {
      data = inflateRawSync(entry.compData, { maxOutputLength: limit });
    } catch {
      throw new Error(`Failed to inflate ${entry.path} (corrupted or exceeds size limit)`);
    }
  }
  budget.remainingBytes -= data.byteLength;
  return data;
}

/** Read a ZIP archive (Store method 0 or Deflate method 8) with strict bounds & zip-bomb guards. */
export function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const indexed = indexZipEntries(bytes);
  const map = new Map<string, Uint8Array>();
  const budget = createInflateBudget();

  for (const [path, entry] of indexed) {
    map.set(path, inflateIndexedEntry(entry, budget));
  }

  return map;
}

/** Build a standard ZIP archive from in-memory entries (Deflate method 8 or raw pass-through). */
export function buildZip(entries: Map<string, Uint8Array> | readonly ZipEntry[]): Uint8Array {
  const list: ZipEntry[] =
    entries instanceof Map
      ? Array.from(entries.entries()).map(([path, data]) => ({ path, data }))
      : [...entries];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of list) {
    const safePath = normalizeZipPath(entry.path);
    const nameBuf = Buffer.from(safePath, "utf8");
    let method: 0 | 8;
    let crc: number;
    let uncompSize: number;
    let compBuf: Buffer;

    if ("raw" in entry) {
      method = entry.raw.method;
      crc = entry.raw.crc;
      uncompSize = entry.raw.uncompSize;
      compBuf = Buffer.from(
        entry.raw.compData.buffer,
        entry.raw.compData.byteOffset,
        entry.raw.compData.byteLength,
      );
    } else {
      method = 8;
      const rawBuf = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength);
      compBuf = deflateRawSync(rawBuf);
      crc = crc32(rawBuf);
      uncompSize = rawBuf.length;
    }

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(uncompSize, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // Unix + ZIP 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(uncompSize, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    central.writeUInt32LE((unixMode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compBuf.length;
  }

  const cdSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(list.length, 8);
  eocd.writeUInt16LE(list.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function stripNullBytes(s: string): string {
  return s.includes("\0") ? s.replace(/\0/g, "") : s;
}

function textOf(data: Uint8Array | undefined): string {
  return data ? stripNullBytes(Buffer.from(data).toString("utf8")) : "";
}

function bytesOf(str: string): Uint8Array {
  return new Uint8Array(Buffer.from(str, "utf8"));
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function detectLanguage(filename: string): "cpp" | "java" | "python" | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx") || lower.endsWith(".c")) return "cpp";
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".py")) return "python";
  return null;
}

function mapPolygonTagToVerdict(tag: string): "AC" | "TLE" | "WA" | "MLE" | "RTE" {
  const t = tag.toLowerCase();
  if (t.includes("time-limit") || t.includes("tle")) return "TLE";
  if (t.includes("memory-limit") || t.includes("mle")) return "MLE";
  if (
    t.includes("wrong-answer") ||
    t.includes("wa") ||
    t.includes("rejected") ||
    t.includes("failed") ||
    t.includes("incorrect") ||
    t.includes("presentation-error")
  ) {
    return "WA";
  }
  if (t.includes("runtime-error") || t.includes("rte")) return "RTE";
  return "AC";
}

function stripSingleRootFolder<T>(entries: Map<string, T>): Map<string, T> {
  const keys = Array.from(entries.keys());
  if (keys.length === 0) return entries;
  const firstRoot = keys[0].split("/")[0];
  if (!firstRoot || !keys.every((k) => k.startsWith(`${firstRoot}/`))) {
    return entries;
  }
  const stripped = new Map<string, T>();
  for (const [k, v] of entries) {
    stripped.set(k.slice(firstRoot.length + 1), v);
  }
  return stripped;
}

function toRawPayload(entry: IndexedZipEntry): RawZipPayload {
  return {
    method: entry.method,
    crc: entry.crc,
    uncompSize: entry.uncompSize,
    compData: entry.compData,
  };
}

/**
 * Format a value safely for PHP's `parse_ini_string()` inside double quotes.
 * Strips `"`, `\`, and newlines because PHP's INI scanner does not unescape `\\`
 * (a trailing `\` would escape the closing quote and trigger a syntax error).
 */
function escapeIniValue(raw: string): string {
  return raw.replace(/[\r\n"\\]+/g, " ").trim();
}

function buildDomjudgeIni(opts: {
  title: string;
  timeLimitMs: number;
  balloonColor?: string;
  shortName?: string;
}): string {
  const safeTitle = escapeIniValue(opts.title) || "Problem";
  const tl = (opts.timeLimitMs / 1000).toFixed(3).replace(/\.?0+$/, "");
  const lines = [`name="${safeTitle}"`, `timelimit="${tl}"`];
  if (opts.shortName) {
    const safeShort = escapeIniValue(opts.shortName);
    if (safeShort) lines.push(`short-name="${safeShort}"`);
  }
  if (opts.balloonColor) {
    const safeColor = escapeIniValue(opts.balloonColor);
    if (safeColor) lines.push(`color="${safeColor}"`);
  }
  return `${lines.join("\n")}\n`;
}

function buildProblemYaml(opts: {
  title: string;
  memoryLimitMb: number;
  customValidation?: boolean;
  validatorFlags?: string;
}): string {
  const lines = [
    `name: ${JSON.stringify(opts.title)}`,
    ...(opts.customValidation ? ["validation: custom"] : []),
    ...(opts.validatorFlags ? [`validator_flags: ${opts.validatorFlags}`] : []),
    "limits:",
    `  memory: ${Math.max(16, Math.round(opts.memoryLimitMb))}`,
  ];
  return `${lines.join("\n")}\n`;
}

function parseCdpMetadata(
  entries: Map<string, IndexedZipEntry>,
  budget: InflateBudget,
  fallbackTitle = "Untitled Problem",
) {
  const yamlEntry = entries.get("problem.yaml");
  const iniEntry = entries.get("domjudge-problem.ini");
  const yaml = yamlEntry ? textOf(inflateIndexedEntry(yamlEntry, budget)) : "";
  const ini = iniEntry ? textOf(inflateIndexedEntry(iniEntry, budget)) : "";

  const unquote = (raw: string | undefined) => raw?.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  const yamlName = unquote(yaml.match(/^name:\s*(.+?)\s*$/m)?.[1]);
  const iniName = unquote(ini.match(/^name\s*=\s*(.+?)\s*$/m)?.[1]);
  const title = iniName || yamlName || fallbackTitle;

  const iniTl = ini.match(/^timelimit\s*=\s*['"]?([\d.]+)['"]?\s*$/m)?.[1];
  const timeLimitMs = iniTl ? Math.max(100, Math.round(Number.parseFloat(iniTl) * 1000)) : 2000;

  const yamlMem = yaml.match(/^\s*memory:\s*(\d+)/m)?.[1];
  const memoryLimitMb = yamlMem ? Math.max(16, Number.parseInt(yamlMem, 10)) : 256;

  const balloonColor = unquote(ini.match(/^color\s*=\s*(.+?)\s*$/m)?.[1]);
  const shortName = unquote(ini.match(/^short-name\s*=\s*(.+?)\s*$/m)?.[1]);
  const customValidation = /^validation:\s*custom/m.test(yaml);
  const validatorFlags = yaml.match(/^validator_flags:\s*(.+?)\s*$/m)?.[1]?.trim();

  return { title, timeLimitMs, memoryLimitMb, balloonColor, shortName, customValidation, validatorFlags };
}

function extractCdpSamplesFromIndexed(
  entries: Map<string, IndexedZipEntry>,
  budget: InflateBudget,
): IcpcProblemSample[] {
  const ins = new Map<string, string>();
  const outs = new Map<string, string>();
  for (const [path, entry] of entries) {
    const m = path.match(/^data\/sample\/(.+)\.(in|ans|out)$/i);
    if (!m) continue;
    const base = m[1];
    const ext = m[2].toLowerCase();
    const content = textOf(inflateIndexedEntry(entry, budget));
    if (ext === "in") ins.set(base, content);
    else outs.set(base, content);
  }
  return Array.from(ins.keys())
    .sort()
    .map((name) => ({
      name,
      input: ins.get(name) ?? "",
      output: outs.get(name) ?? "",
    }));
}

function extractCdpSolutionsFromIndexed(
  entries: Map<string, IndexedZipEntry>,
  budget: InflateBudget,
): ParsedModelSolution[] {
  const out: ParsedModelSolution[] = [];
  for (const [path, entry] of entries) {
    const m = path.match(/^submissions\/(accepted|time_limit_exceeded|wrong_answer|run_time_error)\/([^/]+)$/);
    if (!m) continue;
    const lang = detectLanguage(m[2]);
    if (!lang) continue;
    const verdictMap: Record<string, "AC" | "TLE" | "WA" | "RTE"> = {
      accepted: "AC",
      time_limit_exceeded: "TLE",
      wrong_answer: "WA",
      run_time_error: "RTE",
    };
    out.push({
      name: m[2],
      language: lang,
      sourceCode: textOf(inflateIndexedEntry(entry, budget)),
      expectedVerdict: verdictMap[m[1]] ?? "AC",
    });
  }
  return out;
}

export type ParseProblemOptions = {
  shortName?: string;
  balloonColor?: string;
};

function extractStatementImages(
  entries: Map<string, IndexedZipEntry>,
  budget: InflateBudget,
  dirPrefixes: string[],
): Record<string, string> {
  const images: Record<string, string> = {};
  const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
  const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;
  let totalBytes = 0;

  for (const [path, entry] of entries) {
    const lower = path.toLowerCase();
    if (!dirPrefixes.some((p) => lower.startsWith(p))) continue;
    const ext = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
        ? "image/jpeg"
        : lower.endsWith(".gif")
          ? "image/gif"
          : lower.endsWith(".webp")
            ? "image/webp"
            : null;
    if (!ext) continue;
    if (entry.uncompSize > MAX_IMAGE_BYTES || totalBytes + entry.uncompSize > MAX_TOTAL_IMAGE_BYTES) continue;
    const remainingImageBudget = Math.min(MAX_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES - totalBytes);
    if (remainingImageBudget <= 0) break;
    let bytes: Uint8Array;
    try {
      bytes = inflateIndexedEntry(entry, budget, remainingImageBudget);
    } catch {
      continue;
    }
    if (bytes.byteLength > remainingImageBudget) continue;
    totalBytes += bytes.byteLength;
    const base = path.split("/").pop()?.toLowerCase();
    if (base && !images[base]) {
      images[base] = `data:${ext};base64,${Buffer.from(bytes).toString("base64")}`;
    }
  }
  return images;
}

function extractStructuredStatement(
  entries: Map<string, IndexedZipEntry>,
  budget: InflateBudget,
  kind: "polygon" | "cdp",
): IcpcProblemStatement | null {
  if (kind === "polygon") {
    const images = extractStatementImages(entries, budget, [
      "statements/english/",
      "statements/.html/english/",
      "statements/",
      "files/",
      "images/",
    ]);
    // 1. Prefer Polygon's structured problem-properties.json (English first, then any language)
    let propsEntry: IndexedZipEntry | null = null;
    for (const [p, entry] of entries) {
      if (/^statements\/english\/problem-properties\.json$/i.test(p)) {
        propsEntry = entry;
        break;
      }
    }
    if (!propsEntry) {
      for (const [p, entry] of entries) {
        if (/^statements\/[^/]+\/problem-properties\.json$/i.test(p)) {
          propsEntry = entry;
          break;
        }
      }
    }
    if (propsEntry) {
      const parsed = parsePolygonPropertiesJson(textOf(inflateIndexedEntry(propsEntry, budget)), images);
      if (parsed) return parsed;
    }

    // 2. Fallback to Polygon .tex statement
    let texEntry: IndexedZipEntry | null = null;
    for (const [p, entry] of entries) {
      if (/^statements\/english\/problem\.tex$/i.test(p) || /^statements\/[^/]+\/problem\.tex$/i.test(p)) {
        texEntry = entry;
        if (p.toLowerCase().includes("/english/")) break;
      }
    }
    if (texEntry) {
      const parsed = parseLatexStatement(textOf(inflateIndexedEntry(texEntry, budget)), images);
      if (parsed) return parsed;
    }

    // 3. Fallback to Polygon pre-rendered HTML statement
    for (const [p, entry] of entries) {
      if (/^statements\/\.html\/english\/problem\.html$/i.test(p) || /^statements\/\.html\/[^/]+\/problem\.html$/i.test(p)) {
        const html = sanitizeStatementHtml(textOf(inflateIndexedEntry(entry, budget)), images);
        if (html) return { format: "html", html };
      }
    }
    return null;
  }

  // CDP package
  const images = extractStatementImages(entries, budget, ["problem_statement/"]);

  const jsonEntry = entries.get("problem_statement/statement.json");
  if (jsonEntry) {
    try {
      const sanitized = sanitizeIcpcProblemStatement(JSON.parse(textOf(inflateIndexedEntry(jsonEntry, budget))));
      if (sanitized) return sanitized;
    } catch {
      // ignore malformed cached statement.json
    }
  }

  let texEntry: IndexedZipEntry | null = null;
  for (const [p, entry] of entries) {
    if (/^problem_statement\/problem(?:\.en)?\.tex$/i.test(p)) {
      texEntry = entry;
      if (p.toLowerCase().endsWith(".en.tex")) break;
    }
  }
  if (texEntry) {
    const parsed = parseLatexStatement(textOf(inflateIndexedEntry(texEntry, budget)), images);
    if (parsed) return parsed;
  }

  for (const [p, entry] of entries) {
    if (/^problem_statement\/.*\.html?$/i.test(p)) {
      const html = sanitizeStatementHtml(textOf(inflateIndexedEntry(entry, budget)), images);
      if (html) return { format: "html", html };
    }
  }

  return null;
}

/**
 * Parse either a native ICPC/Kattis/DOMjudge CDP `.zip` OR a Codeforces Polygon Linux `.zip`.
 * Polygon zips are automatically converted into a valid DOMjudge CDP `.zip` while passing
 * already-compressed testcases and PDFs straight through without inflate/re-deflate overhead.
 */
function parseNormalizedEntries(
  entries: Map<string, IndexedZipEntry>,
  budget: InflateBudget,
  fallbackTitle = "Untitled Problem",
  opts?: ParseProblemOptions,
): ParsedProblemPackage {
  // --- Branch A: Codeforces Polygon Linux Package (`problem.xml`) ---
  const problemXmlEntry = entries.get("problem.xml");
  if (problemXmlEntry) {
    const xml = textOf(inflateIndexedEntry(problemXmlEntry, budget));
    const titleMatch = xml.match(/<name[^>]*language="english"[^>]*value="([^"]+)"/i) ?? xml.match(/<name[^>]*value="([^"]+)"/i);
    const tlMatch = xml.match(/<time-limit>(\d+)<\/time-limit>/i);
    const mlMatch = xml.match(/<memory-limit>(\d+)<\/memory-limit>/i);

    const title = titleMatch?.[1] ? decodeXmlEntities(titleMatch[1].trim()) : fallbackTitle;
    const timeLimitMs = tlMatch ? Math.max(100, Number.parseInt(tlMatch[1], 10)) : 2000;
    const memoryLimitBytes = mlMatch ? Number.parseInt(mlMatch[1], 10) : 256 * 1024 * 1024;
    const memoryLimitMb = Math.max(16, Math.round(memoryLimitBytes / (1024 * 1024)));

    // Scope sample detection strictly to `<testset name="tests">` (fallback to first `<testset>`)
    // so multi-testset Polygon packages never leak secret tests into data/sample/.
    const mainTestsetMatch =
      xml.match(/<testset[^>]*name="tests"[^>]*>([\s\S]*?)<\/testset>/i) ??
      xml.match(/<testset\b[^>]*>([\s\S]*?)<\/testset>/i);
    const testsetXml = mainTestsetMatch?.[1] ?? "";
    const sampleIndices = new Set<number>();
    const testTags = testsetXml.match(/<test(?=\s|\/?>)[^>]*>/gi) ?? [];
    testTags.forEach((tag, idx) => {
      if (/sample="true"/i.test(tag)) sampleIndices.add(idx + 1);
    });

    // Detect standard Polygon testlib checkers that DOMjudge's default validator already handles.
    const checkerName = xml.match(/<checker[^>]*name="([^"]+)"/i)?.[1]?.trim() ?? "";
    const floatFlag = FLOAT_TOLERANCE_BY_CHECKER.get(checkerName);
    const hasCustomChecker = entries.has("check.cpp") && !STD_POLYGON_DEFAULT_CHECKERS.has(checkerName) && !floatFlag;

    const cdpList: ZipEntry[] = [];
    const yamlFull = buildProblemYaml({
      title,
      memoryLimitMb,
      customValidation: hasCustomChecker,
      validatorFlags: floatFlag,
    });
    cdpList.push({ path: "problem.yaml", data: bytesOf(yamlFull) });
    cdpList.push({
      path: "domjudge-problem.ini",
      data: bytesOf(
        buildDomjudgeIni({
          title,
          timeLimitMs,
          shortName: opts?.shortName,
          balloonColor: opts?.balloonColor,
        }),
      ),
    });

    // Compute zero-padding width from highest test number so 100+ tests sort lexically in DOMjudge.
    let maxTestNum = 0;
    for (const path of entries.keys()) {
      const m = path.match(/^tests\/(\d+)(\.a)?$/);
      if (m) maxTestNum = Math.max(maxTestNum, Number.parseInt(m[1], 10));
    }
    const padWidth = Math.max(2, String(maxTestNum).length);

    // Copy tests into data/sample or data/secret via zero-recompression pass-through.
    // Only sample tests are inflated so we can extract preview samples for the UI.
    let testInputsFound = 0;
    let testAnswersFound = 0;
    const sampleIns = new Map<string, string>();
    const sampleOuts = new Map<string, string>();
    for (const [path, entry] of entries) {
      const testMatch = path.match(/^tests\/(\d+)(\.a)?$/);
      if (!testMatch) continue;
      const num = Number.parseInt(testMatch[1], 10);
      const isAns = Boolean(testMatch[2]);
      if (isAns) testAnswersFound++;
      else testInputsFound++;
      const isSample = sampleIndices.has(num);
      const bucket = isSample ? "sample" : "secret";
      const padded = String(num).padStart(padWidth, "0");
      cdpList.push({ path: `data/${bucket}/${padded}.${isAns ? "ans" : "in"}`, raw: toRawPayload(entry) });
      if (isSample) {
        const content = textOf(inflateIndexedEntry(entry, budget));
        if (isAns) sampleOuts.set(padded, content);
        else sampleIns.set(padded, content);
      }
    }

    if (testTags.length > 0 && (testInputsFound === 0 || testAnswersFound === 0)) {
      throw new Error(
        "This looks like a Polygon Standard package (missing pre-generated test inputs/answers). In Polygon → Packages, download the Linux (Full) package instead.",
      );
    }

    if (sampleIns.size === 0) {
      // Fallback 1: Polygon problem-properties.json `sampleTests`
      for (const [p, entry] of entries) {
        if (!/^statements\/[^/]+\/problem-properties\.json$/i.test(p)) continue;
        try {
          const parsed = JSON.parse(textOf(inflateIndexedEntry(entry, budget))) as {
            sampleTests?: Array<{ input?: unknown; output?: unknown }>;
          };
          if (Array.isArray(parsed.sampleTests) && parsed.sampleTests.length > 0) {
            parsed.sampleTests.forEach((st, idx) => {
              if (typeof st?.input === "string") {
                const name = String(idx + 1).padStart(padWidth, "0");
                sampleIns.set(name, st.input);
                sampleOuts.set(name, typeof st.output === "string" ? st.output : "");
              }
            });
            break;
          }
        } catch {
          // ignore malformed problem-properties.json
        }
      }
    }

    if (sampleIns.size === 0) {
      // Fallback 2: Polygon `statements/<lang>/example.NN` + `example.NN.a`
      const exIns = new Map<string, string>();
      const exOuts = new Map<string, string>();
      for (const [p, entry] of entries) {
        const m = p.match(/^statements\/[^/]+\/example\.(\d+)(\.a)?$/i);
        if (!m) continue;
        const name = String(Number.parseInt(m[1], 10)).padStart(padWidth, "0");
        const content = textOf(inflateIndexedEntry(entry, budget));
        if (m[2]) {
          if (!exOuts.has(name)) exOuts.set(name, content);
        } else if (!exIns.has(name)) {
          exIns.set(name, content);
        }
      }
      for (const [name, input] of exIns) {
        sampleIns.set(name, input);
        sampleOuts.set(name, exOuts.get(name) ?? "");
      }
    }

    const samples: IcpcProblemSample[] = Array.from(sampleIns.keys())
      .sort()
      .map((name) => ({
        name,
        input: sampleIns.get(name) ?? "",
        output: sampleOuts.get(name) ?? "",
      }));

    // Statement PDF (prefer English PDF)
    let statementEntry: IndexedZipEntry | null = null;
    for (const [path, entry] of entries) {
      if (/^statements\/\.pdf\/english\/.*\.pdf$/i.test(path) || /^statements\/english\/.*\.pdf$/i.test(path)) {
        statementEntry = entry;
        break;
      }
    }
    if (!statementEntry) {
      for (const [path, entry] of entries) {
        if (path.toLowerCase().endsWith(".pdf")) {
          statementEntry = entry;
          break;
        }
      }
    }
    let statementPdf: Uint8Array | null = null;
    if (statementEntry) {
      statementPdf = inflateIndexedEntry(statementEntry, budget);
      cdpList.push({ path: "problem_statement/problem.pdf", raw: toRawPayload(statementEntry) });
    }

    // Structured statement (problem-properties.json / .tex / .html) for native IDE reader & Print Packets
    const statement = extractStructuredStatement(entries, budget, "polygon");
    if (statement) {
      cdpList.push({
        path: "problem_statement/statement.json",
        data: bytesOf(JSON.stringify(statement)),
      });
    }

    // Custom testlib.h checker: wrap with DOMjudge build + run adapter (stdin -> temp file, exit 0->42 / non-zero->43)
    if (hasCustomChecker) {
      cdpList.push({
        path: "output_validators/checker/checker.cpp",
        raw: toRawPayload(entries.get("check.cpp")!),
      });
      const testlibEntry = entries.get("files/testlib.h");
      if (testlibEntry) {
        cdpList.push({
          path: "output_validators/checker/testlib.h",
          raw: toRawPayload(testlibEntry),
        });
      }
      cdpList.push({
        path: "output_validators/checker/build",
        data: bytesOf("#!/bin/sh\nset -e\ng++ -O2 -std=c++17 -I. checker.cpp -o checker_bin\n"),
        executable: true,
      });
      cdpList.push({
        path: "output_validators/checker/run",
        data: bytesOf(
          [
            "#!/bin/sh",
            'INPUT="$1"',
            'ANSWER="$2"',
            'FEEDBACK="$3"',
            'TEAM_OUT="$(mktemp)"',
            'trap \'rm -f "$TEAM_OUT"\' EXIT',
            'cat > "$TEAM_OUT"',
            'DIR="$(dirname "$0")"',
            'if "$DIR/checker_bin" "$INPUT" "$TEAM_OUT" "$ANSWER" 2>"$FEEDBACK/judgemessage.txt"; then',
            "  exit 42",
            "else",
            "  exit 43",
            "fi",
            "",
          ].join("\n"),
        ),
        executable: true,
      });
    }

    // Model / jury solutions (bounded within each <solution>...</solution> tag)
    const modelSolutions: ParsedModelSolution[] = [];
    const seenSubmissionPaths = new Set<string>();
    const solRegex = /<solution[^>]*tag="([^"]+)"[^>]*>(?:(?!<\/solution>)[\s\S])*?<source[^>]*path="([^"]+)"/gi;
    let m: RegExpExecArray | null;
    while ((m = solRegex.exec(xml)) !== null) {
      const verdict = mapPolygonTagToVerdict(m[1]);
      const solPath = m[2].replace(/^\.\//, "");
      const solEntry = entries.get(solPath);
      const lang = detectLanguage(solPath);
      if (!solEntry || !lang) continue;
      const filename = solPath.split("/").pop() ?? solPath;
      modelSolutions.push({
        name: filename,
        language: lang,
        sourceCode: textOf(inflateIndexedEntry(solEntry, budget)),
        expectedVerdict: verdict,
      });
      const dir =
        verdict === "AC"
          ? "accepted"
          : verdict === "TLE"
            ? "time_limit_exceeded"
            : verdict === "WA"
              ? "wrong_answer"
              : "run_time_error";
      let targetPath = `submissions/${dir}/${filename}`;
      if (seenSubmissionPaths.has(targetPath)) {
        targetPath = `submissions/${dir}/${seenSubmissionPaths.size}_${filename}`;
      }
      seenSubmissionPaths.add(targetPath);
      cdpList.push({ path: targetPath, raw: toRawPayload(solEntry) });
    }

    return {
      format: "polygon",
      title,
      timeLimitMs,
      memoryLimitMb,
      balloonColor: opts?.balloonColor,
      samples,
      statementPdf,
      statement,
      modelSolutions,
      cdpZip: buildZip(cdpList),
    };
  }

  // --- Branch B: Native ICPC / Kattis / DOMjudge CDP ---
  const meta = parseCdpMetadata(entries, budget, fallbackTitle);

  let statementPdf: Uint8Array | null = null;
  for (const [path, entry] of entries) {
    if (/^problem_statement\/.*\.pdf$/i.test(path) || path.toLowerCase() === "problem.pdf") {
      statementPdf = inflateIndexedEntry(entry, budget);
      break;
    }
  }

  const statement = extractStructuredStatement(entries, budget, "cdp");

  const cdpList: ZipEntry[] = [];
  const rewriteIni = Boolean(opts?.shortName || opts?.balloonColor);
  for (const [path, entry] of entries) {
    if (rewriteIni && path === "domjudge-problem.ini") continue;
    cdpList.push({ path, raw: toRawPayload(entry), executable: entry.executable });
  }
  if (rewriteIni) {
    cdpList.push({
      path: "domjudge-problem.ini",
      data: bytesOf(
        buildDomjudgeIni({
          title: meta.title,
          timeLimitMs: meta.timeLimitMs,
          shortName: opts?.shortName ?? meta.shortName,
          balloonColor: meta.balloonColor || opts?.balloonColor,
        }),
      ),
    });
  }

  return {
    format: "cdp",
    title: meta.title,
    timeLimitMs: meta.timeLimitMs,
    memoryLimitMb: meta.memoryLimitMb,
    balloonColor: meta.balloonColor || opts?.balloonColor,
    samples: extractCdpSamplesFromIndexed(entries, budget),
    statementPdf,
    statement,
    modelSolutions: extractCdpSolutionsFromIndexed(entries, budget),
    cdpZip: buildZip(cdpList),
  };
}

/**
 * Extract structured statement data lazily from an already-cached problem ZIP on disk.
 */
export function extractStatementFromZip(zipBytes: Uint8Array): IcpcProblemStatement | null {
  try {
    const entries = stripSingleRootFolder(indexZipEntries(zipBytes));
    const kind = entries.has("problem.xml") ? "polygon" : "cdp";
    return extractStructuredStatement(entries, createInflateBudget(), kind);
  } catch {
    return null;
  }
}

/**
 * Parse either a native ICPC/Kattis/DOMjudge CDP `.zip` OR a Codeforces Polygon Linux `.zip`.
 * Polygon zips are automatically converted into a valid DOMjudge CDP `.zip`.
 */
export function parseAndNormalizeProblemZip(
  zipBytes: Uint8Array,
  fallbackTitle = "Untitled Problem",
  opts?: ParseProblemOptions,
): ParsedProblemPackage {
  const entries = stripSingleRootFolder(indexZipEntries(zipBytes));
  return parseNormalizedEntries(entries, createInflateBudget(), fallbackTitle, opts);
}

export type ParsedUploadBundle =
  | { kind: "single"; problem: ParsedProblemPackage }
  | { kind: "contest"; problems: Array<{ letter: string; pkg: ParsedProblemPackage }> };

function extractSubEntries<T>(entries: Map<string, T>, prefix: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const [k, v] of entries) {
    if (k.startsWith(prefix)) {
      out.set(k.slice(prefix.length), v);
    }
  }
  return out;
}

/**
 * Auto-detects whether a `.zip` is a single problem package (Polygon/CDP) OR a
 * full Codeforces Polygon Contest package (`contest.xml` + `problems/...`).
 */
export function parsePolygonContestOrProblemZip(
  zipBytes: Uint8Array,
  fallbackTitle = "Untitled Problem",
  opts?: ParseProblemOptions,
): ParsedUploadBundle {
  const entries = stripSingleRootFolder(indexZipEntries(zipBytes));
  const budget = createInflateBudget();
  const contestXmlEntry = entries.get("contest.xml");
  if (!contestXmlEntry) {
    return { kind: "single", problem: parseNormalizedEntries(entries, budget, fallbackTitle, opts) };
  }

  const contestXml = textOf(inflateIndexedEntry(contestXmlEntry, budget));
  const problemTags = contestXml.match(/<problem(?=\s|\/?>)[^>]*>/gi) ?? [];

  // Index available problem folders (`problems/<name>/problem.xml`) and nested zips (`problems/<name>.zip`)
  const folderByKey = new Map<string, string>();
  const zipByKey = new Map<string, string>();
  for (const path of entries.keys()) {
    const dirMatch = path.match(/^problems\/([^/]+)\/problem\.xml$/i);
    if (dirMatch) {
      folderByKey.set(dirMatch[1].toLowerCase(), `problems/${dirMatch[1]}/`);
      continue;
    }
    const zipMatch = path.match(/^problems\/([^/]+)\.zip$/i);
    if (zipMatch) {
      zipByKey.set(zipMatch[1].toLowerCase(), path);
    }
  }

  const parsedProblems: Array<{ letter: string; pkg: ParsedProblemPackage }> = [];
  const usedLetters = new Set<string>();

  const loadByCandidate = (letter: string, candidates: string[]): boolean => {
    for (const raw of candidates) {
      const key = raw.toLowerCase();
      const folderPrefix = folderByKey.get(key);
      if (folderPrefix) {
        const sub = extractSubEntries(entries, folderPrefix);
        parsedProblems.push({
          letter,
          pkg: parseNormalizedEntries(sub, budget, `Problem ${letter}`, { shortName: letter }),
        });
        usedLetters.add(letter);
        return true;
      }
      const zipPath = zipByKey.get(key);
      if (zipPath) {
        const nestedEntry = entries.get(zipPath);
        if (nestedEntry) {
          const nestedBytes = inflateIndexedEntry(nestedEntry, budget);
          const nestedEntries = stripSingleRootFolder(indexZipEntries(nestedBytes));
          parsedProblems.push({
            letter,
            pkg: parseNormalizedEntries(nestedEntries, budget, `Problem ${letter}`, { shortName: letter }),
          });
          usedLetters.add(letter);
          return true;
        }
      }
    }
    return false;
  };

  for (let i = 0; i < problemTags.length; i++) {
    const tag = problemTags[i];
    const indexRaw = tag.match(/\bindex="([^"]+)"/i)?.[1]?.trim().toUpperCase();
    const letter = indexRaw && /^[A-Z]{1,2}$/.test(indexRaw) ? indexRaw : String.fromCharCode(65 + Math.min(25, i));
    if (usedLetters.has(letter)) continue;

    const urlRaw = tag.match(/\burl="([^"]+)"/i)?.[1]?.trim();
    const pathRaw = tag.match(/\bpath="([^"]+)"/i)?.[1]?.trim();
    const candidates: string[] = [];
    if (pathRaw) {
      const clean = pathRaw.replace(/^problems\//i, "").replace(/\/+$/, "").replace(/\.zip$/i, "");
      if (clean) candidates.push(clean);
    }
    if (urlRaw) {
      const slug = urlRaw.replace(/\/+$/, "").split("/").pop();
      if (slug) candidates.push(slug);
    }
    candidates.push(letter, letter.toLowerCase());
    loadByCandidate(letter, candidates);
  }

  // Fallback if contest.xml tags didn't match folder names directly: load all discovered problem folders/zips sorted
  if (parsedProblems.length === 0) {
    const allKeys = Array.from(new Set([...folderByKey.keys(), ...zipByKey.keys()])).sort();
    allKeys.forEach((key, idx) => {
      const letter = String.fromCharCode(65 + Math.min(25, idx));
      loadByCandidate(letter, [key]);
    });
  }

  if (parsedProblems.length === 0) {
    throw new Error(
      "Found contest.xml, but no problem packages inside problems/. In Polygon, export the Linux (Full) contest package.",
    );
  }

  return { kind: "contest", problems: parsedProblems };
}

export type CdpPatch = {
  title?: string;
  timeLimitMs?: number;
  memoryLimitMb?: number;
  balloonColor?: string;
  shortName?: string;
  statementPdf?: Uint8Array;
  upsertTest?: { bucket: "sample" | "secret"; name: string; input: string; output: string };
};

/**
 * Surgically patch a cached DOMjudge CDP `.zip` without decompressing untouched secret tests.
 * Preserves executable bits, untouched `problem.yaml` directives (e.g. `validator_flags`),
 * and replaces any legacy statement PDF paths cleanly.
 */
export function patchCdpZip(
  existingZipBytes: Uint8Array,
  patch: CdpPatch,
): { cdpZip: Uint8Array; samples: IcpcProblemSample[] } {
  const entries = stripSingleRootFolder(indexZipEntries(existingZipBytes));
  const budget = createInflateBudget();
  const meta = parseCdpMetadata(entries, budget);

  const title = patch.title ?? meta.title;
  const timeLimitMs = patch.timeLimitMs ?? meta.timeLimitMs;
  const memoryLimitMb = patch.memoryLimitMb ?? meta.memoryLimitMb;
  const balloonColor = patch.balloonColor ?? meta.balloonColor;
  const shortName = patch.shortName ?? meta.shortName;

  const overrides = new Map<string, Uint8Array>();
  overrides.set("domjudge-problem.ini", bytesOf(buildDomjudgeIni({ title, timeLimitMs, balloonColor, shortName })));
  if (patch.title !== undefined || patch.memoryLimitMb !== undefined || !entries.has("problem.yaml")) {
    overrides.set(
      "problem.yaml",
      bytesOf(
        buildProblemYaml({
          title,
          memoryLimitMb,
          customValidation: meta.customValidation,
          validatorFlags: meta.validatorFlags,
        }),
      ),
    );
  }

  if (patch.statementPdf) {
    overrides.set("problem_statement/problem.pdf", patch.statementPdf);
  }

  if (patch.upsertTest) {
    const safeName = patch.upsertTest.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
    if (!safeName || safeName === "." || safeName === "..") {
      throw new RangeError("Invalid test name");
    }
    overrides.set(`data/${patch.upsertTest.bucket}/${safeName}.in`, bytesOf(patch.upsertTest.input));
    overrides.set(`data/${patch.upsertTest.bucket}/${safeName}.ans`, bytesOf(patch.upsertTest.output));
  }

  const outList: ZipEntry[] = [];
  for (const [path, entry] of entries) {
    if (overrides.has(path)) continue;
    // Remove legacy statement PDF paths (e.g. problem.en.pdf) when replacing the statement PDF.
    if (patch.statementPdf && (/^problem_statement\/.*\.pdf$/i.test(path) || path.toLowerCase() === "problem.pdf")) {
      continue;
    }
    outList.push({ path, raw: toRawPayload(entry), executable: entry.executable });
  }
  for (const [path, data] of overrides) {
    outList.push({ path, data });
  }

  // Recompute samples from untouched sample entries + any overridden sample entries.
  const sampleIns = new Map<string, string>();
  const sampleOuts = new Map<string, string>();
  for (const [path, entry] of entries) {
    if (overrides.has(path)) continue;
    const m = path.match(/^data\/sample\/(.+)\.(in|ans|out)$/i);
    if (!m) continue;
    const content = textOf(inflateIndexedEntry(entry, budget));
    if (m[2].toLowerCase() === "in") sampleIns.set(m[1], content);
    else sampleOuts.set(m[1], content);
  }
  for (const [path, data] of overrides) {
    const m = path.match(/^data\/sample\/(.+)\.(in|ans|out)$/i);
    if (!m) continue;
    const content = textOf(data);
    if (m[2].toLowerCase() === "in") sampleIns.set(m[1], content);
    else sampleOuts.set(m[1], content);
  }
  const samples: IcpcProblemSample[] = Array.from(sampleIns.keys())
    .sort()
    .map((name) => ({
      name,
      input: sampleIns.get(name) ?? "",
      output: sampleOuts.get(name) ?? "",
    }));

  return {
    cdpZip: buildZip(outList),
    samples,
  };
}

export type ExtractedTestcasePreview = {
  ordinal: number;
  group: "sample" | "secret";
  name: string;
  input: string;
  expectedOutput: string;
  inputBytes: number;
  outputBytes: number;
  inputTruncated: boolean;
  outputTruncated: boolean;
};

type IndexedTestcasePair = {
  ordinal: number;
  group: "sample" | "secret";
  name: string;
  inEntry: IndexedZipEntry;
  ansEntry: IndexedZipEntry | null;
};

function indexCdpTestcases(zipBytes: Uint8Array): IndexedTestcasePair[] {
  const entries = indexZipEntries(zipBytes);
  const sampleIn = new Map<string, IndexedZipEntry>();
  const sampleAns = new Map<string, IndexedZipEntry>();
  const secretIn = new Map<string, IndexedZipEntry>();
  const secretAns = new Map<string, IndexedZipEntry>();

  for (const [entryPath, entry] of entries) {
    const m = entryPath.match(/^data\/(sample|secret)\/(.+)\.(in|ans|out)$/i);
    if (!m) continue;
    const bucket = m[1].toLowerCase();
    const base = m[2];
    const ext = m[3].toLowerCase();
    if (bucket === "sample") {
      if (ext === "in") sampleIn.set(base, entry);
      else if (ext === "ans" || !sampleAns.has(base)) sampleAns.set(base, entry);
    } else {
      if (ext === "in") secretIn.set(base, entry);
      else if (ext === "ans" || !secretAns.has(base)) secretAns.set(base, entry);
    }
  }

  const ordered: IndexedTestcasePair[] = [];
  let ordinal = 1;
  for (const name of Array.from(sampleIn.keys()).sort()) {
    ordered.push({
      ordinal: ordinal++,
      group: "sample",
      name,
      inEntry: sampleIn.get(name)!,
      ansEntry: sampleAns.get(name) ?? null,
    });
  }
  for (const name of Array.from(secretIn.keys()).sort()) {
    ordered.push({
      ordinal: ordinal++,
      group: "secret",
      name,
      inEntry: secretIn.get(name)!,
      ansEntry: secretAns.get(name) ?? null,
    });
  }
  return ordered;
}

/**
 * Extract all testcases from a canonical CDP zip in exact DOMjudge ordinal order
 * (`data/sample/*` sorted lexicographically, then `data/secret/*` sorted lexicographically).
 * Previews are capped at `maxPreviewChars` (default 16 KB) per input/output for fast UI transfer.
 */
export function extractAllTestcasesFromCdpZip(
  zipBytes: Uint8Array,
  opts?: { maxPreviewChars?: number; ordinals?: readonly number[] },
): ExtractedTestcasePreview[] {
  const maxChars = Math.max(256, opts?.maxPreviewChars ?? 16_384);
  const filterSet = opts?.ordinals ? new Set(opts.ordinals) : null;
  const pairs = indexCdpTestcases(zipBytes);
  const budget = createInflateBudget();
  const out: ExtractedTestcasePreview[] = [];

  for (const pair of pairs) {
    if (filterSet && !filterSet.has(pair.ordinal)) continue;
    const inBuf = inflateIndexedEntry(pair.inEntry, budget);
    const ansBuf = pair.ansEntry ? inflateIndexedEntry(pair.ansEntry, budget) : new Uint8Array(0);
    const inText = textOf(inBuf);
    const ansText = textOf(ansBuf);
    const inputTruncated = inText.length > maxChars;
    const outputTruncated = ansText.length > maxChars;
    out.push({
      ordinal: pair.ordinal,
      group: pair.group,
      name: pair.name,
      input: inputTruncated ? inText.slice(0, maxChars) : inText,
      expectedOutput: outputTruncated ? ansText.slice(0, maxChars) : ansText,
      inputBytes: inBuf.byteLength,
      outputBytes: ansBuf.byteLength,
      inputTruncated,
      outputTruncated,
    });
  }

  return out;
}

/**
 * Extract the full input & expected output for a single 1-based testcase ordinal
 * so a judge can execute a submission against it in the sandbox.
 */
export function extractTestcaseByOrdinal(
  zipBytes: Uint8Array,
  ordinal: number,
  maxBytes = 512 * 1024,
): { ordinal: number; group: "sample" | "secret"; name: string; input: string; expectedOutput: string | null } | null {
  const pairs = indexCdpTestcases(zipBytes);
  const pair = pairs.find((p) => p.ordinal === ordinal);
  if (!pair) return null;
  if (pair.inEntry.uncompSize > maxBytes) {
    throw new Error(`Testcase #${ordinal} input is too large to run in sandbox (${Math.round(pair.inEntry.uncompSize / 1024)} KB).`);
  }
  const budget = createInflateBudget();
  const inText = textOf(inflateIndexedEntry(pair.inEntry, budget, maxBytes));
  let ansText: string | null = null;
  if (pair.ansEntry && pair.ansEntry.uncompSize <= maxBytes) {
    try {
      ansText = textOf(inflateIndexedEntry(pair.ansEntry, budget, maxBytes));
    } catch {
      ansText = null;
    }
  }
  return {
    ordinal: pair.ordinal,
    group: pair.group,
    name: pair.name,
    input: inText,
    expectedOutput: ansText,
  };
}

// --- Low-RAM disk-streaming ZIP reader/writer for large Polygon packages ---

export type ParsedProblemPackageFile = Omit<ParsedProblemPackage, "cdpZip"> & {
  cdpZipPath: string;
  cdpZipBytes: number;
  statementPdfPath: string | null;
  hasStatementPdf: boolean;
};

export type ParseProblemFileOptions = ParseProblemOptions & {
  /** Optional temp path to write statement PDF directly to disk (avoids pinning PDF bytes in RAM during DOMjudge upload). */
  statementPdfDestPath?: string;
  signal?: AbortSignal;
};

type FileIndexedZipEntry = {
  path: string;
  method: 0 | 8;
  crc: number;
  compSize: number;
  uncompSize: number;
  executable: boolean;
  dataStart: number;
};

type FileZipOutputEntry =
  | { path: string; data: Uint8Array; executable?: boolean }
  | { path: string; sourceEntry: FileIndexedZipEntry; executable?: boolean };

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function readExactFromHandle(fh: FileHandle, offset: number, length: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const { bytesRead } = await fh.read(buf, pos, length - pos, offset + pos);
    if (bytesRead === 0) {
      throw new Error("Unexpected end of file while reading ZIP archive");
    }
    pos += bytesRead;
  }
  return buf;
}

async function writeAllToHandle(fh: FileHandle, buf: Uint8Array): Promise<void> {
  let pos = 0;
  while (pos < buf.byteLength) {
    const { bytesWritten } = await fh.write(buf, pos, buf.byteLength - pos);
    if (bytesWritten === 0) {
      throw new Error("Failed to write ZIP output to disk");
    }
    pos += bytesWritten;
  }
}

async function indexZipEntriesFromFile(
  fh: FileHandle,
  fileSize: number,
  signal?: AbortSignal,
): Promise<Map<string, FileIndexedZipEntry>> {
  throwIfAborted(signal);
  if (fileSize < 22) {
    throw new Error("Invalid ZIP archive: missing End of Central Directory");
  }
  const tailLen = Math.min(fileSize, 65557);
  const tailOffset = fileSize - tailLen;
  const tail = await readExactFromHandle(fh, tailOffset, tailLen);

  let eocdRel = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tail.length) {
        eocdRel = i;
        break;
      }
    }
  }
  if (eocdRel === -1) {
    throw new Error("Invalid ZIP archive: missing End of Central Directory");
  }

  const totalEntries = tail.readUInt16LE(eocdRel + 10);
  const cdSize = tail.readUInt32LE(eocdRel + 12);
  const cdOffset = tail.readUInt32LE(eocdRel + 16);
  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error("ZIP64 archives are not supported");
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES})`);
  }
  if (cdSize > MAX_CD_BYTES) {
    throw new Error(`ZIP central directory exceeds maximum size limit (${Math.round(MAX_CD_BYTES / (1024 * 1024))}MB)`);
  }
  if (cdOffset > fileSize || cdOffset + cdSize > fileSize) {
    throw new Error("Corrupted ZIP archive: central directory offset out of bounds");
  }

  const cdBuf = await readExactFromHandle(fh, cdOffset, cdSize);
  const map = new Map<string, FileIndexedZipEntry>();
  let pos = 0;
  let totalDeclaredUncompressed = 0;
  const maxMb = Math.round(MAX_UNCOMPRESSED_BYTES / (1024 * 1024));
  const localHdr = Buffer.allocUnsafe(30);

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdBuf.length || cdBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory");
    }
    const flags = cdBuf.readUInt16LE(pos + 8);
    const method = cdBuf.readUInt16LE(pos + 10);
    const crc = cdBuf.readUInt32LE(pos + 16);
    const compSize = cdBuf.readUInt32LE(pos + 20);
    const uncompSize = cdBuf.readUInt32LE(pos + 24);
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const externalAttrs = cdBuf.readUInt32LE(pos + 38);
    const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error("ZIP64 entries are not supported");
    }
    if (pos + 46 + nameLen + extraLen + commentLen > cdBuf.length) {
      throw new Error("Corrupted ZIP central directory entry bounds");
    }
    const rawName = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue;
    const entryPath = normalizeZipPath(rawName);

    if ((flags & 0x01) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported (${entryPath})`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${method} on ${entryPath}`);
    }
    if (method === 0 && compSize !== uncompSize) {
      throw new Error(`Corrupted stored entry size for ${entryPath}`);
    }
    if (localHeaderOffset + 30 > fileSize) {
      throw new Error(`Corrupted local file header for ${entryPath}`);
    }
    let hdrPos = 0;
    while (hdrPos < 30) {
      const { bytesRead } = await fh.read(localHdr, hdrPos, 30 - hdrPos, localHeaderOffset + hdrPos);
      if (bytesRead === 0) throw new Error(`Corrupted local file header for ${entryPath}`);
      hdrPos += bytesRead;
    }
    if (localHdr.readUInt32LE(0) !== 0x04034b50) {
      throw new Error(`Corrupted local file header for ${entryPath}`);
    }
    const localNameLen = localHdr.readUInt16LE(26);
    const localExtraLen = localHdr.readUInt16LE(28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > fileSize) {
      throw new Error(`Corrupted compressed data bounds for ${entryPath}`);
    }

    totalDeclaredUncompressed += uncompSize;
    if (totalDeclaredUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxMb}MB)`);
    }

    map.set(entryPath, {
      path: entryPath,
      method,
      crc,
      compSize,
      uncompSize,
      executable: ((externalAttrs >>> 16) & 0o111) !== 0,
      dataStart,
    });

    if (i > 0 && i % 128 === 0) {
      throwIfAborted(signal);
      await yieldEventLoop();
    }
  }

  return map;
}

async function inflateFileEntry(
  fh: FileHandle,
  entry: FileIndexedZipEntry,
  budget: InflateBudget,
  maxEntryBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  const maxMb = Math.round(MAX_UNCOMPRESSED_BYTES / (1024 * 1024));
  const limit = Math.min(budget.remainingBytes, Math.max(0, maxEntryBytes));
  if (limit <= 0) {
    throw new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxMb}MB)`);
  }
  if (entry.uncompSize > limit || (entry.method === 0 && entry.compSize > limit)) {
    throw new Error(`ZIP entry ${entry.path} exceeds maximum uncompressed size limit`);
  }
  if (entry.compSize > limit + 1024 * 1024) {
    throw new Error(`ZIP entry ${entry.path} compressed size exceeds limit`);
  }

  const compData = entry.compSize > 0 ? await readExactFromHandle(fh, entry.dataStart, entry.compSize) : Buffer.alloc(0);
  let data: Uint8Array;
  if (entry.method === 0) {
    data = compData;
  } else {
    try {
      data = await inflateRawAsync(compData, { maxOutputLength: limit });
    } catch {
      throw new Error(`Failed to inflate ${entry.path} (corrupted or exceeds size limit)`);
    }
  }
  budget.remainingBytes -= data.byteLength;
  return data;
}

async function writeFileEntryToDisk(
  sourceFh: FileHandle,
  entry: FileIndexedZipEntry,
  destPath: string,
  budget: InflateBudget,
  maxEntryBytes: number,
  signal?: AbortSignal,
): Promise<void> {
  const bytes = await inflateFileEntry(sourceFh, entry, budget, maxEntryBytes, signal);
  const outFh = await open(destPath, "w");
  try {
    await writeAllToHandle(outFh, bytes);
  } catch (err) {
    await outFh.close().catch(() => {});
    await rm(destPath, { force: true }).catch(() => {});
    throw err;
  } finally {
    await outFh.close().catch(() => {});
  }
}

function dedupeZipOutputEntries(entries: readonly FileZipOutputEntry[]): FileZipOutputEntry[] {
  const byPath = new Map<string, FileZipOutputEntry>();
  for (const entry of entries) {
    const safePath = normalizeZipPath(entry.path);
    byPath.set(safePath, { ...entry, path: safePath });
  }
  return Array.from(byPath.values());
}

async function writeZipEntriesToFile(
  destPath: string,
  sourceFh: FileHandle,
  rawEntries: readonly FileZipOutputEntry[],
  signal?: AbortSignal,
): Promise<{ bytes: number }> {
  const entries = dedupeZipOutputEntries(rawEntries);
  if (entries.length > 0xffff) {
    throw new Error("Output CDP ZIP exceeds standard 65,535 entry limit");
  }

  const destFh = await open(destPath, "w");
  const centralParts: Buffer[] = [];
  const copyBuf = Buffer.allocUnsafe(64 * 1024);
  const localHdr = Buffer.alloc(30);
  let offset = 0;

  try {
    for (let idx = 0; idx < entries.length; idx++) {
      throwIfAborted(signal);
      const entry = entries[idx];
      const nameBuf = Buffer.from(entry.path, "utf8");
      if (nameBuf.length > 0xffff) {
        throw new Error(`ZIP entry path too long: ${entry.path.slice(0, 64)}…`);
      }

      let method: 0 | 8;
      let crc: number;
      let compSize: number;
      let uncompSize: number;
      let compBuf: Buffer | null = null;
      let sourceEntry: FileIndexedZipEntry | null = null;

      if ("sourceEntry" in entry) {
        sourceEntry = entry.sourceEntry;
        method = sourceEntry.method;
        crc = sourceEntry.crc;
        compSize = sourceEntry.compSize;
        uncompSize = sourceEntry.uncompSize;
      } else {
        method = 8;
        const rawBuf = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength);
        compBuf = await deflateRawAsync(rawBuf);
        crc = crc32(rawBuf);
        compSize = compBuf.length;
        uncompSize = rawBuf.length;
      }

      if (offset > 0xffffffff) {
        throw new Error("Output CDP ZIP exceeds 4 GB standard ZIP limit");
      }

      localHdr.fill(0);
      localHdr.writeUInt32LE(0x04034b50, 0);
      localHdr.writeUInt16LE(20, 4);
      localHdr.writeUInt16LE(0x0800, 6);
      localHdr.writeUInt16LE(method, 8);
      localHdr.writeUInt32LE(crc, 14);
      localHdr.writeUInt32LE(compSize, 18);
      localHdr.writeUInt32LE(uncompSize, 22);
      localHdr.writeUInt16LE(nameBuf.length, 26);
      localHdr.writeUInt16LE(0, 28);

      await writeAllToHandle(destFh, localHdr);
      await writeAllToHandle(destFh, nameBuf);

      if (compBuf) {
        if (compBuf.length > 0) {
          await writeAllToHandle(destFh, compBuf);
        }
      } else if (sourceEntry && sourceEntry.compSize > 0) {
        let copied = 0;
        while (copied < sourceEntry.compSize) {
          if ((copied & 0xfffff) === 0) throwIfAborted(signal);
          const toRead = Math.min(copyBuf.length, sourceEntry.compSize - copied);
          const { bytesRead } = await sourceFh.read(copyBuf, 0, toRead, sourceEntry.dataStart + copied);
          if (bytesRead === 0) {
            throw new Error(`Truncated ZIP entry data for ${sourceEntry.path}`);
          }
          await writeAllToHandle(destFh, copyBuf.subarray(0, bytesRead));
          copied += bytesRead;
        }
      }

      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE((3 << 8) | 20, 4); // Unix + ZIP 2.0
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0x0800, 8);
      central.writeUInt16LE(method, 10);
      central.writeUInt32LE(crc, 16);
      central.writeUInt32LE(compSize, 20);
      central.writeUInt32LE(uncompSize, 24);
      central.writeUInt16LE(nameBuf.length, 28);
      const unixMode = entry.executable ? 0o100755 : 0o100644;
      central.writeUInt32LE((unixMode << 16) >>> 0, 38);
      central.writeUInt32LE(offset, 42);

      centralParts.push(central, nameBuf);
      offset += 30 + nameBuf.length + compSize;

      if (idx > 0 && idx % 32 === 0) {
        await yieldEventLoop();
      }
    }

    const cdSize = centralParts.reduce((s, b) => s + b.length, 0);
    if (offset > 0xffffffff || offset + cdSize + 22 > 0xffffffff) {
      throw new Error("Output CDP ZIP exceeds 4 GB standard ZIP limit");
    }
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(offset, 16);

    const footer = Buffer.concat([...centralParts, eocd]);
    await writeAllToHandle(destFh, footer);
    return { bytes: offset + footer.length };
  } catch (err) {
    await destFh.close().catch(() => {});
    await rm(destPath, { force: true }).catch(() => {});
    throw err;
  } finally {
    await destFh.close().catch(() => {});
  }
}

async function extractStatementImagesFromFile(
  fh: FileHandle,
  entries: Map<string, FileIndexedZipEntry>,
  budget: InflateBudget,
  dirPrefixes: string[],
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const images: Record<string, string> = {};
  const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
  const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;
  let totalBytes = 0;

  for (const [entryPath, entry] of entries) {
    throwIfAborted(signal);
    const lower = entryPath.toLowerCase();
    if (!dirPrefixes.some((p) => lower.startsWith(p))) continue;
    const ext = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
        ? "image/jpeg"
        : lower.endsWith(".gif")
          ? "image/gif"
          : lower.endsWith(".webp")
            ? "image/webp"
            : null;
    if (!ext) continue;
    if (entry.uncompSize > MAX_IMAGE_BYTES || totalBytes + entry.uncompSize > MAX_TOTAL_IMAGE_BYTES) continue;
    const remainingImageBudget = Math.min(MAX_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES - totalBytes);
    if (remainingImageBudget <= 0) break;
    let bytes: Uint8Array;
    try {
      bytes = await inflateFileEntry(fh, entry, budget, remainingImageBudget, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      continue;
    }
    if (bytes.byteLength > remainingImageBudget) continue;
    totalBytes += bytes.byteLength;
    const base = entryPath.split("/").pop()?.toLowerCase();
    if (base && !images[base]) {
      images[base] = `data:${ext};base64,${Buffer.from(bytes).toString("base64")}`;
    }
  }
  return images;
}

async function extractStructuredStatementFromFile(
  fh: FileHandle,
  entries: Map<string, FileIndexedZipEntry>,
  budget: InflateBudget,
  kind: "polygon" | "cdp",
  signal?: AbortSignal,
): Promise<IcpcProblemStatement | null> {
  if (kind === "polygon") {
    const images = await extractStatementImagesFromFile(
      fh,
      entries,
      budget,
      ["statements/english/", "statements/.html/english/", "statements/", "files/", "images/"],
      signal,
    );
    let propsEntry: FileIndexedZipEntry | null = null;
    for (const [p, entry] of entries) {
      if (/^statements\/english\/problem-properties\.json$/i.test(p)) {
        propsEntry = entry;
        break;
      }
    }
    if (!propsEntry) {
      for (const [p, entry] of entries) {
        if (/^statements\/[^/]+\/problem-properties\.json$/i.test(p)) {
          propsEntry = entry;
          break;
        }
      }
    }
    if (propsEntry) {
      const parsed = parsePolygonPropertiesJson(
        textOf(await inflateFileEntry(fh, propsEntry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
        images,
      );
      if (parsed) return parsed;
    }

    let texEntry: FileIndexedZipEntry | null = null;
    for (const [p, entry] of entries) {
      if (/^statements\/english\/problem\.tex$/i.test(p) || /^statements\/[^/]+\/problem\.tex$/i.test(p)) {
        texEntry = entry;
        if (p.toLowerCase().includes("/english/")) break;
      }
    }
    if (texEntry) {
      const parsed = parseLatexStatement(
        textOf(await inflateFileEntry(fh, texEntry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
        images,
      );
      if (parsed) return parsed;
    }

    for (const [p, entry] of entries) {
      if (/^statements\/\.html\/english\/problem\.html$/i.test(p) || /^statements\/\.html\/[^/]+\/problem\.html$/i.test(p)) {
        const html = sanitizeStatementHtml(
          textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
          images,
        );
        if (html) return { format: "html", html };
      }
    }
    return null;
  }

  const images = await extractStatementImagesFromFile(fh, entries, budget, ["problem_statement/"], signal);
  const jsonEntry = entries.get("problem_statement/statement.json");
  if (jsonEntry) {
    try {
      const sanitized = sanitizeIcpcProblemStatement(
        JSON.parse(textOf(await inflateFileEntry(fh, jsonEntry, budget, MAX_TEXT_ENTRY_BYTES * 3, signal))),
      );
      if (sanitized) return sanitized;
    } catch {
      // ignore malformed cached statement.json
    }
  }

  let texEntry: FileIndexedZipEntry | null = null;
  for (const [p, entry] of entries) {
    if (/^problem_statement\/problem(?:\.en)?\.tex$/i.test(p)) {
      texEntry = entry;
      if (p.toLowerCase().endsWith(".en.tex")) break;
    }
  }
  if (texEntry) {
    const parsed = parseLatexStatement(
      textOf(await inflateFileEntry(fh, texEntry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
      images,
    );
    if (parsed) return parsed;
  }

  for (const [p, entry] of entries) {
    if (/^problem_statement\/.*\.html?$/i.test(p)) {
      const html = sanitizeStatementHtml(
        textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
        images,
      );
      if (html) return { format: "html", html };
    }
  }

  return null;
}

/**
 * Streaming file-to-file variant of `parseAndNormalizeProblemZip`.
 * Indexes only the ZIP Central Directory, inflates only bounded metadata/samples/statements/solutions
 * using async zlib, and stream-copies compressed testdata directly from `sourceZipPath` to `destCdpPath`
 * in 64 KB chunks so even 200 MB Polygon packages convert with < 15 MB peak RAM.
 */
export async function parseAndNormalizeProblemZipFile(
  sourceZipPath: string,
  destCdpPath: string,
  fallbackTitle = "Untitled Problem",
  opts?: ParseProblemFileOptions,
): Promise<ParsedProblemPackageFile> {
  const signal = opts?.signal;
  const fh = await open(sourceZipPath, "r");
  try {
    const stat = await fh.stat();
    const entries = stripSingleRootFolder(await indexZipEntriesFromFile(fh, stat.size, signal));
    const budget = createInflateBudget();

    // --- Branch A: Codeforces Polygon Linux Package (`problem.xml`) ---
    const problemXmlEntry = entries.get("problem.xml");
    if (problemXmlEntry) {
      const xml = textOf(await inflateFileEntry(fh, problemXmlEntry, budget, MAX_TEXT_ENTRY_BYTES, signal));
      const titleMatch =
        xml.match(/<name[^>]*language="english"[^>]*value="([^"]+)"/i) ??
        xml.match(/<name[^>]*value="([^"]+)"/i);
      const tlMatch = xml.match(/<time-limit>(\d+)<\/time-limit>/i);
      const mlMatch = xml.match(/<memory-limit>(\d+)<\/memory-limit>/i);

      const title = stripNullBytes(titleMatch?.[1] ? decodeXmlEntities(titleMatch[1].trim()) : fallbackTitle);
      const timeLimitMs = tlMatch ? Math.max(100, Number.parseInt(tlMatch[1], 10)) : 2000;
      const memoryLimitBytes = mlMatch ? Number.parseInt(mlMatch[1], 10) : 256 * 1024 * 1024;
      const memoryLimitMb = Math.max(16, Math.round(memoryLimitBytes / (1024 * 1024)));

      const mainTestsetMatch =
        xml.match(/<testset[^>]*name="tests"[^>]*>([\s\S]*?)<\/testset>/i) ??
        xml.match(/<testset\b[^>]*>([\s\S]*?)<\/testset>/i);
      const testsetXml = mainTestsetMatch?.[1] ?? "";
      const sampleIndices = new Set<number>();
      const testTags = testsetXml.match(/<test(?=\s|\/?>)[^>]*>/gi) ?? [];
      testTags.forEach((tag, idx) => {
        if (/sample="true"/i.test(tag)) sampleIndices.add(idx + 1);
      });

      const checkerName = xml.match(/<checker[^>]*name="([^"]+)"/i)?.[1]?.trim() ?? "";
      const floatFlag = FLOAT_TOLERANCE_BY_CHECKER.get(checkerName);
      const hasCustomChecker = entries.has("check.cpp") && !STD_POLYGON_DEFAULT_CHECKERS.has(checkerName) && !floatFlag;

      const cdpList: FileZipOutputEntry[] = [];
      cdpList.push({
        path: "problem.yaml",
        data: bytesOf(
          buildProblemYaml({
            title,
            memoryLimitMb,
            customValidation: hasCustomChecker,
            validatorFlags: floatFlag,
          }),
        ),
      });
      cdpList.push({
        path: "domjudge-problem.ini",
        data: bytesOf(
          buildDomjudgeIni({
            title,
            timeLimitMs,
            shortName: opts?.shortName,
            balloonColor: opts?.balloonColor,
          }),
        ),
      });

      let maxTestNum = 0;
      for (const entryPath of entries.keys()) {
        const m = entryPath.match(/^tests\/(\d+)(\.a)?$/);
        if (m) maxTestNum = Math.max(maxTestNum, Number.parseInt(m[1], 10));
      }
      const padWidth = Math.max(2, String(maxTestNum).length);

      let testInputsFound = 0;
      let testAnswersFound = 0;
      const sampleIns = new Map<string, string>();
      const sampleOuts = new Map<string, string>();
      for (const [entryPath, entry] of entries) {
        const testMatch = entryPath.match(/^tests\/(\d+)(\.a)?$/);
        if (!testMatch) continue;
        const num = Number.parseInt(testMatch[1], 10);
        const isAns = Boolean(testMatch[2]);
        if (isAns) testAnswersFound++;
        else testInputsFound++;
        const isSample = sampleIndices.has(num);
        const bucket = isSample ? "sample" : "secret";
        const padded = String(num).padStart(padWidth, "0");
        cdpList.push({ path: `data/${bucket}/${padded}.${isAns ? "ans" : "in"}`, sourceEntry: entry });
        if (isSample) {
          const content = textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal));
          if (isAns) sampleOuts.set(padded, content);
          else sampleIns.set(padded, content);
        }
      }

      if (testTags.length > 0 && (testInputsFound === 0 || testAnswersFound === 0)) {
        throw new Error(
          "This looks like a Polygon Standard package (missing pre-generated test inputs/answers). In Polygon → Packages, download the Linux (Full) package instead.",
        );
      }

      if (sampleIns.size === 0) {
        for (const [p, entry] of entries) {
          if (!/^statements\/[^/]+\/problem-properties\.json$/i.test(p)) continue;
          try {
            const parsed = JSON.parse(
              textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
            ) as {
              sampleTests?: Array<{ input?: unknown; output?: unknown }>;
            };
            if (Array.isArray(parsed.sampleTests) && parsed.sampleTests.length > 0) {
              parsed.sampleTests.forEach((st, idx) => {
                if (typeof st?.input === "string") {
                  const name = String(idx + 1).padStart(padWidth, "0");
                  sampleIns.set(name, stripNullBytes(st.input));
                  sampleOuts.set(name, typeof st.output === "string" ? stripNullBytes(st.output) : "");
                }
              });
              break;
            }
          } catch {
            // ignore malformed problem-properties.json
          }
        }
      }

      if (sampleIns.size === 0) {
        const exIns = new Map<string, string>();
        const exOuts = new Map<string, string>();
        for (const [p, entry] of entries) {
          const m = p.match(/^statements\/[^/]+\/example\.(\d+)(\.a)?$/i);
          if (!m) continue;
          const name = String(Number.parseInt(m[1], 10)).padStart(padWidth, "0");
          const content = textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal));
          if (m[2]) {
            if (!exOuts.has(name)) exOuts.set(name, content);
          } else if (!exIns.has(name)) {
            exIns.set(name, content);
          }
        }
        for (const [name, input] of exIns) {
          sampleIns.set(name, input);
          sampleOuts.set(name, exOuts.get(name) ?? "");
        }
      }

      const samples: IcpcProblemSample[] = Array.from(sampleIns.keys())
        .sort()
        .map((name) => ({
          name,
          input: sampleIns.get(name) ?? "",
          output: sampleOuts.get(name) ?? "",
        }));

      let statementEntry: FileIndexedZipEntry | null = null;
      for (const [entryPath, entry] of entries) {
        if (/^statements\/\.pdf\/english\/.*\.pdf$/i.test(entryPath) || /^statements\/english\/.*\.pdf$/i.test(entryPath)) {
          statementEntry = entry;
          break;
        }
      }
      if (!statementEntry) {
        for (const [entryPath, entry] of entries) {
          if (entryPath.toLowerCase().endsWith(".pdf")) {
            statementEntry = entry;
            break;
          }
        }
      }
      let statementPdf: Uint8Array | null = null;
      let statementPdfPath: string | null = null;
      if (statementEntry) {
        if (opts?.statementPdfDestPath) {
          await writeFileEntryToDisk(
            fh,
            statementEntry,
            opts.statementPdfDestPath,
            budget,
            MAX_PDF_ENTRY_BYTES,
            signal,
          );
          statementPdfPath = opts.statementPdfDestPath;
        } else {
          statementPdf = await inflateFileEntry(fh, statementEntry, budget, MAX_PDF_ENTRY_BYTES, signal);
        }
        cdpList.push({ path: "problem_statement/problem.pdf", sourceEntry: statementEntry });
      }

      const statement = await extractStructuredStatementFromFile(fh, entries, budget, "polygon", signal);
      if (statement) {
        cdpList.push({
          path: "problem_statement/statement.json",
          data: bytesOf(JSON.stringify(statement)),
        });
      }

      if (hasCustomChecker) {
        cdpList.push({
          path: "output_validators/checker/checker.cpp",
          sourceEntry: entries.get("check.cpp")!,
        });
        const testlibEntry = entries.get("files/testlib.h");
        if (testlibEntry) {
          cdpList.push({
            path: "output_validators/checker/testlib.h",
            sourceEntry: testlibEntry,
          });
        }
        cdpList.push({
          path: "output_validators/checker/build",
          data: bytesOf(POLYGON_CHECKER_BUILD_SCRIPT),
          executable: true,
        });
        cdpList.push({
          path: "output_validators/checker/run",
          data: bytesOf(POLYGON_CHECKER_RUN_SCRIPT),
          executable: true,
        });
      }

      const modelSolutions: ParsedModelSolution[] = [];
      const seenSubmissionPaths = new Set<string>();
      const solRegex = /<solution[^>]*tag="([^"]+)"[^>]*>(?:(?!<\/solution>)[\s\S])*?<source[^>]*path="([^"]+)"/gi;
      let m: RegExpExecArray | null;
      while ((m = solRegex.exec(xml)) !== null && modelSolutions.length < MAX_MODEL_SOLUTIONS) {
        const verdict = mapPolygonTagToVerdict(m[1]);
        const solPath = m[2].replace(/^\.\//, "");
        const solEntry = entries.get(solPath);
        const lang = detectLanguage(solPath);
        if (!solEntry || !lang) continue;
        const filename = solPath.split("/").pop() ?? solPath;
        modelSolutions.push({
          name: stripNullBytes(filename),
          language: lang,
          sourceCode: textOf(await inflateFileEntry(fh, solEntry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
          expectedVerdict: verdict,
        });
        const dir =
          verdict === "AC"
            ? "accepted"
            : verdict === "TLE"
              ? "time_limit_exceeded"
              : verdict === "WA"
                ? "wrong_answer"
                : "run_time_error";
        let targetPath = `submissions/${dir}/${filename}`;
        if (seenSubmissionPaths.has(targetPath)) {
          targetPath = `submissions/${dir}/${seenSubmissionPaths.size}_${filename}`;
        }
        seenSubmissionPaths.add(targetPath);
        cdpList.push({ path: targetPath, sourceEntry: solEntry });
      }

      const written = await writeZipEntriesToFile(destCdpPath, fh, cdpList, signal);
      return {
        format: "polygon",
        title,
        timeLimitMs,
        memoryLimitMb,
        balloonColor: opts?.balloonColor,
        samples,
        statementPdf,
        statementPdfPath,
        hasStatementPdf: Boolean(statementEntry),
        statement,
        modelSolutions,
        cdpZipPath: destCdpPath,
        cdpZipBytes: written.bytes,
      };
    }

    // --- Branch B: Native ICPC / Kattis / DOMjudge CDP ---
    const yamlEntry = entries.get("problem.yaml");
    const iniEntry = entries.get("domjudge-problem.ini");
    const yaml = yamlEntry ? textOf(await inflateFileEntry(fh, yamlEntry, budget, MAX_TEXT_ENTRY_BYTES, signal)) : "";
    const ini = iniEntry ? textOf(await inflateFileEntry(fh, iniEntry, budget, MAX_TEXT_ENTRY_BYTES, signal)) : "";

    const unquote = (raw: string | undefined) => raw?.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
    const yamlName = unquote(yaml.match(/^name:\s*(.+?)\s*$/m)?.[1]);
    const iniName = unquote(ini.match(/^name\s*=\s*(.+?)\s*$/m)?.[1]);
    const title = stripNullBytes(iniName || yamlName || fallbackTitle);

    const iniTl = ini.match(/^timelimit\s*=\s*['"]?([\d.]+)['"]?\s*$/m)?.[1];
    const timeLimitMs = iniTl ? Math.max(100, Math.round(Number.parseFloat(iniTl) * 1000)) : 2000;

    const yamlMem = yaml.match(/^\s*memory:\s*(\d+)/m)?.[1];
    const memoryLimitMb = yamlMem ? Math.max(16, Number.parseInt(yamlMem, 10)) : 256;

    const balloonColor = unquote(ini.match(/^color\s*=\s*(.+?)\s*$/m)?.[1]);
    const shortName = unquote(ini.match(/^short-name\s*=\s*(.+?)\s*$/m)?.[1]);

    let statementEntry: FileIndexedZipEntry | null = null;
    for (const [entryPath, entry] of entries) {
      if (/^problem_statement\/.*\.pdf$/i.test(entryPath) || entryPath.toLowerCase() === "problem.pdf") {
        statementEntry = entry;
        break;
      }
    }
    let statementPdf: Uint8Array | null = null;
    let statementPdfPath: string | null = null;
    if (statementEntry) {
      if (opts?.statementPdfDestPath) {
        await writeFileEntryToDisk(
          fh,
          statementEntry,
          opts.statementPdfDestPath,
          budget,
          MAX_PDF_ENTRY_BYTES,
          signal,
        );
        statementPdfPath = opts.statementPdfDestPath;
      } else {
        statementPdf = await inflateFileEntry(fh, statementEntry, budget, MAX_PDF_ENTRY_BYTES, signal);
      }
    }

    const statement = await extractStructuredStatementFromFile(fh, entries, budget, "cdp", signal);

    const sampleIns = new Map<string, string>();
    const sampleOuts = new Map<string, string>();
    for (const [entryPath, entry] of entries) {
      const sm = entryPath.match(/^data\/sample\/(.+)\.(in|ans|out)$/i);
      if (!sm) continue;
      const content = textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal));
      if (sm[2].toLowerCase() === "in") sampleIns.set(sm[1], content);
      else sampleOuts.set(sm[1], content);
    }
    const samples: IcpcProblemSample[] = Array.from(sampleIns.keys())
      .sort()
      .map((name) => ({
        name,
        input: sampleIns.get(name) ?? "",
        output: sampleOuts.get(name) ?? "",
      }));

    const modelSolutions: ParsedModelSolution[] = [];
    for (const [entryPath, entry] of entries) {
      if (modelSolutions.length >= MAX_MODEL_SOLUTIONS) break;
      const sm = entryPath.match(/^submissions\/(accepted|time_limit_exceeded|wrong_answer|run_time_error)\/([^/]+)$/);
      if (!sm) continue;
      const lang = detectLanguage(sm[2]);
      if (!lang) continue;
      const verdictMap: Record<string, "AC" | "TLE" | "WA" | "RTE"> = {
        accepted: "AC",
        time_limit_exceeded: "TLE",
        wrong_answer: "WA",
        run_time_error: "RTE",
      };
      modelSolutions.push({
        name: stripNullBytes(sm[2]),
        language: lang,
        sourceCode: textOf(await inflateFileEntry(fh, entry, budget, MAX_TEXT_ENTRY_BYTES, signal)),
        expectedVerdict: verdictMap[sm[1]] ?? "AC",
      });
    }

    const cdpList: FileZipOutputEntry[] = [];
    const rewriteIni = Boolean(opts?.shortName || opts?.balloonColor);
    for (const [entryPath, entry] of entries) {
      if (rewriteIni && entryPath === "domjudge-problem.ini") continue;
      cdpList.push({ path: entryPath, sourceEntry: entry, executable: entry.executable });
    }
    if (rewriteIni) {
      cdpList.push({
        path: "domjudge-problem.ini",
        data: bytesOf(
          buildDomjudgeIni({
            title,
            timeLimitMs,
            shortName: opts?.shortName ?? shortName,
            balloonColor: balloonColor || opts?.balloonColor,
          }),
        ),
      });
    }

    const written = await writeZipEntriesToFile(destCdpPath, fh, cdpList, signal);
    return {
      format: "cdp",
      title,
      timeLimitMs,
      memoryLimitMb,
      balloonColor: balloonColor || opts?.balloonColor,
      samples,
      statementPdf,
      statementPdfPath,
      hasStatementPdf: Boolean(statementEntry),
      statement,
      modelSolutions,
      cdpZipPath: destCdpPath,
      cdpZipBytes: written.bytes,
    };
  } finally {
    await fh.close().catch(() => {});
  }
}

