import { redirect } from "next/navigation";

// Resources are a tab on the track's page now; keep old links working.
export default async function TrackResourcesRedirect({ params, searchParams }: PageProps<"/training/[track]/resources">) {
  const { track } = await params;
  const { semester } = await searchParams;
  const q = new URLSearchParams({ tab: "resources" });
  if (typeof semester === "string") q.set("semester", semester);
  redirect(`/training/${encodeURIComponent(track)}?${q}`);
}
