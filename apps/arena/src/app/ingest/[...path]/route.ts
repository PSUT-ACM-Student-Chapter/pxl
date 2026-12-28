// Same-origin reverse proxy for PostHog (/ingest/*), powered by @pxl/analytics/proxy.
import { createPostHogProxyHandlers } from "@pxl/analytics/proxy";

export const dynamic = "force-dynamic";

export const { GET, POST } = createPostHogProxyHandlers();
