import { NextResponse } from "next/server";
import { and, count, eq } from "drizzle-orm";
import { db, pushSubscriptions } from "@/db";
import { currentUser, isTestUser } from "@/lib/auth";
import { isAllowedPushEndpoint, pushConfigured, sendWebPushToUsers, vapidPublicKey } from "@/lib/web-push";

const MAX_DEVICES_PER_USER = 10;
const TEST_PUSH_COOLDOWN_MS = 10_000;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const lastTestByUser = new Map<string, number>();

function validEndpoint(raw: unknown): string | null {
  if (typeof raw !== "string" || !isAllowedPushEndpoint(raw)) return null;
  return raw;
}

function validKey(raw: unknown, expectedBytes: number, requireUncompressedPoint = false): string | null {
  if (typeof raw !== "string" || raw.length > 256 || !BASE64URL_RE.test(raw)) return null;
  try {
    const buf = Buffer.from(raw, "base64url");
    if (buf.length !== expectedBytes) return null;
    if (requireUncompressedPoint && buf[0] !== 0x04) return null;
    return raw;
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
  const configured = pushConfigured();
  return NextResponse.json({
    configured,
    publicKey: configured ? vapidPublicKey() : null,
    deviceCount: n,
  });
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (isTestUser(user)) return NextResponse.json({ error: "Push subscriptions are disabled for test accounts." }, { status: 403 });
  if (!pushConfigured()) return NextResponse.json({ error: "Push notifications are not configured on this server." }, { status: 503 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const obj = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = validEndpoint(obj?.endpoint);
  const p256dh = validKey(obj?.keys?.p256dh, 65, true);
  const auth = validKey(obj?.keys?.auth, 16);
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json({ error: "Invalid push subscription payload" }, { status: 400 });
  }

  const [{ n }] = await db
    .select({ n: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, user.id));
  if (n >= MAX_DEVICES_PER_USER) {
    const [existing] = await db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, endpoint)));
    if (!existing) {
      return NextResponse.json({ error: `Device limit reached (max ${MAX_DEVICES_PER_USER} devices).` }, { status: 429 });
    }
  }

  const ua = req.headers.get("user-agent")?.slice(0, 240) ?? null;
  await db
    .insert(pushSubscriptions)
    .values({ userId: user.id, endpoint, p256dh, auth, userAgent: ua })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId: user.id, p256dh, auth, userAgent: ua },
    });

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let endpoint: string | null = null;
  try {
    const body = (await req.json()) as { endpoint?: unknown };
    endpoint = typeof body?.endpoint === "string" && body.endpoint.length <= 2048 ? body.endpoint : null;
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
  if (isTestUser(user)) return NextResponse.json({ error: "Push notifications are disabled for test accounts." }, { status: 403 });
  if (!pushConfigured()) return NextResponse.json({ error: "Push notifications are not configured." }, { status: 503 });

  const now = Date.now();
  const prev = lastTestByUser.get(user.id) ?? 0;
  if (now - prev < TEST_PUSH_COOLDOWN_MS) {
    return NextResponse.json({ error: "Please wait a few seconds before sending another test push." }, { status: 429 });
  }
  lastTestByUser.set(user.id, now);
  if (lastTestByUser.size > 500) {
    for (const [k, t] of lastTestByUser) if (now - t > TEST_PUSH_COOLDOWN_MS) lastTestByUser.delete(k);
  }

  const res = await sendWebPushToUsers([user.id], {
    title: "PXL Arena · Test notification",
    body: "Push notifications are working on this device!",
    url: "/notifications",
    tag: "pxl-test",
  });
  return NextResponse.json({ ok: res.sent > 0, ...res });
}
