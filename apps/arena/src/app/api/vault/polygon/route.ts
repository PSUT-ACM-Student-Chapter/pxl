import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { MAX_CAS_INGEST_ZIP_BYTES } from "@/lib/cas";
import { isSameOriginPost } from "@/lib/icpc-persist";
import {
  downloadPolygonLinuxPackageToFile,
  listPolygonProblemPackages,
  pickLatestReadyLinuxPackage,
  PolygonApiError,
} from "@/lib/polygon-client";
import { canManageProblemVault } from "@/lib/contest-policy";
import { ingestZipFileIntoVault } from "@/lib/problem-vault";
import { normalizeVaultDifficulty } from "@/lib/problem-vault-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

let activeIngests = 0;
const MAX_CONCURRENT_INGESTS = 2;

/**
 * Import a Polygon or CDP problem into the shared Problem Vault:
 * - `multipart/form-data`: direct `.zip` file upload streamed to disk (`file`, `title`, `difficulty`, `topics`, `notes`)
 * - `application/json`: server-side Polygon API pull (`apiKey`, `apiSecret`, `pin?`, `polygonProblemId`, `title?`, `difficulty`, `topics`, `notes`)
 */
export async function POST(req: Request) {
  if (!isSameOriginPost(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin POST rejected." }, { status: 403, headers: NO_STORE });
  }

  const user = await currentUser();
  if (!user || !(await canManageProblemVault(user))) {
    return NextResponse.json(
      { ok: false, error: "You don't have permission to add problems to the vault." },
      { status: 403, headers: NO_STORE },
    );
  }

  if (activeIngests >= MAX_CONCURRENT_INGESTS) {
    return NextResponse.json(
      { ok: false, error: "Another package import is already running. Please try again in a few seconds." },
      { status: 429, headers: NO_STORE },
    );
  }

  activeIngests++;
  const tmpDir = path.join(os.tmpdir(), "pxl-vault-polygon");
  const token = randomBytes(8).toString("hex");
  const rawZipPath = path.join(tmpDir, `raw-${token}.zip`);
  const cdpZipPath = path.join(tmpDir, `cdp-${token}.zip`);

  try {
    await mkdir(tmpDir, { recursive: true });
    const contentType = req.headers.get("content-type") ?? "";

    // ---------------- Multipart ZIP Upload ----------------
    if (contentType.includes("multipart/form-data")) {
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return NextResponse.json({ ok: false, error: "Invalid multipart form upload." }, { status: 400, headers: NO_STORE });
      }
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ ok: false, error: "Choose a Polygon or CDP .zip package." }, { status: 400, headers: NO_STORE });
      }
      if (file.size === 0 || file.size > MAX_CAS_INGEST_ZIP_BYTES) {
        return NextResponse.json(
          { ok: false, error: `Package must be between 1 byte and ${Math.round(MAX_CAS_INGEST_ZIP_BYTES / (1024 * 1024))} MB.` },
          { status: 400, headers: NO_STORE },
        );
      }

      // Stream uploaded ZIP straight to disk so V8 heap never holds duplicate 64 MB buffers.
      await pipeline(
        Readable.fromWeb(file.stream() as unknown as import("node:stream/web").ReadableStream),
        createWriteStream(rawZipPath),
      );

      const res = await ingestZipFileIntoVault({
        zipPath: rawZipPath,
        cdpOutputPath: cdpZipPath,
        title: String(form.get("title") ?? "").trim() || undefined,
        difficulty: normalizeVaultDifficulty(form.get("difficulty"), "medium"),
        topics: String(form.get("topics") ?? ""),
        notes: String(form.get("notes") ?? ""),
        addedBy: user.id,
        signal: req.signal,
      });
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: res.error }, { status: 400, headers: NO_STORE });
      }
      revalidatePath("/contests/vault");
      return NextResponse.json(res, { headers: NO_STORE });
    }

    // ---------------- Polygon API Pull ----------------
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400, headers: NO_STORE });
    }

    let apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    let apiSecret = typeof body.apiSecret === "string" ? body.apiSecret.trim() : "";
    const pin = typeof body.pin === "string" ? body.pin.trim() || undefined : undefined;
    const polygonProblemId = Number(body.polygonProblemId);

    if (!apiKey && !apiSecret && user.isAdmin) {
      const { resolveServerPolygonCreds } = await import("@/lib/runtime-settings");
      const serverCreds = await resolveServerPolygonCreds();
      if (serverCreds) {
        apiKey = serverCreds.apiKey;
        apiSecret = serverCreds.apiSecret;
      }
    }

    if (!apiKey || !apiSecret) {
      return NextResponse.json(
        { ok: false, error: "Enter your Polygon API Key and Secret (from polygon.codeforces.com → Settings → API Keys)." },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!Number.isInteger(polygonProblemId) || polygonProblemId <= 0) {
      return NextResponse.json({ ok: false, error: "Enter a valid numeric Polygon Problem ID." }, { status: 400, headers: NO_STORE });
    }

    const creds = { apiKey, apiSecret, pin };
    const packages = await listPolygonProblemPackages(polygonProblemId, creds, { signal: req.signal });
    const latest = pickLatestReadyLinuxPackage(packages);
    if (!latest) {
      return NextResponse.json(
        { ok: false, error: "No READY Linux (Full) package found on Polygon. Build a Full package in Polygon first." },
        { status: 400, headers: NO_STORE },
      );
    }

    await downloadPolygonLinuxPackageToFile(polygonProblemId, latest.id, creds, rawZipPath, {
      maxBytes: MAX_CAS_INGEST_ZIP_BYTES,
      signal: req.signal,
    });

    const res = await ingestZipFileIntoVault({
      zipPath: rawZipPath,
      cdpOutputPath: cdpZipPath,
      title: typeof body.title === "string" ? body.title.trim() || undefined : undefined,
      difficulty: normalizeVaultDifficulty(body.difficulty, "medium"),
      topics: typeof body.topics === "string" ? body.topics : "",
      notes: typeof body.notes === "string" ? body.notes : "",
      polygonProblemId,
      addedBy: user.id,
      signal: req.signal,
    });
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error }, { status: 400, headers: NO_STORE });
    }
    revalidatePath("/contests/vault");
    return NextResponse.json(res, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof PolygonApiError) {
      const status = err.status >= 400 && err.status < 500 ? err.status : 502;
      return NextResponse.json({ ok: false, error: err.message }, { status, headers: NO_STORE });
    }
    console.error("[vault] polygon import failed:", err);
    return NextResponse.json(
      { ok: false, error: "Could not download or import package from polygon.codeforces.com." },
      { status: 502, headers: NO_STORE },
    );
  } finally {
    activeIngests = Math.max(0, activeIngests - 1);
    await Promise.all([
      rm(rawZipPath, { force: true }).catch(() => {}),
      rm(cdpZipPath, { force: true }).catch(() => {}),
    ]);
  }
}
