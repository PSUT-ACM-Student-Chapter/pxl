import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import { importProblemArchive, isSameOriginPost, VALID_PROBLEM_LETTER_RE } from "@/lib/icpc-persist";
import { effectiveDomjudgeContestId } from "@/lib/icpc-studio-sections";

// Idempotent 8 MB chunked HTTPS upload endpoint.
// Each chunk writes its own `${contestId}_${userId}_${uploadId}.${chunkIndex}.part` file so
// retries on flaky Wi-Fi are 100% idempotent (zero 409 conflicts, zero append corruption).
// Enforces a global 512 MB temp quota and max 2 active uploads per user.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_CHUNK_BYTES = 10 * 1024 * 1024; // 10 MB per chunk (client sends 8 MB)
const MAX_TOTAL_BYTES = 250 * 1024 * 1024; // 250 MB archive cap (safe for 2–4 GB VPS RAM)
const MAX_CHUNKS = 35;
const GLOBAL_TMP_QUOTA_BYTES = 512 * 1024 * 1024; // 512 MB across all active uploads
const MAX_ACTIVE_UPLOADS_PER_USER = 2;
const STALE_MS = 60 * 60 * 1000; // 1 hour

const CHUNK_DIR = path.join(os.tmpdir(), "pxl-icpc-chunks");

async function cleanupStaleAndInspectQuota(userId: string, currentUploadId: string) {
  await fs.mkdir(CHUNK_DIR, { recursive: true });
  const now = Date.now();
  const entries = await fs.readdir(CHUNK_DIR);
  const cutoff = now - STALE_MS;
  let totalBytes = 0;
  const userUploadIds = new Set<string>();

  await Promise.all(
    entries.map(async (name) => {
      const full = path.join(CHUNK_DIR, name);
      const st = await fs.stat(full).catch(() => null);
      if (!st) return;
      if (st.mtimeMs < cutoff) {
        await fs.rm(full, { force: true }).catch(() => {});
        return;
      }
      totalBytes += st.size;
      const parts = name.split("_");
      if (parts.length >= 3 && parts[1] === userId) {
        const uid = parts[2].split(".")[0];
        if (uid && uid !== currentUploadId) userUploadIds.add(uid);
      }
    }),
  );

  return { totalBytes, otherUserUploads: userUploadIds.size };
}

async function cleanupUpload(prefix: string, totalChunks: number) {
  await Promise.all(
    Array.from({ length: totalChunks }, (_, i) =>
      fs.rm(path.join(CHUNK_DIR, `${prefix}.${i}.part`), { force: true }).catch(() => {}),
    ),
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ ok: false, error: "Cross-origin upload rejected." }, { status: 403, headers: NO_STORE });
  }

  const { slug } = await params;
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401, headers: NO_STORE });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return NextResponse.json({ ok: false, error: "Contest not found." }, { status: 404, headers: NO_STORE });
  }
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return NextResponse.json(
      { ok: false, error: "You need icpc.problems.edit permission." },
      { status: 403, headers: NO_STORE },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Could not read upload chunk." }, { status: 400, headers: NO_STORE });
  }

  const uploadId = String(formData.get("uploadId") ?? "").trim();
  const chunkIndex = Number(formData.get("chunkIndex"));
  const totalChunks = Number(formData.get("totalChunks"));
  const chunk = formData.get("chunk");

  if (!UUID_RE.test(uploadId)) {
    return NextResponse.json({ ok: false, error: "Invalid uploadId." }, { status: 400, headers: NO_STORE });
  }
  if (
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > MAX_CHUNKS ||
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks
  ) {
    return NextResponse.json({ ok: false, error: "Invalid chunk index or count." }, { status: 400, headers: NO_STORE });
  }
  if (!(chunk instanceof Blob) || chunk.size === 0 || chunk.size > MAX_CHUNK_BYTES) {
    return NextResponse.json(
      { ok: false, error: "Chunk must be between 1 byte and 10 MB." },
      { status: 400, headers: NO_STORE },
    );
  }

  const baseKey = `${contest.id}_${user.id}_${uploadId}`;
  const chunkPath = path.join(CHUNK_DIR, `${baseKey}.${chunkIndex}.part`);

  try {
    const quota = await cleanupStaleAndInspectQuota(user.id, uploadId);
    if (quota.otherUserUploads >= MAX_ACTIVE_UPLOADS_PER_USER) {
      return NextResponse.json(
        { ok: false, error: "Too many concurrent uploads in progress. Please wait for current uploads to finish." },
        { status: 429, headers: NO_STORE },
      );
    }
    if (quota.totalBytes + chunk.size > GLOBAL_TMP_QUOTA_BYTES) {
      return NextResponse.json(
        { ok: false, error: "Server upload staging area is full. Please retry in a moment." },
        { status: 507, headers: NO_STORE },
      );
    }

    const chunkBuf = Buffer.from(await chunk.arrayBuffer());
    // Atomic write-then-rename per chunk index: overlapping retries never yield partial reads.
    const tmpPath = `${chunkPath}.${process.pid}.${Date.now()}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await fs.writeFile(tmpPath, chunkBuf);
      await fs.rename(tmpPath, chunkPath);
    } catch (writeErr) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw writeErr;
    }
  } catch (err) {
    console.error("[icpc] chunk write failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to buffer upload chunk on server." },
      { status: 500, headers: NO_STORE },
    );
  }

  if (chunkIndex < totalChunks - 1) {
    return NextResponse.json({ ok: true, received: chunkIndex + 1, totalChunks }, { headers: NO_STORE });
  }

  // Final chunk: validate metadata, assemble chunks zero-copy via Buffer.concat, and clean up.
  const letter = String(formData.get("letter") ?? "A").trim().toUpperCase();
  const rawColor = String(formData.get("balloonColor") ?? "#3B82F6").trim();
  const balloonColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#3B82F6";
  const balloonLabel = String(formData.get("balloonLabel") ?? "Blue").trim().slice(0, 40) || "Blue";

  if (!VALID_PROBLEM_LETTER_RE.test(letter)) {
    await cleanupUpload(baseKey, totalChunks);
    return NextResponse.json(
      { ok: false, error: "Problem letter must be 1–2 characters starting with A–Z." },
      { status: 400, headers: NO_STORE },
    );
  }

  let assembled: Buffer;
  let shouldCleanup = false;
  try {
    const buffers: Buffer[] = [];
    let totalSize = 0;
    for (let i = 0; i < totalChunks; i++) {
      const p = path.join(CHUNK_DIR, `${baseKey}.${i}.part`);
      let b: Buffer;
      try {
        b = await fs.readFile(p);
      } catch {
        // Keep already-uploaded chunks intact so an out-of-order retry can still succeed.
        return NextResponse.json(
          { ok: false, error: `Missing chunk ${i + 1}/${totalChunks}. Please retry the upload.` },
          { status: 400, headers: NO_STORE },
        );
      }
      totalSize += b.byteLength;
      if (totalSize > MAX_TOTAL_BYTES) {
        shouldCleanup = true;
        return NextResponse.json(
          { ok: false, error: "Combined upload exceeds the 250 MB server limit." },
          { status: 413, headers: NO_STORE },
        );
      }
      buffers.push(b);
    }
    assembled = Buffer.concat(buffers, totalSize);
    shouldCleanup = true;
  } finally {
    if (shouldCleanup) {
      await cleanupUpload(baseKey, totalChunks);
    }
  }

  const result = await importProblemArchive({
    slug,
    contestId: contest.id,
    domjudgeContestId: effectiveDomjudgeContestId(contest),
    userId: user.id,
    rawBytes: assembled, // Buffer is a Uint8Array (zero-copy)
    letter,
    balloonColor,
    balloonLabel,
    sourceLabel: "chunked upload",
  });

  if (result.ok) {
    return NextResponse.json({ ok: true, message: result.message }, { status: 200, headers: NO_STORE });
  }
  return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: NO_STORE });
}
