import path from "node:path";
import type { NextConfig } from "next";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

// Security headers for every response (pages, API routes, assets). The
// Content-Security-Policy is set per request in src/proxy.ts (it needs a nonce).
const securityHeaders = [
  // No other site may frame Arena (clickjacking on buttons like "ban" or "resign").
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  // Keeps other windows (e.g. a page that opened Arena) from scripting this one.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const IDE_URL = process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: REPO_ROOT,
  transpilePackages: ["@pxl/ui", "@pxl/auth", "@pxl/policy", "@pxl/ide-protocol", "@pxl/rating", "@pxl/experiments", "@pxl/analytics", "@pxl/server"],
  turbopack: { root: REPO_ROOT },
  poweredByHeader: false,
  // PostHog ingestion endpoints use trailing slashes (/ingest/e/, /ingest/decide/).
  skipTrailingSlashRedirect: true,
  experimental: {
    // Allow mid-contest PDF statement replacement uploads up to 24 MB (ZIPs use /api/icpc/[slug]/problems/upload).
    serverActions: {
      bodySizeLimit: "24mb",
    },
  },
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
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: "/ide", destination: IDE_URL, permanent: false },
      { source: "/ide/:path*", destination: IDE_URL, permanent: false },
    ];
  },
};

export default nextConfig;
