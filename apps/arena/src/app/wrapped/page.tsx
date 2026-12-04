import { notFound, redirect } from "next/navigation";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { currentUser } from "@/lib/auth";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { latestLiveWrappedYear, listWrappedEditions } from "@/lib/wrapped";

export default async function WrappedIndexPage() {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return <FeatureUnavailable title="PXL Rewind" decision={gate} />;

  const [liveYear, viewer, policy] = await Promise.all([latestLiveWrappedYear(), currentUser(), currentPolicy()]);
  if (liveYear) {
    // Default experience: Personal Rewind first for verified members, Global Rewind for guests!
    if (viewer?.cfHandle) {
      redirect(`/wrapped/${liveYear}/${encodeURIComponent(viewer.cfHandle)}`);
    }
    redirect(`/wrapped/${liveYear}`);
  }

  // Hidden until launched; wrapped managers / admins / devs can still jump to their latest draft.
  if (policy.can("club.wrapped") || viewer?.isAdmin || viewer?.isDeveloper) {
    const all = await listWrappedEditions();
    if (all[0]) {
      if (viewer?.cfHandle) redirect(`/wrapped/${all[0].year}/${encodeURIComponent(viewer.cfHandle)}`);
      redirect(`/wrapped/${all[0].year}`);
    }
    redirect("/admin?section=wrapped");
  }

  notFound();
}
