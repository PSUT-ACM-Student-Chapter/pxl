// Zero-dependency browser & Node ZIP splitter for Codeforces Polygon Contest packages.
// Splits a large Polygon Contest ZIP (`contest.xml` + `problems/...`) into one small valid ZIP
// per problem by copying raw compressed bytes verbatim (no decompression/recompression of test data),
// so even 200+ MB contest archives upload smoothly under Cloudflare's 100 MB per-request cap.

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

type RawZipEntry = {
  path: string;
  flags: number;
  method: number;
  dosTime: number;
  dosDate: number;
  crc32: number;
  compSize: number;
  uncompSize: number;
  compData: Uint8Array;
};

const utf8Dec = new TextDecoder("utf-8", { fatal: false });
const utf8Enc = new TextEncoder();

function readU16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function readU32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function writeU16(b: Uint8Array, o: number, v: number) {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
}

function writeU32(b: Uint8Array, o: number, v: number) {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
}

function normalizePath(raw: string): string | null {
  const s = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!s || s.endsWith("/")) return null;
  const parts = s.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return parts.join("/");
}

function findEocd(buf: Uint8Array): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (readU32(buf, i) === SIG_EOCD && i + 22 + readU16(buf, i + 20) === buf.length) {
      return i;
    }
  }
  return -1;
}

function parseRawZip(buf: Uint8Array): RawZipEntry[] {
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error("Invalid ZIP archive (missing End of Central Directory).");

  const cdCount = readU16(buf, eocd + 10);
  const cdOffset = readU32(buf, eocd + 16);
  if (cdCount === 0xffff || cdOffset === 0xffffffff) {
    throw new Error("ZIP64 contest archives are not supported in-browser. Select individual problem .zip files instead.");
  }

  const out: RawZipEntry[] = [];
  let pos = cdOffset;

  for (let i = 0; i < cdCount; i++) {
    if (pos + 46 > buf.length || readU32(buf, pos) !== SIG_CENTRAL) {
      throw new Error("Corrupt ZIP central directory.");
    }
    const flags = readU16(buf, pos + 8);
    const method = readU16(buf, pos + 10);
    const dosTime = readU16(buf, pos + 12);
    const dosDate = readU16(buf, pos + 14);
    const crc32 = readU32(buf, pos + 16);
    const compSize = readU32(buf, pos + 20);
    const uncompSize = readU32(buf, pos + 24);
    const nameLen = readU16(buf, pos + 28);
    const extraLen = readU16(buf, pos + 30);
    const commentLen = readU16(buf, pos + 32);
    const localOffset = readU32(buf, pos + 42);

    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error("ZIP64 entries are not supported in-browser. Select individual problem .zip files instead.");
    }

    const rawName = utf8Dec.decode(buf.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    const clean = normalizePath(rawName);
    if (!clean) continue;
    if (localOffset + 30 > buf.length || readU32(buf, localOffset) !== SIG_LOCAL) {
      throw new Error(`Corrupt ZIP local header for ${clean}.`);
    }
    const localNameLen = readU16(buf, localOffset + 26);
    const localExtraLen = readU16(buf, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) {
      throw new Error(`Truncated ZIP entry data for ${clean}.`);
    }

    out.push({
      path: clean,
      flags,
      method,
      dosTime,
      dosDate,
      crc32,
      compSize,
      uncompSize,
      compData: buf.subarray(dataStart, dataStart + compSize),
    });
  }
  return out;
}

/** Re-pack raw entries into a valid ZIP without decompressing or recompressing their payloads. */
function buildRawZip(entries: Array<RawZipEntry & { outPath: string }>): Uint8Array {
  if (entries.length >= 0xffff) {
    throw new Error("Problem archive has too many entries for standard ZIP.");
  }
  const encodedNames = entries.map((e) => utf8Enc.encode(e.outPath));
  let totalLocal = 0;
  let totalCentral = 0;
  for (let i = 0; i < entries.length; i++) {
    totalLocal += 30 + encodedNames[i].length + entries[i].compData.length;
    totalCentral += 46 + encodedNames[i].length;
  }
  if (totalLocal + totalCentral + 22 > 0xffffffff) {
    throw new Error("Problem archive exceeds 4 GB ZIP limit.");
  }

  const out = new Uint8Array(totalLocal + totalCentral + 22);
  const offsets: number[] = [];
  let pos = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const name = encodedNames[i];
    offsets.push(pos);
    writeU32(out, pos, SIG_LOCAL);
    writeU16(out, pos + 4, 20);
    writeU16(out, pos + 6, e.flags & ~0x08); // clear data descriptor bit since sizes are known
    writeU16(out, pos + 8, e.method);
    writeU16(out, pos + 10, e.dosTime);
    writeU16(out, pos + 12, e.dosDate);
    writeU32(out, pos + 14, e.crc32);
    writeU32(out, pos + 18, e.compSize);
    writeU32(out, pos + 22, e.uncompSize);
    writeU16(out, pos + 26, name.length);
    writeU16(out, pos + 28, 0);
    out.set(name, pos + 30);
    out.set(e.compData, pos + 30 + name.length);
    pos += 30 + name.length + e.compData.length;
  }

  const cdStart = pos;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const name = encodedNames[i];
    writeU32(out, pos, SIG_CENTRAL);
    writeU16(out, pos + 4, 20);
    writeU16(out, pos + 6, 20);
    writeU16(out, pos + 8, e.flags & ~0x08);
    writeU16(out, pos + 10, e.method);
    writeU16(out, pos + 12, e.dosTime);
    writeU16(out, pos + 14, e.dosDate);
    writeU32(out, pos + 16, e.crc32);
    writeU32(out, pos + 20, e.compSize);
    writeU32(out, pos + 24, e.uncompSize);
    writeU16(out, pos + 28, name.length);
    writeU16(out, pos + 30, 0);
    writeU16(out, pos + 32, 0);
    writeU16(out, pos + 34, 0);
    writeU16(out, pos + 36, 0);
    writeU32(out, pos + 38, 0);
    writeU32(out, pos + 42, offsets[i]);
    out.set(name, pos + 46);
    pos += 46 + name.length;
  }

  writeU32(out, pos, SIG_EOCD);
  writeU16(out, pos + 4, 0);
  writeU16(out, pos + 6, 0);
  writeU16(out, pos + 8, entries.length);
  writeU16(out, pos + 10, entries.length);
  writeU32(out, pos + 12, pos - cdStart);
  writeU32(out, pos + 16, cdStart);
  writeU16(out, pos + 20, 0);

  return out;
}

async function inflateEntry(entry: RawZipEntry): Promise<Uint8Array> {
  // Slice stored entries so callers do not retain the entire parent contest ArrayBuffer.
  if (entry.method === 0) return entry.compData.slice();
  if (entry.method !== 8) {
    throw new Error(`Unsupported ZIP compression method ${entry.method} on ${entry.path}`);
  }
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser does not support DecompressionStream for deflate-raw.");
  }
  const copy = new Uint8Array(entry.compData.byteLength);
  copy.set(entry.compData);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export type SplitProblemUpload = {
  letter: string;
  filename: string;
  bytes: Uint8Array;
};

/**
 * Inspects a ZIP in the browser. If it is a Polygon Contest package (`contest.xml` + `problems/...`),
 * splits it into one compact `.zip` per problem (stripping bulky Windows `.exe`/`.dll` binaries) so
 * each problem uploads independently under Cloudflare's 100 MB request cap.
 * Otherwise returns `null` (meaning upload the single file as-is).
 */
export async function splitPolygonContestZipInBrowser(
  zipBytes: Uint8Array,
): Promise<SplitProblemUpload[] | null> {
  const raw = parseRawZip(zipBytes);
  if (raw.length === 0) return null;

  // Strip optional single root folder
  const firstRoot = raw[0].path.split("/")[0];
  const hasSingleRoot = Boolean(firstRoot) && raw.every((e) => e.path.startsWith(`${firstRoot}/`));
  const entries = hasSingleRoot
    ? raw.map((e) => ({ ...e, path: e.path.slice(firstRoot.length + 1) }))
    : raw;

  const contestXmlEntry = entries.find((e) => e.path === "contest.xml");
  if (!contestXmlEntry) return null;

  const contestXml = utf8Dec.decode(await inflateEntry(contestXmlEntry));
  const problemTags = contestXml.match(/<problem(?=\s|\/?>)[^>]*>/gi) ?? [];

  // Index problem folders (`problems/<name>/...`) and nested zips (`problems/<name>.zip`)
  const folderGroups = new Map<string, Array<RawZipEntry & { outPath: string }>>();
  const nestedZips = new Map<string, RawZipEntry>();

  for (const e of entries) {
    const dirMatch = e.path.match(/^problems\/([^/]+)\/(.+)$/i);
    if (dirMatch) {
      const key = dirMatch[1].toLowerCase();
      const outPath = dirMatch[2];
      // Drop Windows executables/DLLs that bloat Polygon packages unnecessarily
      if (/\.(exe|dll|pdb)$/i.test(outPath)) continue;
      const list = folderGroups.get(key) ?? [];
      list.push({ ...e, outPath });
      folderGroups.set(key, list);
      continue;
    }
    const zipMatch = e.path.match(/^problems\/([^/]+)\.zip$/i);
    if (zipMatch) {
      nestedZips.set(zipMatch[1].toLowerCase(), e);
    }
  }

  const results: SplitProblemUpload[] = [];
  const usedLetters = new Set<string>();

  const pushMatch = async (letter: string, candidates: string[]): Promise<boolean> => {
    for (const rawName of candidates) {
      const key = rawName.toLowerCase();
      const folderEntries = folderGroups.get(key);
      if (folderEntries && folderEntries.some((x) => x.outPath === "problem.xml")) {
        results.push({
          letter,
          filename: `${letter}-${rawName}.zip`,
          bytes: buildRawZip(folderEntries),
        });
        usedLetters.add(letter);
        return true;
      }
      const nested = nestedZips.get(key);
      if (nested) {
        results.push({
          letter,
          filename: `${letter}-${rawName}.zip`,
          bytes: await inflateEntry(nested),
        });
        usedLetters.add(letter);
        return true;
      }
    }
    return false;
  };

  const nextUnusedLetter = (): string => {
    for (let c = 0; c < 26; c++) {
      const ch = String.fromCharCode(65 + c);
      if (!usedLetters.has(ch)) return ch;
    }
    for (let c = 0; c < 26; c++) {
      const ch = `A${String.fromCharCode(65 + c)}`;
      if (!usedLetters.has(ch)) return ch;
    }
    return "ZZ";
  };

  for (let i = 0; i < problemTags.length; i++) {
    const tag = problemTags[i];
    const indexRaw = tag.match(/\bindex="([^"]+)"/i)?.[1]?.trim().toUpperCase();
    const letter =
      indexRaw && /^[A-Z]{1,2}$/.test(indexRaw) && !usedLetters.has(indexRaw)
        ? indexRaw
        : nextUnusedLetter();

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
    if (indexRaw) candidates.push(indexRaw, indexRaw.toLowerCase());
    candidates.push(letter, letter.toLowerCase());
    await pushMatch(letter, candidates);
  }

  if (results.length === 0) {
    const allKeys = Array.from(new Set([...folderGroups.keys(), ...nestedZips.keys()])).sort();
    for (let i = 0; i < allKeys.length; i++) {
      const letter = String.fromCharCode(65 + Math.min(25, i));
      await pushMatch(letter, [allKeys[i]]);
    }
  }

  return results.length > 0 ? results : null;
}
