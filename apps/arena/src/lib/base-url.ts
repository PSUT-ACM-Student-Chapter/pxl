import "server-only";
import { headers } from "next/headers";

/** This site's origin, e.g. "https://arena.psutacm.com" (NEXT_PUBLIC_APP_URL, else the request's host). */
export async function baseUrl() {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}
