import Link from "next/link";
import { notFound } from "next/navigation";
import { dateTimeFmt } from "@/components/format";
import { Window } from "@/components/Window";
import { currentUser, isTestUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import {
  attendanceShareUrl,
  buildCanonicalAttendanceEntries,
  findCanonicalEntryForUser,
  isAttendanceDecision,
  makeAttendanceToken,
  verifyAttendanceToken,
} from "@/lib/form-attendance";
import { isTeamStructuredForm } from "@/lib/form-auto-teams";
import { FORM_CATEGORIES } from "@/lib/form-schema";
import { detectFormTeamFieldMap } from "@/lib/form-teams-projection";
import {
  findLockedTeamForResponse,
  getFormBySlug,
  getFormResponseForAttendance,
  isFormAttendanceShareEnabled,
  listFormResponsesForAttendance,
  listFormTeams,
} from "@/lib/forms";
import { googleConfigured } from "@/lib/google";
import { getNotifyConfig } from "@/lib/notify";
import { googleAuthHref, loginHref } from "@/lib/safe-next";
import { EventMetaStrip } from "../../_components/EventMetaStrip";
import { AttendanceConfirmClient } from "./AttendanceConfirmClient";
import { AttendanceLookupClient } from "./AttendanceLookupClient";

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
  const selfServicePath = attendanceShareUrl(form.slug);
  const selfServiceLoginUrl = loginHref(selfServicePath);
  const selfServiceGoogleUrl = googleConfigured() ? googleAuthHref(selfServicePath) : null;
  const hasTeamStructure = isTeamStructuredForm(form.schema);

  let resolvedView: {
    token: string;
    viewerEmail: string;
    actorCaption: string;
    actorDisplay: string;
    teamName: string | null;
    partySize: number;
    isTeam: boolean;
    registrationLabel: string;
    teamHint: string;
    initialStatus: "pending" | "confirmed" | "declined" | null;
    initialDeclineScope: "team" | "member" | null;
    initialUpdatedLabel: string | null;
    initialActorEmail: string | null;
    initialActorName: string | null;
    initialNote: string | null;
  } | null = null;

  // Path 1: No ?token in URL -> Shareable self-service link mode (when enabled by organizers)
  if (!token) {
    const shareEnabled = await isFormAttendanceShareEnabled(form.id);
    if (!shareEnabled) {
      return (
        <main className="mx-auto max-w-2xl px-4 py-10">
          <Window title="✉ ATTENDANCE CONFIRMATION">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
                <h1 className="font-display text-lg font-bold text-title">{form.title}</h1>
              </div>
              <div className="border-2 border-amber bg-amber/15 p-4 text-sm text-ink">
                <p className="font-semibold text-title">Self-service attendance link is not enabled</p>
                <p className="mt-1 text-xs text-ink/85">
                  Please open the personal button from your attendance confirmation email, or contact the organizers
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

    const viewer = await currentUser();
    const eligibleViewer = viewer && !viewer.banned && !isTestUser(viewer) ? viewer : null;

    if (eligibleViewer) {
      const [responses, formedTeams] = await Promise.all([
        listFormResponsesForAttendance(form.id),
        listFormTeams(form.id),
      ]);
      const { entries } = buildCanonicalAttendanceEntries(form.schema, responses, formedTeams);
      const matched = findCanonicalEntryForUser(form.schema, entries, eligibleViewer);

      if (matched) {
        const teamName = matched.input.teamName?.trim() || null;
        const partySize = Math.max(1, matched.input.partySize ?? 1);
        const isTeam = partySize > 1 || Boolean(teamName);
        resolvedView = {
          token: makeAttendanceToken(
            {
              formId: form.id,
              responseId: matched.leadRow.id,
              email: eligibleViewer.email,
              name: eligibleViewer.name,
            },
            nowMs,
          ),
          viewerEmail: eligibleViewer.email,
          actorCaption: "Signed in as",
          actorDisplay: eligibleViewer.name
            ? `${eligibleViewer.name} (${eligibleViewer.email})`
            : eligibleViewer.email,
          teamName,
          partySize,
          isTeam,
          registrationLabel:
            teamName ||
            matched.leadRow.userName?.trim() ||
            matched.leadRow.respondentName?.trim() ||
            eligibleViewer.name ||
            eligibleViewer.email,
          teamHint:
            "confirming here confirms attendance for your whole team. If only you can't make it, you can let organizers know without cancelling your teammates.",
          initialStatus: matched.leadRow.attendanceStatus,
          initialDeclineScope: matched.leadRow.attendanceDeclineScope ?? null,
          initialUpdatedLabel: matched.leadRow.attendanceUpdatedAt
            ? dateTimeFmt.format(matched.leadRow.attendanceUpdatedAt)
            : null,
          initialActorEmail: matched.leadRow.attendanceActorEmail,
          initialActorName: matched.leadRow.attendanceActorName,
          initialNote: matched.leadRow.attendanceNote,
        };
      }
    }

    if (!resolvedView) {
      // Guest or signed-in user without a direct account match -> Sign-in fast path + Student ID lookup
      return (
        <main className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
          <Window title="✓ ATTENDANCE CONFIRMATION">
            <div className="space-y-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
                </div>
                <h1 className="font-display text-xl font-bold text-title sm:text-2xl">{form.title}</h1>
                <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={null} now={now} />
              </div>

              <AttendanceLookupClient
                formSlug={form.slug}
                formTitle={form.title}
                hasTeamStructure={hasTeamStructure}
                isSignedIn={Boolean(eligibleViewer)}
                signedInEmail={eligibleViewer?.email ?? null}
                loginUrl={selfServiceLoginUrl}
                googleAuthUrl={selfServiceGoogleUrl}
                replyToEmail={notifyCfg.replyToEmail ?? null}
              />
            </div>
          </Window>
        </main>
      );
    }
  } else {
    // Path 2: Signed personal ?token=... from email / in-app / Discord DM
    const verified = verifyAttendanceToken(token, nowMs);
    if (!verified || verified.formId !== form.id || verified.mode === "student_id") {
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

    resolvedView = {
      token,
      viewerEmail: verified.email,
      actorCaption: "Responding as",
      actorDisplay: verified.name ? `${verified.name} (${verified.email})` : verified.email,
      teamName,
      partySize,
      isTeam,
      registrationLabel:
        teamName || response.userName?.trim() || response.respondentName?.trim() || verified.name || verified.email,
      teamHint:
        "confirming here confirms attendance for your whole team. If only you can't make it, you can let organizers know without cancelling your teammates — and anyone on the team can revisit their link anytime.",
      initialStatus: response.attendanceStatus,
      initialDeclineScope: response.attendanceDeclineScope ?? null,
      initialUpdatedLabel: response.attendanceUpdatedAt ? dateTimeFmt.format(response.attendanceUpdatedAt) : null,
      initialActorEmail: response.attendanceActorEmail,
      initialActorName: response.attendanceActorName,
      initialNote: response.attendanceNote,
    };
  }

  const initialChoice = isAttendanceDecision(choice) ? choice : null;

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <Window title="✓ ATTENDANCE CONFIRMATION">
        <div className="space-y-5">
          {/* Header & Event Details */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              {resolvedView.isTeam && (
                <span className="border-2 border-line bg-amber/30 px-2 py-0.5 font-pixel text-[8px] text-ink">
                  TEAM OF {resolvedView.partySize}
                </span>
              )}
            </div>
            <h1 className="font-display text-xl font-bold text-title sm:text-2xl">{form.title}</h1>
            <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={null} now={now} />
          </div>

          {/* Registration Card */}
          <div className="border-2 border-line bg-panel p-3.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-pixel text-[8px] uppercase text-ink/65">
                  {resolvedView.isTeam ? "TEAM REGISTRATION" : "YOUR REGISTRATION"}
                </p>
                <p className="mt-0.5 break-words font-semibold text-title">{resolvedView.registrationLabel}</p>
              </div>
              <div className="text-xs text-ink/75 sm:text-right">
                <p>{resolvedView.actorCaption}</p>
                <p className="break-all font-mono font-medium text-ink">{resolvedView.actorDisplay}</p>
              </div>
            </div>
            {resolvedView.isTeam && (
              <p className="mt-2.5 border-t border-line/20 pt-2 text-xs text-ink/80">
                <strong>One person is enough:</strong> {resolvedView.teamHint}
              </p>
            )}
          </div>

          {/* Interactive Confirm / Decline / Change Flow */}
          <AttendanceConfirmClient
            token={resolvedView.token}
            viewerEmail={resolvedView.viewerEmail}
            formSlug={form.slug}
            formTitle={form.title}
            teamName={resolvedView.teamName}
            isTeam={resolvedView.isTeam}
            initialChoice={initialChoice}
            initialStatus={resolvedView.initialStatus}
            initialDeclineScope={resolvedView.initialDeclineScope}
            initialUpdatedLabel={resolvedView.initialUpdatedLabel}
            initialActorEmail={resolvedView.initialActorEmail}
            initialActorName={resolvedView.initialActorName}
            initialNote={resolvedView.initialNote}
            replyToEmail={notifyCfg.replyToEmail ?? null}
          />
        </div>
      </Window>
    </main>
  );
}
