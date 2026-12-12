import { and, desc, eq, isNull } from "drizzle-orm";
import { codeFiles, db, ideWorkspaces, users } from "@/db";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import {
  createWorkspaceRateLimiter,
  IDE_WORKSPACE_LIMITS,
  mergeLegacyArenaData,
  parseWorkspacePayload,
} from "@/lib/ide-workspace";
import { getKv, setKv } from "@/lib/kv";

// GET / PUT /api/ide/workspace
// Cross-device cloud sync for signed-in PXL Arena members on ide.psutacm.com.
// Authenticated via the verified HMAC bearer token minted by /api/ide/launch.
// Anonymous IDE visitors never call this endpoint and keep 100% localStorage.

const checkRateLimit = createWorkspaceRateLimiter();

function serializeRow(row: typeof ideWorkspaces.$inferSelect) {
  return {
    files: row.files,
    folders: row.folders,
    templates: row.templates,
    trash: row.trash ?? [],
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, PUT, OPTIONS");
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, "GET, PUT, OPTIONS"), "Cache-Control": "no-store" };
  const reply = (data: unknown, status = 200, extra?: Record<string, string>) =>
    Response.json(data, { status, headers: extra ? { ...headers, ...extra } : headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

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
      return reply({ ok: true, unchanged: true, version: verRow.version });
    }
  } else {
    alreadyImported = await getKv(legacyKey);
  }

  let [row] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
  let legacyImported = 0;

  // One-time migration of legacy built-in Arena IDE files (`code_files`) and templates (`users.ide_templates`).
  if (!alreadyImported) {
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
    return reply({ ok: true, workspace: null, legacyImported: 0 });
  }

  return reply({
    ok: true,
    workspace: serializeRow(row),
    legacyImported,
  });
}

export async function PUT(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, "GET, PUT, OPTIONS"), "Cache-Control": "no-store" };
  const reply = (data: unknown, status = 200, extra?: Record<string, string>) =>
    Response.json(data, { status, headers: extra ? { ...headers, ...extra } : headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

  const rl = checkRateLimit(`put:${user.id}`, IDE_WORKSPACE_LIMITS.maxPutsPerMinute);
  if (!rl.allowed) {
    return reply(
      { ok: false, error: "Syncing too frequently. Please wait a few seconds." },
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > IDE_WORKSPACE_LIMITS.maxTotalBytes + 4096) {
    return reply({ ok: false, error: "Workspace exceeds the 1.5 MB cloud sync limit." }, 413);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reply({ ok: false, error: "Invalid JSON." }, 400);
  }

  const parsed = parseWorkspacePayload(body);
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
