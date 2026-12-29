// Same-origin reverse proxy for PostHog (/ingest/*), powered by @pxl/analytics/proxy.
// Short-circuits with 204 No Content during Contest Day Mode (`pausePostHog`) to save VPS CPU/bandwidth (#730).
import { createPostHogProxyHandlers } from "@pxl/analytics/proxy";
import { getContestDayMode } from "@/lib/contest-lockdown";

export const dynamic = "force-dynamic";

const baseHandlers = createPostHogProxyHandlers();

type ProxyContext = Parameters<typeof baseHandlers.GET>[1];

async function handleProxy(
  method: "GET" | "POST",
  request: Request,
  context: ProxyContext,
): Promise<Response> {
  const dayMode = await getContestDayMode().catch(() => null);
  if (dayMode?.enabled && dayMode.pausePostHog) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  return baseHandlers[method](request, context);
}

export function GET(request: Request, context: ProxyContext): Promise<Response> {
  return handleProxy("GET", request, context);
}

export function POST(request: Request, context: ProxyContext): Promise<Response> {
  return handleProxy("POST", request, context);
}
