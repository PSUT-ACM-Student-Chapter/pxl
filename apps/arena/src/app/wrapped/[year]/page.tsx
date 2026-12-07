import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { canViewEdition, getFreshClubWrapped, getWrappedEdition } from "@/lib/wrapped";
import { WrappedPxl } from "../_components/WrappedPxl";
import { lookupWrappedHandleAction } from "./actions";
import { ClubWrappedClient } from "./ClubWrappedClient";

export async function generateMetadata({ params }: { params: Promise<{ year: string }> }): Promise<Metadata> {
  const { year: yearStr } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year)) return { title: "PXL Rewind" };
  return {
    title: `PSUT ACM · PXL Rewind ${year}`,
    description: `PSUT's ${year} year in Codeforces, ICPC teams, Arena duels, PXL Champions, and Discord community.`,
    openGraph: {
      title: `PSUT ACM · PXL Rewind ${year}`,
      description: `See PSUT's collective ${year} coding stats, PXL Champions, Batch Wars, and unlock your own 16-bit Trading Card.`,
      images: [`/api/wrapped/${year}/club-card`],
    },
  };
}

export default async function ClubWrappedPage({ params }: { params: Promise<{ year: string }> }) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return <FeatureUnavailable title="PXL Rewind" decision={gate} />;

  const { year: yearStr } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2020 || year > 2040) notFound();

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  if (!canViewEdition(edition, viewer, policy.can("club.wrapped"))) notFound();

  const isDraft = edition!.status === "draft";
  const club = await getFreshClubWrapped(edition!);

  return (
    <div className="space-y-8">
      <FeatureReadOnlyBanner title="PXL Rewind" decision={gate} />
      {isDraft && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-amber px-4 py-2.5 text-xs font-bold text-ink">
          <span>🔒 DRAFT PREVIEW — PXL Rewind {year} is hidden from regular members until you switch it to LIVE.</span>
          <Link href={`/admin?section=wrapped&year=${year}`} className="underline">
            Open Admin Control Panel →
          </Link>
        </div>
      )}

      {/* Main Club Wrapped Slideshow → Full Global Dashboard */}
      {club ? (
        <ClubWrappedClient club={club} viewerHandle={viewer?.cfHandle ?? null} signedIn={Boolean(viewer)} />
      ) : (
        <Window title="WAITING_FOR_SNAPSHOT.LOG">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="font-term text-xl text-ink/80">
              &gt; Club Wrapped {year} hasn&apos;t been built yet.{" "}
              {viewer?.isAdmin ? (
                <Link href={`/admin?section=wrapped&year=${year}`} className="underline text-acm-dark">
                  Build it in /admin?section=wrapped →
                </Link>
              ) : (
                "Check back soon!"
              )}
            </p>
            <WrappedPxl costume="winter" mood="think" size={72} />
          </div>
        </Window>
      )}

      {/* Growth Funnel: Look Up / Claim Your Card */}
      <div id="claim-card">
        <Window title={`FIND_OR_CLAIM_${year}_CARD.EXE`}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="font-pixel text-[10px] text-title">ARE YOU IN PSUT&apos;S {year} ROSTER?</h2>
              <p className="text-sm text-ink/80">
                Enter any PSUT Codeforces handle to view their public Rewind — or preview &amp; claim your Trading Card if you haven&apos;t joined PXL Arena yet!
              </p>
            </div>
            <form action={lookupWrappedHandleAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="year" value={year} />
              <input
                name="handle"
                required
                placeholder="Codeforces handle…"
                className="field min-w-48 flex-1"
                aria-label="Codeforces handle"
              />
              <button type="submit" className="btn bg-acm text-white">
                FIND CARD →
              </button>
            </form>
          </div>
        </Window>
      </div>
    </div>
  );
}
