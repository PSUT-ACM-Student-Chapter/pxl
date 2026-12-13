import { and, eq, isNull } from "drizzle-orm";
import { db, notifications } from "@/db";
import { currentUser } from "@/lib/auth";
import { isSameOriginPost } from "@/lib/icpc-persist";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/notifications/read
 * Marks a single in-app notification as read for the signed-in user.
 * Called by the Web Push service worker on `notificationclick` so tapping a push
 * notification immediately clears its unread state in-app.
 */
export async function POST(request: Request) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return Response.json({ ok: false, error: "Unauthorized." }, { status: 401 });

  let id = "";
  try {
    const body = (await request.json()) as { id?: unknown };
    if (typeof body?.id === "string") id = body.id.trim();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (!UUID_RE.test(id)) {
    return Response.json({ ok: false, error: "Invalid notification ID." }, { status: 400 });
  }

  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, id), eq(notifications.userId, user.id), isNull(notifications.readAt)));

  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
