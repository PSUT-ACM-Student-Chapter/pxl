import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, chmod, lstat, mkdir, readdir, readFile, rename, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import * as zlib from "node:zlib";

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

type ZlibBufferFn = (input: zlib.InputType, opts?: Record<string, unknown>) => Promise<Buffer>;
const rawZstdCompress = (zlib as unknown as Record<string, unknown>).zstdCompress;
const rawZstdDecompress = (zlib as unknown as Record<string, unknown>).zstdDecompress;
const zstdCompressAsync: ZlibBufferFn | null =
  typeof rawZstdCompress === "function" ? (promisify(rawZstdCompress as never) as unknown as ZlibBufferFn) : null;
const zstdDecompressAsync: ZlibBufferFn | null =
  typeof rawZstdDecompress === "function" ? (promisify(rawZstdDecompress as never) as unknown as ZlibBufferFn) : null;

export const SHA256_RE = /^[a-f0-9]{64}$/;
export const MAX_CAS_OBJECT_BYTES = 32 * 1024 * 1024; // 32 MB per single CAS object
export const MAX_CAS_BATCH_HASHES = 4096;
export const MAX_CAS_BATCH_BYTES = 32 * 1024 * 1024; // 32 MB VPS-safe batch cap
export const MAX_CAS_INGEST_ZIP_BYTES = 64 * 1024 * 1024; // 64 MB guard for in-memory ZIP ingest
export const MIN_CAS_FREE_DISK_BYTES = 256 * 1024 * 1024; // Refuse put-batch if VPS disk < 256 MB free
export const MAX_PACK_CACHE_BYTES = 256 * 1024 * 1024; // 256 MB LRU disk cap for pre-compressed cold pack-cache
const MAX_CONCURRENT_BATCH_OPS = 3;

export type CasCompression = "zstd" | "gzip" | "none";

/** Safe client-facing CAS error carrying an explicit HTTP status (never leaks host paths). */
export class CasClientError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "CasClientError";
    this.status = status;
  }
}

// Bounded concurrency semaphore for heavy batch pack/unpack operations on shared VPS.
const globalForCasGate = globalThis as typeof globalThis & {
  __pxlCasBatchInflight?: number;
  __pxlCasBatchQueue?: Array<() => void>;
};
function acquireBatchSlot(): Promise<() => void> {
  const inflight = globalForCasGate.__pxlCasBatchInflight ?? 0;
  if (inflight < MAX_CONCURRENT_BATCH_OPS) {
    globalForCasGate.__pxlCasBatchInflight = inflight + 1;
    let released = false;
    return Promise.resolve(() => {
      if (released) return;
      released = true;
      const next = globalForCasGate.__pxlCasBatchQueue?.shift();
      if (next) next();
      else globalForCasGate.__pxlCasBatchInflight = Math.max(0, (globalForCasGate.__pxlCasBatchInflight ?? 1) - 1);
    });
  }
  const queue = (globalForCasGate.__pxlCasBatchQueue ??= []);
  if (queue.length >= 16) {
    return Promise.reject(new CasClientError(429, "CAS batch transfer is temporarily busy. Retry shortly."));
  }
  return new Promise((resolve) => {
    queue.push(() => {
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        const next = globalForCasGate.__pxlCasBatchQueue?.shift();
        if (next) next();
        else globalForCasGate.__pxlCasBatchInflight = Math.max(0, (globalForCasGate.__pxlCasBatchInflight ?? 1) - 1);
      });
    });
  });
}

export function isValidSha256(hash: string): boolean {
  return SHA256_RE.test(hash);
}

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Zero-copy view over a Node Buffer suitable for Web `new Response(...)`. */
export function bufferToBodyView(buf: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(buf.buffer as ArrayBuffer, buf.byteOffset, buf.byteLength);
}

/** Stream-read a Request body with a hard byte cap so chunked uploads cannot OOM the VPS. */
export async function readBoundedRequestBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; error: string }> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, error: `Payload exceeds ${maxBytes} bytes.` };
  }
  const body = request.body;
  if (!body) return { ok: true, bytes: Buffer.alloc(0) };

  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, error: `Payload exceeds ${maxBytes} bytes.` };
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  return { ok: true, bytes: Buffer.concat(chunks, total) };
}

/**
 * Deterministic canonical JSON serializer (recursively sorted object keys, no whitespace).
 * Used to hash Merkle DAG manifests so two nodes always derive the exact same SHA-256.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function resolveDefaultCasDir(): string {
  const configured = process.env.PXL_CAS_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), ".icpc-data", "cas");
}

/**
 * Git-style immutable local Content-Addressable Storage (CAS) directory:
 * `<root>/objects/sha256/<aa>/<bb>/<full-64-hex>`
 */
export const PACK_CACHE_KEY_RE = /^[a-f0-9]{64}\.(zstd|gzip)$/;

export class LocalCasStore {
  readonly rootDir: string;
  private readonly objectsRoot: string;
  private readonly tmpDir: string;
  private readonly packCacheDir: string;

  constructor(rootDir = resolveDefaultCasDir()) {
    this.rootDir = path.resolve(rootDir);
    this.objectsRoot = path.join(this.rootDir, "objects", "sha256");
    this.tmpDir = path.join(this.rootDir, "tmp");
    this.packCacheDir = path.join(this.rootDir, "pack-cache");
  }

  /** Resolve a validated SHA-256 hash to its immutable file path with containment check. */
  objectPath(hash: string): string {
    if (!isValidSha256(hash)) {
      throw new CasClientError(400, "Invalid CAS SHA-256 hash.");
    }
    const resolved = path.resolve(this.objectsRoot, hash.slice(0, 2), hash.slice(2, 4), hash);
    if (!resolved.startsWith(this.objectsRoot + path.sep)) {
      throw new CasClientError(400, "CAS object path escaped root directory.");
    }
    return resolved;
  }

  /** Resolve a validated `<manifestSha256>.<compression>` key inside `<root>/pack-cache/` (compressed packs only). */
  private packCachePath(manifestSha256: string, compression: CasCompression): string {
    const key = `${manifestSha256}.${compression}`;
    if (!PACK_CACHE_KEY_RE.test(key)) {
      throw new CasClientError(400, "Invalid CAS pack-cache key.");
    }
    const resolved = path.resolve(this.packCacheDir, key);
    if (!resolved.startsWith(this.packCacheDir + path.sep)) {
      throw new CasClientError(400, "CAS pack-cache path escaped root directory.");
    }
    return resolved;
  }

  /** Return a pre-compressed full-manifest packfile Buffer if cached locally, or null on miss. */
  async getCachedPack(manifestSha256: string, compression: CasCompression): Promise<Buffer | null> {
    if (compression === "none" || !isValidSha256(manifestSha256)) return null;
    try {
      const p = this.packCachePath(manifestSha256, compression);
      const data = await readFile(p);
      const now = new Date();
      await utimes(p, now, now).catch(() => {});
      return data;
    } catch {
      return null;
    }
  }

  /**
   * Open a Web ReadableStream over a cached pre-compressed packfile (~64 KiB/conn RAM instead of
   * buffering 32 MiB Buffers in Node heap across 25 concurrent cold workers).
   */
  async getCachedPackStream(
    manifestSha256: string,
    compression: CasCompression,
  ): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null> {
    if (compression === "none" || !isValidSha256(manifestSha256)) return null;
    try {
      const p = this.packCachePath(manifestSha256, compression);
      const st = await lstat(p);
      if (!st.isFile() || st.isSymbolicLink() || st.size === 0) return null;
      const now = new Date();
      await utimes(p, now, now).catch(() => {});
      const nodeStream = createReadStream(p, { highWaterMark: 64 * 1024 });
      return {
        stream: Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>,
        size: st.size,
      };
    } catch {
      return null;
    }
  }

  /** Atomically persist a pre-compressed full-manifest packfile and enforce LRU disk cap (skips `none`). */
  async putCachedPack(
    manifestSha256: string,
    compression: CasCompression,
    payload: Buffer,
    maxCacheBytes = MAX_PACK_CACHE_BYTES,
  ): Promise<void> {
    if (
      compression === "none" ||
      !isValidSha256(manifestSha256) ||
      payload.byteLength === 0 ||
      payload.byteLength > MAX_CAS_BATCH_BYTES + 1024 * 1024
    ) {
      return;
    }
    try {
      await this.ensureFreeDiskSpace();
      const target = this.packCachePath(manifestSha256, compression);
      await mkdir(this.packCacheDir, { recursive: true });
      await mkdir(this.tmpDir, { recursive: true });
      const tmpPath = path.join(this.tmpDir, `pack-${manifestSha256.slice(0, 12)}-${randomUUID()}.tmp`);
      try {
        await writeFile(tmpPath, payload);
        await chmod(tmpPath, 0o444).catch(() => {});
        await rename(tmpPath, target);
      } catch {
        await rm(tmpPath, { force: true }).catch(() => {});
        return;
      }
      await this.prunePackCache(maxCacheBytes, path.basename(target));
    } catch {
      // Best-effort cache write — never fail the live manifest-pack response.
    }
  }

  /** Enforce total disk budget on `<root>/pack-cache/` by evicting oldest packfiles (LRU by mtime). */
  private async prunePackCache(maxCacheBytes: number, keepFilename?: string): Promise<void> {
    const entries = await readdir(this.packCacheDir, { withFileTypes: true }).catch(() => []);
    const items: Array<{ name: string; fullPath: string; size: number; mtimeMs: number }> = [];
    let total = 0;
    for (const ent of entries) {
      if (!ent.isFile() || !PACK_CACHE_KEY_RE.test(ent.name)) continue;
      const fullPath = path.join(this.packCacheDir, ent.name);
      const st = await lstat(fullPath).catch(() => null);
      if (!st || !st.isFile() || st.isSymbolicLink()) continue;
      total += st.size;
      items.push({ name: ent.name, fullPath, size: st.size, mtimeMs: st.mtimeMs });
    }
    if (total <= maxCacheBytes) return;
    items.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const target = Math.floor(maxCacheBytes * 0.85);
    for (const it of items) {
      if (total <= target) break;
      if (it.name === keepFilename) continue;
      const ok = await rm(it.fullPath, { force: true })
        .then(() => true)
        .catch(() => false);
      if (ok) total -= it.size;
    }
  }

  /** Refuse batch writes if available disk space on the VPS drops below `minFreeBytes`. */
  async ensureFreeDiskSpace(minFreeBytes = MIN_CAS_FREE_DISK_BYTES): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    try {
      const fsStat = await statfs(this.rootDir);
      const availBytes = Number(fsStat.bavail) * Number(fsStat.bsize);
      if (Number.isFinite(availBytes) && availBytes < minFreeBytes) {
        throw new CasClientError(507, "Insufficient free disk space on CAS host.");
      }
    } catch (err) {
      if (err instanceof CasClientError) throw err;
      // Ignore platforms where statfs is unsupported.
    }
  }

  async has(hash: string): Promise<boolean> {
    if (!isValidSha256(hash)) return false;
    try {
      await access(this.objectPath(hash));
      return true;
    } catch {
      return false;
    }
  }

  async stat(hash: string): Promise<{ size: number } | null> {
    if (!isValidSha256(hash)) return null;
    try {
      const s = await stat(this.objectPath(hash));
      return s.isFile() ? { size: s.size } : null;
    } catch {
      return null;
    }
  }

  /** Return the subset of valid hashes that are not yet present in local CAS. */
  async findMissing(hashes: readonly string[]): Promise<string[]> {
    if (hashes.length > MAX_CAS_BATCH_HASHES) {
      throw new CasClientError(400, `CAS batch exceeds max hash count (${MAX_CAS_BATCH_HASHES}).`);
    }
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const h of hashes) {
      if (!isValidSha256(h)) throw new CasClientError(400, "Invalid CAS SHA-256 hash.");
      if (!seen.has(h)) {
        seen.add(h);
        unique.push(h);
      }
    }

    const missing: string[] = [];
    const CONCURRENCY = 32;
    let cursor = 0;
    async function worker(store: LocalCasStore) {
      while (cursor < unique.length) {
        const idx = cursor++;
        const hash = unique[idx]!;
        if (!(await store.has(hash))) {
          missing.push(hash);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unique.length) }, () => worker(this)));
    return missing;
  }

  /**
   * Store raw bytes atomically and return `{ hash, bytes, existed }`.
   * If `expectedHash` is provided, rejects mismatched bytes before committing.
   */
  async put(
    bytes: Uint8Array,
    expectedHash?: string,
  ): Promise<{ hash: string; bytes: number; existed: boolean }> {
    if (bytes.byteLength > MAX_CAS_OBJECT_BYTES) {
      throw new CasClientError(413, `CAS object exceeds ${MAX_CAS_OBJECT_BYTES} bytes.`);
    }
    const hash = sha256Hex(bytes);
    if (expectedHash !== undefined) {
      if (!isValidSha256(expectedHash) || expectedHash !== hash) {
        throw new CasClientError(400, "CAS integrity check failed: SHA-256 mismatch.");
      }
    }

    const target = this.objectPath(hash);
    if (await this.has(hash)) {
      const now = new Date();
      await utimes(target, now, now).catch(() => {});
      return { hash, bytes: bytes.byteLength, existed: true };
    }

    await mkdir(path.dirname(target), { recursive: true });
    await mkdir(this.tmpDir, { recursive: true });
    const tmpPath = path.join(this.tmpDir, `${hash.slice(0, 12)}-${randomUUID()}.tmp`);
    try {
      await writeFile(tmpPath, bytes);
      await chmod(tmpPath, 0o444).catch(() => {});
      await rename(tmpPath, target);
      return { hash, bytes: bytes.byteLength, existed: false };
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => {});
      if (await this.has(hash)) {
        const now = new Date();
        await utimes(target, now, now).catch(() => {});
        return { hash, bytes: bytes.byteLength, existed: true };
      }
      throw err;
    }
  }

  /** Return byte length of an existing CAS object without reading its body, or `null` if missing. */
  async objectSize(hash: string): Promise<number | null> {
    if (!isValidSha256(hash)) return null;
    try {
      const st = await stat(this.objectPath(hash));
      return st.isFile() ? st.size : null;
    } catch {
      return null;
    }
  }

  /** Store a canonical JSON node (Merkle manifest / testcase group) and return its SHA-256. */
  async putCanonicalJson(value: unknown): Promise<{ hash: string; bytes: number; existed: boolean }> {
    const encoded = Buffer.from(canonicalJson(value), "utf8");
    return this.put(encoded);
  }

  /** Read and optionally verify a CAS object's bytes. Returns `null` if missing. */
  async get(hash: string, opts?: { verify?: boolean }): Promise<Buffer | null> {
    if (!isValidSha256(hash)) return null;
    try {
      const data = await readFile(this.objectPath(hash));
      if (opts?.verify && sha256Hex(data) !== hash) {
        throw new Error(`Corrupted CAS object detected on disk: ${hash}`);
      }
      return data;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
      throw err;
    }
  }

  async getJson<T>(hash: string, opts?: { verify?: boolean }): Promise<T | null> {
    const buf = await this.get(hash, opts);
    if (!buf) return null;
    return JSON.parse(buf.toString("utf8")) as T;
  }

  /** Pack up to `MAX_CAS_BATCH_HASHES` objects into a single async-compressed framed binary stream. */
  async packBatch(
    hashes: readonly string[],
    compression: CasCompression = "gzip",
  ): Promise<{ payload: Buffer; found: number; missing: string[]; uncompressedBytes: number }> {
    if (hashes.length > MAX_CAS_BATCH_HASHES) {
      throw new CasClientError(400, `CAS batch exceeds max hash count (${MAX_CAS_BATCH_HASHES}).`);
    }
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const h of hashes) {
      if (!isValidSha256(h)) throw new CasClientError(400, "Invalid CAS SHA-256 hash.");
      if (!seen.has(h)) {
        seen.add(h);
        unique.push(h);
      }
    }

    const release = await acquireBatchSlot();
    try {
      const frames: Buffer[] = [];
      const missing: string[] = [];
      let totalBytes = 0;
      let found = 0;

      for (const hash of unique) {
        const data = await this.get(hash);
        if (!data) {
          missing.push(hash);
          continue;
        }
        if (totalBytes + data.byteLength > MAX_CAS_BATCH_BYTES) {
          throw new CasClientError(413, `CAS batch payload exceeds ${MAX_CAS_BATCH_BYTES} bytes.`);
        }
        const header = Buffer.allocUnsafe(36);
        Buffer.from(hash, "hex").copy(header, 0, 0, 32);
        header.writeUInt32BE(data.byteLength, 32);
        frames.push(header, data);
        totalBytes += data.byteLength;
        found++;
      }

      const raw = Buffer.concat(frames);
      const payload = await compressBatchAsync(raw, compression);
      return {
        payload,
        found,
        missing,
        uncompressedBytes: raw.byteLength,
      };
    } finally {
      release();
    }
  }

  /** Unpack a framed binary batch stream and atomically store every verified object. */
  async unpackBatch(
    payload: Uint8Array,
    compression: CasCompression = "gzip",
  ): Promise<{ stored: number; existed: number; hashes: string[] }> {
    const release = await acquireBatchSlot();
    try {
      await this.ensureFreeDiskSpace();
      const raw = await decompressBatchAsync(payload, compression);
      let offset = 0;
      let stored = 0;
      let existed = 0;
      const hashes: string[] = [];

      while (offset < raw.byteLength) {
        if (hashes.length >= MAX_CAS_BATCH_HASHES) {
          throw new CasClientError(400, `CAS batch frame count exceeds ${MAX_CAS_BATCH_HASHES}.`);
        }
        if (offset + 36 > raw.byteLength) {
          throw new CasClientError(400, "Truncated CAS batch frame header.");
        }
        const expectedHash = raw.subarray(offset, offset + 32).toString("hex");
        const len = raw.readUInt32BE(offset + 32);
        offset += 36;
        if (len > MAX_CAS_OBJECT_BYTES || offset + len > raw.byteLength) {
          throw new CasClientError(400, "Invalid or truncated CAS batch frame body.");
        }
        const body = raw.subarray(offset, offset + len);
        offset += len;
        const res = await this.put(body, expectedHash);
        if (res.existed) existed++;
        else stored++;
        hashes.push(res.hash);
      }

      return { stored, existed, hashes };
    } finally {
      release();
    }
  }
}

export function isZstdSupported(): boolean {
  return zstdCompressAsync !== null && zstdDecompressAsync !== null;
}

export async function compressBatchAsync(raw: Buffer, compression: CasCompression): Promise<Buffer> {
  if (compression === "zstd") {
    if (!zstdCompressAsync) {
      throw new CasClientError(400, "zstd compression is not supported on this Node.js runtime; use gzip.");
    }
    return Buffer.from(await zstdCompressAsync(raw));
  }
  if (compression === "gzip") return Buffer.from(await gzipAsync(raw, { level: 1 }));
  return raw;
}

export async function decompressBatchAsync(payload: Uint8Array, compression: CasCompression): Promise<Buffer> {
  if (payload.byteLength > MAX_CAS_BATCH_BYTES) {
    throw new CasClientError(413, "Compressed CAS batch exceeds safety cap.");
  }
  try {
    if (compression === "zstd") {
      if (!zstdDecompressAsync) {
        throw new CasClientError(400, "zstd compression is not supported on this Node.js runtime; use gzip.");
      }
      return Buffer.from(
        await zstdDecompressAsync(payload, { maxOutputLength: MAX_CAS_BATCH_BYTES + 1024 * 1024 }),
      );
    }
    if (compression === "gzip") {
      return Buffer.from(
        await gunzipAsync(payload, { maxOutputLength: MAX_CAS_BATCH_BYTES + 1024 * 1024 }),
      );
    }
    return Buffer.from(payload);
  } catch (err) {
    if (err instanceof CasClientError) throw err;
    throw new CasClientError(400, "Failed to decompress CAS batch payload.");
  }
}

const globalForCas = globalThis as typeof globalThis & { __pxlLocalCasStore?: LocalCasStore };

export function getLocalCasStore(): LocalCasStore {
  const dir = resolveDefaultCasDir();
  if (!globalForCas.__pxlLocalCasStore || globalForCas.__pxlLocalCasStore.rootDir !== dir) {
    globalForCas.__pxlLocalCasStore = new LocalCasStore(dir);
  }
  return globalForCas.__pxlLocalCasStore;
}
