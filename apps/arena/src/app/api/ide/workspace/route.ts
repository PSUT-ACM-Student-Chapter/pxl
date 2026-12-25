import { gunzipSync } from "node:zlib";
import type {
  CloudWorkspaceData,
  IdeWorkspaceGetResponse,
  IdeWorkspaceWriteResponse,
} from "@pxl/ide-protocol/workspace";
import { and, desc, eq, isNull } from "drizzle-orm";
import { codeFiles, db, ideWorkspaces, users } from "@/db";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { evaluateIdePolicyForUser, idePolicyMessage } from "@/lib/ide-policy";
import {
  applyWorkspaceFilePatch,
  createWorkspaceRateLimiter,
  IDE_WORKSPACE_LIMITS,
  mergeLegacyArenaData,
  parseWorkspacePatchPayload,
  parseWorkspacePayload,
} from "@/lib/ide-workspace";
import { getKv, setKv } from "@/lib/kv";

// GET / PUT / PATCH /api/ide/workspace
// Cross-device cloud sync for signed-in PXL Arena members on ide.psutacm.com.
// Authenticated via the verified HMAC bearer token minted by /api/ide/launch.
// Anonymous IDE visitors never call this endpoint and keep 100% localStorage.

const ALLOWED_METHODS = "GET, PUT, PATCH, OPTIONS";
const checkRateLimit = createWorkspaceRateLimiter();

function serializeRow(row: typeof ideWorkspaces.$inferSelect): CloudWorkspaceData {
  return {
    files: row.files,
    folders: row.folders,
    templates: row.templates,
    trash: row.trash ?? [],
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function readBoundedBody(request: Request, limit: number): Promise<Buffer | null> {
  if (!request.body) {
    const buf = Buffer.from(await request.arrayBuffer());
    return buf.byteLength > limit ? null : buf;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > limit) {
          void reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

/**
 * Read a JSON request body supporting optional `Content-Encoding: gzip` from browsers,
 * with strict streaming pre- and post-decompression size caps to block chunked-body DoS and zip bombs.
 */
async function readJsonBodyWithGzip(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }> {
  const limit = maxBytes + 4096;
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > limit) {
    return { ok: false, status: 413, error: "Workspace exceeds the 1.5 MB cloud sync limit." };
  }

  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "gzip" && encoding !== "identity") {
    return { ok: false, status: 415, error: "Unsupported Content-Encoding." };
  }

  let raw: Buffer | null;
  try {
    raw = await readBoundedBody(request, limit);
  } catch {
    return { ok: false, status: 400, error: "Invalid request body." };
  }
  if (raw === null) {
    return { ok: false, status: 413, error: "Workspace exceeds the 1.5 MB cloud sync limit." };
  }

  let jsonBuffer = raw;
  if (encoding === "gzip") {
    try {
      jsonBuffer = gunzipSync(raw, { maxOutputLength: limit });
    } catch (err) {
      const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
      if (code === "ERR_BUFFER_TOO_LARGE") {
        return { ok: false, status: 413, error: "Workspace exceeds the 1.5 MB cloud sync limit." };
      }
      return { ok: false, status: 400, error: "Invalid gzip body." };
    }
  }

  try {
    return { ok: true, body: JSON.parse(jsonBuffer.toString("utf8")) };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON." };
  }
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, ALLOWED_METHODS);
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, ALLOWED_METHODS), "Cache-Control": "no-store" };
  const reply = (data: IdeWorkspaceGetResponse, status = 200, extra?: Record<string, string>) =>
    Response.json(data, { status, headers: extra ? { ...headers, ...extra } : headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

  const idePolicy = await evaluateIdePolicyForUser(user);
  const wsGate = idePolicy.feature("ide.workspaces");
  if (!wsGate.visible) {
    return reply({ ok: false, error: idePolicyMessage(wsGate, "Cloud workspaces are currently disabled.") }, 403);
  }

  const rl = checkRateLimit(`get:${user.id}`, IDE_WORKSPACE_LIMITS.maxGetsPerMinute);
  if (!rl.allowed) {
    return reply(
      { ok: false, error: "Too many sync requests. Please wait a few seconds." },
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  const legacyKey = `ide:legacy-imported:${user.id}`;
  const sinceParam = new URL(request.url).searchParams.get("sinceVersion");
  const sinceVersion = sinceParam && /^\d+$/.test(sinceParam) ? Number(sinceParam) : undefined;

  let alreadyImported: string | null = null;
  if (sinceVersion !== undefined) {
    const [[verRow], kvVal] = await Promise.all([
      db.select({ version: ideWorkspaces.version }).from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id)),
      getKv(legacyKey),
    ]);
    alreadyImported = kvVal;
    if (alreadyImported && verRow && verRow.version === sinceVersion) {
      return reply({
        ok: true,
        unchanged: true,
        version: verRow.version,
        ...(wsGate.readOnly ? { readOnly: true, policyMessage: wsGate.message } : {}),
      });
    }
  } else {
    alreadyImported = await getKv(legacyKey);
  }

  let [row] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
  let legacyImported = 0;

  // One-time migration of legacy built-in Arena IDE files (`code_files`) and templates (`users.ide_templates`).
  // Skip mutating DB when cloud workspaces are in read-only mode.
  if (!alreadyImported && wsGate.canWrite) {
    const [legacyRows, [userRow]] = await Promise.all([
      db
        .select({
          id: codeFiles.id,
          title: codeFiles.title,
          language: codeFiles.language,
          code: codeFiles.code,
          stdin: codeFiles.stdin,
          tests: codeFiles.tests,
          updatedAt: codeFiles.updatedAt,
        })
        .from(codeFiles)
        .where(and(eq(codeFiles.userId, user.id), isNull(codeFiles.deletedAt)))
        .orderBy(desc(codeFiles.updatedAt))
        .limit(IDE_WORKSPACE_LIMITS.maxFiles),
      db.select({ ideTemplates: users.ideTemplates }).from(users).where(eq(users.id, user.id)),
    ]);

    const merged = mergeLegacyArenaData(
      row ? { files: row.files, folders: row.folders, templates: row.templates, trash: row.trash ?? [] } : null,
      legacyRows,
      userRow?.ideTemplates,
    );

    let migrationCommitted = true;
    if (merged.importedFilesCount > 0 || merged.importedTemplatesCount > 0) {
      const now = new Date();
      if (!row) {
        const [created] = await db
          .insert(ideWorkspaces)
          .values({
            userId: user.id,
            files: merged.files,
            folders: merged.folders,
            templates: merged.templates,
            trash: [],
            version: 1,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (created) {
          row = created;
          legacyImported = merged.importedFilesCount;
        } else {
          // Concurrent PUT created the row first — re-read cleanly without overwriting it.
          [row] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
          migrationCommitted = false;
        }
      } else {
        const [updated] = await db
          .update(ideWorkspaces)
          .set({
            files: merged.files,
            folders: merged.folders,
            templates: merged.templates,
            version: row.version + 1,
            updatedAt: now,
          })
          .where(and(eq(ideWorkspaces.userId, user.id), eq(ideWorkspaces.version, row.version)))
          .returning();
        if (updated) {
          row = updated;
          legacyImported = merged.importedFilesCount;
        } else {
          [row] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
          migrationCommitted = false;
        }
      }
    }

    if (migrationCommitted) {
      await setKv(legacyKey, new Date().toISOString());
    }
  }

  if (!row) {
    return reply({
      ok: true,
      workspace: null,
      legacyImported: 0,
      ...(wsGate.readOnly ? { readOnly: true, policyMessage: wsGate.message } : {}),
    });
  }

  return reply({
    ok: true,
    workspace: serializeRow(row),
    legacyImported,
    ...(wsGate.readOnly ? { readOnly: true, policyMessage: wsGate.message } : {}),
  });
}

export async function PUT(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, ALLOWED_METHODS), "Cache-Control": "no-store" };
  const reply = (data: IdeWorkspaceWriteResponse, status = 200, extra?: Record<string, string>) =>
    Response.json(data, { status, headers: extra ? { ...headers, ...extra } : headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

  const idePolicy = await evaluateIdePolicyForUser(user);
  const wsGate = idePolicy.feature("ide.workspaces");
  if (!wsGate.canWrite) {
    return reply(
      {
        ok: false,
        readOnly: wsGate.readOnly,
        error: idePolicyMessage(
          wsGate,
          wsGate.readOnly ? "Cloud workspaces are currently read-only." : "Cloud workspaces are currently disabled.",
        ),
      },
      403,
    );
  }

  const rl = checkRateLimit(`put:${user.id}`, IDE_WORKSPACE_LIMITS.maxPutsPerMinute);
  if (!rl.allowed) {
    return reply(
      { ok: false, error: "Syncing too frequently. Please wait a few seconds." },
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  const read = await readJsonBodyWithGzip(request, IDE_WORKSPACE_LIMITS.maxTotalBytes);
  if (!read.ok) return reply({ ok: false, error: read.error }, read.status);

  const parsed = parseWorkspacePayload(read.body);
  if (!parsed.ok) return reply({ ok: false, error: parsed.error }, 400);
  const { files, folders, templates, trash, expectedVersion } = parsed.data;

  const [existing] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));

  // Optimistic concurrency check so simultaneous edits on two devices trigger a clean merge instead of silent overwrite.
  if (expectedVersion !== undefined && existing && existing.version !== expectedVersion) {
    return reply({ ok: false, conflict: true, workspace: serializeRow(existing) }, 409);
  }

  const nextTrash = trash ?? existing?.trash ?? [];
  const now = new Date();
  if (!existing) {
    const [created] = await db
      .insert(ideWorkspaces)
      .values({
        userId: user.id,
        files,
        folders,
        templates,
        trash: nextTrash,
        version: 1,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      const [fresh] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
      return reply({ ok: false, conflict: true, workspace: fresh ? serializeRow(fresh) : null }, 409);
    }
    return reply({ ok: true, version: created.version, updatedAt: created.updatedAt.toISOString() });
  }

  const [updated] = await db
    .update(ideWorkspaces)
    .set({
      files,
      folders,
      templates,
      trash: nextTrash,
      version: existing.version + 1,
      updatedAt: now,
    })
    .where(and(eq(ideWorkspaces.userId, user.id), eq(ideWorkspaces.version, existing.version)))
    .returning();

  if (!updated) {
    const [fresh] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
    return reply({ ok: false, conflict: true, workspace: fresh ? serializeRow(fresh) : null }, 409);
  }

  return reply({ ok: true, version: updated.version, updatedAt: updated.updatedAt.toISOString() });
}

export async function PATCH(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, ALLOWED_METHODS), "Cache-Control": "no-store" };
  const reply = (data: IdeWorkspaceWriteResponse, status = 200, extra?: Record<string, string>) =>
    Response.json(data, { status, headers: extra ? { ...headers, ...extra } : headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

  const idePolicy = await evaluateIdePolicyForUser(user);
  const wsGate = idePolicy.feature("ide.workspaces");
  if (!wsGate.canWrite) {
    return reply(
      {
        ok: false,
        readOnly: wsGate.readOnly,
        error: idePolicyMessage(
          wsGate,
          wsGate.readOnly ? "Cloud workspaces are currently read-only." : "Cloud workspaces are currently disabled.",
        ),
      },
      403,
    );
  }

  // Share the write rate-limit bucket with PUT so clients cannot double write throughput.
  const rl = checkRateLimit(`put:${user.id}`, IDE_WORKSPACE_LIMITS.maxPutsPerMinute);
  if (!rl.allowed) {
    return reply(
      { ok: false, error: "Syncing too frequently. Please wait a few seconds." },
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  const read = await readJsonBodyWithGzip(request, IDE_WORKSPACE_LIMITS.maxTotalBytes);
  if (!read.ok) return reply({ ok: false, error: read.error }, read.status);

  const parsed = parseWorkspacePatchPayload(read.body);
  if (!parsed.ok) return reply({ ok: false, error: parsed.error }, 400);
  const { upsertFiles, expectedVersion } = parsed.data;

  const [existing] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
  if (!existing) {
    return reply({ ok: false, conflict: true, workspace: null }, 409);
  }
  if (existing.version !== expectedVersion) {
    return reply({ ok: false, conflict: true, workspace: serializeRow(existing) }, 409);
  }

  const merged = applyWorkspaceFilePatch(existing.files, upsertFiles);
  if (!merged.ok) return reply({ ok: false, error: merged.error }, 400);

  const totalBytes = Buffer.byteLength(
    JSON.stringify({
      files: merged.files,
      folders: existing.folders,
      templates: existing.templates,
      trash: existing.trash ?? [],
    }),
    "utf8",
  );
  if (totalBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) {
    return reply({ ok: false, error: "Workspace exceeds the 1.5 MB cloud sync limit." }, 413);
  }

  const now = new Date();
  const [updated] = await db
    .update(ideWorkspaces)
    .set({
      files: merged.files,
      version: existing.version + 1,
      updatedAt: now,
    })
    .where(and(eq(ideWorkspaces.userId, user.id), eq(ideWorkspaces.version, existing.version)))
    .returning();

  if (!updated) {
    const [fresh] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
    return reply({ ok: false, conflict: true, workspace: fresh ? serializeRow(fresh) : null }, 409);
  }

  return reply({ ok: true, version: updated.version, updatedAt: updated.updatedAt.toISOString() });
}
