"use client";

import type { ReactNode } from "react";
import {
  analyticsProblemKey,
  buildArenaIdeLaunchPath,
  type IdeProblemContext,
  type IdeProblemSource,
} from "@pxl/ide-protocol/problem";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { buttonClasses } from "@/components/ui";
import { ratingBand } from "@/lib/analytics-context";

type OpenInIdeLinkProps = {
  problem: IdeProblemContext;
  /** Route or section name where the click happened (e.g. "gitgud", "daily", "training"). */
  sourcePage: string;
  signedIn?: boolean;
  /** Compact subtle chip style for dense rows, legacy ghost button, or unified @pxl/ui secondary sm button. */
  variant?: "chip" | "ghost" | "secondary";
  label?: string;
  className?: string;
};

/**
 * Calm, non-primary "Open in IDE" handoff link for Arena problem surfaces.
 * Uses `/api/ide/launch` (preserving Arena SSO when signed in and passing through cleanly
 * for anonymous visitors on public pages) and emits `arena_to_ide_clicked`.
 */
export function OpenInIdeLink({
  problem,
  sourcePage,
  signedIn = true,
  variant = "chip",
  label = "IDE ▶",
  className,
}: OpenInIdeLinkProps) {
  const href = buildArenaIdeLaunchPath(problem);
  const problemKey = analyticsProblemKey(problem);

  const baseClass =
    variant === "secondary"
      ? buttonClasses({ variant: "secondary", size: "sm" })
      : variant === "ghost"
        ? "btn btn-ghost"
        : "inline-flex min-h-7 shrink-0 items-center gap-1 border border-line/60 bg-panel px-2 py-0.5 font-mono text-xs text-ink transition-colors hover:border-line hover:bg-subtle hover:text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

  const accessibleLabel = `Open ${problem.isPrivate ? "problem" : problem.key} in PXL IDE`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={accessibleLabel}
      aria-label={accessibleLabel}
      onClick={() => {
        captureArenaEvent("arena_to_ide_clicked", {
          source_page: sourcePage,
          problem_source: problem.source,
          ...(problemKey ? { problem_key: problemKey } : {}),
          signed_in: signedIn,
        });
      }}
      className={className ? `${baseClass} ${className}` : baseClass}
    >
      {label}
    </a>
  );
}

type TrackedProblemLinkProps = {
  href: string;
  source: IdeProblemSource;
  problemKey?: string | null;
  rating?: number | null;
  isPrivate?: boolean;
  className?: string;
  children: ReactNode;
};

/** Outbound problem statement link that emits `problem_external_clicked` without blocking navigation. */
export function TrackedProblemLink({
  href,
  source,
  problemKey,
  rating,
  isPrivate = false,
  className,
  children,
}: TrackedProblemLinkProps) {
  const safeKey = analyticsProblemKey({
    key: problemKey ?? "",
    source,
    url: href,
    isPrivate,
  });
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      onClick={() => {
        captureArenaEvent("problem_external_clicked", {
          source,
          ...(safeKey ? { problem_key: safeKey } : {}),
          rating_band: ratingBand(rating),
        });
      }}
      className={className}
    >
      {children}
    </a>
  );
}
