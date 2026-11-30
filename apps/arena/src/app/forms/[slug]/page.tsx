import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { dateTimeFmt } from "@/components/format";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { allQuestions, FORM_CATEGORIES, formatAnswerValue } from "@/lib/form-schema";
import { canManageForms, formAcceptingState, getFormBySlug, getUserLatestResponse } from "@/lib/forms";
import { googleConfigured } from "@/lib/google";
import { googleAuthHref, loginHref } from "@/lib/safe-next";
import { ArenaPromoCard } from "../_components/ArenaPromoCard";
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
  const existingResponse = user ? await getUserLatestResponse(form.id, user.id) : null;
  const spotsLeft = form.maxResponses != null ? Math.max(0, form.maxResponses - responseCount) : null;
  const deadlineLabel = form.closesAt ? dateTimeFmt.format(form.closesAt) : null;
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
            <span className="text-ink/75">{responseCount} response{responseCount === 1 ? "" : "s"}</span>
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

      {/* Case 1: Draft notice for managers */}
      {form.status === "draft" && isManager && (
        <div className="mx-auto max-w-2xl border-2 border-amber bg-amber/20 px-4 py-3 text-xs font-semibold text-ink">
          This form is currently a DRAFT — students cannot see or submit it until you publish it in the editor.
        </div>
      )}

      {/* Case 2: Signed-in student already submitted */}
      {existingResponse && !form.allowMultiple ? (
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

              <ArenaPromoCard viewer={user ? { handle: user.cfHandle } : null} />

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

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <CopyShareButton path={formPath} />
                <Link href="/forms" className="chip text-xs">
                  ← ALL FORMS
                </Link>
              </div>
            </div>
          </Window>
        </div>
      ) : !state.open ? (
        /* Case 3: Closed / Expired / Full */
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
        </div>
      ) : form.access === "signed_in" && !user ? (
        /* Case 4: Open form requiring login */
        <div className="mx-auto max-w-2xl">
          <Window title="SIGN IN REQUIRED">
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              </div>
              <h1 className="font-pixel text-base leading-relaxed text-title">{form.title}</h1>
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
