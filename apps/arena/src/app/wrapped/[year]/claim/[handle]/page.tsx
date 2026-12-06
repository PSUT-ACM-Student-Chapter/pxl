import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { rankInk } from "@/lib/scoring";
import { canViewEdition, getClaimTeaser, getWrappedEdition } from "@/lib/wrapped";
import { WrappedPxl } from "../../../_components/WrappedPxl";

export default async function ClaimWrappedPage({ params }: { params: Promise<{ year: string; handle: string }> }) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return <FeatureUnavailable title="PXL Rewind" decision={gate} />;

  const { year: yearStr, handle: rawHandle } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2020 || year > 2040) notFound();

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  if (!canViewEdition(edition, viewer, policy.can("club.wrapped"))) notFound();

  const decoded = decodeURIComponent(rawHandle).trim();
  const found = await getClaimTeaser(year, decoded);

  if (found?.kind === "member" && !found.hidden) {
    redirect(`/wrapped/${year}/${encodeURIComponent(found.handle)}`);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href={`/wrapped/${year}`} className="font-pixel text-[9px] text-acm-dark hover:underline">
        ← PSUT CLUB WRAPPED {year}
      </Link>

      {found?.kind === "roster" ? (
        <Window title={`CLAIM_${found.handle.toUpperCase()}_${year}.SAV`}>
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="inline-block border-2 border-line bg-phosphor px-2.5 py-0.5 font-pixel text-[8px] text-ink">
                  ★ FOUND IN PSUT&apos;S {year} ROSTER!
                </div>
                <h1 className="mt-2 font-pixel text-lg sm:text-xl" style={{ color: rankInk(found.summary.rating) }}>
                  {found.handle}
                </h1>
                <p className="mt-1 text-sm text-ink/80">
                  Your {year} PXL Rewind save file is already waiting for you!
                </p>
              </div>
              <WrappedPxl costume="eoy" mood="wow" size={88} />
            </div>

            {/* Teaser Stats */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="border-2 border-line bg-surface p-3">
                <div className="font-pixel text-[7px] text-acm-dark">SOLVES IN {year}</div>
                <div className="mt-1 font-pixel text-lg text-title">{found.summary.uniqueSolves}</div>
              </div>
              <div className="border-2 border-line bg-surface p-3">
                <div className="font-pixel text-[7px] text-acm-dark">PEAK RATING</div>
                <div className="mt-1 font-pixel text-lg text-title">{found.summary.ratingPeak ?? found.summary.rating ?? "—"}</div>
              </div>
              <div className="border-2 border-line bg-surface p-3">
                <div className="font-pixel text-[7px] text-acm-dark">#1 TOPIC TAG</div>
                <div className="mt-1 font-pixel text-xs text-title">{found.summary.topTags[0]?.tag ?? "—"}</div>
              </div>
            </div>

            {/* Locked Preview Teaser */}
            <div className="border-2 border-dashed border-line bg-console p-4 text-paper">
              <div className="font-pixel text-[8px] text-amber">🔒 LOCKED INSIDE YOUR FULL REWIND</div>
              <ul className="mt-2 space-y-1 font-term text-lg text-glow">
                <li>&gt; Your Collectible 16-bit Archetype &amp; Downloadable Story Card</li>
                <li>&gt; Most Persistent Boss Fight &amp; Heartbreak of the Year</li>
                <li>&gt; Your ICPC Squads, Amman Coding Clock &amp; Discord Crossover</li>
                <li>&gt; Exclusive <strong>REWIND &apos;{String(year).slice(-2)}</strong> Profile Badge</li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {viewer ? (
                <Link href="/me" className="btn bg-phosphor text-ink">
                  ▶ VERIFY {found.handle} ON /ME TO UNLOCK
                </Link>
              ) : (
                <Link href={`/auth/google?next=${encodeURIComponent("/me")}`} className="btn bg-phosphor text-ink">
                  ▶ SIGN IN WITH @STD.PSUT.EDU.JO TO CLAIM
                </Link>
              )}
              <Link href={`/wrapped/${year}`} className="btn">
                BACK TO CLUB WRAPPED
              </Link>
            </div>
          </div>
        </Window>
      ) : (
        <Window title="HANDLE_NOT_FOUND.LOG">
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <WrappedPxl costume="silly" mood="silly" size={88} />
            <h1 className="font-pixel text-sm text-title">WE DIDN&apos;T SPOT &ldquo;{decoded}&rdquo; YET!</h1>
            <p className="max-w-md text-sm text-ink/80">
              Sign in with your <code>@std.psut.edu.jo</code> email and verify your Codeforces handle in 30 seconds — PXL Arena will instantly generate your full {year} Rewind &amp; Trading Card!
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href={viewer ? "/me" : "/auth/google?next=/me"} className="btn bg-phosphor text-ink">
                ▶ {viewer ? "VERIFY HANDLE ON /ME" : "SIGN IN & UNLOCK YOUR REWIND"}
              </Link>
              <Link href={`/wrapped/${year}`} className="btn">
                ← BACK TO CLUB WRAPPED
              </Link>
            </div>
          </div>
        </Window>
      )}
    </div>
  );
}
