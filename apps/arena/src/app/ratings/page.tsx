import { redirect } from "next/navigation";

const MAX_INT4 = 2_147_483_647;

/**
 * Legacy /ratings route: unified into /contests?tab=results (preserving ?round=).
 * Keeps Discord post-round links and bookmarks working with zero breakage.
 */
export default async function RatingsRedirectPage({ searchParams }: PageProps<"/ratings">) {
  const { round } = await searchParams;
  const q = new URLSearchParams({ tab: "results" });
  const n = typeof round === "string" ? Number(round.trim()) : NaN;
  if (Number.isInteger(n) && n > 0 && n <= MAX_INT4) q.set("round", String(n));
  redirect(`/contests?${q.toString()}`);
}
