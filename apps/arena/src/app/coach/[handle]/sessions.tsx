"use client";

import { useEffect, useState } from "react";
import { hms } from "@/components/format";
import { SubmitButton } from "@/components/SubmitButton";
import { buttonClasses } from "@/components/ui";
import type { pairSessions, runningSession } from "@/lib/coach-sessions";
import { startSessionAction, stillHereAction, stopSessionAction } from "../actions";

// Study sessions (coaching polish, phase 5): the trainee's study timer controls
// and the running session's clock.

export type Running = Awaited<ReturnType<typeof runningSession>>;
export type Session = Awaited<ReturnType<typeof pairSessions>>[number];

/** How long the session has run, ticking every second (`serverNow` keeps it off the device's clock). */
export function SessionClock({ startedAt, serverNow }: { startedAt: Date; serverNow: number }) {
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew]);
  return <span className="font-mono text-xs font-semibold tabular-nums text-title">⏱ {hms((now - startedAt.getTime()) / 1000)}</span>;
}

/**
 * On a problem or topic item: the running session's clock (with STOP for the
 * trainee, `self`), or Timer for the trainee; nothing for anyone else.
 */
export function SessionControl({ what, id, running, self, serverNow }: { what: "assignment" | "topic"; id: string; running: Running; self: boolean; serverNow: number }) {
  if (running && (what === "assignment" ? running.assignmentId : running.topicId) === id)
    return (
      <span className="flex flex-wrap items-center gap-2">
        <SessionClock startedAt={running.startedAt} serverNow={serverNow} />
        <StillThere running={running} self={self} />
        {self && <StopButton />}
      </span>
    );
  if (!self) return null;
  return (
    <form action={startSessionAction}>
      <input type="hidden" name="what" value={what} />
      <input type="hidden" name="id" value={id} />
      <SubmitButton className={buttonClasses({ variant: "ghost", size: "sm" })} pendingText="Starting…">
        ⏱ Timer
      </SubmitButton>
    </form>
  );
}

/** The "still there?" question while it waits (4 h in): I'M STILL HERE for the trainee, a note for anyone else. */
export function StillThere({ running, self }: { running: NonNullable<Running>; self: boolean }) {
  if (!running.checkSentAt) return null;
  if (!self) return <span className="text-xs text-ink/70">asked if they&apos;re still there</span>;
  return (
    <form action={stillHereAction} className="flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="session" value={running.id} />
      <span>Still there? Stops in 1h without an answer.</span>
      <SubmitButton className={buttonClasses({ variant: "secondary", size: "sm" })} pendingText="Saving…">
        I&apos;m still here
      </SubmitButton>
    </form>
  );
}

export function StopButton() {
  return (
    <form action={stopSessionAction}>
      <SubmitButton className={buttonClasses({ variant: "secondary", size: "sm" })} pendingText="Stopping…">
        ■ Stop
      </SubmitButton>
    </form>
  );
}
