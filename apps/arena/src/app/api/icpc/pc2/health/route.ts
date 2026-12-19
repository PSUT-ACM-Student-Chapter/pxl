import {
  classifyPc2HealthResponse,
  resolvePc2Url,
  type Pc2HealthCheckResult,
  type Pc2ServiceKey,
} from "@/lib/pc2-config";
import { currentPolicy } from "@/lib/policy";

export const dynamic = "force-dynamic";

const PROBE_TIMEOUT_MS = 3000;
const HEALTH_CACHE_TTL_MS = 5000;

type ProbeBundle = {
  checkedAt: string;
  services: Record<Pc2ServiceKey, Pc2HealthCheckResult>;
};

let cachedBundle: { expiresAt: number; data: ProbeBundle } | null = null;
let inflightProbe: Promise<ProbeBundle> | null = null;

async function probeEndpoint(key: Pc2ServiceKey, url: string | null): Promise<Pc2HealthCheckResult> {
  if (!url) {
    return { key, state: "unconfigured", httpStatus: null, label: "UNCONFIGURED", latencyMs: null };
  }
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => {});
    return classifyPc2HealthResponse(key, res.status, Date.now() - started);
  } catch {
    return classifyPc2HealthResponse(key, null, null);
  }
}

async function runHealthProbe(): Promise<ProbeBundle> {
  const now = Date.now();
  if (cachedBundle && cachedBundle.expiresAt > now) {
    return cachedBundle.data;
  }
  if (inflightProbe) {
    return inflightProbe;
  }

  inflightProbe = (async () => {
    const [wti, admin, files] = await Promise.all([
      probeEndpoint("wti", resolvePc2Url(process.env.PC2_WTI_URL)),
      probeEndpoint("admin", resolvePc2Url(process.env.PC2_ADMIN_URL)),
      probeEndpoint("files", resolvePc2Url(process.env.PC2_FILES_URL)),
    ]);
    const data: ProbeBundle = {
      checkedAt: new Date().toISOString(),
      services: { wti, admin, files },
    };
    cachedBundle = { expiresAt: Date.now() + HEALTH_CACHE_TTL_MS, data };
    return data;
  })().finally(() => {
    inflightProbe = null;
  });

  return inflightProbe;
}

/**
 * GET /api/icpc/pc2/health
 * Read-only reachability probe for server-configured PC² endpoints (WTI, Admin, Files).
 * Strictly probes env-configured URLs only with 5s TTL caching & single-flight coalescing.
 */
export async function GET() {
  const policy = await currentPolicy();
  if (!policy.can("judge.access") && !policy.can("policy.manage")) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const bundle = await runHealthProbe();
  return Response.json(
    { ok: true, ...bundle },
    { headers: { "Cache-Control": "no-store" } },
  );
}
