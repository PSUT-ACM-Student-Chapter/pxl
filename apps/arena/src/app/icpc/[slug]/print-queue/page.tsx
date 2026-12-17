import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { vapidPublicKey } from "@/lib/web-push";
import { PrintQueueClient } from "./PrintQueueClient";

export const metadata: Metadata = { title: "Code Printing Queue · PXL Arena" };

export default async function IcpcPrintQueuePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const allowed = await hasAnyIcpcPermission(
    user,
    ["icpc.balloons.run", "icpc.balloons.manage", "icpc.judge", "icpc.manage"],
    contest.id,
  );
  if (!allowed) notFound();

  const [canAdminStudio, canOverride] = await Promise.all([
    hasAnyIcpcPermission(user, ["icpc.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge", "icpc.balloons.manage"], contest.id),
  ]);

  return (
    <PrintQueueClient
      contest={{ slug: contest.slug, title: contest.title }}
      currentUserId={user.id}
      canAdminStudio={canAdminStudio}
      canOverride={canOverride}
      pushPublicKey={vapidPublicKey()}
    />
  );
}
