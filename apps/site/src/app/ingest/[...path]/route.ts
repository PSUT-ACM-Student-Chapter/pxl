// Same-origin reverse proxy for PostHog (/ingest/*), powered by @pxl/analytics/proxy.
// Site disables session recording, so cap POST payloads tightly at 256 KiB.
import { createPostHogProxyHandlers } from "@pxl/analytics/proxy";

export const dynamic = "force-dynamic";

export const { GET, POST } = createPostHogProxyHandlers({ maxBodyBytes: 256 * 1024 });
