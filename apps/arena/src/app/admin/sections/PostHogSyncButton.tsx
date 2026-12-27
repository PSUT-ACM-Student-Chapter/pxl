"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { buttonClasses } from "@/components/ui";
import {
  syncExperimentToPostHogAction,
  type PostHogSyncActionState,
} from "../experiment-actions";

type Props = {
  experimentKey?: string;
  appFilter?: string;
  label: string;
  pendingText?: string;
  variant?: "secondary" | "ghost";
};

/**
 * Compact 1-click button that creates or updates an experiment (and its feature flag)
 * directly in PostHog via server action and reports inline status.
 */
export function PostHogSyncButton({
  experimentKey,
  appFilter,
  label,
  pendingText = "Syncing…",
  variant = "secondary",
}: Props) {
  const [state, action] = useActionState<PostHogSyncActionState | undefined, FormData>(
    syncExperimentToPostHogAction,
    undefined,
  );

  return (
    <div className="inline-flex flex-col items-end">
      <form action={action}>
        {experimentKey ? (
          <input type="hidden" name="key" value={experimentKey} />
        ) : (
          <input type="hidden" name="mode" value="all" />
        )}
        {appFilter && <input type="hidden" name="app" value={appFilter} />}
        <SubmitButton
          pendingText={pendingText}
          className={buttonClasses({ variant, size: "sm" })}
        >
          {label}
        </SubmitButton>
      </form>
      <div aria-live="polite" aria-atomic="true" className="max-w-xs text-right text-xs">
        {state?.ok && (
          <span role="status" className="mt-1 block font-mono text-acm-dark dark:text-phosphor">
            ✓ {state.ok}
          </span>
        )}
        {state?.error && (
          <span className="mt-1 block font-mono text-rose-700 dark:text-rose-300">
            {state.error}
          </span>
        )}
      </div>
    </div>
  );
}
