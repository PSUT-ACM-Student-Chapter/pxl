import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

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

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

// withWorkflow compiles "use workflow" / "use step" (the contest reminders in src/workflows).
export default withWorkflow(nextConfig);
