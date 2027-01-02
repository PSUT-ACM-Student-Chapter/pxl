"use client";

import { FocusModeShell } from "@/components/ui";

/**
 * Wraps coaching problem lists with Study Focus Mode (`FocusModeShell`) and
 * unified Blind Solve rating hiding (`data-hide-ratings="1"`).
 */
export function HideRatingsScope({
  focusTitle,
  focusSubtitle,
  allowBlindSolve = true,
  showTimer = true,
  statusSlot,
  children,
}: {
  focusTitle: string;
  focusSubtitle?: string;
  allowBlindSolve?: boolean;
  showTimer?: boolean;
  statusSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <FocusModeShell
      title={focusTitle}
      subtitle={focusSubtitle}
      mode="study"
      triggerLabel="Study Focus"
      allowBlindSolve={allowBlindSolve}
      showTimer={showTimer}
      statusSlot={statusSlot}
    >
      {({ blindSolve }) => (
        <div className="group/ratings space-y-4" data-hide-ratings={blindSolve ? "1" : undefined}>
          {children}
        </div>
      )}
    </FocusModeShell>
  );
}
