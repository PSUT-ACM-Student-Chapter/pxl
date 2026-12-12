import { and, eq, sql } from "drizzle-orm";
import { db, ideWorkspaces } from "@/db";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { parseWorkspacePayload } from "@/lib/ide-workspace";

// GET / PUT /api/ide/workspace
// Cross-device cloud sync for signed-in PXL Arena members on ide.psutacm.com.
// Authenticated via the verified HMAC bearer token minted by /api/ide/launch.
// Anonymous IDE visitors never call this endpoint and keep 100% localStorage.

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, PUT, OPTIONS");
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, "GET, PUT, OPTIONS"), "Cache-Control": "no-store" };
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

  const [row] = await db.select().from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
  if (!row) {
    return reply({
      ok: true,
      workspace: null,
    });
  }

  return reply({
    ok: true,
    workspace: {
      files: row.files,
      folders: row.folders,
      templates: row.templates,
      trash: row.trash,
      version: row.version,
      updatedAt: row.updatedAt.toISOString(),
    },
  });
}

export async function PUT(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, "GET, PUT, OPTIONS"), "Cache-Control": "no-store" };
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const user = await verifyIdeToken(extractBearerToken(request));
  if (!user) return reply({ ok: false, error: "Unauthorized." }, 401);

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
    return reply(
      {
        ok: false,
        conflict: true,
        workspace: {
          files: existing.files,
          folders: existing.folders,
          templates: existing.templates,
          trash: existing.trash,
          version: existing.version,
          updatedAt: existing.updatedAt.toISOString(),
        },
      },
      409,
    );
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
      .onConflictDoUpdate({
        target: ideWorkspaces.userId,
        set: {
          files,
          folders,
          templates,
          ...(trash !== undefined ? { trash } : {}),
          version: sql`${ideWorkspaces.version} + 1`,
          updatedAt: now,
        },
      })
      .returning();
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
    return reply(
      {
        error: "Conflict",
        workspace: fresh
          ? {
              files: fresh.files,
              folders: fresh.folders,
              templates: fresh.templates,
              trash: fresh.trash,
              version: fresh.version,
              updatedAt: fresh.updatedAt.toISOString(),
            }
          : null,
      },
      409,
    );
  }

  return reply({ ok: true, version: updated.version, updatedAt: updated.updatedAt.toISOString() });
}
