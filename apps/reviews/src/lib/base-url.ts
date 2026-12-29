import "server-only";
import { headers } from "next/headers";
import { resolveBaseUrl } from "@pxl/server/http";

export async function baseUrl() {
  const fromEnv = resolveBaseUrl({ envUrl: process.env.NEXT_PUBLIC_APP_URL, fallback: "" });
  if (fromEnv) return fromEnv;
  return resolveBaseUrl({
    headers: await headers(),
    fallback: "https://reviews.psutacm.com",
  });
}
