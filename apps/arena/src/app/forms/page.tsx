import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { dateTimeFmt } from "@/components/format";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, FilterBar, PageHeader, type BadgeTone } from "@/components/ui";
import { Window } from "@pxl/ui/window";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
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
import { confirmFormStatus } from "@/lib/state-confirm";
import { ConfirmActionButton, CopyShareButton } from "./_components/CopyShareButton";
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

export const metadata = {
  title: "Forms & Events · PXL Arena",
  description: "Register for PSUT ACM contests, chapter events, memberships and trainings.",
};

type FormsView = "open" | "manage" | "templates" | "trash";

const STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  open: "success",
  closed: "neutral",
};

const CATEGORY_TONE: Record<FormCategory, BadgeTone> = {
  contest: "danger",
  event: "accent",
  membership: "info",
  training: "success",
  other: "neutral",
};

const VALID_VIEWS = new Set<FormsView>(["open", "manage", "templates", "trash"]);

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

  const requestedView = typeof sp.view === "string" && VALID_VIEWS.has(sp.view as FormsView) ? (sp.view as FormsView) : "open";
  const view: FormsView = isManager ? requestedView : "open";

  const categoryFilter =
    sp.category && Object.hasOwn(FORM_CATEGORIES, sp.category) ? (sp.category as FormCategory) : null;

  // Fetch only the active tab's rows to keep Postgres/RAM lean.
  const [publicForms, managedForms, trashedForms, savedTemplates] = await Promise.all([
    view === "open" ? listPublicForms(user?.id) : Promise.resolve([]),
    isManager && view === "manage" ? listManagedForms() : Promise.resolve([]),
    isManager && view === "trash" ? listTrashedForms() : Promise.resolve([]),
    isManager && view === "templates" ? listFormTemplates() : Promise.resolve([]),
  ]);

  const totalTrashedResponses = trashedForms.reduce((acc, f) => acc + f.responseCount, 0);

  const filteredPublic = categoryFilter
    ? publicForms.filter((f) => f.category === categoryFilter)
    : publicForms;

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="Forms & Events" decision={gate} />
      <PageHeader
        title="Forms & Events"
        subtitle="Register for contests, memberships, trainings, and chapter events."
        actions={
          isManager && gate.writable ? (
            <ButtonLink href="/forms/new" variant="primary" size="sm">
              + New form
            </ButtonLink>
          ) : undefined
        }
      />

      {isManager && (
        <Tabs
          label="Forms views"
          tabs={[
            {
              icon: "📋",
              label: "Open Forms",
              href: "/forms",
              current: view === "open",
              count: view === "open" ? publicForms.length : undefined,
            },
            {
              icon: "⚙",
              label: "Manage Forms",
              href: "/forms?view=manage",
              current: view === "manage",
              count: view === "manage" ? managedForms.length : undefined,
            },
            {
              icon: "★",
              label: "Templates",
              href: "/forms?view=templates",
              current: view === "templates",
              count: view === "templates" ? savedTemplates.length : undefined,
            },
            {
              icon: "🗑",
              label: "Trash",
              href: "/forms?view=trash",
              current: view === "trash",
              count: view === "trash" ? trashedForms.length : undefined,
            },
          ]}
        />
      )}

      {/* Member View: Open Forms Directory */}
      {view === "open" && (
        <div className="space-y-4">
          <FilterBar className="items-center">
            <div role="group" aria-label="Filter forms by category" className="flex flex-wrap items-center gap-2">
              <Link
                href="/forms"
                aria-current={!categoryFilter ? "page" : undefined}
                className={`inline-flex min-h-8 items-center gap-1 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                  !categoryFilter
                    ? "border-control bg-acm text-white"
                    : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                }`}
              >
                All ({publicForms.length})
              </Link>
              {(Object.entries(FORM_CATEGORIES) as [FormCategory, { label: string; badge: string }][]).map(([key, meta]) => {
                const n = publicForms.filter((f) => f.category === key).length;
                const active = categoryFilter === key;
                return (
                  <Link
                    key={key}
                    href={`/forms?category=${key}`}
                    aria-current={active ? "page" : undefined}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                      active
                        ? "border-control bg-acm text-white"
                        : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                    }`}
                  >
                    {meta.label} ({n})
                  </Link>
                );
              })}
            </div>
          </FilterBar>

          <Window title={`Open Forms (${filteredPublic.length})`} tour="forms-open">
            {filteredPublic.length === 0 ? (
              <div className="space-y-2 py-4 text-center">
                <p className="text-sm font-semibold text-title">No open forms right now.</p>
                <p className="text-xs text-ink/70">
                  {categoryFilter
                    ? "Try clearing the category filter, or check back when the committee announces the next event."
                    : "Check back soon for upcoming contests, trainings, and chapter events!"}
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
                      className="flex flex-col justify-between rounded-[2px] border-2 border-line-soft bg-surface p-4 shadow-[var(--shadow-pixel-sm)] transition-colors hover:border-control"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={CATEGORY_TONE[f.category] ?? "neutral"}>{cat.label}</Badge>
                          <Badge tone={f.access === "public" ? "info" : "neutral"}>
                            {f.access === "public" ? "Public" : "PSUT login"}
                          </Badge>
                          {f.submittedByMe && <Badge tone="success">Filled ✔</Badge>}
                          {!state.open && (
                            <Badge tone="neutral">{state.reason === "full" ? "Full" : "Closed"}</Badge>
                          )}
                        </div>

                        <h2 className="mt-2.5 font-pixel text-xs leading-relaxed text-title">
                          <Link href={`/forms/${f.slug}`} className="hover:underline">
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

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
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

                        <ButtonLink
                          href={`/forms/${f.slug}`}
                          variant={state.open && !f.submittedByMe ? "primary" : "secondary"}
                          size="sm"
                        >
                          {f.submittedByMe && !f.allowMultiple ? "View receipt" : state.open ? "Open form →" : "View"}
                        </ButtonLink>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </Window>
        </div>
      )}

      {/* Organizer View: Manage Forms */}
      {isManager && view === "manage" && (
        <Window title={`Manage Forms (${managedForms.length})`} tour="forms-manage">
          {managedForms.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink/80">
                No forms created yet. Build a contest registration, event RSVP, or membership form in minutes.
              </p>
              {gate.writable && (
                <ButtonLink href="/forms/new" variant="primary" size="sm">
                  + Create first form
                </ButtonLink>
              )}
            </div>
          ) : (
            <ul className="space-y-3">
              {managedForms.map((f) => {
                const cat = FORM_CATEGORIES[f.category];
                return (
                  <li
                    key={f.id}
                    className="rounded-[2px] border-2 border-line-soft bg-surface p-4 shadow-[var(--shadow-pixel-sm)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={STATUS_TONE[f.status] ?? "neutral"} className="uppercase">
                            {f.status}
                          </Badge>
                          <Badge tone={CATEGORY_TONE[f.category] ?? "neutral"}>{cat.label}</Badge>
                          <Badge tone="neutral">{f.access === "public" ? "Public" : "PSUT login"}</Badge>
                          {!f.listed && <Badge tone="warning">Unlisted</Badge>}
                        </div>

                        <h3 className="mt-2 text-sm font-semibold text-title">
                          <Link href={gate.writable ? `/forms/${f.slug}/edit` : `/forms/${f.slug}/responses`} className="hover:underline">
                            {f.title}
                          </Link>
                        </h3>
                        <p className="mt-0.5 text-xs text-ink/70">
                          <code className="break-all">/forms/{f.slug}</code> ·{" "}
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
                        {gate.writable && (
                          <ButtonLink href={`/forms/${f.slug}/edit`} variant="primary" size="sm">
                            ✎ Edit
                          </ButtonLink>
                        )}
                        <ButtonLink href={`/forms/${f.slug}/responses`} variant={gate.writable ? "secondary" : "primary"} size="sm">
                          ▤ Responses ({f.responseCount})
                        </ButtonLink>
                        <CopyShareButton path={`/forms/${f.slug}`} />
                        <ButtonLink href={`/forms/${f.slug}`} variant="ghost" size="sm">
                          Open ↗
                        </ButtonLink>
                      </div>
                    </div>

                    {gate.writable && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
                        {f.status !== "open" ? (() => {
                          const copy = confirmFormStatus({ formTitle: f.title, next: "open" });
                          return (
                            <ConfirmActionButton
                              action={setFormStatusAction}
                              fields={{ id: f.id, status: "open" }}
                              label="PUBLISH"
                              confirmTitle={copy.title}
                              confirmText={copy.message}
                              confirmLabel={copy.confirmLabel}
                              confirmDanger={copy.danger}
                            />
                          );
                        })() : (() => {
                          const copy = confirmFormStatus({
                            formTitle: f.title,
                            next: "closed",
                            autoCreateTeamsOnClose: f.autoCreateTeamsOnClose,
                          });
                          return (
                            <ConfirmActionButton
                              action={setFormStatusAction}
                              fields={{ id: f.id, status: "closed" }}
                              label="CLOSE"
                              confirmTitle={copy.title}
                              confirmText={copy.message}
                              confirmLabel={copy.confirmLabel}
                              confirmDanger={copy.danger}
                              undoAction={setFormStatusAction}
                              undoFields={{ id: f.id, status: "open" }}
                              undoMessage={`Closed "${f.title}".`}
                              undoLabel="REOPEN"
                            />
                          );
                        })()}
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
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Window>
      )}

      {/* Organizer View: Reusable Templates */}
      {isManager && view === "templates" && (
        <Window title={`Reusable Templates (${savedTemplates.length})`} tour="forms-templates">
          <p className="mb-4 text-xs text-ink/75">
            Start new events in seconds without rebuilding questions. Click <strong>★ SAVE TEMPLATE</strong> on any form (or inside the builder) to add it here.
          </p>
          {savedTemplates.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-dashed border-line-soft bg-surface p-4 text-xs text-ink/75">
              <span>No custom club templates saved yet — 4 built-in starter templates are already available in New Form.</span>
              {gate.writable && (
                <ButtonLink href="/forms/new" variant="secondary" size="sm">
                  Browse starters →
                </ButtonLink>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {savedTemplates.map((t) => {
                const cat = FORM_CATEGORIES[t.category];
                const qCount = t.schema.sections.reduce((acc, s) => acc + s.questions.length, 0);
                return (
                  <div
                    key={t.id}
                    className="flex flex-col justify-between rounded-[2px] border-2 border-line-soft bg-surface p-4 shadow-[var(--shadow-pixel-sm)]"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={CATEGORY_TONE[t.category] ?? "neutral"}>{cat.label}</Badge>
                        <Badge tone="neutral">
                          {qCount} Q{qCount === 1 ? "" : "s"} · {t.schema.sections.length} sec
                        </Badge>
                      </div>
                      <h3 className="mt-2 text-sm font-semibold text-title">{t.name}</h3>
                      {t.blurb && <p className="mt-1 line-clamp-2 text-xs text-ink/75">{t.blurb}</p>}
                      {(t.creatorHandle || t.creatorName) && (
                        <p className="mt-1.5 text-xs text-ink/60">Saved by {t.creatorHandle ?? t.creatorName}</p>
                      )}
                    </div>
                    {gate.writable && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
                        <ButtonLink href={`/forms/new?template=${t.id}`} variant="secondary" size="sm">
                          Use template →
                        </ButtonLink>
                        <ConfirmActionButton
                          action={deleteFormTemplateAction}
                          fields={{ id: t.id }}
                          label="DELETE"
                          confirmText={`Delete template "${t.name}"? Existing forms created from it are not affected.`}
                          danger
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Window>
      )}

      {/* Organizer View: Trash Bin */}
      {isManager && view === "trash" && (
        <Window title={`Trash (${trashedForms.length})`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink/75">
              Deleted forms stay in Trash for <strong>1 year</strong> before being automatically permanently removed. Restore a form at any time to bring back its link and responses.
            </p>
            {gate.writable && trashedForms.length > 0 && (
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
            <div className="rounded-[2px] border-2 border-dashed border-line-soft bg-surface p-4 text-xs text-ink/70">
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
                    className="rounded-[2px] border-2 border-line-soft bg-surface/85 p-4 shadow-[var(--shadow-pixel-sm)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="danger">Trashed</Badge>
                          <Badge tone={STATUS_TONE[f.status] ?? "neutral"} className="uppercase">
                            {f.status}
                          </Badge>
                          <Badge tone={CATEGORY_TONE[f.category] ?? "neutral"}>{cat.label}</Badge>
                        </div>

                        <h3 className="mt-2 text-sm font-semibold text-title">{f.title}</h3>
                        <p className="mt-0.5 text-xs text-ink/70">
                          <code className="break-all">/forms/{f.slug}</code> ·{" "}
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

                      {gate.writable && (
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
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Window>
      )}
    </div>
  );
}
