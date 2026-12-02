import { NextResponse } from "next/server";
import { and, count, eq } from "drizzle-orm";
import { db, pushSubscriptions } from "@/db";
import { currentUser } from "@/lib/auth";
import { pushConfigured, sendWebPushToUsers, vapidPublicKey } from "@/lib/web-push";

function validEndpoint(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function validKey(raw: unknown, expectedBytes: number): string | null {
  if (typeof raw !== "string" || raw.length > 256) return null;
  try {
    const buf = Buffer.from(raw, "base64url");
    return buf.length === expectedBytes ? raw : null;
  } catch {
    return null;
  }
}

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [{ n }] = await db
    .select({ n: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, user.id));
  return NextResponse.json({
    configured: pushConfigured(),
    publicKey: vapidPublicKey(),
    deviceCount: n,
  });
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!pushConfigured()) return NextResponse.json({ error: "Push notifications are not configured on this server." }, { status: 503 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const obj = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = validEndpoint(obj?.endpoint);
  const p256dh = validKey(obj?.keys?.p256dh, 65);
  const auth = validKey(obj?.keys?.auth, 16);
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json({ error: "Invalid push subscription payload" }, { status: 400 });
  }

  const ua = req.headers.get("user-agent")?.slice(0, 240) ?? null;
  await db
    .insert(pushSubscriptions)
    .values({ userId: user.id, endpoint, p256dh, auth, userAgent: ua })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId: user.id, p256dh, auth, userAgent: ua, lastUsedAt: new Date() },
    });

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let endpoint: string | null = null;
  try {
    const body = (await req.json()) as { endpoint?: unknown };
    endpoint = validEndpoint(body?.endpoint);
  } catch {
    // Allow empty body to remove all subscriptions for this user.
  }

  if (endpoint) {
    await db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
  } else {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
  }

  return NextResponse.json({ ok: true });
}

export async function PUT() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!pushConfigured()) return NextResponse.json({ error: "Push notifications are not configured." }, { status: 503 });

  const res = await sendWebPushToUsers([user.id], {
    title: "PXL Arena · Test notification",
    body: "Push notifications are working on this device!",
    url: "/notifications",
    tag: "pxl-test",
  });
  return NextResponse.json({ ok: res.sent > 0, ...res });
}
