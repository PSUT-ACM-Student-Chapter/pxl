"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import {
  lookupAttendanceByStudentIdAction,
  type LookupAttendanceByStudentIdResult,
} from "../../actions";
import { AttendanceConfirmClient } from "./AttendanceConfirmClient";

type MatchedState = Extract<LookupAttendanceByStudentIdResult, { ok: true }>;

type Props = {
  formSlug: string;
  formTitle: string;
  hasTeamStructure: boolean;
  isSignedIn: boolean;
  signedInEmail: string | null;
  loginUrl: string;
  googleAuthUrl: string | null;
  replyToEmail: string | null;
};

export function AttendanceLookupClient({
  formSlug,
  formTitle,
  hasTeamStructure,
  isSignedIn,
  signedInEmail,
  loginUrl,
  googleAuthUrl,
  replyToEmail,
}: Props) {
  const [studentId, setStudentId] = useState("");
  const [matched, setMatched] = useState<MatchedState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const errorId = "attendance-student-id-error";
  const noun = hasTeamStructure ? "team" : "registration";

  function handleLookup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = studentId.trim();
    if (!trimmed) {
      setError("Enter your 7–10 digit Student ID.");
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const res = await lookupAttendanceByStudentIdAction({
          formSlug,
          studentId: trimmed,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setMatched(res);
      } catch {
        setError("Network error while looking up your registration. Please try again.");
      }
    });
  }

  if (matched) {
    return (
      <div className="space-y-4">
        {/* Matched Registration Summary (PII-safe) */}
        <div className="border-2 border-line bg-panel p-3.5 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-pixel text-[8px] uppercase text-ink/65">
                  {matched.isTeam ? "TEAM REGISTRATION" : "REGISTRATION FOUND"}
                </p>
                {matched.isTeam && (
                  <span className="border border-line bg-amber/30 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                    TEAM OF {matched.partySize}
                  </span>
                )}
              </div>
              <p className="mt-1 break-words font-semibold text-title">{matched.registrationLabel}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink/75">
              <span className="border border-control/50 bg-surface px-2 py-0.5 font-mono text-ink">
                ID: {matched.studentId}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMatched(null);
                  setError(null);
                }}
                className="chip !min-h-7 text-xs"
              >
                ← DIFFERENT ID
              </button>
            </div>
          </div>
          {matched.isTeam && (
            <p className="mt-2.5 border-t border-line/20 pt-2 text-xs text-ink/80">
              <strong>One person is enough:</strong> confirming here confirms attendance for your whole team. To cancel
              the whole team, {isSignedIn ? "use your personal email link" : "sign in with your Arena account or use your personal email link"}.
            </p>
          )}
        </div>

        <AttendanceConfirmClient
          key={matched.token}
          token={matched.token}
          viewerEmail={null}
          formSlug={formSlug}
          formTitle={formTitle}
          teamName={matched.teamName}
          isTeam={matched.isTeam}
          initialChoice={null}
          initialStatus={matched.status}
          initialDeclineScope={matched.declineScope}
          initialUpdatedLabel={matched.updatedLabel}
          initialActorEmail={null}
          initialActorName={null}
          initialNote={null}
          replyToEmail={replyToEmail}
          mode="student_id"
          loginUrl={isSignedIn ? undefined : loginUrl}
          hideActorDetails
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {isSignedIn ? (
        <div className="border-2 border-amber bg-amber/15 px-4 py-3 text-xs text-ink">
          <p className="font-semibold text-title">
            Signed in as <span className="break-all font-mono">{signedInEmail}</span>
          </p>
          <p className="mt-1 text-ink/85">
            We didn&apos;t find a registration directly linked to this Arena account. Enter your Student ID below to
            find your {noun} and confirm attendance.
          </p>
        </div>
      ) : (
        <div className="border-2 border-line bg-panel p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-pixel text-[8px] uppercase text-title">⚡ FASTEST: SIGN IN WITH ARENA</p>
              <p className="text-xs text-ink/80">
                Auto-detects your {noun} with full confirm &amp; cancel access — no Student ID typing needed.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {googleAuthUrl ? (
                <a href={googleAuthUrl} className="btn !px-3.5 !py-2 !text-[9px]">
                  SIGN IN WITH GOOGLE ▶
                </a>
              ) : (
                <Link href={loginUrl} className="btn !px-3.5 !py-2 !text-[9px]">
                  SIGN IN ▶
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Student ID Self-Service Lookup */}
      <form
        onSubmit={handleLookup}
        className="space-y-3.5 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
      >
        <div>
          <p className="font-pixel text-[9px] uppercase text-title">
            🪪 {hasTeamStructure ? "FIND YOUR TEAM BY STUDENT ID" : "FIND YOUR REGISTRATION BY STUDENT ID"}
          </p>
          <p className="mt-1 text-xs text-ink/75">
            Enter your university Student ID to check your {noun}&apos;s status and confirm attendance.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          <label htmlFor="attendance-student-id-input" className="min-w-48 flex-1 space-y-1">
            <span className="text-xs font-semibold text-title">Student ID</span>
            <input
              id="attendance-student-id-input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={16}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              value={studentId}
              onChange={(e) => {
                setStudentId(e.target.value);
                if (error) setError(null);
              }}
              disabled={pending}
              placeholder="e.g. 20241012"
              className="field font-mono text-sm"
            />
          </label>
          <button type="submit" disabled={pending} className="btn !px-4 !py-2.5 !text-[9px] disabled:opacity-50">
            {pending ? "CHECKING…" : hasTeamStructure ? "CHECK MY TEAM ▶" : "CHECK REGISTRATION ▶"}
          </button>
        </div>

        {error && (
          <div
            id={errorId}
            role="alert"
            className="border-2 border-signal bg-signal/10 px-3.5 py-2.5 text-xs font-medium text-signal"
          >
            {error}
          </div>
        )}
      </form>

      {/* Footer links */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-3 text-xs text-ink/70">
        <span>
          {replyToEmail ? (
            <>
              Need help? Contact{" "}
              <a href={`mailto:${replyToEmail}`} className="font-semibold text-acm-dark underline">
                {replyToEmail}
              </a>
            </>
          ) : (
            "Have a personal link from your email? You can open that anytime too."
          )}
        </span>
        <Link href={`/forms/${formSlug}`} className="font-semibold text-acm-dark underline hover:text-acm">
          View form details →
        </Link>
      </div>
    </div>
  );
}
