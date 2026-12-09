"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const STORAGE_KEY = "pxl-coach-nudge-until";
const COOLDOWN_MS = 14 * 86400_000;

export type CoachNudgeKind = "volunteer" | "get-coach";

/**
 * Contextual Coaching nudge on the Home "Today" dashboard:
 * - Pending offers or semester renewals always show (non-dismissible).
 * - Active members without a coach get a dismissible 14-day-cooldown nudge
 *   (to volunteer if high-rated, or to join the pool when coaches have slots).
 */
export function CoachNudge({
  pending,
  nudge,
  streak,
  weekSolved,
}: {
  pending: number;
  nudge: { kind: CoachNudgeKind; openCoaches: number } | null;
  streak: number;
  weekSolved: number;
}) {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (pending > 0 || !nudge) return;
    const id = window.setTimeout(() => {
      try {
        const until = Number(window.localStorage.getItem(STORAGE_KEY) ?? 0);
        if (Number.isFinite(until) && until > Date.now()) setDismissed(true);
      } catch {
        // Ignore storage errors in private browsing.
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [pending, nudge]);

  if (pending > 0) {
    return (
      <aside aria-label="Coaching update" className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-amber/40 px-4 py-3">
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-semibold">🧑‍🏫 Coaching:</span> You have {pending} {pending === 1 ? "update" : "updates"} waiting (an offer or semester check-in).
        </p>
        <Link href="/coach" className="btn">
          OPEN COACHING ▶
        </Link>
      </aside>
    );
  }

  if (!nudge || dismissed) return null;

  const activity = streak >= 3 ? `${streak}-day streak` : `${weekSolved} solves this week`;
  const isVolunteer = nudge.kind === "volunteer";
  const href = isVolunteer ? "/coach?tab=coach" : "/coach";
  const cta = isVolunteer ? "VOLUNTEER TO COACH ▶" : "GET A COACH ▶";
  const body = isVolunteer
    ? `You're on a roll (${activity}) — want to mentor a PSUT student 1-on-1?`
    : `You've been grinding (${activity}) — ${nudge.openCoaches} ${nudge.openCoaches === 1 ? "coach has" : "coaches have"} open slots to guide your practice.`;

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(Date.now() + COOLDOWN_MS));
    } catch {
      // Ignore storage errors.
    }
  }

  return (
    <aside aria-label="Coaching suggestion" className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-sky/25 px-4 py-3">
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-semibold">🧑‍🏫 1-on-1 Coaching:</span> {body}
      </p>
      <div className="flex items-center gap-2">
        <Link href={href} className="btn">
          {cta}
        </Link>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss coaching suggestion for 2 weeks"
          title="Hide for 2 weeks"
          className="cursor-pointer border-2 border-line bg-surface px-2 py-1 text-xs font-semibold hover:bg-beige"
        >
          ✕
        </button>
      </div>
    </aside>
  );
}
