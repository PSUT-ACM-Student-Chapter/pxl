import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { currentUser } from "@/lib/auth";
import { readBoundedRequestBody } from "@/lib/cas";
import {
  createNavPrefsRateLimiter,
  navPrefsEqual,
  parseNavPrefsRequestJson,
  sanitizeNavPrefs,
} from "@/lib/nav-quick-access";
import { sameOrigin } from "@/lib/origin";

const MAX_BODY_BYTES = 2048;
const allowNavPrefsWrite = createNavPrefsRateLimiter({
  windowMs: 60_000,
  maxWrites: 20,
  maxTrackedUsers: 1000,
});

/**
 * Persist the signed-in user's navigation state (desktop layout preference, pinned favorites,
 * recent pages, open menu sections, sidebar collapse) in `users.nav_prefs`
 * so menu state follows the user across sessions and devices.
 */
export async function PUT(request: Request) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!allowNavPrefsWrite(user.id)) {
    return NextResponse.json({ error: "Too many preference updates" }, { status: 429 });
  }

  let bodyResult: Awaited<ReturnType<typeof readBoundedRequestBody>>;
  try {
    bodyResult = await readBoundedRequestBody(request, MAX_BODY_BYTES);
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: 413 });
  }

  const parsed = parseNavPrefsRequestJson(bodyResult.bytes.toString("utf8"));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const existingPrefs = user.navPrefs ? sanitizeNavPrefs(user.navPrefs) : null;
  if (existingPrefs && navPrefsEqual(existingPrefs, parsed.prefs)) {
    return NextResponse.json({ ok: true, saved: false });
  }

  await db.update(users).set({ navPrefs: parsed.prefs }).where(eq(users.id, user.id));
  return NextResponse.json({ ok: true, saved: true });
}
