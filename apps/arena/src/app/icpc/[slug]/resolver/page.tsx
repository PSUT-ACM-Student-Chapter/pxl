import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { ResolverClient } from "./ResolverClient";

export const metadata: Metadata = { title: "Closing-Ceremony Resolver · PXL Arena" };

export default async function IcpcResolverPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const allowed = await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id);
  if (!allowed) notFound();

  const durationMin = Math.max(
    1,
    Math.round((contest.endsAt.getTime() - contest.startsAt.getTime()) / 60_000),
  );

  return (
    <ResolverClient
      slug={contest.slug}
      title={contest.title}
      initialDurationMin={durationMin}
      initialFreezeMinutes={contest.freezeMinutesBeforeEnd}
    />
  );
}
