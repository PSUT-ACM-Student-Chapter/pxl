// Same-origin reverse proxy for PostHog (/ingest/*), powered by @pxl/analytics/proxy.
// Short-circuits with 204 No Content during Contest Day Mode (`pausePostHog`) to save VPS CPU/bandwidth (#730).
import { createPostHogProxyHandlers } from "@pxl/analytics/proxy";
import { getContestDayMode } from "@/lib/contest-lockdown";

export const dynamic = "force-dynamic";

const baseHandlers = createPostHogProxyHandlers();

async function handleProxy(method: "GET" | "POST", request: Request): Promise<Response> {
  const dayMode = await getContestDayMode().catch(() => null);
  if (dayMode?.enabled && dayMode.pausePostHog) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  return baseHandlers[method](request);
}

export function GET(request: Request): Promise<Response> {
  return handleProxy("GET", request);
}

export function POST(request: Request): Promise<Response> {
  return handleProxy("POST", request);
}
