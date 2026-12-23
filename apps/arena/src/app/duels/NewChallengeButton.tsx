"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { ChallengeForm } from "./ChallengeForm";

export function NewChallengeButton({
  members,
  defaultOpponent,
  defaultRating,
  durations,
  fixedProblem,
  defaultOpen = false,
}: {
  members: { handle: string; name: string }[];
  defaultOpponent?: string;
  defaultRating: number;
  durations: readonly number[];
  fixedProblem?: { key: string; name: string; rating: number } | null;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [usePrefill, setUsePrefill] = useState(defaultOpen);

  function handleClose() {
    setOpen(false);
    if (usePrefill) {
      setUsePrefill(false);
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (url.searchParams.has("vs") || url.searchParams.has("problem")) {
          url.searchParams.delete("vs");
          url.searchParams.delete("problem");
          const next = `${url.pathname}${url.search}${url.hash}`;
          window.history.replaceState(window.history.state, "", next);
        }
      }
    }
  }

  return (
    <>
      <Button
        variant="primary"
        data-tour="duel-new"
        onClick={() => {
          setUsePrefill(false);
          setOpen(true);
        }}
      >
        ⚔ New challenge
      </Button>
      <Dialog
        open={open}
        onClose={handleClose}
        title="New Duel Challenge"
        icon="⚔"
        description="Same problem, same clock. Challenges expire after 15 minutes and pause during official Codeforces rounds."
        size="md"
      >
        <ChallengeForm
          key={usePrefill ? `${defaultOpponent ?? ""}:${fixedProblem?.key ?? ""}` : "blank"}
          members={members}
          defaultOpponent={usePrefill ? defaultOpponent : undefined}
          defaultRating={defaultRating}
          durations={durations}
          fixedProblem={usePrefill ? fixedProblem : null}
        />
        <p className="mt-4 text-xs text-ink/70">
          Problems are chosen at random from Codeforces at the selected rating that neither player has attempted before.
        </p>
      </Dialog>
    </>
  );
}
