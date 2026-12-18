"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type {
  AttendanceDecision,
  AttendanceDeclineScope,
  AttendanceStatus,
  AttendanceTokenMode,
} from "@/lib/form-attendance";
import { submitAttendanceConfirmationAction } from "../../actions";

type Props = {
  token: string;
  viewerEmail: string | null;
  formSlug: string;
  formTitle: string;
  teamName: string | null;
  isTeam: boolean;
  initialChoice: AttendanceDecision | null;
  initialStatus: AttendanceStatus | null;
  initialDeclineScope: AttendanceDeclineScope | null;
  initialUpdatedLabel: string | null;
  initialActorEmail: string | null;
  initialActorName: string | null;
  initialNote: string | null;
  replyToEmail: string | null;
  mode?: AttendanceTokenMode;
  loginUrl?: string;
  hideActorDetails?: boolean;
};

export function AttendanceConfirmClient({
  token,
  viewerEmail,
  formSlug,
  formTitle,
  teamName,
  isTeam,
  initialChoice,
  initialStatus,
  initialDeclineScope,
  initialUpdatedLabel,
  initialActorEmail,
  initialActorName,
  initialNote,
  replyToEmail,
  mode = "full",
  loginUrl,
  hideActorDetails = false,
}: Props) {
  const isStudentIdMode = mode === "student_id";
  const [status, setStatus] = useState<AttendanceStatus | null>(initialStatus);
  const [declineScope, setDeclineScope] = useState<AttendanceDeclineScope | null>(initialDeclineScope);
  const [updatedLabel, setUpdatedLabel] = useState<string | null>(initialUpdatedLabel);
  const [actorEmail, setActorEmail] = useState<string | null>(initialActorEmail);
  const [actorName, setActorName] = useState<string | null>(initialActorName);
  const [savedNote, setSavedNote] = useState<string>(initialNote ?? "");
  const [note, setNote] = useState<string>(initialNote ?? "");
  const [selectedChoice, setSelectedChoice] = useState<AttendanceDecision>(
    initialChoice ?? (!isStudentIdMode && initialStatus === "declined" ? "declined" : "confirmed"),
  );
  // On team registrations, always require an explicit tap on "Only I can't attend" vs "Whole team won't attend"
  const [selectedDeclineScope, setSelectedDeclineScope] = useState<AttendanceDeclineScope | null>(null);
  const [editing, setEditing] = useState<boolean>(
    () =>
      initialStatus === null ||
      initialStatus === "pending" ||
      (initialChoice !== null && initialChoice !== initialStatus),
  );
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const hasSavedState = status === "confirmed" || status === "declined" || declineScope === "member";
  const isViewerActor = Boolean(
    viewerEmail && actorEmail && actorEmail.toLowerCase() === viewerEmail.toLowerCase(),
  );
  const whoLabel = hideActorDetails
    ? null
    : actorName
      ? actorEmail && !actorName.includes(actorEmail)
        ? `${actorName} (${actorEmail})`
        : actorName
      : actorEmail;

  const soloDeclineBlocked = isStudentIdMode && !isTeam && selectedChoice === "declined";
  const needsDeclineScope = isTeam && selectedChoice === "declined" && selectedDeclineScope === null;
  const teamDeclineBlocked = isStudentIdMode && isTeam && selectedChoice === "declined" && selectedDeclineScope === "team";
  const submitBlocked = needsDeclineScope || soloDeclineBlocked || teamDeclineBlocked;

  function submitDecision() {
    if (submitBlocked) return;
    setFeedback(null);
    const scopeToSend: AttendanceDeclineScope | null =
      selectedChoice === "declined" && isTeam ? selectedDeclineScope : null;

    startTransition(async () => {
      try {
        const res = await submitAttendanceConfirmationAction({
          token,
          decision: selectedChoice,
          declineScope: scopeToSend,
          note: note.trim() || null,
        });
        if (!res.ok) {
          setFeedback({ kind: "error", text: res.error });
          return;
        }
        setStatus(res.status);
        setDeclineScope(res.declineScope);
        setUpdatedLabel(res.updatedLabel);
        setActorEmail(res.actorEmail);
        setActorName(res.actorName);
        setSavedNote(res.note ?? "");
        setNote(res.note ?? "");
        setEditing(false);

        if (res.declineScope === "member" && selectedChoice === "declined") {
          setFeedback({
            kind: "ok",
            text: "Got it — organizers have been notified that you personally can't attend, while your teammates can still attend or confirm.",
          });
        } else if (res.status === "confirmed") {
          setFeedback({
            kind: "ok",
            text: isTeam
              ? "Attendance confirmed for your team! See you there."
              : "Attendance confirmed! See you there.",
          });
        } else {
          setFeedback({
            kind: "ok",
            text: isTeam
              ? "Marked the whole team as unable to attend. Thanks for letting us know."
              : "Marked as unable to attend. Thanks for letting us know.",
          });
        }
      } catch {
        setFeedback({ kind: "error", text: "Network error while saving your response. Please try again." });
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Current Status Banner */}
      {hasSavedState && (
        <div
          className={`border-2 p-4 ${
            declineScope === "member"
              ? "border-amber bg-amber/20 text-ink"
              : status === "confirmed"
                ? "border-phosphor bg-phosphor/20 text-ink"
                : "border-signal bg-signal/10 text-ink"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {declineScope === "member" ? (
                <>
                  <span className="bg-amber px-2 py-0.5 font-pixel text-[8px] uppercase text-console">
                    ⚠ 1 MEMBER CAN&apos;T ATTEND
                  </span>
                  <span className="text-sm font-semibold text-title">
                    {status === "confirmed"
                      ? "Your team is confirmed, with 1 member unable to attend"
                      : isViewerActor
                        ? "You marked that only you can't attend — teammates can still confirm"
                        : "1 team member marked that they can't attend — teammates can still confirm"}
                  </span>
                </>
              ) : (
                <>
                  <span
                    className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${
                      status === "confirmed" ? "bg-phosphor text-console" : "bg-signal text-white"
                    }`}
                  >
                    {status === "confirmed"
                      ? "✓ CONFIRMED"
                      : isTeam
                        ? "✕ WHOLE TEAM DECLINED"
                        : "✕ CAN'T ATTEND"}
                  </span>
                  <span className="text-sm font-semibold text-title">
                    {status === "confirmed"
                      ? isTeam
                        ? "Your team is confirmed to attend"
                        : "You are confirmed to attend"
                      : isTeam
                        ? "Your whole team is marked as unable to attend"
                        : "You are marked as unable to attend"}
                  </span>
                </>
              )}
            </div>
            {!editing && (
              <button
                type="button"
                onClick={() => {
                  setSelectedChoice(status === "confirmed" ? "declined" : "confirmed");
                  setSelectedDeclineScope(null);
                  setNote(savedNote);
                  setEditing(true);
                  setFeedback(null);
                }}
                className="chip !min-h-7 text-xs"
              >
                ✎ CHANGE RESPONSE
              </button>
            )}
          </div>
          {(whoLabel || updatedLabel) && (
            <p className="mt-2 text-xs text-ink/80">
              {whoLabel ? `Updated by ${whoLabel}` : "Updated"}
              {updatedLabel ? ` · ${updatedLabel}` : ""}
            </p>
          )}
          {savedNote.trim() && !editing && (
            <p className="mt-1.5 border-t border-line/15 pt-1.5 text-xs text-ink/85">
              <strong>Note:</strong> {savedNote.trim()}
            </p>
          )}
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`border-2 px-3.5 py-2.5 text-xs font-medium ${
            feedback.kind === "ok"
              ? "border-phosphor bg-phosphor/15 text-ink"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Confirmation / Change Form */}
      {editing && (
        <div className="space-y-4 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div>
            <p className="font-pixel text-[9px] uppercase text-title">
              {hasSavedState ? "UPDATE YOUR ATTENDANCE" : "CONFIRM YOUR CHOICE"}
            </p>
            <p className="mt-1 text-xs text-ink/75">
              Choose whether you{isTeam ? " and your team" : ""} will attend <strong>{formTitle}</strong>.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setSelectedChoice("confirmed");
                setSelectedDeclineScope(null);
              }}
              aria-pressed={selectedChoice === "confirmed"}
              className={`cursor-pointer border-2 p-3.5 text-left transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                selectedChoice === "confirmed"
                  ? "border-line bg-phosphor/25 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  : "border-control/50 bg-panel hover:border-line"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-pixel text-[9px] text-title">
                  ✓ YES, {isTeam ? "WE'RE ATTENDING" : "I'M ATTENDING"}
                </span>
                {selectedChoice === "confirmed" && (
                  <span className="bg-phosphor px-1.5 py-0.5 font-pixel text-[7px] text-console">SELECTED</span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-ink/75">
                {isTeam ? "Reserve our team's spot for the event." : "Reserve my spot for the event."}
              </p>
            </button>

            <button
              type="button"
              disabled={pending}
              onClick={() => setSelectedChoice("declined")}
              aria-pressed={selectedChoice === "declined"}
              className={`cursor-pointer border-2 p-3.5 text-left transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                selectedChoice === "declined"
                  ? "border-signal bg-signal/10 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  : "border-control/50 bg-panel hover:border-signal/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-pixel text-[9px] text-signal">✕ CAN&apos;T ATTEND</span>
                {selectedChoice === "declined" && (
                  <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">SELECTED</span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-ink/75">
                {isTeam
                  ? "Choose below if only you or the whole team can't make it."
                  : "Let organizers know I can't make it."}
              </p>
            </button>
          </div>

          {/* Team Decline Scope Confirmation */}
          {isTeam && selectedChoice === "declined" && (
            <div className="space-y-2.5 border-2 border-signal/60 bg-panel p-3.5">
              <div>
                <p className="font-pixel text-[8px] uppercase text-signal">
                  WHO CAN&apos;T ATTEND?
                </p>
                <p className="mt-0.5 text-xs text-ink/80">
                  Please confirm whether only you won&apos;t make it, or if{" "}
                  <strong>{teamName ? `the whole team (${teamName})` : "the whole team"}</strong> won&apos;t attend.
                </p>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setSelectedDeclineScope("member")}
                  aria-pressed={selectedDeclineScope === "member"}
                  className={`cursor-pointer border-2 p-3 text-left transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                    selectedDeclineScope === "member"
                      ? "border-amber bg-amber/20 shadow-[2px_2px_0_0_var(--color-shadow)]"
                      : "border-control/50 bg-surface hover:border-amber"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-pixel text-[8px] text-title">👤 ONLY I CAN&apos;T ATTEND</span>
                    {selectedDeclineScope === "member" && (
                      <span className="bg-amber px-1.5 py-0.5 font-pixel text-[7px] text-console">SELECTED</span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-ink/75">
                    My teammates may still attend. Don&apos;t cancel the whole team.
                  </p>
                </button>

                {isStudentIdMode ? (
                  <div className="border-2 border-control/50 bg-surface/60 p-3 text-left">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-ink/70">🔒 WHOLE TEAM WON&apos;T ATTEND</span>
                    </div>
                    <p className="mt-1 text-xs text-ink/75">
                      {loginUrl
                        ? "To prevent accidental cancellations, cancelling a whole team requires signing in or using your personal email link."
                        : "To prevent accidental cancellations, please open the personal link from your attendance email or contact the organizers to cancel the whole team."}
                    </p>
                    {loginUrl && (
                      <Link href={loginUrl} className="mt-2 inline-block text-xs font-semibold text-acm-dark underline">
                        Sign in with Arena →
                      </Link>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => setSelectedDeclineScope("team")}
                    aria-pressed={selectedDeclineScope === "team"}
                    className={`cursor-pointer border-2 p-3 text-left transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      selectedDeclineScope === "team"
                        ? "border-signal bg-signal/15 shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-control/50 bg-surface hover:border-signal/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-signal">👥 WHOLE TEAM WON&apos;T ATTEND</span>
                      {selectedDeclineScope === "team" && (
                        <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">SELECTED</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-ink/75">
                      None of us can make it — cancel attendance for the entire team.
                    </p>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Solo Decline Guardrail in Student ID Mode */}
          {soloDeclineBlocked && (
            <div className="space-y-2 border-2 border-amber bg-amber/15 p-3.5 text-xs text-ink">
              <p className="font-semibold text-title">
                {loginUrl
                  ? "Sign in or use your personal email link to cancel"
                  : "Use your personal email link to cancel"}
              </p>
              <p className="text-ink/85">
                {loginUrl
                  ? "To prevent someone else from cancelling your spot using your Student ID, cancelling attendance requires signing in to Arena or opening the link from your attendance email."
                  : "To prevent someone else from cancelling your spot using your Student ID, please open the personal link from your attendance email or contact the organizers."}
              </p>
              {loginUrl && (
                <Link href={loginUrl} className="btn inline-block !px-3 !py-1.5 !text-[8px]">
                  SIGN IN TO CANCEL ▶
                </Link>
              )}
            </div>
          )}

          {!soloDeclineBlocked && (
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-title">Optional note for organizers</span>
              <textarea
                rows={2}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={pending}
                placeholder={
                  selectedChoice === "confirmed"
                    ? "e.g. Bringing our own laptop, arriving 10 mins early..."
                    : selectedDeclineScope === "member"
                      ? "e.g. I have an exam conflict, but my teammates are still planning to come..."
                      : "e.g. Exam conflict, schedule clash..."
                }
                className="field text-xs"
              />
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            {!soloDeclineBlocked && (
              <button
                type="button"
                disabled={pending || submitBlocked}
                onClick={submitDecision}
                className={`cursor-pointer border-2 border-line px-4 py-2 font-pixel text-[9px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-50 ${
                  selectedChoice === "confirmed"
                    ? "bg-phosphor text-console hover:brightness-95"
                    : selectedDeclineScope === "member"
                      ? "bg-amber text-console hover:brightness-95"
                      : "bg-signal text-white hover:brightness-95"
                }`}
              >
                {pending
                  ? "SAVING…"
                  : selectedChoice === "confirmed"
                    ? `✓ CONFIRM ${isTeam ? "TEAM " : ""}ATTENDANCE`
                    : needsDeclineScope
                      ? "SELECT WHO CAN'T ATTEND ABOVE"
                      : selectedDeclineScope === "member"
                        ? "⚠ CONFIRM: ONLY I CAN'T ATTEND"
                        : isTeam
                          ? "✕ CONFIRM: WHOLE TEAM WON'T ATTEND"
                          : "✕ CONFIRM I CAN'T ATTEND"}
              </button>
            )}
            {hasSavedState && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setEditing(false);
                  setNote(savedNote);
                }}
                className="chip text-xs"
              >
                CLOSE
              </button>
            )}
          </div>
        </div>
      )}

      {/* Footer links */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-3 text-xs text-ink/70">
        <span>
          {replyToEmail ? (
            <>
              Questions? Contact{" "}
              <a href={`mailto:${replyToEmail}`} className="font-semibold text-acm-dark underline">
                {replyToEmail}
              </a>
            </>
          ) : (
            "You can reopen this link anytime if your plans change."
          )}
        </span>
        <Link href={`/forms/${formSlug}`} className="font-semibold text-acm-dark underline hover:text-acm">
          View form details →
        </Link>
      </div>
    </div>
  );
}
