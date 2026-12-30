import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db, users, wrappedSnapshots } from "@/db";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Window } from "@pxl/ui/window";
import { currentUser } from "@/lib/auth";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import { buildCanonicalHandleRedirect } from "@/lib/cf-handles-rules";
import { SITE } from "@/lib/discord";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { canViewEdition, getOrBuildPersonalWrapped, getWrappedEdition, markWrappedViewed } from "@/lib/wrapped";
import { PersonalWrappedClient } from "./PersonalWrappedClient";

export async function generateMetadata({ params }: { params: Promise<{ year: string; handle: string }> }): Promise<Metadata> {
  const { year: yearStr, handle } = await params;
  const year = Number(yearStr);
  let decoded: string;
  try {
    decoded = decodeURIComponent(handle);
  } catch {
    return { title: "PXL Rewind" };
  }
  if (!Number.isInteger(year) || decoded.toLowerCase() === "me") return { title: "PXL Rewind" };
  return {
    title: `${decoded} · PXL Rewind ${year}`,
    description: `${decoded}'s ${year} PXL Rewind trading card on PSUT ACM Arena.`,
    openGraph: {
      title: `${decoded} · PXL Rewind ${year}`,
      description: `See ${decoded}'s ${year} Codeforces, ICPC teams, Arena & Discord stats on PSUT ACM.`,
      images: [`/api/wrapped/${year}/card?handle=${encodeURIComponent(decoded)}&format=og`],
    },
  };
}

export default async function PersonalWrappedPage({ params }: { params: Promise<{ year: string; handle: string }> }) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return <FeatureUnavailable title="PXL Rewind" decision={gate} />;

  const { year: yearStr, handle: rawHandle } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2020 || year > 2040) notFound();

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  const canManage = policy.can("club.wrapped");
  if (!canViewEdition(edition, viewer, canManage)) notFound();

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawHandle).trim();
  } catch {
    notFound();
  }

  // Convenience shortcut: /wrapped/2026/me → redirects to viewer's own handle (or sign-in)
  if (decoded.toLowerCase() === "me") {
    if (!viewer) redirect(`/auth/google?next=${encodeURIComponent(`/wrapped/${year}/me`)}`);
    if (!viewer.cfHandle) redirect("/me");
    redirect(`/wrapped/${year}/${encodeURIComponent(viewer.cfHandle)}`);
  }

  const [member] = await db
    .select({ id: users.id, cfHandle: users.cfHandle, hidden: users.hidden })
    .from(users)
    .where(and(eq(users.cfHandleLower, decoded.toLowerCase()), eq(users.banned, false), isNull(users.testExpiresAt)))
    .limit(1);

  if (!member?.cfHandle) {
    const alias = await findMemberByHandleAlias(decoded);
    if (alias && !alias.banned && !alias.testExpiresAt) {
      const isAliasPrivileged = canManage || Boolean(viewer?.isAdmin || viewer?.isDeveloper);
      if (!alias.hidden || viewer?.id === alias.id || isAliasPrivileged) {
        redirect(buildCanonicalHandleRedirect(`/wrapped/${year}`, alias.cfHandle));
      }
    }
    redirect(`/wrapped/${year}/claim/${encodeURIComponent(decoded)}`);
  }

  const isOwner = viewer?.id === member.id;
  const isPrivileged = canManage || Boolean(viewer?.isAdmin || viewer?.isDeveloper);

  const privateView = (
    <Window title="PRIVATE_SAVE_FILE.LOCK">
      <div className="space-y-3">
        <p className="font-term text-xl text-ink/80">
          &gt; {member.cfHandle}&apos;s {year} PXL Rewind is set to private.
        </p>
        <Link href={`/wrapped/${year}`} className="btn bg-acm text-white">
          ← BACK TO PSUT CLUB WRAPPED {year}
        </Link>
      </div>
    </Window>
  );

  // Avoid triggering a 15-query snapshot build when a non-owner probes a hidden member's URL.
  if (member.hidden && !isOwner && !isPrivileged) {
    const [existing] = await db
      .select({ isPublic: wrappedSnapshots.isPublic })
      .from(wrappedSnapshots)
      .where(and(eq(wrappedSnapshots.year, year), eq(wrappedSnapshots.userId, member.id)))
      .limit(1);
    if (!existing?.isPublic) return privateView;
  }

  const built = await getOrBuildPersonalWrapped(year, member.id, { allowOnDemandCf: isOwner || isPrivileged });
  if (!built) notFound();

  if (!built.snapshot.isPublic && !isOwner && !isPrivileged) {
    return privateView;
  }

  // Record first view by the owner (unlocks the REWIND '26 event badge!)
  if (isOwner && !built.snapshot.viewedAt && gate.writable) {
    await markWrappedViewed(year, member.id);
  }

  const shareUrl = `${SITE}/wrapped/${year}/${encodeURIComponent(member.cfHandle)}`;

  return (
    <div className="space-y-4">
      <FeatureReadOnlyBanner title="PXL Rewind" decision={gate} />
      {edition!.status === "draft" && (
        <div className="border-2 border-line bg-amber px-4 py-2 text-xs font-bold text-ink">
          🔒 DRAFT PREVIEW — Only admins &amp; developers can see this until you launch {year} in /admin?section=wrapped.
        </div>
      )}
      <PersonalWrappedClient
        payload={built.payload}
        isOwner={isOwner}
        isPublic={built.snapshot.isPublic}
        goalPledge={built.snapshot.goalPledge}
        shareUrl={shareUrl}
      />
    </div>
  );
}
