"use client";

import Link from "next/link";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { Pxl } from "@/components/Pxl";

type ArenaPromoCardProps = {
  /** Signed-in viewer info, or null for anonymous/public form submissions. */
  viewer?: { handle: string | null } | null;
  /** Optional form slug for post-submission action analytics. */
  formSlug?: string;
};

/**
 * Post-submission callout that promotes PXL Arena and guides newly signed-in
 * students to finish setting up their profile (/me) after filling a form.
 */
export function ArenaPromoCard({ viewer, formSlug }: ArenaPromoCardProps) {
  const needsSetup = Boolean(viewer && !viewer.handle);
  const trackCta = (cta: string, targetPath: string) => {
    captureArenaEvent("form_post_submit_clicked", {
      form_slug: formSlug ?? null,
      cta,
      target_path: targetPath,
      signed_in: Boolean(viewer),
      needs_setup: needsSetup,
    });
  };

  return (
    <div className="border-2 border-line bg-panel p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="shrink-0">
          <Pxl mood={needsSetup ? "wow" : "happy"} size={56} />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          {needsSetup ? (
            <>
              <div className="space-y-1">
                <p className="font-pixel text-[9px] text-title">NEXT STEP · FINISH YOUR ARENA SETUP</p>
                <p className="text-sm leading-relaxed text-ink">
                  Your PSUT Arena account is ready! Link your Codeforces handle to unlock club scoreboards, 1v1 duels,
                  Daily Gud, and training sheets.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Link href="/me" onClick={() => trackCta("continue_setup", "/me")} className="btn">
                  CONTINUE SETUP →
                </Link>
                <Link href="/" onClick={() => trackCta("explore_arena", "/")} className="btn btn-ghost">
                  EXPLORE ARENA
                </Link>
              </div>
            </>
          ) : viewer ? (
            <>
              <div className="space-y-1">
                <p className="font-pixel text-[9px] text-title">CONTINUE IN PXL ARENA</p>
                <p className="text-sm leading-relaxed text-ink">
                  Jump back into Today&apos;s practice, 1v1 duels, training sheets, and club scoreboards.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Link href="/" onClick={() => trackCta("go_to_arena", "/")} className="btn">
                  GO TO PXL ARENA →
                </Link>
                <Link href="/me" onClick={() => trackCta("my_profile", "/me")} className="btn btn-ghost">
                  MY PROFILE
                </Link>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <p className="font-pixel text-[9px] text-title">DISCOVER PXL ARENA</p>
                <p className="text-sm leading-relaxed text-ink">
                  PSUT ACM&apos;s home for competitive programming — track Codeforces solves, climb club scoreboards,
                  duel friends, and follow training tracks.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Link href="/login" onClick={() => trackCta("sign_in_arena", "/login")} className="btn">
                  SIGN IN TO PXL ARENA →
                </Link>
                <Link href="/" onClick={() => trackCta("explore_arena", "/")} className="btn btn-ghost">
                  EXPLORE ARENA
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
