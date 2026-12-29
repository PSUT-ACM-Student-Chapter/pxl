import path from "node:path";
import type { NextConfig } from "next";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: REPO_ROOT,
  transpilePackages: ["@pxl/ui", "@pxl/auth", "@pxl/policy", "@pxl/server"],
  turbopack: { root: REPO_ROOT },
  typescript: {
    // CI runs `npm run typecheck` before building Docker images, so Docker sets SKIP_TYPECHECK=1.
    ignoreBuildErrors: process.env.SKIP_TYPECHECK === "1",
  },
  // Lets a phone on the same Wi-Fi load the dev server (e.g. to scan a lecture QR).
  // Put your machine's LAN IP here (`ipconfig getifaddr en0`).
  allowedDevOrigins: ["172.20.10.3"],
};

export default nextConfig;
