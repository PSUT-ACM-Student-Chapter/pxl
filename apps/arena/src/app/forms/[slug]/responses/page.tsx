import Link from "next/link";
import { notFound } from "next/navigation";
import { dateTimeFmt } from "@/components/format";
import { serverNow } from "@/lib/clock";
import { emailConfigured, emailFrom, emailReplyTo } from "@/lib/email";
import { computeFormAnalytics } from "@/lib/form-analytics";
import {
  buildAttendanceUserMaps,
  buildCanonicalAttendanceEntries,
  collectAttendanceLookupKeys,
  precomputeAttendanceSchema,
  resolveResponseAttendanceTargets,
  type AttendanceStatus,
} from "@/lib/form-attendance";
import {
  mergeFormedTeamsIntoResponses,
  type LockedTeamBadgeMeta,
} from "@/lib/form-teams-projection";
import {
  extractCandidateStudentId,
  inferBatchYear,
  resolveCandidateTeamStatus,
  type NudgeCandidate,
} from "@/lib/form-nudge-engine";
import {
  collectRegisteredIdentifiers,
  FORM_CATEGORIES,
  formatEventSchedule,
  isEmailRegisteredInForm,
} from "@/lib/form-schema";
import {
  formAcceptingState,
  getFormBySlug,
  isFormAttendanceShareEnabled,
  listFormEngagements,
  listFormNudgeContext,
  listFormResponses,
  listFormTeams,
  listTeamSeekers,
  requireFormManager,
  resolveUsersForFormAttendance,
} from "@/lib/forms";
import { getNotifyConfig } from "@/lib/notify";
import { sanitizeReplyToEmail } from "@/lib/notify-rules";
import { checkFeature } from "@/lib/policy";
import { confirmFormStatus } from "@/lib/state-confirm";
import { isTeamStructuredForm } from "@/lib/form-auto-teams";
import { countSyncedArenaTeamsForForm } from "@/lib/form-auto-teams-server";
import { dayKey } from "@/lib/scoring";
import { setFormStatusAction } from "../../actions";
import type { AttendanceWorkspaceData, SerializedAttendanceRow } from "../../_components/AttendancePanel";
import { ConfirmActionButton, CopyShareButton } from "../../_components/CopyShareButton";
import { ResponsesView } from "../../_components/ResponsesView";
import { SyncArenaTeamsBar } from "../../_components/SyncArenaTeamsBar";

export const metadata = {
  title: "Form Responses · PXL Arena",
};

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function FormResponsesPage({ params }: { params: Promise<{ slug: string }> }) {
  const actor = await requireFormManager();
  const { slug } = await params;
  const found = await getFormBySlug(slug);
  if (!found) notFound();

  const { form, capacityCounts } = found;
  const [formsPolicy, nudgesPolicy, teamsPolicy] = await Promise.all([
    checkFeature("forms"),
    checkFeature("form_nudges"),
    checkFeature("teams"),
  ]);
  const nudgesVisible = nudgesPolicy.visible;
  const nudgesWritable = formsPolicy.writable && nudgesPolicy.writable;
  const nudgesReadOnlyMessage = !nudgesWritable
    ? (nudgesPolicy.message || formsPolicy.message || "Form connection nudges are currently in read-only mode by policy.")
    : null;

  const [
    responses,
    engagements,
    teamSeekers,
    nudgeCtx,
    formedTeams,
    notifyCfg,
    syncedTeamsCount,
    shareLinkEnabled,
    nowMs,
  ] = await Promise.all([
    listFormResponses(form.id),
    listFormEngagements(form.id),
    form.schema.teamFinder?.enabled
      ? listTeamSeekers(form.id, { includeTeammateContacts: true, schema: form.schema })
      : Promise.resolve([]),
    nudgesVisible
      ? listFormNudgeContext(form.id)
      : Promise.resolve({ tracksByUser: new Map<string, string[]>(), directory: [], nudges: [] }),
    listFormTeams(form.id),
    getNotifyConfig(),
    teamsPolicy.visible ? countSyncedArenaTeamsForForm(form.id) : Promise.resolve(0),
    isFormAttendanceShareEnabled(form.id),
    serverNow(),
  ]);
  const now = new Date(nowMs);
  const accepting = formAcceptingState(form, capacityCounts, now);
  const cat = FORM_CATEGORIES[form.category];

  const dayAgo = nowMs - DAY_MS;
  const activeRawResponses = responses.filter((r) => r.attendanceStatus !== "declined");
  const last24hCount = activeRawResponses.filter((r) => r.submittedAt.getTime() >= dayAgo).length;

  const statusMeta = accepting.open
    ? { label: "Accepting responses", tone: "open" as const }
    : accepting.reason === "draft"
      ? { label: "Draft (hidden)", tone: "draft" as const }
      : accepting.reason === "full"
        ? {
            label:
              accepting.fullBy === "users"
                ? "Full (participant cap reached)"
                : accepting.fullBy === "both"
                  ? "Full (response & participant caps reached)"
                  : "Full (response cap reached)",
            tone: "warn" as const,
          }
        : accepting.reason === "expired"
          ? { label: "Closed (deadline passed)", tone: "warn" as const }
          : { label: "Closed", tone: "closed" as const };

  const serialized: Array<{
    id: string;
    userId: string | null;
    submittedIso: string;
    submittedDay: string;
    submittedLabel: string;
    accountHandle: string | null;
    accountName: string | null;
    accountEmail: string | null;
    userRating: number | null;
    userCreatedAtIso: string | null;
    userBatch: number | null;
    userLastSolvedIso: string | null;
    userDiscordLinked: boolean;
    userKind: string | null;
    answers: typeof responses[number]["answers"];
    attendanceStatus: AttendanceStatus | null;
    attendanceDeclineScope: "team" | "member" | null;
    attendanceNote: string | null;
    lockedTeam?: LockedTeamBadgeMeta;
  }> = responses.map((r) => ({
    id: r.id,
    userId: r.userId,
    submittedIso: r.submittedAt.toISOString(),
    submittedDay: dayKey(r.submittedAt),
    submittedLabel: dateTimeFmt.format(r.submittedAt),
    accountHandle: r.userHandle,
    accountName: r.userName ?? r.respondentName,
    accountEmail: r.userEmail ?? r.respondentEmail,
    userRating: r.userRating,
    userCreatedAtIso: r.userCreatedAt ? r.userCreatedAt.toISOString() : null,
    userBatch: r.userBatch,
    userLastSolvedIso: r.userLastSolvedAt ? r.userLastSolvedAt.toISOString() : null,
    userDiscordLinked: Boolean(r.userDiscordLinked),
    userKind: r.userKind,
    answers: r.answers,
    attendanceStatus: r.attendanceStatus,
    attendanceDeclineScope: r.attendanceDeclineScope ?? null,
    attendanceNote: r.attendanceNote,
  }));

  // Reflect committee-formed & locked teams as canonical team rows in Summary, Table, and Individual views
  const mergedResponses = mergeFormedTeamsIntoResponses(
    form.schema,
    serialized,
    formedTeams,
    (team, answers, lead, meta) => ({
      id: lead?.id ?? `team:${team.id}`,
      userId: lead?.userId ?? team.membersSnapshot[0]?.userId ?? null,
      submittedIso: team.createdAt.toISOString(),
      submittedDay: dayKey(team.createdAt),
      submittedLabel: dateTimeFmt.format(team.createdAt),
      accountHandle: lead?.accountHandle ?? team.membersSnapshot[0]?.handle ?? null,
      accountName: lead?.accountName ?? team.membersSnapshot[0]?.name ?? team.name,
      accountEmail: lead?.accountEmail ?? team.membersSnapshot[0]?.email ?? null,
      userRating: lead?.userRating ?? team.membersSnapshot[0]?.rating ?? null,
      userCreatedAtIso: lead?.userCreatedAtIso ?? null,
      userBatch: lead?.userBatch ?? team.membersSnapshot[0]?.batch ?? null,
      userLastSolvedIso: lead?.userLastSolvedIso ?? null,
      userDiscordLinked: lead?.userDiscordLinked ?? Boolean(team.membersSnapshot[0]?.discordId),
      userKind: lead?.userKind ?? null,
      answers,
      attendanceStatus: lead?.attendanceStatus ?? null,
      attendanceDeclineScope: lead?.attendanceDeclineScope ?? null,
      attendanceNote: lead?.attendanceNote ?? null,
      lockedTeam: meta,
    }),
  );

  const activeMergedResponses = mergedResponses.filter((r) => r.attendanceStatus !== "declined");
  const hasDeclined = activeMergedResponses.length !== mergedResponses.length;

  const analytics = computeFormAnalytics(form.schema, activeMergedResponses, {
    category: form.category,
    nowMs,
  });
  const allAnalytics = hasDeclined
    ? computeFormAnalytics(form.schema, mergedResponses, {
        category: form.category,
        nowMs,
      })
    : analytics;

  // Map users already locked into an official committee-formed team
  const assignedTeamByUserId = new Map<string, string>();
  for (const t of formedTeams) {
    for (const m of t.membersSnapshot) {
      if (m.userId) assignedTeamByUserId.set(m.userId, t.name);
    }
  }

  // Count how many connection nudges each user has already received in this form (direct notes don't count as matches)
  const nudgeCountByUser = new Map<string, number>();
  for (const n of nudgeCtx.nudges) {
    if (n.recommendedUserIds.length === 0) continue;
    nudgeCountByUser.set(n.recipientUserId, (nudgeCountByUser.get(n.recipientUserId) ?? 0) + 1);
  }

  const daysSince = (d: Date | null | undefined) =>
    d ? Math.max(0, Math.floor((nowMs - d.getTime()) / DAY_MS)) : null;

  // Build deduplicated signed-in respondent candidates (newest response wins if allowMultiple is on; declined excluded)
  const seenRespondents = new Set<string>();
  const respondentCandidates: NudgeCandidate[] = [];
  let publicResponseCount = 0;

  for (const r of activeRawResponses) {
    if (!r.userId) {
      publicResponseCount++;
      continue;
    }
    if (seenRespondents.has(r.userId)) continue;
    seenRespondents.add(r.userId);
    const email = r.userEmail ?? r.respondentEmail;
    const resolvedBatch = inferBatchYear(r.userBatch, email, r.answers);
    const enrich = analytics.byResponseId[r.id];
    const teamInfo = resolveCandidateTeamStatus({
      schema: form.schema,
      answers: r.answers,
      partySize: enrich?.partySize ?? 1,
      hasTeamStructure: analytics.hasTeamStructure,
    });
    const assignedTeamName = assignedTeamByUserId.get(r.userId) ?? null;
    respondentCandidates.push({
      userId: r.userId,
      name: r.userName ?? r.respondentName ?? "Member",
      studentId: extractCandidateStudentId(email, r.answers),
      handle: r.userHandle,
      rating: r.userRating,
      maxRating: r.userMaxRating,
      rank: r.userRank,
      batch: resolvedBatch.batch,
      batchInferred: resolvedBatch.inferred,
      email,
      hasDiscord: Boolean(r.userDiscordId),
      tracks: nudgeCtx.tracksByUser.get(r.userId) ?? [],
      lastSolvedDaysAgo: daysSince(r.userLastSolvedAt),
      isRespondent: true,
      responseId: r.id,
      submittedLabel: dateTimeFmt.format(r.submittedAt),
      answers: r.answers,
      nudgeCount: nudgeCountByUser.get(r.userId) ?? 0,
      teamStatus: assignedTeamName ? "full" : teamInfo.teamStatus,
      partySize: teamInfo.partySize,
      lookingForTeammates: assignedTeamName ? false : teamInfo.lookingForTeammates,
      assignedTeamName,
    });
  }

  const registeredByResponse = collectRegisteredIdentifiers(form.schema, responses);
  const directoryCandidates: NudgeCandidate[] = nudgeCtx.directory
    .filter((u) => !seenRespondents.has(u.id) && !isEmailRegisteredInForm(u.email, registeredByResponse))
    .map((u) => {
      const resolvedBatch = inferBatchYear(u.batch, u.email);
      const assignedTeamName = assignedTeamByUserId.get(u.id) ?? null;
      return {
        userId: u.id,
        name: u.name,
        studentId: extractCandidateStudentId(u.email),
        handle: u.cfHandle,
        rating: u.cfRating,
        maxRating: u.cfMaxRating,
        rank: u.cfRank,
        batch: resolvedBatch.batch,
        batchInferred: resolvedBatch.inferred,
        email: u.email,
        hasDiscord: Boolean(u.discordId),
        tracks: nudgeCtx.tracksByUser.get(u.id) ?? [],
        lastSolvedDaysAgo: daysSince(u.lastSolvedAt),
        isRespondent: false,
        responseId: null,
        submittedLabel: null,
        answers: {},
        nudgeCount: nudgeCountByUser.get(u.id) ?? 0,
        ...(assignedTeamName
          ? { teamStatus: "full" as const, lookingForTeammates: false, assignedTeamName }
          : {}),
      };
    });

  const serializedNudges = nudgeCtx.nudges.map((n) => ({
    id: n.id,
    recipientUserId: n.recipientUserId,
    recipientName: n.recipientName,
    recipientHandle: n.recipientHandle,
    source: n.source,
    mode: n.mode,
    groupId: n.groupId,
    recommendedUserIds: n.recommendedUserIds,
    recommendedSnapshot: n.recommendedSnapshot,
    message: n.message,
    shareEmail: n.shareEmail,
    channels: n.channels,
    senderName: n.senderName,
    senderHandle: n.senderHandle,
    createdLabel: dateTimeFmt.format(n.createdAt),
  }));

  const serializedFormedTeams = formedTeams.map((t) => ({
    id: t.id,
    name: t.name,
    note: t.note,
    source: t.source,
    membersSnapshot: t.membersSnapshot,
    shareEmail: t.shareEmail,
    arenaTeamSlug: teamsPolicy.visible ? (t.arenaTeamSlug ?? null) : null,
    creatorName: t.creatorName,
    creatorHandle: t.creatorHandle,
    createdLabel: dateTimeFmt.format(t.createdAt),
  }));

  const serializedEngagements = engagements
    .filter((e) => registeredByResponse.userIds.has(e.userId) || !isEmailRegisteredInForm(e.userEmail, registeredByResponse))
    .map((e) => ({
      id: e.id,
      userId: e.userId,
      stage: registeredByResponse.userIds.has(e.userId)
        ? e.stage === "edited"
          ? ("edited" as const)
          : ("submitted" as const)
        : e.stage,
      answeredCount: e.answeredCount,
      totalQuestions: e.totalQuestions,
      lastSectionTitle: e.lastSectionTitle,
      openedLabel: dateTimeFmt.format(e.openedAt),
      lastActiveLabel: dateTimeFmt.format(e.lastActiveAt),
      userHandle: e.userHandle,
      userName: e.userName,
      userEmail: e.userEmail,
    }));

  // Resolve attendance confirmation recipients (form emails + Student ID lookups) in one indexed batched query
  const precomputedAttSchema = precomputeAttendanceSchema(form.schema);
  const { entries: canonicalAttendanceEntries, untrackedLockedTeamsCount } = buildCanonicalAttendanceEntries(
    form.schema,
    responses,
    formedTeams,
  );

  const attendanceInputs = canonicalAttendanceEntries.map((e) => {
    const enrich = allAnalytics.byResponseId[e.leadRow.id];
    return {
      ...e,
      input: {
        ...e.input,
        partySize: e.lockedTeamName ? e.input.partySize : (enrich?.registeredPartySize ?? e.input.partySize),
        teamName: e.input.teamName ?? enrich?.teamName ?? null,
      },
    };
  });

  const attendanceLookupKeys = collectAttendanceLookupKeys(
    form.schema,
    attendanceInputs.map((a) => a.input),
    precomputedAttSchema,
  );
  const attendanceMatchedUsers =
    attendanceInputs.length > 0 ? await resolveUsersForFormAttendance(attendanceLookupKeys) : [];
  const attendanceUserMaps = buildAttendanceUserMaps(attendanceMatchedUsers);

  const attendanceRows: SerializedAttendanceRow[] = attendanceInputs.map(({ leadRow, lockedTeamName, input }) => {
    const resolved = resolveResponseAttendanceTargets(form.schema, input, attendanceUserMaps, precomputedAttSchema);
    return {
      responseId: resolved.responseId,
      displayLabel: resolved.displayLabel,
      teamName: resolved.teamName,
      partySize: resolved.partySize,
      isTeam: resolved.isTeam,
      lockedTeamName,
      recipients: resolved.recipients,
      unresolvedStudentIds: resolved.unresolvedStudentIds,
      attendanceStatus: leadRow.attendanceStatus,
      attendanceDeclineScope: leadRow.attendanceDeclineScope ?? null,
      attendanceSentLabel: leadRow.attendanceSentAt ? dateTimeFmt.format(leadRow.attendanceSentAt) : null,
      attendanceSentCount: leadRow.attendanceSentCount,
      attendanceUpdatedLabel: leadRow.attendanceUpdatedAt ? dateTimeFmt.format(leadRow.attendanceUpdatedAt) : null,
      attendanceActorEmail: leadRow.attendanceActorEmail,
      attendanceActorName: leadRow.attendanceActorName,
      attendanceNote: leadRow.attendanceNote,
    };
  });

  const eventSchedule = formatEventSchedule(form.schema.eventDetails);

  const attendanceData: AttendanceWorkspaceData = {
    rows: attendanceRows,
    untrackedLockedTeamsCount,
    formTitle: form.title,
    formSlug: form.slug,
    shareLinkEnabled,
    eventWhen: eventSchedule?.when ?? null,
    eventLocation: eventSchedule?.location ?? eventSchedule?.modeLabel ?? null,
    emailFrom: emailFrom(),
    replyToEmail: notifyCfg.replyToEmail ?? null,
    effectiveReplyTo: sanitizeReplyToEmail(notifyCfg.replyToEmail) ?? emailReplyTo(),
    discordInviteUrl: notifyCfg.discordInviteUrl ?? null,
    socialLinks: notifyCfg.socialLinks ?? null,
    emailFooterNote: notifyCfg.emailFooterNote ?? null,
    emailConfigured: emailConfigured(),
    emailChannelEnabled: notifyCfg.channels.email,
    canConfigureSettings: actor.isAdmin || actor.isDeveloper,
    readOnly: !formsPolicy.writable,
    readOnlyMessage: !formsPolicy.writable
      ? (formsPolicy.message || "Forms are currently in read-only mode by policy.")
      : null,
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="border-2 border-line bg-panel p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/forms" className="chip text-xs">
                ← FORMS
              </Link>
              <span className={`px-2 py-0.5 font-pixel text-[7px] uppercase ${cat.badge}`}>{cat.label}</span>
              <span className="bg-surface px-2 py-0.5 font-pixel text-[7px] uppercase">{form.status}</span>
            </div>
            <h1 className="font-pixel text-sm leading-relaxed text-title sm:text-base">{form.title}</h1>
            <p className="text-xs text-ink/75">
              <code>/forms/{form.slug}</code> · {form.access === "public" ? "Public link" : "PSUT login required"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/forms/${form.slug}/edit`} className="chip text-xs">
              ✎ EDIT FORM
            </Link>
            <CopyShareButton path={`/forms/${form.slug}`} />
            <Link href={`/forms/${form.slug}`} target="_blank" className="chip text-xs">
              OPEN ↗
            </Link>
            {form.status !== "open" ? (() => {
              const copy = confirmFormStatus({ formTitle: form.title, next: "open" });
              return (
                <ConfirmActionButton
                  action={setFormStatusAction}
                  fields={{ id: form.id, status: "open" }}
                  label="PUBLISH"
                  confirmTitle={copy.title}
                  confirmText={copy.message}
                  confirmLabel={copy.confirmLabel}
                  confirmDanger={copy.danger}
                />
              );
            })() : (() => {
              const copy = confirmFormStatus({
                formTitle: form.title,
                next: "closed",
                autoCreateTeamsOnClose: form.autoCreateTeamsOnClose,
              });
              return (
                <ConfirmActionButton
                  action={setFormStatusAction}
                  fields={{ id: form.id, status: "closed" }}
                  label="CLOSE FORM"
                  confirmTitle={copy.title}
                  confirmText={copy.message}
                  confirmLabel={copy.confirmLabel}
                  confirmDanger={copy.danger}
                />
              );
            })()}
          </div>
        </div>

        {teamsPolicy.visible &&
          (form.status === "closed" || (!accepting.open && accepting.reason === "expired")) &&
          (isTeamStructuredForm(form.schema) || formedTeams.length > 0 || syncedTeamsCount > 0) && (
            <SyncArenaTeamsBar
              formId={form.id}
              formTitle={form.title}
              syncedTeamsCount={syncedTeamsCount}
              autoCreateEnabled={form.autoCreateTeamsOnClose}
              teamsWritable={teamsPolicy.writable}
            />
          )}
      </div>

      <ResponsesView
        formId={form.id}
        formTitle={form.title}
        formCategory={form.category}
        formStatus={form.status}
        slug={form.slug}
        schema={form.schema}
        responses={mergedResponses}
        analytics={analytics}
        allAnalytics={allAnalytics}
        engagements={serializedEngagements}
        teamSeekers={teamSeekers}
        attendanceData={attendanceData}
        stats={{
          statusLabel: statusMeta.label,
          statusTone: statusMeta.tone,
          maxResponses: form.maxResponses,
          maxUsers: form.maxUsers,
          capacityCounts,
          deadlineLabel: form.closesAt ? dateTimeFmt.format(form.closesAt) : null,
          last24hCount,
          latestLabel: responses[0] ? dateTimeFmt.format(responses[0].submittedAt) : null,
        }}
        nudgeData={{
          visible: nudgesVisible,
          writable: nudgesWritable,
          readOnlyMessage: nudgesReadOnlyMessage,
          canForceEmail: actor.isAdmin || actor.isCommittee,
          respondents: respondentCandidates,
          directory: directoryCandidates,
          publicResponseCount,
          nudges: serializedNudges,
          formedTeams: serializedFormedTeams,
          discordInviteUrl: notifyCfg.discordInviteUrl ?? null,
        }}
      />
    </div>
  );
}
