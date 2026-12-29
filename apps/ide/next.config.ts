import path from "node:path";
import type { NextConfig } from "next";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

// Code runs on PXL Arena's sandboxed runner (no login), so the
// page may connect there (or dev-arena for staging), to Pyodide, and to its own origin. Next's inline
// bootstrap/theme scripts need 'unsafe-inline'; nothing a visitor or a third
// party controls is ever rendered as HTML (code and output are plain text).
const RUN_ORIGIN = new URL(process.env.NEXT_PUBLIC_RUN_URL || "https://arena.psutacm.com/api/ide/public-run").origin;
const DEV_ARENA_ORIGIN = "https://dev-arena.psutacm.com";
const JUDGE_ARENA_ORIGIN = "https://judge.psutacm.com";

function parseOriginList(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const u = new URL(trimmed);
      if (u.protocol === "https:" || u.protocol === "http:") out.push(u.origin);
    } catch {
      // ignore invalid URLs
    }
  }
  return out;
}

const FALLBACK_RUN_ORIGINS = [
  ...parseOriginList(process.env.NEXT_PUBLIC_FALLBACK_RUN_URL),
  ...parseOriginList(process.env.NEXT_PUBLIC_FALLBACK_RUN_URLS),
];
const CONNECT_ORIGINS = Array.from(
  new Set([RUN_ORIGIN, DEV_ARENA_ORIGIN, JUDGE_ARENA_ORIGIN, ...FALLBACK_RUN_ORIGINS]),
).join(" ");

const PYODIDE_ORIGIN = "https://cdn.jsdelivr.net";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${PYODIDE_ORIGIN} https://static.cloudflareinsights.com${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' ${process.env.NODE_ENV === "development" ? "ws: " : ""}wss: ${CONNECT_ORIGINS} ${PYODIDE_ORIGIN} https://cloudflareinsights.com`,
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // No referrer: a shared link carries the code in its #hash, which browsers never send anyway.
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: REPO_ROOT,
  transpilePackages: ["@pxl/ui", "@pxl/auth", "@pxl/policy", "@pxl/ide-protocol", "@pxl/analytics", "@pxl/server"],
  turbopack: { root: REPO_ROOT },
  poweredByHeader: false,
  // PostHog ingestion endpoints use trailing slashes (/ingest/e/, /ingest/decide/).
  skipTrailingSlashRedirect: true,
  typescript: {
    // CI runs `npm run typecheck` before building Docker images, so Docker sets SKIP_TYPECHECK=1.
    ignoreBuildErrors: process.env.SKIP_TYPECHECK === "1",
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
