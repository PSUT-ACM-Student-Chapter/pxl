import Link from "next/link";
import { notFound } from "next/navigation";
import { dateTimeFmt } from "@/components/format";
import { Window } from "@/components/Window";
import { serverNow } from "@/lib/clock";
import { isAttendanceDecision, verifyAttendanceToken } from "@/lib/form-attendance";
import { FORM_CATEGORIES } from "@/lib/form-schema";
import { detectFormTeamFieldMap } from "@/lib/form-teams-projection";
import { findLockedTeamForResponse, getFormBySlug, getFormResponseForAttendance } from "@/lib/forms";
import { getNotifyConfig } from "@/lib/notify";
import { EventMetaStrip } from "../../_components/EventMetaStrip";
import { AttendanceConfirmClient } from "./AttendanceConfirmClient";

export const metadata = {
  title: "Confirm Attendance · PXL Arena",
};

export default async function FormAttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string; choice?: string }>;
}) {
  const { slug } = await params;
  const { token, choice } = await searchParams;

  const found = await getFormBySlug(slug);
  if (!found) notFound();

  const { form } = found;
  const cat = FORM_CATEGORIES[form.category];
  const [nowMs, notifyCfg] = await Promise.all([serverNow(), getNotifyConfig()]);
  const now = new Date(nowMs);

  const verified = token ? verifyAttendanceToken(token, nowMs) : null;
  if (!verified || verified.formId !== form.id) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <Window title="✉ ATTENDANCE CONFIRMATION">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              <h1 className="font-display text-lg font-bold text-title">{form.title}</h1>
            </div>
            <div className="border-2 border-signal bg-signal/10 p-4 text-sm text-ink">
              <p className="font-semibold text-signal">Invalid or expired attendance link</p>
              <p className="mt-1 text-xs text-ink/80">
                Please open the button directly from your attendance confirmation email, or contact the organizers
                {notifyCfg.replyToEmail ? ` at ${notifyCfg.replyToEmail}` : ""} if you need a fresh link.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/forms/${form.slug}`} className="btn">
                VIEW FORM DETAILS ▶
              </Link>
              <Link href="/forms" className="chip text-xs">
                ← ALL FORMS
              </Link>
            </div>
          </div>
        </Window>
      </main>
    );
  }

  const response = await getFormResponseForAttendance(form.id, verified.responseId);
  if (!response) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <Window title="✉ ATTENDANCE CONFIRMATION">
          <div className="space-y-4">
            <h1 className="font-display text-lg font-bold text-title">{form.title}</h1>
            <div className="border-2 border-signal bg-signal/10 p-4 text-sm text-ink">
              <p className="font-semibold text-signal">Registration not found</p>
              <p className="mt-1 text-xs text-ink/80">
                This registration entry may have been removed by an organizer.
                {notifyCfg.replyToEmail ? ` Reach out to ${notifyCfg.replyToEmail} if this looks unexpected.` : ""}
              </p>
            </div>
            <Link href={`/forms/${form.slug}`} className="btn">
              VIEW FORM ▶
            </Link>
          </div>
        </Window>
      </main>
    );
  }

  const lockedTeam = await findLockedTeamForResponse(
    form.id,
    response.userId,
    response.userEmail ?? response.respondentEmail ?? verified.email,
  );
  const teamFieldMap = detectFormTeamFieldMap(form.schema);
  const rawTeamName = teamFieldMap.teamNameFieldId ? response.answers[teamFieldMap.teamNameFieldId] : undefined;
  const answerTeamName = typeof rawTeamName === "string" && rawTeamName.trim() ? rawTeamName.trim() : null;
  const teamName = lockedTeam?.name ?? answerTeamName;
  const partySize = lockedTeam ? Math.max(response.partySize, lockedTeam.membersSnapshot.length) : response.partySize;
  const isTeam = partySize > 1 || Boolean(teamName);

  const registrationLabel =
    teamName || response.userName?.trim() || response.respondentName?.trim() || verified.name || verified.email;

  const initialChoice = isAttendanceDecision(choice) ? choice : null;

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <Window title="✓ ATTENDANCE CONFIRMATION">
        <div className="space-y-5">
          {/* Header & Event Details */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              {isTeam && (
                <span className="border-2 border-line bg-amber/30 px-2 py-0.5 font-pixel text-[8px] text-ink">
                  TEAM OF {partySize}
                </span>
              )}
            </div>
            <h1 className="font-display text-xl font-bold text-title sm:text-2xl">{form.title}</h1>
            <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={null} now={now} />
          </div>

          {/* Registration Card */}
          <div className="border-2 border-line bg-panel p-3.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-pixel text-[8px] uppercase text-ink/65">
                  {isTeam ? "TEAM REGISTRATION" : "YOUR REGISTRATION"}
                </p>
                <p className="mt-0.5 font-semibold text-title">{registrationLabel}</p>
              </div>
              <div className="text-xs text-ink/75 sm:text-right">
                <p>Responding as</p>
                <p className="break-all font-mono font-medium text-ink">
                  {verified.name ? `${verified.name} (${verified.email})` : verified.email}
                </p>
              </div>
            </div>
            {isTeam && (
              <p className="mt-2.5 border-t border-line/20 pt-2 text-xs text-ink/80">
                <strong>One person is enough:</strong> confirming here confirms attendance for your whole team. If only you can&apos;t make it, you can let organizers know without cancelling your teammates — and anyone on the team can revisit their link anytime.
              </p>
            )}
          </div>

          {/* Interactive Confirm / Decline / Change Flow */}
          <AttendanceConfirmClient
            token={token!}
            viewerEmail={verified.email}
            formSlug={form.slug}
            formTitle={form.title}
            teamName={teamName}
            isTeam={isTeam}
            initialChoice={initialChoice}
            initialStatus={response.attendanceStatus}
            initialDeclineScope={response.attendanceDeclineScope ?? null}
            initialUpdatedLabel={response.attendanceUpdatedAt ? dateTimeFmt.format(response.attendanceUpdatedAt) : null}
            initialActorEmail={response.attendanceActorEmail}
            initialActorName={response.attendanceActorName}
            initialNote={response.attendanceNote}
            replyToEmail={notifyCfg.replyToEmail ?? null}
          />
        </div>
      </Window>
    </main>
  );
}
