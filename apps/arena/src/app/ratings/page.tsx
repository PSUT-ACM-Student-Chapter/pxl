import { redirect } from "next/navigation";

const MAX_INT4 = 2_147_483_647;

/**
 * Legacy /ratings route: unified into /contests?tab=results (or ?tab=analysis),
 * preserving ?round= and ?window= so Discord links and bookmarks keep working.
 */
export default async function RatingsRedirectPage({ searchParams }: PageProps<"/ratings">) {
  const { round, tab, window: win } = await searchParams;
  if (tab === "analysis") {
    const q = new URLSearchParams({ tab: "analysis" });
    if (typeof win === "string" && win) q.set("window", win);
    redirect(`/contests?${q.toString()}`);
  }
  const q = new URLSearchParams({ tab: "results" });
  const n = typeof round === "string" ? Number(round.trim()) : NaN;
  if (Number.isInteger(n) && n > 0 && n <= MAX_INT4) q.set("round", String(n));
  redirect(`/contests?${q.toString()}`);
}
