import path from "node:path";
import type { NextConfig } from "next";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

const ARENA_ORIGIN = (() => {
  const raw = process.env.NEXT_PUBLIC_ARENA_URL?.trim();
  if (!raw) return "https://arena.psutacm.com";
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" || (process.env.NODE_ENV === "development" && u.protocol === "http:")) {
      return u.origin;
    }
  } catch {
    // Fall back to production Arena origin.
  }
  return "https://arena.psutacm.com";
})();

// The page is prerendered (static, served from the CDN), so a per-request
// nonce isn't possible: Next's inline bootstrap scripts need 'unsafe-inline'.
// That is acceptable here because nothing a visitor or a third party controls is
// ever rendered as HTML (all content is in the repo; feed text is escaped by
// React and feed links are allow-listed). Everything else is locked to this origin.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ${ARENA_ORIGIN} https://cloudflareinsights.com`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  ...(process.env.NODE_ENV === "development" ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: REPO_ROOT,
  transpilePackages: ["@pxl/ui", "@pxl/auth", "@pxl/analytics"],
  turbopack: { root: REPO_ROOT },
  poweredByHeader: false,
  // PostHog ingestion endpoints use trailing slashes (/ingest/e/, /ingest/decide/).
  skipTrailingSlashRedirect: true,
  typescript: {
    // CI runs `npm run typecheck` before building Docker images, so Docker sets SKIP_TYPECHECK=1.
    ignoreBuildErrors: process.env.SKIP_TYPECHECK === "1",
  },
  // Photos in public/ are already resized for the web.
  images: { unoptimized: true },
  async headers() {
    const assetCache = [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" }];
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/photos/:path*", headers: assetCache },
      { source: "/committee/:path*", headers: assetCache },
      { source: "/brand/:path*", headers: assetCache },
    ];
  },
};

export default nextConfig;
