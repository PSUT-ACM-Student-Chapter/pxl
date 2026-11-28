import { redirect } from "next/navigation";
import { HANDLE_RE } from "@/lib/cf";

/**
 * Legacy /stalk route: unified into /u/<handle>?tab=solves (works for both
 * PSUT Arena members and external Codeforces handles). Keeps old bookmarks
 * and Discord /stalk links working with zero breakage.
 */
export default async function StalkRedirectPage({ searchParams }: PageProps<"/stalk">) {
  const sp = await searchParams;
  const handle = typeof sp.handle === "string" ? sp.handle.trim() : "";
  if (!handle || !HANDLE_RE.test(handle)) redirect("/u");

  const next = new URLSearchParams({ tab: "solves" });
  for (const key of ["sort", "from", "to", "tag", "unsolved", "struggles", "days", "per", "page"] as const) {
    const val = sp[key];
    if (typeof val === "string" && val) next.set(key, val);
  }
  redirect(`/u/${encodeURIComponent(handle)}?${next.toString()}`);
}
