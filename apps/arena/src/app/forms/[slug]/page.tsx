import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { dateTimeFmt } from "@/components/format";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { fullStateMessage, remainingCapacityInfo } from "@/lib/form-capacity";
import { cfRatingBadge } from "@/lib/form-nudge-engine";
import {
  allQuestions,
  deriveTeamFinderStatusFromMode,
  extractStudentIdFromEmail,
  FORM_CATEGORIES,
  formatAnswerValue,
  TEAM_FINDER_STATUS_KEY,
} from "@/lib/form-schema";
import {
  canManageForms,
  findResponseMentioningStudentId,
  formAcceptingState,
  getFormBySlug,
  getUserAssignedFormTeam,
  listTeamSeekers,
  listUserFormNudges,
  listUserFormResponses,
  recordFormOpen,
} from "@/lib/forms";
import { hasTeamPrefillTargets } from "@/lib/form-teams-projection";
import { googleConfigured } from "@/lib/google";
import { checkFeature } from "@/lib/policy";
import { googleAuthHref, loginHref } from "@/lib/safe-next";
import { listMyTeamsForFormPrefill } from "@/lib/teams";
import { deleteOwnResponseAction } from "../actions";
import { ArenaPromoCard } from "../_components/ArenaPromoCard";
import { ConfirmActionButton, CopyShareButton } from "../_components/CopyShareButton";
import { EventMetaStrip } from "../_components/EventMetaStrip";
import { FormRunner } from "../_components/FormRunner";
import { TeamFinderBoard } from "../_components/TeamFinderBoard";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const found = await getFormBySlug(slug);
  if (!found) return { title: "Form not found · PXL Arena" };
  return {
    title: `${found.form.title} · PXL Arena`,
    description: found.form.description?.slice(0, 160) ?? "PSUT ACM Chapter form",
  };
}

export default async function FormViewPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const [found, user] = await Promise.all([getFormBySlug(slug), currentUser()]);
  if (!found) notFound();

  const { form, responseCount, userCount, declinedCount, capacityCounts } = found;
  const isManager = await canManageForms(user);

  // Draft forms are hidden from non-managers.
  if (form.status === "draft" && !isManager) {
    notFound();
  }

  const now = new Date(await serverNow());
  const counts = capacityCounts;
  const state = formAcceptingState(form, counts, now);
  const nudgesFeature = await checkFeature("form_nudges");
  const [userResponses, receivedNudges, assignedTeam] = user
    ? await Promise.all([
        listUserFormResponses(form.id, user.id),
        nudgesFeature.visible ? listUserFormNudges(form.id, user.id) : Promise.resolve([]),
        getUserAssignedFormTeam(form.id, user.id),
      ])
    : ([
        [],
        [],
        null,
      ] as [
        Awaited<ReturnType<typeof listUserFormResponses>>,
        Awaited<ReturnType<typeof listUserFormNudges>>,
        Awaited<ReturnType<typeof getUserAssignedFormTeam>>,
      ]);
  const existingResponse = userResponses[0] ?? null;
  const formOpenBeforeDeadline = Boolean(
    form.status === "open" && (!form.closesAt || form.closesAt > now),
  );
  const canEditExisting = Boolean(existingResponse && form.schema.allowEdit !== false && formOpenBeforeDeadline);
  const canFillAsLockedMember = Boolean(assignedTeam && !existingResponse && formOpenBeforeDeadline);
  const isEditing = Boolean(sp.edit === "1" && (canEditExisting || canFillAsLockedMember));
  const existingTfStatus = existingResponse
    ? existingResponse.answers[TEAM_FINDER_STATUS_KEY] === "solo" ||
      existingResponse.answers[TEAM_FINDER_STATUS_KEY] === "need_1" ||
      existingResponse.answers[TEAM_FINDER_STATUS_KEY] === "full"
      ? existingResponse.answers[TEAM_FINDER_STATUS_KEY]
      : deriveTeamFinderStatusFromMode(existingResponse.answers.q_mode)
    : null;
  const userLookingForTeam =
    !assignedTeam &&
    existingResponse?.attendanceStatus !== "declined" &&
    (existingTfStatus === "solo" || existingTfStatus === "need_1");
  const canViewTeamFinder = Boolean(form.schema.teamFinder?.enabled && (isManager || userLookingForTeam));
  const viewerStudentId = user ? (user.studentId ?? extractStudentIdFromEmail(user.email)) : null;
  const willRenderRunner = Boolean(
    user && ((state.open && !assignedTeam && (!existingResponse || form.allowMultiple)) || isEditing),
  );
  const [teamsGate, teamSeekers, listedByTeammate] = await Promise.all([
    checkFeature("teams"),
    canViewTeamFinder ? listTeamSeekers(form.id, { includeTeammateContacts: isManager }) : Promise.resolve([]),
    !existingResponse && !assignedTeam && user && (viewerStudentId || user.email)
      ? findResponseMentioningStudentId(form.id, form.schema, viewerStudentId, user.id, user.email)
      : Promise.resolve(null),
  ]);
  const arenaTeamsForPrefill =
    user && teamsGate.visible && willRenderRunner && !listedByTeammate && hasTeamPrefillTargets(form.schema)
      ? await listMyTeamsForFormPrefill(user.id)
      : [];
  const shouldTrackOpen = Boolean(
    user && state.open && !assignedTeam && (!existingResponse || form.allowMultiple) && !isEditing && !listedByTeammate,
  );
  const engagement =
    shouldTrackOpen && user ? await recordFormOpen(form.id, user.id, allQuestions(form.schema).length) : null;
  const capInfo = remainingCapacityInfo(form, counts);
  const deadlineLabel = form.closesAt ? dateTimeFmt.format(form.closesAt) : null;
  const closesAtIso = form.closesAt ? form.closesAt.toISOString() : null;
  const cat = FORM_CATEGORIES[form.category];
  const formPath = `/forms/${form.slug}`;
  const devLogin = process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "1";
  const signInHref = !devLogin && googleConfigured() ? googleAuthHref(formPath) : loginHref(formPath);

  return (
    <div className="space-y-5">
      {/* Manager quick bar */}
      {isManager && (
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2 border-2 border-line bg-panel px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-[8px] text-title">MANAGER TOOLS</span>
            <span className="bg-surface px-1.5 py-0.5 font-semibold uppercase">{form.status}</span>
            <span className="text-ink/75">
              {responseCount} response{responseCount === 1 ? "" : "s"}
              {form.maxResponses != null ? ` / ${form.maxResponses}` : ""}
              {(form.maxUsers != null || userCount !== responseCount) && (
                <>
                  {" · "}
                  {userCount} participant{userCount === 1 ? "" : "s"}
                  {form.maxUsers != null ? ` / ${form.maxUsers}` : ""}
                </>
              )}
              {declinedCount > 0 && !form.schema.reopenOnDecline && (form.maxResponses != null || form.maxUsers != null) && (
                <> · {declinedCount} declined (held in cap)</>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CopyShareButton path={formPath} />
            <Link href={`/forms/${form.slug}/edit`} className="chip text-xs">
              ✎ EDIT
            </Link>
            <Link href={`/forms/${form.slug}/responses`} className="chip text-xs">
              ▤ RESPONSES
            </Link>
          </div>
        </div>
      )}

      {/* Official Committee-Formed Team (Locked) */}
      {assignedTeam && user && (
        <div className="mx-auto max-w-2xl">
          <Window title="🔒 YOUR OFFICIAL ASSIGNED TEAM">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="bg-navy px-2 py-0.5 font-pixel text-[8px] text-paper">
                    OFFICIAL TEAM
                  </span>
                  <span className="bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-navy">
                    LOCKED BY COMMITTEE
                  </span>
                </div>
                <span className="text-[11px] text-ink/65">
                  Assigned {dateTimeFmt.format(assignedTeam.createdAt)}
                </span>
              </div>

              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="font-pixel text-sm leading-relaxed text-title">{assignedTeam.name}</h2>
                  <p className="mt-1 text-xs text-ink/80">
                    The committee has officially formed and locked your team for <strong>{form.title}</strong>. Reach out
                    to your teammates below to coordinate — you can still edit your response if needed, while your team
                    assignment stays locked.
                  </p>
                </div>
                {teamsGate.visible && assignedTeam.arenaTeamSlug && (
                  <Link
                    href={`/teams/${assignedTeam.arenaTeamSlug}`}
                    className="inline-flex min-h-8 shrink-0 items-center justify-center border-2 border-control bg-acm px-3 py-1 font-mono text-xs font-semibold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
                  >
                    Open Arena Team ↗
                  </Link>
                )}
              </div>

              {assignedTeam.note && (
                <p className="whitespace-pre-line border-l-4 border-acm bg-panel/55 px-3 py-2 text-xs text-ink">
                  <strong className="font-semibold text-title">Committee note:</strong> {assignedTeam.note}
                </p>
              )}

              <div className="grid gap-2.5 sm:grid-cols-2">
                {assignedTeam.membersSnapshot.map((member, idx) => {
                  const isMe = Boolean(member.userId && member.userId === user.id);
                  const badge = cfRatingBadge(member.rating);
                  return (
                    <div
                      key={member.userId ?? `${member.name}-${idx}`}
                      className={`space-y-1.5 border-2 p-3 text-xs ${
                        isMe ? "border-acm bg-sky/20" : "border-ink/20 bg-surface"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-title">
                          {member.handle ? (
                            <Link href={`/u/${member.handle}`} className="hover:text-acm">
                              {member.name}
                            </Link>
                          ) : (
                            member.name
                          )}
                          {isMe && <span className="ml-1 text-[10px] text-acm-dark">(You)</span>}
                        </span>
                        {member.handle && (
                          <Link href={`/u/${member.handle}`} className="text-acm-dark hover:underline">
                            @{member.handle} →
                          </Link>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {member.studentId && (
                          <span className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono text-[10px] font-semibold text-title">
                            ID {member.studentId}
                          </span>
                        )}
                        <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${badge.cls}`}>{badge.label}</span>
                        {member.tracks.map((t) => (
                          <span key={t} className="bg-grape/15 px-1.5 py-0.5 text-[11px] font-medium text-grape">
                            {t}
                          </span>
                        ))}
                        {member.batch != null && (
                          <span className="bg-panel px-1.5 py-0.5 text-[11px] text-ink/80">
                            Batch {member.batch}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                        {member.discordId && (
                          <a
                            href={`https://discord.com/users/${member.discordId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="border border-line/40 bg-panel px-1.5 py-0.5 font-semibold text-title hover:bg-sky/30"
                          >
                            💬 Discord ↗
                          </a>
                        )}
                        {assignedTeam.shareEmail && member.email && (
                          <a
                            href={`mailto:${member.email}`}
                            className="font-medium text-acm-dark underline hover:text-acm"
                          >
                            ✉ {member.email}
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {!isEditing && (canEditExisting || canFillAsLockedMember) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-3">
                  <span className="text-[11px] text-ink/70">
                    Need to update your form details? Your official team assignment stays locked.
                  </span>
                  <Link href={`${formPath}?edit=1`} className="btn !px-3 !py-1.5 !text-[9px]">
                    {existingResponse ? "✎ EDIT MY RESPONSE" : "✎ FILL MY RESPONSE"}
                  </Link>
                </div>
              )}
            </div>
          </Window>
        </div>
      )}

      {/* Recommended Connections & Committee Notes received by this student */}
      {receivedNudges.length > 0 && (() => {
        const hasRecommendations = receivedNudges.some((n) => n.recommendedSnapshot.length > 0);
        const hasDirectNotes = receivedNudges.some((n) => n.recommendedSnapshot.length === 0);
        const windowTitle = !hasRecommendations
          ? "✉ NOTES FROM COMMITTEE"
          : hasDirectNotes
            ? "🤝 CONNECTIONS & COMMITTEE NOTES"
            : "🤝 RECOMMENDED CONNECTIONS FOR YOU";
        const introText = !hasRecommendations
          ? receivedNudges.length === 1
            ? "The committee sent you a note for this form:"
            : `You have ${receivedNudges.length} notes from the committee for this form:`
          : receivedNudges.length === 1
            ? "The committee recommended someone for you to connect with for this form:"
            : `You have ${receivedNudges.length} updates and recommendations for this form:`;

        return (
          <div className="mx-auto max-w-2xl">
            <Window title={windowTitle}>
              <div className="space-y-4">
                <p className="text-xs text-ink/75">{introText}</p>
                {receivedNudges.map((nudge) => {
                  const isNoteOnly = nudge.recommendedSnapshot.length === 0;
                  return (
                    <div
                      key={nudge.id}
                      className="space-y-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${
                              isNoteOnly
                                ? "bg-sky text-ink"
                                : nudge.source === "auto"
                                  ? "bg-phosphor text-ink"
                                  : nudge.source === "mixed"
                                    ? "bg-amber text-ink"
                                    : "bg-sky text-ink"
                            }`}
                          >
                            {isNoteOnly
                              ? "✉ COMMITTEE NOTE"
                              : nudge.source === "auto"
                                ? "✨ SMART MATCH"
                                : nudge.source === "mixed"
                                  ? "✨ MATCH"
                                  : "🤝 COMMITTEE PICK"}
                          </span>
                          <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] uppercase text-ink">
                            {nudge.mode === "mutual" ? "MUTUAL INTRO" : isNoteOnly ? "DIRECT NOTE" : "RECOMMENDATION"}
                          </span>
                        </div>
                        <span className="text-[11px] text-ink/65">{dateTimeFmt.format(nudge.createdAt)}</span>
                      </div>

                      {nudge.message && (
                        <p className="whitespace-pre-line border-l-4 border-acm bg-panel/45 px-3 py-2 text-xs text-ink">
                          {nudge.message}
                        </p>
                      )}

                      {nudge.recommendedSnapshot.length > 0 && (
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          {nudge.recommendedSnapshot.map((person) => {
                            const badge = cfRatingBadge(person.rating);
                            return (
                              <div
                                key={person.userId}
                                className="space-y-1.5 border-2 border-ink/20 bg-panel/40 p-3 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-semibold text-title">
                                    {person.handle ? (
                                      <Link href={`/u/${person.handle}`} className="hover:text-acm">
                                        {person.name}
                                      </Link>
                                    ) : (
                                      person.name
                                    )}
                                  </span>
                                  {person.handle && (
                                    <Link href={`/u/${person.handle}`} className="text-acm-dark hover:underline">
                                      @{person.handle} →
                                    </Link>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {person.studentId && (
                                    <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-title">
                                      ID {person.studentId}
                                    </span>
                                  )}
                                  <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${badge.cls}`}>{badge.label}</span>
                                  {person.tracks.map((t) => (
                                    <span key={t} className="bg-grape/15 px-1.5 py-0.5 text-[11px] font-medium text-grape">
                                      {t}
                                    </span>
                                  ))}
                                  {person.batch != null && (
                                    <span className="bg-surface px-1.5 py-0.5 text-[11px] text-ink/80">
                                      Batch {person.batch}
                                    </span>
                                  )}
                                </div>

                                {person.reasons && person.reasons.length > 0 && (
                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                    {person.reasons.map((reason) => (
                                      <span key={reason} className="bg-sky/40 px-1.5 py-0.5 text-[10px] text-title">
                                        {reason}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {nudge.shareEmail && person.email && (
                                  <p className="pt-1">
                                    <a
                                      href={`mailto:${person.email}`}
                                      className="font-medium text-acm-dark underline hover:text-acm"
                                    >
                                      ✉ {person.email}
                                    </a>
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Window>
          </div>
        );
      })()}

      {/* Case 1: Draft notice for managers */}
      {form.status === "draft" && isManager && (
        <div className="mx-auto max-w-2xl border-2 border-amber bg-amber/20 px-4 py-3 text-xs font-semibold text-ink">
          This form is currently a DRAFT — students cannot see or submit it until you publish it in the editor.
        </div>
      )}

      {/* Case 2: Signed-in student already submitted (unless editing) */}
      {existingResponse && !form.allowMultiple && !isEditing ? (
        <div className="mx-auto max-w-2xl space-y-5">
          <Window title="ALREADY SUBMITTED ✔">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
                <span className="bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-navy">
                  SUBMITTED {dateTimeFmt.format(existingResponse.submittedAt).toUpperCase()}
                </span>
              </div>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={form.closesAt} now={now} />
              <p className="whitespace-pre-line text-sm text-ink/85">
                {form.confirmationMessage?.trim() || "You have already submitted a response for this form."}
              </p>

              <ArenaPromoCard viewer={user ? { handle: user.cfHandle } : null} formSlug={form.slug} />

              <div className="space-y-2 border-t-2 border-ink/15 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-pixel text-[9px] text-title">YOUR RECORDED ANSWERS</p>
                  {canEditExisting && (
                    <Link href={`${formPath}?edit=1`} className="btn !px-3 !py-1.5 !text-[9px]">
                      ✎ EDIT MY RESPONSE
                    </Link>
                  )}
                </div>
                <dl className="divide-y divide-ink/10 border-2 border-line bg-surface">
                  {allQuestions(form.schema)
                    .filter((q) => existingResponse.answers[q.id] !== undefined)
                    .map((q) => (
                      <div key={q.id} className="px-4 py-2.5 text-sm">
                        <dt className="text-xs font-semibold text-ink/70">{q.label}</dt>
                        <dd className="mt-0.5 whitespace-pre-line text-ink">
                          {formatAnswerValue(existingResponse.answers[q.id])}
                        </dd>
                      </div>
                    ))}
                </dl>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CopyShareButton path={formPath} />
                  <Link href="/forms" className="chip text-xs">
                    ← ALL FORMS
                  </Link>
                </div>
                {assignedTeam ? (
                  <span className="border-2 border-line/40 bg-panel px-2.5 py-1 font-pixel text-[8px] text-ink/75">
                    🔒 LOCKED TO TEAM
                  </span>
                ) : (
                  <ConfirmActionButton
                    action={deleteOwnResponseAction}
                    fields={{ responseId: existingResponse.id }}
                    label="DELETE MY RESPONSE"
                    confirmTitle="DELETE SUBMISSION"
                    confirmLabel="DELETE MY RESPONSE"
                    confirmText={`Delete your submission for "${form.title}"? Your answers will be permanently removed${state.open ? " and you can submit again while the form is open" : ""}.`}
                    danger
                  />
                )}
              </div>
            </div>
          </Window>

          {canViewTeamFinder && user && (
            <TeamFinderBoard
              seekers={teamSeekers}
              teamSize={form.schema.teamFinder?.teamSize ?? 3}
              pairingMode={form.schema.teamFinder?.pairingMode ?? "similar"}
              autoSuggest={form.schema.teamFinder?.autoSuggest !== false}
              viewerUserId={user.id}
              managerView={isManager}
            />
          )}
        </div>
      ) : !state.open && !isEditing && !(assignedTeam && state.reason === "full") ? (
        /* Case 3: Closed / Expired / Full */
        <div className="mx-auto max-w-2xl space-y-5">
          <Window title="FORM CLOSED">
            <div className="space-y-4">
              <span className={`inline-block px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={form.closesAt} now={now} />
              {form.description && <p className="whitespace-pre-line text-sm text-ink/80">{form.description}</p>}
              <p className="border-t-2 border-ink/15 pt-3 text-sm font-semibold text-signal">
                {state.reason === "full"
                  ? fullStateMessage(state.fullBy)
                  : state.reason === "expired"
                    ? `Registration closed on ${deadlineLabel}.`
                    : state.reason === "draft"
                      ? "This form is still a draft. Publish it to start collecting responses."
                      : "This form is no longer accepting responses."}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link href="/forms" className="btn btn-ghost">
                  ← BACK TO FORMS
                </Link>
                {form.access === "signed_in" && !user && (
                  <a href={signInHref} className="chip text-xs">
                    ALREADY SUBMITTED? SIGN IN TO VIEW RECEIPT
                  </a>
                )}
              </div>
            </div>
          </Window>
          {user && form.allowMultiple && userResponses.length > 0 && (
            <Window title={`YOUR SUBMISSIONS (${userResponses.length})`}>
              <ul className="space-y-3">
                {userResponses.map((r, idx) => (
                  <li
                    key={r.id}
                    className="space-y-2 border-2 border-line bg-surface p-4 shadow-[2px_2px_0_0_var(--color-shadow)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink/10 pb-2 text-xs">
                      <span className="font-pixel text-[8px] text-title">
                        SUBMISSION #{userResponses.length - idx} · {dateTimeFmt.format(r.submittedAt).toUpperCase()}
                      </span>
                      {assignedTeam ? (
                        <span className="border border-line/40 bg-panel px-2 py-0.5 font-pixel text-[7px] text-ink/75">
                          🔒 LOCKED
                        </span>
                      ) : (
                        <ConfirmActionButton
                          action={deleteOwnResponseAction}
                          fields={{ responseId: r.id }}
                          label="DELETE"
                          confirmTitle="DELETE SUBMISSION"
                          confirmLabel="DELETE SUBMISSION"
                          confirmText={`Delete your submission from ${dateTimeFmt.format(r.submittedAt)}? This cannot be undone.`}
                          danger
                        />
                      )}
                    </div>
                    <dl className="grid gap-2 sm:grid-cols-2">
                      {allQuestions(form.schema)
                        .filter((q) => r.answers[q.id] !== undefined)
                        .map((q) => (
                          <div key={q.id} className="text-xs">
                            <dt className="font-semibold text-ink/70">{q.label}</dt>
                            <dd className="mt-0.5 whitespace-pre-line text-ink">
                              {formatAnswerValue(r.answers[q.id])}
                            </dd>
                          </div>
                        ))}
                    </dl>
                  </li>
                ))}
              </ul>
            </Window>
          )}
        </div>
      ) : form.access === "signed_in" && !user ? (
        /* Case 4: Open form requiring login */
        <div className="mx-auto max-w-2xl">
          <Window title="SIGN IN REQUIRED">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
                {capInfo.badgeLabel && (
                  <span className="bg-sky px-2 py-0.5 text-xs font-semibold text-ink">
                    {capInfo.badgeLabel}
                  </span>
                )}
              </div>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={form.closesAt} now={now} />
              {form.description && <p className="whitespace-pre-line text-sm text-ink/85">{form.description}</p>}
              <p className="border-t-2 border-ink/10 pt-3 text-sm text-ink">
                Sign in with your PSUT Google account to link your registration to your student email — you&apos;ll come
                right back here to fill out the form.
              </p>
              <div className="flex flex-wrap gap-3">
                <a href={signInHref} className="btn">
                  ▶ SIGN IN WITH PSUT GOOGLE
                </a>
                <Link href="/forms" className="btn btn-ghost">
                  ← BACK TO FORMS
                </Link>
              </div>
            </div>
          </Window>
        </div>
      ) : assignedTeam && !isEditing ? (
        <div className="mx-auto max-w-2xl">
          <Window title="REGISTRATION COMPLETE ✔">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
                <span className="bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-navy">TEAM LOCKED</span>
              </div>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              <EventMetaStrip eventDetails={form.schema.eventDetails} closesAt={form.closesAt} now={now} />
              <p className="text-sm text-ink/85">
                You are officially registered as part of team <strong>{assignedTeam.name}</strong> above — you
                don&apos;t need to submit this form again.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {(canEditExisting || canFillAsLockedMember) && (
                  <Link href={`${formPath}?edit=1`} className="btn !px-3 !py-1.5 !text-[9px]">
                    {existingResponse ? "✎ EDIT MY RESPONSE" : "✎ FILL MY RESPONSE"}
                  </Link>
                )}
                <CopyShareButton path={formPath} />
                <Link href="/forms" className="chip text-xs">
                  ← ALL FORMS
                </Link>
              </div>
            </div>
          </Window>
        </div>
      ) : (
        /* Case 5: Open & Ready to Fill (or Edit)! */
        <div className="space-y-5">
          {listedByTeammate && (
            <div className="mx-auto max-w-2xl border-2 border-acm bg-phosphor/25 px-4 py-3 text-xs text-ink shadow-[2px_2px_0_0_var(--color-shadow)]">
              <p className="font-pixel text-[9px] text-title">✔ YOU&apos;RE ALREADY REGISTERED ON A TEAM</p>
              <p className="mt-1">
                You were already registered for this form by{" "}
                <strong>{listedByTeammate.submittedBy}</strong>
                {listedByTeammate.teamName ? (
                  <>
                    {" "}
                    on team <strong>&ldquo;{listedByTeammate.teamName}&rdquo;</strong>
                  </>
                ) : null}
                . You don&apos;t need to submit again.
              </p>
            </div>
          )}
          <FormRunner
            slug={form.slug}
            title={form.title}
            description={form.description}
            category={form.category}
            schema={form.schema}
            confirmationMessage={form.confirmationMessage}
            closesAt={closesAtIso}
            capacityLabel={capInfo.badgeLabel}
            initialDraft={isEditing && existingResponse ? existingResponse.answers : (engagement?.draftAnswers ?? null)}
            editingResponseId={isEditing && existingResponse ? existingResponse.id : null}
            viewer={user ? { id: user.id, name: user.name, email: user.email, handle: user.cfHandle } : null}
            arenaTeams={arenaTeamsForPrefill}
            disableDraftSave={Boolean(listedByTeammate)}
          />
          {user && form.allowMultiple && userResponses.length > 0 && (
            <div className="mx-auto max-w-2xl">
              <Window title={`YOUR SUBMISSIONS (${userResponses.length})`}>
                <ul className="space-y-3">
                  {userResponses.map((r, idx) => (
                    <li
                      key={r.id}
                      className="space-y-2 border-2 border-line bg-surface p-4 shadow-[2px_2px_0_0_var(--color-shadow)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink/10 pb-2 text-xs">
                        <span className="font-pixel text-[8px] text-title">
                          SUBMISSION #{userResponses.length - idx} · {dateTimeFmt.format(r.submittedAt).toUpperCase()}
                        </span>
                        <ConfirmActionButton
                          action={deleteOwnResponseAction}
                          fields={{ responseId: r.id }}
                          label="DELETE"
                          confirmTitle="DELETE SUBMISSION"
                          confirmLabel="DELETE SUBMISSION"
                          confirmText={`Delete your submission from ${dateTimeFmt.format(r.submittedAt)}? This cannot be undone.`}
                          danger
                        />
                      </div>
                      <dl className="grid gap-2 sm:grid-cols-2">
                        {allQuestions(form.schema)
                          .filter((q) => r.answers[q.id] !== undefined)
                          .map((q) => (
                            <div key={q.id} className="text-xs">
                              <dt className="font-semibold text-ink/70">{q.label}</dt>
                              <dd className="mt-0.5 whitespace-pre-line text-ink">
                                {formatAnswerValue(r.answers[q.id])}
                              </dd>
                            </div>
                          ))}
                      </dl>
                    </li>
                  ))}
                </ul>
              </Window>
            </div>
          )}
          {canViewTeamFinder && user && (
            <div className="mx-auto max-w-2xl">
              <TeamFinderBoard
                seekers={teamSeekers}
                teamSize={form.schema.teamFinder?.teamSize ?? 3}
                pairingMode={form.schema.teamFinder?.pairingMode ?? "similar"}
                autoSuggest={form.schema.teamFinder?.autoSuggest !== false}
                viewerUserId={user.id}
                managerView={isManager}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
