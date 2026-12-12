import { sql } from "drizzle-orm";
import { db } from "@/db";

export const dynamic = "force-dynamic";

// Container / Coolify readiness check: verifies the app and Postgres are reachable
// before Traefik switches traffic during a rolling deploy.
export async function GET() {
  const rawCommit = process.env.APP_COMMIT?.trim() || process.env.SOURCE_COMMIT?.trim();
  const commit = rawCommit && /^[0-9a-f]{7,40}$/i.test(rawCommit) ? rawCommit : undefined;
  try {
    await db.execute(sql`select 1`);
    return Response.json(commit ? { ok: true, commit } : { ok: true });
  } catch (e) {
    console.error("[health] db check failed", (e as Error).message);
    return Response.json(commit ? { ok: false, commit } : { ok: false }, { status: 503 });
  }
}
