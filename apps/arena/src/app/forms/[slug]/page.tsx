import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { dateTimeFmt } from "@/components/format";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { cfRatingBadge } from "@/lib/form-nudge-engine";
import { allQuestions, FORM_CATEGORIES, formatAnswerValue } from "@/lib/form-schema";
import {
  canManageForms,
  formAcceptingState,
  getFormBySlug,
  getUserLatestResponse,
  listUserFormNudges,
} from "@/lib/forms";
import { CopyShareButton } from "../_components/CopyShareButton";
import { FormRunner } from "../_components/FormRunner";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const found = await getFormBySlug(slug);
  if (!found) return { title: "Form not found · PXL Arena" };
  return {
    title: `${found.form.title} · PXL Arena`,
    description: found.form.description?.slice(0, 160) ?? "PSUT ACM Chapter form",
  };
}

export default async function FormViewPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [found, user] = await Promise.all([getFormBySlug(slug), currentUser()]);
  if (!found) notFound();

  const { form, responseCount } = found;
  const isManager = await canManageForms(user);

  // Draft forms are hidden from non-managers.
  if (form.status === "draft" && !isManager) {
    notFound();
  }

  const now = new Date(await serverNow());
  const state = formAcceptingState(form, responseCount, now);
  const [existingResponse, receivedNudges] = user
    ? await Promise.all([getUserLatestResponse(form.id, user.id), listUserFormNudges(form.id, user.id)])
    : [null, []];
  const spotsLeft = form.maxResponses != null ? Math.max(0, form.maxResponses - responseCount) : null;
  const deadlineLabel = form.closesAt ? dateTimeFmt.format(form.closesAt) : null;
  const cat = FORM_CATEGORIES[form.category];

  return (
    <div className="space-y-5">
      {/* Manager quick bar */}
      {isManager && (
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2 border-2 border-line bg-panel px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-[8px] text-title">MANAGER TOOLS</span>
            <span className="bg-surface px-1.5 py-0.5 font-semibold uppercase">{form.status}</span>
            <span className="text-ink/75">{responseCount} response{responseCount === 1 ? "" : "s"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CopyShareButton path={`/forms/${form.slug}`} />
            <Link href={`/forms/${form.slug}/edit`} className="chip text-xs">
              ✎ EDIT
            </Link>
            <Link href={`/forms/${form.slug}/responses`} className="chip text-xs">
              ▤ RESPONSES
            </Link>
          </div>
        </div>
      )}

      {/* Recommended Connections received by this student */}
      {receivedNudges.length > 0 && (
        <div className="mx-auto max-w-2xl">
          <Window title="🤝 RECOMMENDED CONNECTIONS FOR YOU">
            <div className="space-y-4">
              <p className="text-xs text-ink/75">
                {receivedNudges.length === 1
                  ? "The committee recommended someone for you to connect with for this form:"
                  : `You have ${receivedNudges.length} connection recommendations for this form:`}
              </p>
              {receivedNudges.map((nudge) => (
                <div
                  key={nudge.id}
                  className="space-y-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${
                          nudge.source === "auto"
                            ? "bg-phosphor text-ink"
                            : nudge.source === "mixed"
                              ? "bg-amber text-ink"
                              : "bg-sky text-ink"
                        }`}
                      >
                        {nudge.source === "auto" ? "✨ SMART MATCH" : nudge.source === "mixed" ? "✨ MATCH" : "🤝 COMMITTEE PICK"}
                      </span>
                      <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] uppercase text-ink">
                        {nudge.mode === "mutual" ? "MUTUAL INTRO" : "RECOMMENDATION"}
                      </span>
                    </div>
                    <span className="text-[11px] text-ink/65">{dateTimeFmt.format(nudge.createdAt)}</span>
                  </div>

                  {nudge.message && (
                    <p className="whitespace-pre-line border-l-4 border-acm bg-panel/45 px-3 py-2 text-xs text-ink">
                      {nudge.message}
                    </p>
                  )}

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
                </div>
              ))}
            </div>
          </Window>
        </div>
      )}

      {/* Case 1: Draft notice for managers */}
      {form.status === "draft" && isManager && (
        <div className="mx-auto max-w-2xl border-2 border-amber bg-amber/20 px-4 py-3 text-xs font-semibold text-ink">
          This form is currently a DRAFT — students cannot see or submit it until you publish it in the editor.
        </div>
      )}

      {/* Case 2: Requires login */}
      {form.access === "signed_in" && !user ? (
        <div className="mx-auto max-w-2xl">
          <Window title="SIGN IN REQUIRED">
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              </div>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              {form.description && <p className="whitespace-pre-line text-sm text-ink/85">{form.description}</p>}
              <p className="border-t-2 border-ink/10 pt-3 text-sm text-ink">
                This form requires a PSUT Arena account so your registration is linked to your student email.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link href="/login" className="btn">
                  SIGN IN WITH PSUT GOOGLE
                </Link>
                <Link href="/forms" className="btn btn-ghost">
                  ← BACK TO FORMS
                </Link>
              </div>
            </div>
          </Window>
        </div>
      ) : existingResponse && !form.allowMultiple ? (
        /* Case 3: Signed-in student already submitted */
        <div className="mx-auto max-w-2xl">
          <Window title="ALREADY SUBMITTED ✔">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
                <span className="bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-ink">
                  SUBMITTED {dateTimeFmt.format(existingResponse.submittedAt).toUpperCase()}
                </span>
              </div>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              <p className="whitespace-pre-line text-sm text-ink/85">
                {form.confirmationMessage?.trim() || "You have already submitted a response for this form."}
              </p>

              <div className="space-y-2 border-t-2 border-ink/15 pt-4">
                <p className="font-pixel text-[9px] text-title">YOUR RECORDED ANSWERS</p>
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

              <div className="pt-2">
                <Link href="/forms" className="btn btn-ghost">
                  ← BACK TO FORMS
                </Link>
              </div>
            </div>
          </Window>
        </div>
      ) : !state.open ? (
        /* Case 4: Closed / Expired / Full */
        <div className="mx-auto max-w-2xl">
          <Window title="FORM CLOSED">
            <div className="space-y-4">
              <span className={`inline-block px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
              {form.description && <p className="whitespace-pre-line text-sm text-ink/80">{form.description}</p>}
              <p className="border-t-2 border-ink/15 pt-3 text-sm font-semibold text-signal">
                {state.reason === "full"
                  ? "This form has reached its maximum number of responses."
                  : state.reason === "expired"
                    ? `Registration closed on ${deadlineLabel}.`
                    : state.reason === "draft"
                      ? "This form is still a draft. Publish it to start collecting responses."
                      : "This form is no longer accepting responses."}
              </p>
              <Link href="/forms" className="btn btn-ghost">
                ← BACK TO FORMS
              </Link>
            </div>
          </Window>
        </div>
      ) : (
        /* Case 5: Open & Ready to Fill! */
        <FormRunner
          slug={form.slug}
          title={form.title}
          description={form.description}
          category={form.category}
          schema={form.schema}
          confirmationMessage={form.confirmationMessage}
          deadlineLabel={deadlineLabel}
          spotsLeft={spotsLeft}
          viewer={user ? { name: user.name, email: user.email, handle: user.cfHandle } : null}
        />
      )}
    </div>
  );
}
