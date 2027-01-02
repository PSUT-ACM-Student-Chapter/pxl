import { eq } from "drizzle-orm";
import { db, kv } from "@/db";
import { parseProdDeployPauseValue, PROD_DEPLOY_PAUSED_KV_KEY } from "@/lib/prod-deploy-pause-core";

export const dynamic = "force-dynamic";

const HEALTH_CORS_HEADERS: HeadersInit = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Private-Network": "true",
  "Cache-Control": "no-store",
};

export function OPTIONS() {
  return new Response(null, { status: 204, headers: HEALTH_CORS_HEADERS });
}

// Container / Coolify readiness check: verifies the app and Postgres are reachable
// before Traefik switches traffic during a rolling deploy. Also exposes the non-PII
// `prodDeployPaused` boolean so `.github/workflows/arena-prod.yml` honors the Admin Panel freeze switch.
export async function GET() {
  const rawCommit = process.env.APP_COMMIT?.trim() || process.env.SOURCE_COMMIT?.trim();
  const commit = rawCommit && /^[0-9a-f]{7,40}$/i.test(rawCommit) ? rawCommit : undefined;
  try {
    const [row] = await db
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, PROD_DEPLOY_PAUSED_KV_KEY))
      .limit(1);
    const prodDeployPaused = parseProdDeployPauseValue(row?.value ?? null).paused;
    return Response.json(
      commit ? { ok: true, commit, prodDeployPaused, ssoV2: true } : { ok: true, prodDeployPaused, ssoV2: true },
      { headers: HEALTH_CORS_HEADERS },
    );
  } catch (e) {
    console.error("[health] db check failed", (e as Error).message);
    return Response.json(commit ? { ok: false, commit } : { ok: false }, {
      status: 503,
      headers: HEALTH_CORS_HEADERS,
    });
  }
}
