import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";

export const dynamic = "force-dynamic";

const HEALTH_PING_TIMEOUT_MS = 3_000;
const TIMEOUT_ERROR = new Error("DB health ping timed out");

let inflightPing: Promise<void> | null = null;

function pingDatabase(): Promise<void> {
  if (!inflightPing) {
    const p = db
      .execute(sql`select 1`)
      .then(() => undefined)
      .finally(() => {
        if (inflightPing === p) inflightPing = null;
      });
    // Prevent unhandledRejection when timeout wins before the underlying query rejects.
    p.catch(() => {});
    inflightPing = p;
  }
  return inflightPing;
}

function errorReason(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return err.message || (typeof code === "string" && code) || err.name;
  }
  return String(err);
}

/**
 * Container / Coolify readiness check: verifies the app and Postgres are reachable
 * before Traefik switches traffic during a rolling deploy.
 */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ping = pingDatabase();
  try {
    await Promise.race([
      ping,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // Release the single-flight slot so a half-open socket can't wedge future probes.
          if (inflightPing === ping) inflightPing = null;
          reject(TIMEOUT_ERROR);
        }, HEALTH_PING_TIMEOUT_MS);
      }),
    ]);
    return NextResponse.json(
      { ok: true, app: "analytics" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error("[health] db check failed", e === TIMEOUT_ERROR ? "timeout" : errorReason(e));
    return NextResponse.json(
      { ok: false, app: "analytics" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}
