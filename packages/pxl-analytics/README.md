# `@pxl/analytics`

Unified PostHog configuration, same-origin `/ingest` reverse proxy, cross-app event catalog, Experiment REST sync engine, and HogQL query client shared across PSUT ACM PXL apps (`arena`, `ide`, `site`, `analytics`).

## Privacy Invariants
- **Reviews student routes (`/r/[code]`)** must never load `@pxl/analytics/react` or send client-side PostHog events.
- `/ingest/*` strips all cookies before forwarding upstream and caps POST bodies at 2 MiB.
- Client helpers deny `$ip`, mask inputs/`[data-ph-mask]`, and strip URL `#hash` fragments (and query strings on Arena/Site).

## Subpath Exports
- `@pxl/analytics/config` — `posthogHosts`, `readPostHogConfig`, `getPostHogApiConfig`, `resolvePostHogProxyTarget`, URL sanitizers, `readBoundedResponseText`
- `@pxl/analytics/events` — `PXL_EVENT_CATALOG` & `eventsForApp`
- `@pxl/analytics/proxy` — `createPostHogProxyHandlers` for `/ingest/[...path]/route.ts`
- `@pxl/analytics/experiments-sync` — Idempotent PostHog Experiments REST API sync consuming declarative `posthogMetrics`
- `@pxl/analytics/hogql` — Bounded, timeout-protected PostHog HogQL Query API client (`runHogQLQuery`)
- `@pxl/analytics/react` — `<PxlPostHogClient>`, `capturePxlEvent`, `identifyPxlUser`
- `@pxl/analytics/server` — `createPostHogServerClient` (`posthog-node` capture + local flag evaluation)
