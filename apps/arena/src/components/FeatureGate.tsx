import Link from "next/link";
import { Window } from "@/components/Window";
import { fullDateFmt } from "@/components/format";
import type { FeatureDecision } from "@/lib/policy-engine";

/**
 * Retro PXL status screen shown when a feature is disabled, scheduled, or
 * restricted for the current viewer — replacing silent redirects.
 */
export function FeatureUnavailable({
  title,
  decision,
}: {
  title: string;
  decision: FeatureDecision;
}) {
  const needsLogin = decision.reason === "audience:requires_auth";
  const needsHandle = decision.reason === "audience:requires_handle";
  const scheduled = decision.reason === "schedule:before_start" && decision.startsAt;
  const ended = decision.reason === "schedule:after_end";

  let headline = `${title.toUpperCase()} IS CURRENTLY UNAVAILABLE`;
  let detail = decision.message || "This experience is currently turned off or restricted by the chapter committee.";

  if (needsLogin) {
    headline = `SIGN IN TO OPEN ${title.toUpperCase()}`;
    detail = decision.message || "You need a signed-in Arena account to access this feature.";
  } else if (needsHandle) {
    headline = `LINK YOUR HANDLE TO OPEN ${title.toUpperCase()}`;
    detail = decision.message || "Verify your Codeforces handle in Settings first to unlock this experience.";
  } else if (scheduled) {
    headline = `${title.toUpperCase()} OPENS SOON`;
    detail = decision.message || `Scheduled to open on ${fullDateFmt.format(new Date(decision.startsAt!))}.`;
  } else if (ended) {
    headline = `${title.toUpperCase()} HAS CLOSED`;
    detail = decision.message || "This scheduled window has ended.";
  }

  return (
    <div className="mx-auto max-w-2xl py-8">
      <Window title={`${title.toUpperCase().replace(/\s+/g, "_")}.LOCKED`}>
        <div className="space-y-4">
          <p className="font-pixel text-xs leading-relaxed text-title">{headline}</p>
          <p className="font-term text-xl text-ink/85">&gt; {detail}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            {needsLogin && (
              <Link href="/login" className="btn">
                SIGN IN ▶
              </Link>
            )}
            {needsHandle && (
              <Link href="/me" className="btn">
                LINK CODEFORCES HANDLE ▶
              </Link>
            )}
            <Link href="/" className="chip">
              ◀ BACK TO ARENA HOME
            </Link>
          </div>
        </div>
      </Window>
    </div>
  );
}

/** Banner rendered at the top of a feature page when it is in read-only mode. */
export function FeatureReadOnlyBanner({
  title,
  decision,
}: {
  title: string;
  decision: FeatureDecision;
}) {
  if (decision.access !== "read_only") return null;
  return (
    <div
      role="status"
      className="border-[3px] border-line bg-amber px-4 py-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]"
    >
      <p className="font-pixel text-[9px] leading-relaxed">READ-ONLY MODE · {title.toUpperCase()}</p>
      <p className="font-term text-lg">
        &gt; {decision.message || "Viewing is open, while new changes and submissions are temporarily paused."}
      </p>
    </div>
  );
}
