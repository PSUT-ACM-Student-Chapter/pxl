"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { AttendanceDecision, AttendanceStatus } from "@/lib/form-attendance";
import { submitAttendanceConfirmationAction } from "../../actions";

type Props = {
  token: string;
  formSlug: string;
  isTeam: boolean;
  initialChoice: AttendanceDecision | null;
  initialStatus: AttendanceStatus | null;
  initialUpdatedLabel: string | null;
  initialActorEmail: string | null;
  initialActorName: string | null;
  initialNote: string | null;
  replyToEmail: string | null;
};

export function AttendanceConfirmClient({
  token,
  formSlug,
  isTeam,
  initialChoice,
  initialStatus,
  initialUpdatedLabel,
  initialActorEmail,
  initialActorName,
  initialNote,
  replyToEmail,
}: Props) {
  const [status, setStatus] = useState<AttendanceStatus | null>(initialStatus);
  const [updatedLabel, setUpdatedLabel] = useState<string | null>(initialUpdatedLabel);
  const [actorEmail, setActorEmail] = useState<string | null>(initialActorEmail);
  const [actorName, setActorName] = useState<string | null>(initialActorName);
  const [savedNote, setSavedNote] = useState<string>(initialNote ?? "");
  const [note, setNote] = useState<string>(initialNote ?? "");
  const [selectedChoice, setSelectedChoice] = useState<AttendanceDecision>(
    initialChoice ?? (initialStatus === "declined" ? "declined" : "confirmed"),
  );
  // Show the editor immediately if they haven't decided yet OR if they clicked the opposite button in the email
  const [editing, setEditing] = useState<boolean>(
    () =>
      initialStatus === null ||
      initialStatus === "pending" ||
      (initialChoice !== null && initialChoice !== initialStatus),
  );
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const isDecided = status === "confirmed" || status === "declined";
  const whoLabel = actorName
    ? actorEmail && !actorName.includes(actorEmail)
      ? `${actorName} (${actorEmail})`
      : actorName
    : actorEmail;

  function submitDecision(decision: AttendanceDecision) {
    setFeedback(null);
    startTransition(async () => {
      const res = await submitAttendanceConfirmationAction({
        token,
        decision,
        note: note.trim() || null,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.error });
        return;
      }
      setStatus(res.status);
      setUpdatedLabel(res.updatedLabel);
      setActorEmail(res.actorEmail);
      setActorName(res.actorName);
      setSavedNote(res.note ?? "");
      setNote(res.note ?? "");
      setSelectedChoice(res.status);
      setEditing(false);
      setFeedback({
        kind: "ok",
        text:
          res.status === "confirmed"
            ? isTeam
              ? "Attendance confirmed for your team! See you there."
              : "Attendance confirmed! See you there."
            : isTeam
              ? "Marked as unable to attend for your team. Thanks for letting us know."
              : "Marked as unable to attend. Thanks for letting us know.",
      });
    });
  }

  return (
    <div className="space-y-4">
      {/* Current Status Banner (when already confirmed or declined) */}
      {isDecided && (
        <div
          className={`border-2 p-4 ${
            status === "confirmed"
              ? "border-phosphor bg-phosphor/20 text-ink"
              : "border-signal bg-signal/10 text-ink"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${
                  status === "confirmed" ? "bg-phosphor text-console" : "bg-signal text-white"
                }`}
              >
                {status === "confirmed" ? "✓ CONFIRMED" : "✕ CAN'T ATTEND"}
              </span>
              <span className="text-sm font-semibold text-title">
                {status === "confirmed"
                  ? isTeam
                    ? "Your team is confirmed to attend"
                    : "You are confirmed to attend"
                  : isTeam
                    ? "Your team is marked as unable to attend"
                    : "You are marked as unable to attend"}
              </span>
            </div>
            {!editing && (
              <button
                type="button"
                onClick={() => {
                  setSelectedChoice(status === "confirmed" ? "declined" : "confirmed");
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
              {isDecided ? "UPDATE YOUR ATTENDANCE" : "CONFIRM YOUR CHOICE"}
            </p>
            <p className="mt-1 text-xs text-ink/75">
              Select your attendance status below and click the button to save.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => setSelectedChoice("confirmed")}
              aria-pressed={selectedChoice === "confirmed"}
              className={`cursor-pointer border-2 p-3.5 text-left transition-all ${
                selectedChoice === "confirmed"
                  ? "border-line bg-phosphor/25 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  : "border-line/35 bg-panel hover:border-line"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-pixel text-[9px] text-title">✓ YES, {isTeam ? "WE'RE ATTENDING" : "I'M ATTENDING"}</span>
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
              className={`cursor-pointer border-2 p-3.5 text-left transition-all ${
                selectedChoice === "declined"
                  ? "border-signal bg-signal/10 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  : "border-line/35 bg-panel hover:border-signal/60"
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
                  ? "Let organizers know our team can't make it."
                  : "Let organizers know I can't make it."}
              </p>
            </button>
          </div>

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
                  : "e.g. Exam conflict, teammate unavailable..."
              }
              className="field text-xs"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => submitDecision(selectedChoice)}
              className={`cursor-pointer border-2 border-line px-4 py-2 font-pixel text-[9px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all disabled:opacity-50 ${
                selectedChoice === "confirmed"
                  ? "bg-phosphor text-console hover:brightness-95"
                  : "bg-signal text-white hover:brightness-95"
              }`}
            >
              {pending
                ? "SAVING…"
                : selectedChoice === "confirmed"
                  ? `✓ CONFIRM ${isTeam ? "TEAM " : ""}ATTENDANCE`
                  : "✕ CONFIRM CAN'T ATTEND"}
            </button>
            {isDecided && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setEditing(false);
                  setNote(savedNote);
                }}
                className="chip text-xs"
              >
                CANCEL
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
