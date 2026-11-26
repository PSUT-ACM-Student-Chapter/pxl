import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Lets a phone on the same Wi-Fi load the dev server (e.g. to scan a lecture QR).
  // Put your machine's LAN IP here (`ipconfig getifaddr en0`).
  allowedDevOrigins: ["172.20.10.3"],
};

export default nextConfig;
