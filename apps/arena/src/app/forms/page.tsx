import Link from "next/link";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { dateTimeFmt } from "@/components/format";
import { remainingCapacityInfo } from "@/lib/form-capacity";
import { describeDeadline, FORM_CATEGORIES, formatEventSchedule, type FormCategory } from "@/lib/form-schema";
import { formTrashDaysLeft } from "@/lib/form-trash";
import {
  canManageForms,
  formAcceptingState,
  listFormTemplates,
  listManagedForms,
  listPublicForms,
  listTrashedForms,
} from "@/lib/forms";
import { checkFeature } from "@/lib/policy";
import {
  deleteFormAction,
  deleteFormTemplateAction,
  duplicateFormAction,
  emptyFormTrashAction,
  permanentlyDeleteFormAction,
  restoreFormAction,
  saveExistingFormAsTemplateAction,
  setFormStatusAction,
} from "./actions";
import { ConfirmActionButton, CopyShareButton } from "./_components/CopyShareButton";

export const metadata = {
  title: "Forms & Events · PXL Arena",
  description: "Register for PSUT ACM contests, chapter events, memberships and trainings.",
};

const STATUS_STYLE: Record<string, string> = {
  draft: "bg-beige text-ink",
  open: "bg-phosphor text-ink",
  closed: "bg-console text-paper",
};

export default async function FormsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; view?: string }>;
}) {
  const gate = await checkFeature("forms");
  if (!gate.visible) return <FeatureUnavailable title="Forms & Events" decision={gate} />;
  const sp = await searchParams;
  const user = await currentUser();
  const isManager = await canManageForms(user);
  const nowMs = await serverNow();
  const now = new Date(nowMs);

  const categoryFilter =
    sp.category && sp.category in FORM_CATEGORIES ? (sp.category as FormCategory) : null;

  const [publicForms, managedForms, trashedForms, savedTemplates] = await Promise.all([
    listPublicForms(user?.id),
    isManager ? listManagedForms() : Promise.resolve([]),
    isManager ? listTrashedForms() : Promise.resolve([]),
    isManager ? listFormTemplates() : Promise.resolve([]),
  ]);

  const totalTrashedResponses = trashedForms.reduce((acc, f) => acc + f.responseCount, 0);

  const filteredPublic = categoryFilter
    ? publicForms.filter((f) => f.category === categoryFilter)
    : publicForms;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-pixel text-base text-title sm:text-lg">FORMS & EVENTS</h1>
          <p className="mt-1 font-term text-xl text-acm-dark">
            &gt; register for contests, memberships, trainings and chapter events.
          </p>
        </div>
        {isManager && (
          <Link href="/forms/new" className="btn">
            + NEW FORM
          </Link>
        )}
      </div>

      {/* Category Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/forms"
          className={`chip text-xs ${!categoryFilter ? "!border-acm !bg-sky/40" : ""}`}
        >
          ALL ({publicForms.length})
        </Link>
        {(Object.entries(FORM_CATEGORIES) as [FormCategory, { label: string; badge: string }][]).map(([key, meta]) => {
          const n = publicForms.filter((f) => f.category === key).length;
          return (
            <Link
              key={key}
              href={`/forms?category=${key}`}
              className={`chip text-xs ${categoryFilter === key ? "!border-acm !bg-sky/40" : ""}`}
            >
              {meta.label.toUpperCase()} ({n})
            </Link>
          );
        })}
      </div>

      {/* Open Forms Directory for Students */}
      <Window title="OPEN FORMS" tour="forms-open">
        {filteredPublic.length === 0 ? (
          <div className="space-y-2 py-4 text-center">
            <p className="font-term text-2xl text-ink/70">&gt; no open forms right now.</p>
            <p className="text-xs text-ink/65">
              {categoryFilter
                ? "Try clearing the category filter, or check back when the committee announces the next event."
                : "Check back soon for upcoming contests, trainings and chapter events!"}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {filteredPublic.map((f) => {
              const cat = FORM_CATEGORIES[f.category];
              const state = formAcceptingState(f, f.capacityCounts, now);
              const capInfo = remainingCapacityInfo(f, f.capacityCounts);
              const schedule = formatEventSchedule(f.schema?.eventDetails);
              const deadline = describeDeadline(f.closesAt, now);
              return (
                <article
                  key={f.id}
                  className="flex flex-col justify-between border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2 py-0.5 font-pixel text-[7px] uppercase ${cat.badge}`}>{cat.label}</span>
                      {f.access === "public" ? (
                        <span className="bg-sky px-1.5 py-0.5 font-pixel text-[7px] text-ink">PUBLIC</span>
                      ) : (
                        <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] text-ink">PSUT LOGIN</span>
                      )}
                      {f.submittedByMe && (
                        <span className="bg-phosphor px-1.5 py-0.5 font-pixel text-[7px] text-ink">FILLED ✔</span>
                      )}
                      {!state.open && (
                        <span className="bg-console px-1.5 py-0.5 font-pixel text-[7px] text-paper">
                          {state.reason === "full" ? "FULL" : "CLOSED"}
                        </span>
                      )}
                    </div>

                    <h2 className="mt-2.5 font-pixel text-xs leading-relaxed text-title">
                      <Link href={`/forms/${f.slug}`} className="hover:text-acm">
                        {f.title}
                      </Link>
                    </h2>

                    {schedule && (
                      <div className="mt-2 space-y-0.5 border-l-2 border-acm pl-2.5 text-xs text-ink/85">
                        {schedule.when && <p className="font-semibold">📅 {schedule.when}</p>}
                        {schedule.location && <p>📍 {schedule.location}</p>}
                      </div>
                    )}

                    {f.description && (
                      <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-xs text-ink/80">{f.description}</p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-3">
                    <div className="space-y-0.5 text-xs text-ink/75">
                      {deadline && (
                        <p
                          className={`font-semibold ${
                            deadline.urgency === "urgent"
                              ? "text-signal"
                              : deadline.urgency === "soon"
                                ? "text-amber-900 dark:text-amber"
                                : ""
                          }`}
                        >
                          ⏳ {deadline.countdown} · {deadline.label}
                        </p>
                      )}
                      {capInfo.badgeLabel && <p>{capInfo.badgeLabel}</p>}
                      {!deadline && !capInfo.badgeLabel && <p>Open for responses</p>}
                    </div>

                    <Link href={`/forms/${f.slug}`} className="chip">
                      {f.submittedByMe && !f.allowMultiple ? "VIEW RECEIPT" : state.open ? "OPEN FORM →" : "VIEW"}
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </Window>

      {/* Management Studio for Admins, Training Managers & Committee */}
      {isManager && (
        <Window title="MANAGE FORMS (COMMITTEE & TRAINING MANAGERS)" tour="forms-manage">
          {managedForms.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink/80">
                No forms created yet. Build a contest registration, event RSVP, or membership form in minutes.
              </p>
              <Link href="/forms/new" className="btn">
                + CREATE FIRST FORM
              </Link>
            </div>
          ) : (
            <ul className="space-y-3">
              {managedForms.map((f) => {
                const cat = FORM_CATEGORIES[f.category];
                return (
                  <li
                    key={f.id}
                    className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-48 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${STATUS_STYLE[f.status]}`}>
                            {f.status}
                          </span>
                          <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${cat.badge}`}>
                            {cat.label}
                          </span>
                          <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                            {f.access === "public" ? "PUBLIC" : "PSUT LOGIN"}
                          </span>
                          {!f.listed && (
                            <span className="bg-amber px-1.5 py-0.5 font-pixel text-[7px] text-ink">UNLISTED</span>
                          )}
                        </div>

                        <h3 className="mt-2 text-sm font-semibold text-title">
                          <Link href={`/forms/${f.slug}/edit`} className="hover:text-acm">
                            {f.title}
                          </Link>
                        </h3>
                        <p className="mt-0.5 text-xs text-ink/70">
                          <code>/forms/{f.slug}</code> ·{" "}
                          <strong>
                            {f.responseCount} response{f.responseCount === 1 ? "" : "s"}
                          </strong>
                          {f.maxResponses != null ? ` / ${f.maxResponses}` : ""}
                          {(f.maxUsers != null || f.userCount !== f.responseCount) && (
                            <>
                              {" · "}
                              <strong>
                                {f.userCount} participant{f.userCount === 1 ? "" : "s"}
                              </strong>
                              {f.maxUsers != null ? ` / ${f.maxUsers}` : ""}
                            </>
                          )}
                          {f.declinedCount > 0 && (
                            <>
                              {" · "}
                              {f.declinedCount} declined
                              {!f.reopenOnDecline && (f.maxResponses != null || f.maxUsers != null)
                                ? " (held in cap)"
                                : ""}
                            </>
                          )}
                          {f.creatorHandle || f.creatorName ? ` · by ${f.creatorHandle ?? f.creatorName}` : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/forms/${f.slug}/edit`} className="chip text-xs">
                          ✎ EDIT
                        </Link>
                        <Link href={`/forms/${f.slug}/responses`} className="chip text-xs">
                          ▤ RESPONSES ({f.responseCount})
                        </Link>
                        <CopyShareButton path={`/forms/${f.slug}`} />
                        <Link href={`/forms/${f.slug}`} className="chip text-xs">
                          OPEN ↗
                        </Link>
                        {f.status !== "open" ? (
                          <ConfirmActionButton
                            action={setFormStatusAction}
                            fields={{ id: f.id, status: "open" }}
                            label="PUBLISH"
                          />
                        ) : (
                          <ConfirmActionButton
                            action={setFormStatusAction}
                            fields={{ id: f.id, status: "closed" }}
                            label="CLOSE"
                            confirmText={`Close "${f.title}"? Students will no longer be able to submit responses.`}
                            undoAction={setFormStatusAction}
                            undoFields={{ id: f.id, status: "open" }}
                            undoMessage={`Closed "${f.title}".`}
                            undoLabel="REOPEN"
                          />
                        )}
                        <ConfirmActionButton
                          action={duplicateFormAction}
                          fields={{ id: f.id }}
                          label="⧉ DUPLICATE"
                        />
                        <ConfirmActionButton
                          action={saveExistingFormAsTemplateAction}
                          fields={{ id: f.id }}
                          label="★ SAVE TEMPLATE"
                        />
                        <ConfirmActionButton
                          action={deleteFormAction}
                          fields={{ id: f.id }}
                          label="MOVE TO TRASH"
                          confirmText={`Move "${f.title}" (${f.responseCount} response${f.responseCount === 1 ? "" : "s"}) to Trash? You can restore it from Trash.`}
                          danger
                          undoAction={restoreFormAction}
                          undoFields={{ id: f.id }}
                          undoMessage={`Moved "${f.title}" to Trash.`}
                          undoLabel="UNDO"
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Window>
      )}

      {/* Trash Bin for Soft-Deleted Forms */}
      {isManager && (
        <Window title={`TRASH (${trashedForms.length})`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink/75">
              Deleted forms stay in Trash for <strong>1 year</strong> before being automatically permanently removed. Restore a form at any time to bring back its link and responses.
            </p>
            {trashedForms.length > 0 && (
              <ConfirmActionButton
                action={emptyFormTrashAction}
                fields={{}}
                label="EMPTY TRASH"
                confirmText={`Permanently delete all ${trashedForms.length} form${trashedForms.length === 1 ? "" : "s"} and ${totalTrashedResponses} response${totalTrashedResponses === 1 ? "" : "s"} in Trash? This cannot be undone.`}
                danger
              />
            )}
          </div>

          {trashedForms.length === 0 ? (
            <div className="border-2 border-dashed border-ink/25 bg-surface p-4 text-xs text-ink/70">
              Trash is empty. Forms you delete will appear here for 1 year before being permanently removed.
            </div>
          ) : (
            <ul className="space-y-3">
              {trashedForms.map((f) => {
                const cat = FORM_CATEGORIES[f.category];
                const daysLeft = f.deletedAt ? formTrashDaysLeft(f.deletedAt, nowMs) : 0;
                const deleterLabel = f.deleterHandle ?? f.deleterName;
                return (
                  <li
                    key={f.id}
                    className="border-2 border-line/70 bg-surface/80 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-48 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] uppercase text-white">
                            TRASHED
                          </span>
                          <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${STATUS_STYLE[f.status]}`}>
                            {f.status}
                          </span>
                          <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${cat.badge}`}>
                            {cat.label}
                          </span>
                        </div>

                        <h3 className="mt-2 text-sm font-semibold text-title">{f.title}</h3>
                        <p className="mt-0.5 text-xs text-ink/70">
                          <code>/forms/{f.slug}</code> ·{" "}
                          <strong>
                            {f.responseCount} response{f.responseCount === 1 ? "" : "s"}
                          </strong>
                          {f.maxResponses != null ? ` / ${f.maxResponses}` : ""}
                          {f.deletedAt ? ` · Trashed ${dateTimeFmt.format(f.deletedAt)}` : ""}
                          {deleterLabel ? ` by ${deleterLabel}` : ""}
                          {" · "}
                          <span className={daysLeft <= 14 ? "font-semibold text-signal" : ""}>
                            {daysLeft === 0
                              ? "Scheduled for permanent deletion"
                              : `Auto-deletes in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <ConfirmActionButton
                          action={restoreFormAction}
                          fields={{ id: f.id }}
                          label="↩ RESTORE"
                        />
                        <ConfirmActionButton
                          action={permanentlyDeleteFormAction}
                          fields={{ id: f.id }}
                          label="DELETE FOREVER"
                          confirmText={`Permanently delete "${f.title}" and all ${f.responseCount} response${f.responseCount === 1 ? "" : "s"}? This cannot be undone.`}
                          danger
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Window>
      )}

      {/* Saved Reusable Templates for Form Managers */}
      {isManager && (
        <Window title="REUSABLE TEMPLATES" tour="forms-templates">
          <p className="mb-4 text-xs text-ink/75">
            Start new events in seconds without rebuilding questions. Click <strong>★ SAVE TEMPLATE</strong> on any form (or inside the builder) to add it here.
          </p>
          {savedTemplates.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-dashed border-ink/25 bg-surface p-4 text-xs text-ink/75">
              <span>No custom club templates saved yet — 4 built-in starter templates are already available in New Form.</span>
              <Link href="/forms/new" className="chip text-xs">
                BROWSE STARTERS →
              </Link>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {savedTemplates.map((t) => {
                const cat = FORM_CATEGORIES[t.category];
                const qCount = t.schema.sections.reduce((acc, s) => acc + s.questions.length, 0);
                return (
                  <div
                    key={t.id}
                    className="flex flex-col justify-between border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${cat.badge}`}>{cat.label}</span>
                        <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                          {qCount} Q{qCount === 1 ? "" : "S"} · {t.schema.sections.length} SEC
                        </span>
                      </div>
                      <h3 className="mt-2 text-sm font-semibold text-title">{t.name}</h3>
                      {t.blurb && <p className="mt-1 line-clamp-2 text-xs text-ink/75">{t.blurb}</p>}
                      {(t.creatorHandle || t.creatorName) && (
                        <p className="mt-1.5 text-xs text-ink/60">Saved by {t.creatorHandle ?? t.creatorName}</p>
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-3">
                      <Link href={`/forms/new?template=${t.id}`} className="chip text-xs">
                        USE TEMPLATE →
                      </Link>
                      <ConfirmActionButton
                        action={deleteFormTemplateAction}
                        fields={{ id: t.id }}
                        label="DELETE"
                        confirmText={`Delete template "${t.name}"? Existing forms created from it are not affected.`}
                        danger
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Window>
      )}
    </div>
  );
}
