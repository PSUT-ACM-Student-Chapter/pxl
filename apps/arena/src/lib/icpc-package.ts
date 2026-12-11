// Zero-dependency ZIP reader/writer + ICPC CDP & Codeforces Polygon package engine.
// Supports reading native ICPC/Kattis/DOMjudge zips, auto-converting Polygon Linux zips
// to DOMjudge-compatible CDP zips, and fast surgical mid-contest patching.

import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { IcpcProblemSample } from "@/db/schema";

const MAX_ZIP_ENTRIES = 8000;
const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB guard against zip bombs

export type ZipEntry = {
  path: string;
  data: Uint8Array;
};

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

/** Read a ZIP archive (Store method 0 or Deflate method 8) with strict bounds & zip-bomb guards. */
export function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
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
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES})`);
  }
  if (cdOffset > buf.length) {
    throw new Error("Corrupted ZIP archive: central directory offset out of bounds");
  }

  const map = new Map<string, Uint8Array>();
  let pos = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Corrupted ZIP central directory");
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen + extraLen + commentLen > buf.length) {
      throw new Error("Corrupted ZIP central directory entry bounds");
    }
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue;
    const path = normalizeZipPath(rawName);

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupted local file header for ${path}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) {
      throw new Error(`Corrupted compressed data bounds for ${path}`);
    }

    const maxMb = Math.round(MAX_UNCOMPRESSED_BYTES / (1024 * 1024));
    const remaining = MAX_UNCOMPRESSED_BYTES - totalUncompressed;
    if (remaining <= 0) {
      throw new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxMb}MB)`);
    }

    const compSlice = buf.subarray(dataStart, dataStart + compSize);
    let data: Uint8Array;
    if (method === 0) {
      if (compSlice.byteLength > remaining) {
        throw new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxMb}MB)`);
      }
      data = new Uint8Array(compSlice);
    } else if (method === 8) {
      try {
        data = new Uint8Array(inflateRawSync(compSlice, { maxOutputLength: remaining }));
      } catch {
        throw new Error(`Failed to inflate ${path} (corrupted or exceeds ${maxMb}MB limit)`);
      }
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} on ${path}`);
    }

    totalUncompressed += data.byteLength;
    map.set(path, data);
  }

  return map;
}

/** Build a standard ZIP archive from in-memory entries (Deflate method 8). */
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
    const rawBuf = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength);
    const compBuf = deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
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

  return new Uint8Array(Buffer.concat([...localParts, ...centralParts, eocd]));
}

function textOf(data: Uint8Array | undefined): string {
  return data ? Buffer.from(data).toString("utf8") : "";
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
  if (t.includes("wrong-answer") || t.includes("wa")) return "WA";
  if (t.includes("runtime-error") || t.includes("rte")) return "RTE";
  return "AC";
}

function stripSingleRootFolder(entries: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const keys = Array.from(entries.keys());
  if (keys.length === 0) return entries;
  const firstRoot = keys[0].split("/")[0];
  if (!firstRoot || !keys.every((k) => k.startsWith(`${firstRoot}/`))) {
    return entries;
  }
  const stripped = new Map<string, Uint8Array>();
  for (const [k, v] of entries) {
    stripped.set(k.slice(firstRoot.length + 1), v);
  }
  return stripped;
}

function buildDomjudgeIni(opts: { title: string; timeLimitMs: number; balloonColor?: string }): string {
  const safeTitle = opts.title.replace(/['\r\n]+/g, " ").trim() || "Problem";
  const lines = [
    `name='${safeTitle}'`,
    `timelimit='${(opts.timeLimitMs / 1000).toFixed(3).replace(/\.?0+$/, "")}'`,
  ];
  if (opts.balloonColor) {
    const safeColor = opts.balloonColor.replace(/['\r\n]+/g, "").trim();
    if (safeColor) lines.push(`color='${safeColor}'`);
  }
  return `${lines.join("\n")}\n`;
}

function buildProblemYaml(opts: { title: string; memoryLimitMb: number; customValidation?: boolean }): string {
  const lines = [
    `name: ${JSON.stringify(opts.title)}`,
    ...(opts.customValidation ? ["validation: custom"] : []),
    "limits:",
    `  memory: ${Math.max(16, Math.round(opts.memoryLimitMb))}`,
  ];
  return `${lines.join("\n")}\n`;
}

function parseCdpMetadata(entries: Map<string, Uint8Array>, fallbackTitle = "Untitled Problem") {
  const yaml = textOf(entries.get("problem.yaml"));
  const ini = textOf(entries.get("domjudge-problem.ini"));

  const yamlName = yaml.match(/^name:\s*['"]?(.+?)['"]?\s*$/m)?.[1]?.trim();
  const iniName = ini.match(/^name\s*=\s*['"]?(.+?)['"]?\s*$/m)?.[1]?.trim();
  const title = iniName || yamlName || fallbackTitle;

  const iniTl = ini.match(/^timelimit\s*=\s*['"]?([\d.]+)['"]?\s*$/m)?.[1];
  const timeLimitMs = iniTl ? Math.max(100, Math.round(Number.parseFloat(iniTl) * 1000)) : 2000;

  const yamlMem = yaml.match(/^\s*memory:\s*(\d+)/m)?.[1];
  const memoryLimitMb = yamlMem ? Math.max(16, Number.parseInt(yamlMem, 10)) : 256;

  const balloonColor = ini.match(/^color\s*=\s*['"]?([^'"\n]+)['"]?\s*$/m)?.[1]?.trim();
  const customValidation = /^validation:\s*custom/m.test(yaml);

  return { title, timeLimitMs, memoryLimitMb, balloonColor, customValidation };
}

function extractCdpSamples(entries: Map<string, Uint8Array>): IcpcProblemSample[] {
  const ins = new Map<string, string>();
  const outs = new Map<string, string>();
  for (const [path, data] of entries) {
    const m = path.match(/^data\/sample\/(.+)\.(in|ans|out)$/i);
    if (!m) continue;
    const base = m[1];
    const ext = m[2].toLowerCase();
    if (ext === "in") ins.set(base, textOf(data));
    else outs.set(base, textOf(data));
  }
  return Array.from(ins.keys())
    .sort()
    .map((name) => ({
      name,
      input: ins.get(name) ?? "",
      output: outs.get(name) ?? "",
    }));
}

function extractCdpSolutions(entries: Map<string, Uint8Array>): ParsedModelSolution[] {
  const out: ParsedModelSolution[] = [];
  for (const [path, data] of entries) {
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
      sourceCode: textOf(data),
      expectedVerdict: verdictMap[m[1]] ?? "AC",
    });
  }
  return out;
}

/**
 * Parse either a native ICPC/Kattis/DOMjudge CDP `.zip` OR a Codeforces Polygon Linux `.zip`.
 * Polygon zips are automatically converted into a valid DOMjudge CDP `.zip`.
 */
function parseNormalizedEntries(entries: Map<string, Uint8Array>, fallbackTitle = "Untitled Problem"): ParsedProblemPackage {
  // --- Branch A: Codeforces Polygon Linux Package (`problem.xml`) ---
  if (entries.has("problem.xml")) {
    const xml = textOf(entries.get("problem.xml"));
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
    const stdDefaultCheckers = new Set([
      "std::wcmp.cpp",
      "std::ncmp.cpp",
      "std::lcmp.cpp",
      "std::hcmp.cpp",
      "std::icmp.cpp",
      "std::yesno.cpp",
      "std::nyesno.cpp",
      "std::fcmp.cpp",
    ]);
    const floatToleranceByChecker: Record<string, string> = {
      "std::rcmp4.cpp": "float_tolerance 1e-4",
      "std::rcmp6.cpp": "float_tolerance 1e-6",
      "std::rcmp9.cpp": "float_tolerance 1e-9",
    };
    const floatFlag = floatToleranceByChecker[checkerName];
    const hasCustomChecker = entries.has("check.cpp") && !stdDefaultCheckers.has(checkerName) && !floatFlag;

    const cdpEntries = new Map<string, Uint8Array>();
    const yamlBase = buildProblemYaml({ title, memoryLimitMb, customValidation: hasCustomChecker });
    const yamlFull = floatFlag ? `${yamlBase}validator_flags: ${floatFlag}\n` : yamlBase;
    cdpEntries.set("problem.yaml", bytesOf(yamlFull));
    cdpEntries.set("domjudge-problem.ini", bytesOf(buildDomjudgeIni({ title, timeLimitMs })));

    // Copy tests into data/sample or data/secret
    let testInputsFound = 0;
    let testAnswersFound = 0;
    for (const [path, data] of entries) {
      const testMatch = path.match(/^tests\/(\d+)(\.a)?$/);
      if (!testMatch) continue;
      const num = Number.parseInt(testMatch[1], 10);
      const isAns = Boolean(testMatch[2]);
      if (isAns) testAnswersFound++;
      else testInputsFound++;
      const bucket = sampleIndices.has(num) ? "sample" : "secret";
      const padded = String(num).padStart(2, "0");
      cdpEntries.set(`data/${bucket}/${padded}.${isAns ? "ans" : "in"}`, data);
    }

    if (testTags.length > 0 && (testInputsFound === 0 || testAnswersFound === 0)) {
      throw new Error(
        "This looks like a Polygon Standard package (missing pre-generated test inputs/answers). In Polygon → Packages, download the Linux (Full) package instead.",
      );
    }

    // Statement PDF (prefer English PDF)
    let statementPdf: Uint8Array | null = null;
    for (const [path, data] of entries) {
      if (/^statements\/\.pdf\/english\/.*\.pdf$/i.test(path) || /^statements\/english\/.*\.pdf$/i.test(path)) {
        statementPdf = data;
        break;
      }
    }
    if (!statementPdf) {
      for (const [path, data] of entries) {
        if (path.toLowerCase().endsWith(".pdf")) {
          statementPdf = data;
          break;
        }
      }
    }
    if (statementPdf) {
      cdpEntries.set("problem_statement/problem.en.pdf", statementPdf);
    }

    // Custom testlib.h checker: wrap with DOMjudge build + run adapter (stdin -> temp file, exit 0->42 / non-zero->43)
    if (hasCustomChecker) {
      cdpEntries.set("output_validators/checker/checker.cpp", entries.get("check.cpp")!);
      if (entries.has("files/testlib.h")) {
        cdpEntries.set("output_validators/checker/testlib.h", entries.get("files/testlib.h")!);
      }
      cdpEntries.set(
        "output_validators/checker/build",
        bytesOf("#!/bin/sh\nset -e\ng++ -O2 -std=c++17 -I. checker.cpp -o checker_bin\n"),
      );
      cdpEntries.set(
        "output_validators/checker/run",
        bytesOf(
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
      );
    }

    // Model / jury solutions (bounded within each <solution>...</solution> tag)
    const modelSolutions: ParsedModelSolution[] = [];
    const solRegex = /<solution[^>]*tag="([^"]+)"[^>]*>(?:(?!<\/solution>)[\s\S])*?<source[^>]*path="([^"]+)"/gi;
    let m: RegExpExecArray | null;
    while ((m = solRegex.exec(xml)) !== null) {
      const verdict = mapPolygonTagToVerdict(m[1]);
      const solPath = m[2].replace(/^\.\//, "");
      const solBytes = entries.get(solPath);
      const lang = detectLanguage(solPath);
      if (!solBytes || !lang) continue;
      const filename = solPath.split("/").pop() ?? solPath;
      modelSolutions.push({
        name: filename,
        language: lang,
        sourceCode: textOf(solBytes),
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
      cdpEntries.set(`submissions/${dir}/${filename}`, solBytes);
    }

    return {
      format: "polygon",
      title,
      timeLimitMs,
      memoryLimitMb,
      samples: extractCdpSamples(cdpEntries),
      statementPdf,
      modelSolutions,
      cdpZip: buildZip(cdpEntries),
    };
  }

  // --- Branch B: Native ICPC / Kattis / DOMjudge CDP ---
  const meta = parseCdpMetadata(entries, fallbackTitle);

  let statementPdf: Uint8Array | null = null;
  for (const [path, data] of entries) {
    if (/^problem_statement\/.*\.pdf$/i.test(path) || path.toLowerCase() === "problem.pdf") {
      statementPdf = data;
      break;
    }
  }

  return {
    format: "cdp",
    title: meta.title,
    timeLimitMs: meta.timeLimitMs,
    memoryLimitMb: meta.memoryLimitMb,
    balloonColor: meta.balloonColor,
    samples: extractCdpSamples(entries),
    statementPdf,
    modelSolutions: extractCdpSolutions(entries),
    cdpZip: buildZip(entries),
  };
}

/**
 * Parse either a native ICPC/Kattis/DOMjudge CDP `.zip` OR a Codeforces Polygon Linux `.zip`.
 * Polygon zips are automatically converted into a valid DOMjudge CDP `.zip`.
 */
export function parseAndNormalizeProblemZip(zipBytes: Uint8Array, fallbackTitle = "Untitled Problem"): ParsedProblemPackage {
  const entries = stripSingleRootFolder(readZipEntries(zipBytes));
  return parseNormalizedEntries(entries, fallbackTitle);
}

export type ParsedUploadBundle =
  | { kind: "single"; problem: ParsedProblemPackage }
  | { kind: "contest"; problems: Array<{ letter: string; pkg: ParsedProblemPackage }> };

function extractSubEntries(entries: Map<string, Uint8Array>, prefix: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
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
): ParsedUploadBundle {
  const entries = stripSingleRootFolder(readZipEntries(zipBytes));
  if (!entries.has("contest.xml")) {
    return { kind: "single", problem: parseNormalizedEntries(entries, fallbackTitle) };
  }

  const contestXml = textOf(entries.get("contest.xml"));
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
        parsedProblems.push({ letter, pkg: parseNormalizedEntries(sub, `Problem ${letter}`) });
        usedLetters.add(letter);
        return true;
      }
      const zipPath = zipByKey.get(key);
      if (zipPath) {
        const nestedBytes = entries.get(zipPath);
        if (nestedBytes) {
          parsedProblems.push({ letter, pkg: parseAndNormalizeProblemZip(nestedBytes, `Problem ${letter}`) });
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
  statementPdf?: Uint8Array;
  upsertTest?: { bucket: "sample" | "secret"; name: string; input: string; output: string };
};

/**
 * Surgically patch a cached DOMjudge CDP `.zip` in a single decompress/recompress pass.
 */
export function patchCdpZip(
  existingZipBytes: Uint8Array,
  patch: CdpPatch,
): { cdpZip: Uint8Array; samples: IcpcProblemSample[] } {
  const entries = stripSingleRootFolder(readZipEntries(existingZipBytes));
  const meta = parseCdpMetadata(entries);

  const title = patch.title ?? meta.title;
  const timeLimitMs = patch.timeLimitMs ?? meta.timeLimitMs;
  const memoryLimitMb = patch.memoryLimitMb ?? meta.memoryLimitMb;
  const balloonColor = patch.balloonColor ?? meta.balloonColor;

  entries.set("domjudge-problem.ini", bytesOf(buildDomjudgeIni({ title, timeLimitMs, balloonColor })));
  entries.set(
    "problem.yaml",
    bytesOf(buildProblemYaml({ title, memoryLimitMb, customValidation: meta.customValidation })),
  );

  if (patch.statementPdf) {
    entries.set("problem_statement/problem.en.pdf", patch.statementPdf);
  }

  if (patch.upsertTest) {
    const safeName = patch.upsertTest.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
    if (!safeName || safeName === "." || safeName === "..") {
      throw new RangeError("Invalid test name");
    }
    entries.set(`data/${patch.upsertTest.bucket}/${safeName}.in`, bytesOf(patch.upsertTest.input));
    entries.set(`data/${patch.upsertTest.bucket}/${safeName}.ans`, bytesOf(patch.upsertTest.output));
  }

  return {
    cdpZip: buildZip(entries),
    samples: extractCdpSamples(entries),
  };
}
