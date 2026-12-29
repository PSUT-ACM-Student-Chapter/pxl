import "server-only";
import { headers } from "next/headers";
import { resolveBaseUrl } from "@pxl/server/http";

/** This site's origin, e.g. "https://arena.psutacm.com" (NEXT_PUBLIC_APP_URL, else the request's host). */
export async function baseUrl() {
  const fromEnv = resolveBaseUrl({ envUrl: process.env.NEXT_PUBLIC_APP_URL, fallback: "" });
  if (fromEnv) return fromEnv;
  return resolveBaseUrl({
    headers: await headers(),
    fallback: "https://arena.psutacm.com",
  });
}
