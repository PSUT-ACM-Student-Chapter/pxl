import Link from "next/link";
import { notFound } from "next/navigation";
import { dateTimeFmt } from "@/components/format";
import { serverNow } from "@/lib/clock";
import { computeFormAnalytics } from "@/lib/form-analytics";
import { FORM_CATEGORIES } from "@/lib/form-schema";
import {
  formAcceptingState,
  getFormBySlug,
  listFormEngagements,
  listFormResponses,
  listTeamSeekers,
  requireFormManager,
} from "@/lib/forms";
import { dayKey } from "@/lib/scoring";
import { setFormStatusAction } from "../../actions";
import { ConfirmActionButton, CopyShareButton } from "../../_components/CopyShareButton";
import { ResponsesView } from "../../_components/ResponsesView";

export const metadata = {
  title: "Form Responses · PXL Arena",
};

export default async function FormResponsesPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireFormManager();
  const { slug } = await params;
  const found = await getFormBySlug(slug);
  if (!found) notFound();

  const { form, responseCount } = found;
  const [responses, engagements, teamSeekers] = await Promise.all([
    listFormResponses(form.id),
    listFormEngagements(form.id),
    form.schema.teamFinder?.enabled ? listTeamSeekers(form.id, { includeTeammateContacts: true }) : Promise.resolve([]),
  ]);
  const nowMs = await serverNow();
  const now = new Date(nowMs);
  const accepting = formAcceptingState(form, responseCount, now);
  const cat = FORM_CATEGORIES[form.category];

  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const last24hCount = responses.filter((r) => r.submittedAt.getTime() >= dayAgo).length;

  const statusMeta = accepting.open
    ? { label: "Accepting responses", tone: "open" as const }
    : accepting.reason === "draft"
      ? { label: "Draft (hidden)", tone: "draft" as const }
      : accepting.reason === "full"
        ? { label: "Full (cap reached)", tone: "warn" as const }
        : accepting.reason === "expired"
          ? { label: "Closed (deadline passed)", tone: "warn" as const }
          : { label: "Closed", tone: "closed" as const };

  const serialized = responses.map((r) => ({
    id: r.id,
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
  }));

  const analytics = computeFormAnalytics(form.schema, serialized, {
    category: form.category,
    nowMs,
  });

  const submittedUserIds = new Set(responses.map((r) => r.userId).filter((id): id is string => Boolean(id)));
  const serializedEngagements = engagements.map((e) => ({
    id: e.id,
    userId: e.userId,
    stage: submittedUserIds.has(e.userId) ? ("submitted" as const) : e.stage,
    answeredCount: e.answeredCount,
    totalQuestions: e.totalQuestions,
    lastSectionTitle: e.lastSectionTitle,
    openedLabel: dateTimeFmt.format(e.openedAt),
    lastActiveLabel: dateTimeFmt.format(e.lastActiveAt),
    userHandle: e.userHandle,
    userName: e.userName,
    userEmail: e.userEmail,
  }));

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
            {form.status !== "open" ? (
              <ConfirmActionButton
                action={setFormStatusAction}
                fields={{ id: form.id, status: "open" }}
                label="PUBLISH"
              />
            ) : (
              <ConfirmActionButton
                action={setFormStatusAction}
                fields={{ id: form.id, status: "closed" }}
                label="CLOSE FORM"
              />
            )}
          </div>
        </div>
      </div>

      <ResponsesView
        formId={form.id}
        formTitle={form.title}
        formCategory={form.category}
        slug={form.slug}
        schema={form.schema}
        responses={serialized}
        analytics={analytics}
        engagements={serializedEngagements}
        teamSeekers={teamSeekers}
        stats={{
          statusLabel: statusMeta.label,
          statusTone: statusMeta.tone,
          maxResponses: form.maxResponses,
          deadlineLabel: form.closesAt ? dateTimeFmt.format(form.closesAt) : null,
          last24hCount,
          latestLabel: responses[0] ? dateTimeFmt.format(responses[0].submittedAt) : null,
        }}
      />
    </div>
  );
}
