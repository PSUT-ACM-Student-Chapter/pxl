import { redirect } from "next/navigation";

/**
 * Legacy /wrapup route: unified into /leaderboard?view=weekly (preserving ?week=
 * and ?month=). Keeps old bookmarks and Discord wrap-up links working cleanly.
 */
export default async function WrapupRedirectPage({ searchParams }: PageProps<"/wrapup">) {
  const { week, month } = await searchParams;
  const q = new URLSearchParams({ view: "weekly" });
  if (typeof week === "string" && week.trim()) q.set("week", week.trim());
  if (typeof month === "string" && month.trim()) q.set("month", month.trim());
  redirect(`/leaderboard?${q.toString()}`);
}
