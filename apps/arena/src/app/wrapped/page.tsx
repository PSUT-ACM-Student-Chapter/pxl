import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { latestLiveWrappedYear, listWrappedEditions } from "@/lib/wrapped";

export default async function WrappedIndexPage() {
  const [liveYear, viewer] = await Promise.all([latestLiveWrappedYear(), currentUser()]);
  if (liveYear) {
    // Default experience: Personal Rewind first for verified members, Global Rewind for guests!
    if (viewer?.cfHandle) {
      redirect(`/wrapped/${liveYear}/${encodeURIComponent(viewer.cfHandle)}`);
    }
    redirect(`/wrapped/${liveYear}`);
  }

  // Hidden until launched by admin; admins/devs can still jump to their latest draft.
  if (viewer?.isAdmin || viewer?.isDeveloper) {
    const all = await listWrappedEditions();
    if (all[0]) {
      if (viewer.cfHandle) redirect(`/wrapped/${all[0].year}/${encodeURIComponent(viewer.cfHandle)}`);
      redirect(`/wrapped/${all[0].year}`);
    }
    redirect("/admin?section=wrapped");
  }

  notFound();
}
