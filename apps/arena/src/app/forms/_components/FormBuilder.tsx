"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  detectFlowIssues,
  FORM_CATEGORIES,
  FORM_TEMPLATES,
  makeId,
  QUESTION_TYPES,
  slugifyFormTitle,
  type BranchTarget,
  type FormAccess,
  type FormCategory,
  type FormQuestion,
  type FormSchema,
  type FormSection,
  type FormStatus,
  type FormTemplate,
  type QuestionType,
  type VisibilityOperator,
} from "@/lib/form-schema";
import { saveFormAction, saveFormTemplateAction } from "../actions";
import { CopyShareButton } from "./CopyShareButton";
import { DateTimeField } from "./DateTimeField";
import { FormRunner } from "./FormRunner";

export type InitialFormData = {
  id?: string;
  slug: string;
  title: string;
  description: string;
  category: FormCategory;
  status: FormStatus;
  access: FormAccess;
  listed: boolean;
  allowMultiple: boolean;
  maxResponses: number | null;
  closesAt: string; // Amman datetime-local string or ""
  confirmationMessage: string;
  schema: FormSchema;
};

type BuilderTab = "questions" | "settings" | "preview";

function cloneSchema(schema: FormSchema): FormSchema {
  return JSON.parse(JSON.stringify(schema)) as FormSchema;
}

function defaultQuestion(type: QuestionType = "short_text"): FormQuestion {
  const base: FormQuestion = {
    id: makeId("q"),
    type,
    label: "",
    required: false,
  };
  if (QUESTION_TYPES[type].hasOptions) {
    base.options = [
      { id: makeId("opt"), label: "Option 1" },
      { id: makeId("opt"), label: "Option 2" },
    ];
  }
  if (type === "linear_scale") {
    base.min = 1;
    base.max = 5;
  }
  return base;
}

function branchToString(target: BranchTarget | undefined): string {
  if (!target || target === "continue") return "continue";
  if (target === "submit") return "submit";
  return `goto:${target.goto}`;
}

function stringToBranch(val: string): BranchTarget {
  if (val === "submit") return "submit";
  if (val.startsWith("goto:")) return { goto: val.slice(5) };
  return "continue";
}

function branchPillLabel(target: BranchTarget | undefined, sections: FormSection[]): string | null {
  if (!target || target === "continue") return null;
  if (target === "submit") return "→ Submit form";
  const idx = sections.findIndex((s) => s.id === target.goto);
  if (idx === -1) return "→ (deleted section)";
  const title = sections[idx].title.trim();
  return `→ Section ${idx + 1}${title ? `: ${title}` : ""}`;
}

export function FormBuilder({
  initial,
  isNew = false,
  responseCount = 0,
  savedTemplates = [],
  initialTemplateId = "blank",
}: {
  initial: InitialFormData;
  isNew?: boolean;
  responseCount?: number;
  savedTemplates?: FormTemplate[];
  initialTemplateId?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<BuilderTab>("questions");
  const [splitPreview, setSplitPreview] = useState(false);

  const [formId, setFormId] = useState<string | undefined>(initial.id);
  const [title, setTitle] = useState(initial.title);
  const [slug, setSlug] = useState(initial.slug);
  const [savedSlug, setSavedSlug] = useState(initial.slug);
  const [slugTouched, setSlugTouched] = useState(!isNew && Boolean(initial.slug));
  const [description, setDescription] = useState(initial.description);
  const [category, setCategory] = useState<FormCategory>(initial.category);
  const [status, setStatus] = useState<FormStatus>(initial.status);
  const [savedStatus, setSavedStatus] = useState<FormStatus>(initial.status);
  const [access, setAccess] = useState<FormAccess>(initial.access);
  const [listed, setListed] = useState(initial.listed);
  const [allowMultiple, setAllowMultiple] = useState(initial.allowMultiple);
  const [notifyMembers, setNotifyMembers] = useState(false);
  const [forceEmail, setForceEmail] = useState(false);
  const [maxResponses, setMaxResponses] = useState<string>(
    initial.maxResponses != null ? String(initial.maxResponses) : "",
  );
  const [closesAt, setClosesAt] = useState(initial.closesAt);
  const [confirmationMessage, setConfirmationMessage] = useState(initial.confirmationMessage);
  const [schema, setSchema] = useState<FormSchema>(() => cloneSchema(initial.schema));
  const [activeTemplate, setActiveTemplate] = useState<string>(isNew ? initialTemplateId : "");
  const [showTemplates, setShowTemplates] = useState<boolean>(isNew && initialTemplateId === "blank");
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(
    initial.schema.sections[0]?.questions[0]?.id ?? null,
  );
  const [dragInfo, setDragInfo] = useState<{ secIdx: number; qIdx: number } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const allTemplates = [...savedTemplates, ...FORM_TEMPLATES];
  const flowIssues = detectFlowIssues(schema.sections);
  const effectiveSlug = slug || slugifyFormTitle(title) || "my-form";
  const allQs = schema.sections.flatMap((s) => s.questions);

  function markDirty() {
    setDirty(true);
    setMessage(null);
  }

  function applyTemplate(templateId: string) {
    const tpl = allTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    const cloned = cloneSchema(tpl.schema);
    setActiveTemplate(tpl.id);
    setTitle(tpl.title);
    if (!slugTouched) setSlug(slugifyFormTitle(tpl.title));
    setDescription(tpl.description);
    setCategory(tpl.category);
    setAccess(tpl.access);
    setConfirmationMessage(tpl.confirmationMessage);
    setSchema(cloned);
    setActiveQuestionId(cloned.sections[0]?.questions[0]?.id ?? null);
    setShowTemplates(false);
    markDirty();
  }

  function handleSaveAsTemplate() {
    setMoreOpen(false);
    const suggested = title.trim() ? `${title.trim()} Template` : "New Club Template";
    const name = window.prompt("Template name (reusable by admins, training managers & committee):", suggested);
    if (!name || !name.trim()) return;
    setMessage(null);
    startTransition(async () => {
      const res = await saveFormTemplateAction({
        name: name.trim(),
        blurb: description.trim().split("\n")[0]?.slice(0, 160) || undefined,
        category,
        access,
        title: title.trim() || name.trim(),
        description,
        confirmationMessage,
        schema,
      });
      if (!res.ok) {
        setMessage({ kind: "error", text: res.error });
      } else {
        setMessage({ kind: "ok", text: `Saved reusable template "${name.trim()}"!` });
      }
    });
  }

  function updateSection(secIdx: number, updater: (s: FormSection) => FormSection) {
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => (i === secIdx ? updater(s) : s)),
    }));
    markDirty();
  }

  function addSection() {
    const q = defaultQuestion("short_text");
    const newSec: FormSection = {
      id: makeId("sec"),
      title: `Section ${schema.sections.length + 1}`,
      description: "",
      afterAction: "continue",
      questions: [q],
    };
    setSchema((prev) => ({ ...prev, sections: [...prev.sections, newSec] }));
    setActiveQuestionId(q.id);
    markDirty();
  }

  function moveSection(secIdx: number, dir: -1 | 1) {
    const target = secIdx + dir;
    if (target < 0 || target >= schema.sections.length) return;
    setSchema((prev) => {
      const next = [...prev.sections];
      [next[secIdx], next[target]] = [next[target], next[secIdx]];
      return { ...prev, sections: next };
    });
    markDirty();
  }

  function deleteSection(secIdx: number) {
    if (schema.sections.length <= 1) return;
    const removedId = schema.sections[secIdx].id;
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections
        .filter((_, i) => i !== secIdx)
        .map((s) => ({
          ...s,
          afterAction: typeof s.afterAction === "object" && s.afterAction.goto === removedId ? "continue" : s.afterAction,
          questions: s.questions.map((q) => ({
            ...q,
            options: q.options?.map((o) =>
              typeof o.next === "object" && o.next.goto === removedId ? { ...o, next: "continue" as const } : o,
            ),
          })),
        })),
    }));
    markDirty();
  }

  function addQuestion(secIdx: number, type: QuestionType = "short_text") {
    const q = defaultQuestion(type);
    updateSection(secIdx, (s) => ({ ...s, questions: [...s.questions, q] }));
    setActiveQuestionId(q.id);
  }

  function updateQuestion(secIdx: number, qIdx: number, updater: (q: FormQuestion) => FormQuestion) {
    updateSection(secIdx, (s) => ({
      ...s,
      questions: s.questions.map((q, i) => (i === qIdx ? updater(q) : q)),
    }));
  }

  function moveQuestion(secIdx: number, qIdx: number, dir: -1 | 1) {
    updateSection(secIdx, (s) => {
      const target = qIdx + dir;
      if (target < 0 || target >= s.questions.length) return s;
      const next = [...s.questions];
      [next[qIdx], next[target]] = [next[target], next[qIdx]];
      return { ...s, questions: next };
    });
  }

  function reorderQuestion(secIdx: number, fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx) return;
    updateSection(secIdx, (s) => {
      const next = [...s.questions];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...s, questions: next };
    });
  }

  function duplicateQuestion(secIdx: number, qIdx: number) {
    const orig = schema.sections[secIdx]?.questions[qIdx];
    if (!orig) return;
    const copy: FormQuestion = {
      ...JSON.parse(JSON.stringify(orig)),
      id: makeId("q"),
      options: orig.options?.map((o) => ({ ...o, id: makeId("opt") })),
    };
    updateSection(secIdx, (s) => {
      const next = [...s.questions];
      next.splice(qIdx + 1, 0, copy);
      return { ...s, questions: next };
    });
    setActiveQuestionId(copy.id);
  }

  function deleteQuestion(secIdx: number, qIdx: number) {
    const removedId = schema.sections[secIdx].questions[qIdx]?.id;
    setSchema((prev) => ({
      ...prev,
      sections: prev.sections.map((s, si) => ({
        ...s,
        questions: s.questions
          .filter((_, qi) => !(si === secIdx && qi === qIdx))
          .map((q) => (q.visibilityRule?.questionId === removedId ? { ...q, visibilityRule: undefined } : q)),
      })),
    }));
    if (activeQuestionId === removedId) setActiveQuestionId(null);
    markDirty();
  }

  function handleSave(overrideStatus?: FormStatus) {
    setMessage(null);
    const nextStatus = overrideStatus ?? status;
    const parsedMax = maxResponses.trim() ? Number(maxResponses.trim()) : null;
    if (parsedMax !== null && (!Number.isInteger(parsedMax) || parsedMax < 1)) {
      setMessage({ kind: "error", text: "Max responses must be a positive whole number." });
      setTab("settings");
      return;
    }

    startTransition(async () => {
      const res = await saveFormAction({
        id: formId,
        title,
        slug: slugTouched ? slug : undefined,
        description,
        category,
        status: nextStatus,
        access,
        listed,
        allowMultiple,
        maxResponses: parsedMax,
        closesAt: closesAt || undefined,
        confirmationMessage,
        notifyMembers,
        forceEmail,
        schema,
      });
      if (!res.ok) {
        setMessage({ kind: "error", text: res.error });
        return;
      }
      setFormId(res.id);
      setSlug(res.slug);
      setSavedSlug(res.slug);
      setStatus(nextStatus);
      setSavedStatus(nextStatus);
      setDirty(false);
      if (nextStatus === "open" && notifyMembers) {
        setNotifyMembers(false);
        setForceEmail(false);
      }
      setMessage({
        kind: "ok",
        text: overrideStatus === "open" ? "Published! Students can fill this form now." : "Saved.",
      });
      if (isNew) {
        router.replace(`/forms/${res.slug}/edit`);
      }
    });
  }

  function earlierQuestions(secIdx: number, qIdx: number): FormQuestion[] {
    const list: FormQuestion[] = [];
    for (let si = 0; si <= secIdx; si++) {
      const qs = schema.sections[si].questions;
      const limit = si === secIdx ? qIdx : qs.length;
      for (let qi = 0; qi < limit; qi++) {
        const q = qs[qi];
        if (q.label.trim()) list.push(q);
      }
    }
    return list;
  }

  const showSplit = tab === "questions" && splitPreview;

  // Shared toolbar control height so every single button/tab/select aligns perfectly.
  const ctrlBase =
    "inline-flex h-9 items-center justify-center border-2 border-line px-3 text-xs font-semibold whitespace-nowrap transition-colors";

  return (
    <div className="space-y-5">
      {/* Simple, Ruler-Aligned Sticky Toolbar */}
      <div className="sticky top-[62px] z-20 border-2 border-line bg-panel px-3 py-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Back + 3 Clear Tabs + Explicit Split Preview Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/forms" className={`${ctrlBase} bg-surface text-ink hover:bg-sky/30`}>
              ← Forms
            </Link>

            <div className="inline-flex h-9 border-2 border-line bg-surface" role="tablist" aria-label="Form builder">
              {(
                [
                  ["questions", "Questions"],
                  ["settings", "Settings"],
                  ["preview", "Preview"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`inline-flex h-full items-center px-3.5 text-xs font-semibold transition-colors ${
                    tab === id ? "bg-navy text-paper" : "text-ink hover:bg-sky/35"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "questions" && (
              <button
                type="button"
                onClick={() => setSplitPreview((v) => !v)}
                aria-pressed={splitPreview}
                title="Show a live student preview side-by-side while editing"
                className={`${ctrlBase} hidden gap-1.5 lg:inline-flex ${
                  splitPreview
                    ? "border-acm bg-acm text-white"
                    : "bg-surface text-ink hover:bg-sky/30"
                }`}
              >
                <span aria-hidden>{splitPreview ? "●" : "◫"}</span>
                <span>{splitPreview ? "Split preview: ON" : "Split preview"}</span>
              </button>
            )}
          </div>

          {/* Right: Templates + Status + Save + Publish + More */}
          <div className="flex flex-wrap items-center gap-2">
            {tab === "questions" && (
              <button
                type="button"
                onClick={() => setShowTemplates((v) => !v)}
                className={`${ctrlBase} ${showTemplates ? "bg-sky/50 text-title" : "bg-surface text-ink hover:bg-sky/30"}`}
              >
                Templates
              </button>
            )}

            <select
              aria-label="Form status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as FormStatus);
                markDirty();
              }}
              className="h-9 border-2 border-line bg-surface px-2.5 text-xs font-semibold text-ink focus:border-acm focus:outline-none"
            >
              <option value="draft">Draft</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>

            <button
              type="button"
              onClick={() => handleSave()}
              disabled={pending}
              className={`${ctrlBase} bg-acm text-white hover:bg-acm-dark disabled:opacity-60`}
            >
              {pending ? "Saving…" : dirty ? "Save *" : "Save"}
            </button>

            {status === "draft" && (
              <button
                type="button"
                onClick={() => handleSave("open")}
                disabled={pending}
                className={`${ctrlBase} bg-phosphor text-ink hover:bg-phosphor/85 disabled:opacity-60`}
              >
                Publish
              </button>
            )}

            {formId && savedSlug && (
              <CopyShareButton
                path={`/forms/${savedSlug}`}
                label="Share"
                className={`${ctrlBase} ${
                  savedStatus === "open"
                    ? "bg-phosphor/35 text-ink hover:bg-phosphor/55"
                    : "bg-surface text-ink hover:bg-sky/30"
                }`}
              />
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                aria-expanded={moreOpen}
                aria-label="More actions"
                className={`${ctrlBase} w-9 bg-surface px-0 text-ink hover:bg-sky/30`}
              >
                ⋯
              </button>
              {moreOpen && (
                <div
                  className="absolute right-0 mt-1.5 w-52 border-2 border-line bg-surface py-1 shadow-[3px_3px_0_0_var(--color-shadow)]"
                  onMouseLeave={() => setMoreOpen(false)}
                >
                  <button
                    type="button"
                    onClick={handleSaveAsTemplate}
                    className="block w-full px-3.5 py-2 text-left text-xs font-semibold text-ink hover:bg-sky/35"
                  >
                    ★ Save as reusable template
                  </button>
                  {formId && savedSlug && (
                    <>
                      <Link
                        href={`/forms/${savedSlug}`}
                        target="_blank"
                        onClick={() => setMoreOpen(false)}
                        className="block px-3.5 py-2 text-xs font-semibold text-ink hover:bg-sky/35"
                      >
                        ↗ Open live form
                      </Link>
                      <Link
                        href={`/forms/${savedSlug}/responses`}
                        onClick={() => setMoreOpen(false)}
                        className="block px-3.5 py-2 text-xs font-semibold text-ink hover:bg-sky/35"
                      >
                        ▤ Responses ({responseCount})
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {message && (
          <p
            role="status"
            className={`mt-2 border-t border-ink/15 pt-2 text-xs font-semibold ${
              message.kind === "ok" ? "text-acm-dark" : "text-signal"
            }`}
          >
            {message.kind === "ok" ? "✔ " : "▲ "}
            {message.text}
          </p>
        )}
      </div>

      {/* Collapsible Templates Drawer */}
      {showTemplates && tab === "questions" && (
        <div className="window">
          <div className="window-bar justify-between">
            <span>CHOOSE A TEMPLATE</span>
            <button type="button" onClick={() => setShowTemplates(false)} className="font-sans text-xs font-semibold underline">
              Hide
            </button>
          </div>
          <div className="space-y-4 p-4">
            {savedTemplates.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink/70">Saved club templates</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {savedTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyTemplate(tpl.id)}
                      className={`border-2 p-3 text-left transition-colors ${
                        activeTemplate === tpl.id
                          ? "border-acm bg-sky/35"
                          : "border-line bg-surface hover:border-acm"
                      }`}
                    >
                      <span className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold uppercase ${FORM_CATEGORIES[tpl.category].badge}`}>
                        {FORM_CATEGORIES[tpl.category].label}
                      </span>
                      <p className="mt-1.5 text-sm font-semibold text-title">{tpl.name}</p>
                      {tpl.blurb && <p className="mt-0.5 line-clamp-2 text-xs text-ink/70">{tpl.blurb}</p>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              {savedTemplates.length > 0 && (
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink/70">Built-in starters</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {FORM_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl.id)}
                    className={`border-2 p-3 text-left transition-colors ${
                      activeTemplate === tpl.id
                        ? "border-acm bg-sky/35"
                        : "border-line bg-surface hover:border-acm"
                    }`}
                  >
                    <span className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold uppercase ${FORM_CATEGORIES[tpl.category].badge}`}>
                      {FORM_CATEGORIES[tpl.category].label}
                    </span>
                    <p className="mt-1.5 text-sm font-semibold text-title">{tpl.name}</p>
                    <p className="mt-0.5 text-xs text-ink/70">{tpl.blurb}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Flow Warnings */}
      {flowIssues.length > 0 && (
        <div role="alert" className="border-2 border-signal bg-signal/10 px-4 py-3 text-xs text-signal">
          <p className="font-semibold">Fix these flow issues before saving:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {flowIssues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* FULL PREVIEW TAB */}
      {tab === "preview" && (
        <div className="space-y-3">
          <p className="text-center text-xs text-ink/70">
            Interactive student preview — test your sections and branching. Nothing is saved.
          </p>
          <FormRunner
            slug={effectiveSlug}
            title={title || "Untitled form"}
            description={description}
            category={category}
            schema={schema}
            confirmationMessage={confirmationMessage}
            preview
          />
        </div>
      )}

      {/* SETTINGS TAB */}
      {tab === "settings" && (
        <div className="mx-auto max-w-2xl">
          <div className="window">
            <div className="window-bar">
              <span>FORM SETTINGS</span>
            </div>
            <div className="space-y-5 p-5 sm:p-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="form-category" className="label block">
                    Category
                  </label>
                  <select
                    id="form-category"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value as FormCategory);
                      markDirty();
                    }}
                    className="mt-1 h-10 w-full border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                  >
                    {Object.entries(FORM_CATEGORIES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="form-slug" className="label block">
                    Share link slug
                  </label>
                  <input
                    id="form-slug"
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
                      markDirty();
                    }}
                    placeholder={slugifyFormTitle(title) || "event-registration"}
                    className="mt-1 h-10 w-full border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                  />
                  <p className="mt-1 text-xs text-ink/65">
                    Link: <code className="bg-panel px-1">/forms/{effectiveSlug}</code>
                  </p>
                </div>
              </div>

              <div className="space-y-2 border-t border-ink/15 pt-4">
                <p className="label">Who can submit?</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-3 border-2 p-3 text-xs ${
                      access === "signed_in" ? "border-acm bg-sky/30" : "border-ink/20 bg-surface"
                    }`}
                  >
                    <input
                      type="radio"
                      name="access"
                      checked={access === "signed_in"}
                      onChange={() => {
                        setAccess("signed_in");
                        markDirty();
                      }}
                      className="mt-0.5 accent-[var(--color-acm)]"
                    />
                    <span>
                      <strong className="block text-sm text-title">PSUT Arena accounts only</strong>
                      <span className="text-ink/75">Requires login, records name & email, 1 response per student.</span>
                    </span>
                  </label>
                  <label
                    className={`flex cursor-pointer items-start gap-3 border-2 p-3 text-xs ${
                      access === "public" ? "border-acm bg-sky/30" : "border-ink/20 bg-surface"
                    }`}
                  >
                    <input
                      type="radio"
                      name="access"
                      checked={access === "public"}
                      onChange={() => {
                        setAccess("public");
                        markDirty();
                      }}
                      className="mt-0.5 accent-[var(--color-acm)]"
                    />
                    <span>
                      <strong className="block text-sm text-title">Anyone with the link</strong>
                      <span className="text-ink/75">Public — great for non-ACM students or guests.</span>
                    </span>
                  </label>
                </div>
              </div>

              <div className="space-y-2.5 border-t border-ink/15 pt-4">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={listed}
                    onChange={(e) => {
                      setListed(e.target.checked);
                      markDirty();
                    }}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>List this form on /forms when open</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={allowMultiple}
                    onChange={(e) => {
                      setAllowMultiple(e.target.checked);
                      markDirty();
                    }}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>Allow signed-in students to submit more than once</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={notifyMembers}
                    onChange={(e) => setNotifyMembers(e.target.checked)}
                    className="h-4 w-4 accent-[var(--color-acm)]"
                  />
                  <span>Notify all members when saved as Open</span>
                </label>

                {notifyMembers && (
                  <label className="ml-6 flex cursor-pointer items-start gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={forceEmail}
                      onChange={(e) => setForceEmail(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--color-acm)]"
                    />
                    <span>
                      <strong>Force send Email</strong> (in addition to Discord DM)
                      <span className="block text-xs text-ink/70">
                        Sends an email to everyone even if Discord DM is linked and working.
                      </span>
                    </span>
                  </label>
                )}
              </div>

              <div className="space-y-4 border-t border-ink/15 pt-4">
                <div>
                  <label htmlFor="form-closes" className="label mb-1.5 block">
                    Auto-close deadline (Amman time)
                  </label>
                  <DateTimeField
                    id="form-closes"
                    value={closesAt}
                    onChange={(v) => {
                      setClosesAt(v);
                      markDirty();
                    }}
                    includeTime
                    presetMode="deadline"
                  />
                </div>

                <div>
                  <label htmlFor="form-max" className="label block">
                    Maximum responses
                  </label>
                  <input
                    id="form-max"
                    type="number"
                    min={1}
                    max={100000}
                    value={maxResponses}
                    onChange={(e) => {
                      setMaxResponses(e.target.value);
                      markDirty();
                    }}
                    placeholder="Unlimited"
                    className="mt-1 h-10 w-48 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                  />
                </div>
              </div>

              <div className="border-t border-ink/15 pt-4">
                <label htmlFor="form-confirm" className="label block">
                  Confirmation message
                </label>
                <textarea
                  id="form-confirm"
                  rows={3}
                  value={confirmationMessage}
                  onChange={(e) => {
                    setConfirmationMessage(e.target.value);
                    markDirty();
                  }}
                  placeholder="Thanks! Your response has been recorded."
                  className="field mt-1"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QUESTIONS TAB (Single Column OR Split Preview) */}
      {tab === "questions" && (
        <div className={showSplit ? "grid items-start gap-6 lg:grid-cols-2" : "mx-auto max-w-3xl"}>
          {/* Editor Column */}
          <div className="space-y-4">
            {/* Title & Description Card */}
            <div className="border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="h-2.5 w-full border-b-2 border-line bg-acm" />
              <div className="space-y-3 p-5">
                <input
                  id="builder-title"
                  aria-label="Form title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTitle(v);
                    if (!slugTouched) setSlug(slugifyFormTitle(v));
                    markDirty();
                  }}
                  placeholder="Form title (e.g. Cook the Code Registration)"
                  className="w-full border-b-2 border-ink/15 bg-transparent pb-1.5 font-pixel text-sm text-title placeholder:text-ink/35 focus:border-acm focus:outline-none sm:text-base"
                  maxLength={140}
                />
                <textarea
                  id="builder-desc"
                  aria-label="Form description"
                  rows={2}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    markDirty();
                  }}
                  placeholder="Event date, location, or instructions..."
                  className="w-full resize-y border-b border-ink/15 bg-transparent pb-1 text-sm text-ink placeholder:text-ink/40 focus:border-acm focus:outline-none"
                  maxLength={4000}
                />
              </div>
            </div>

            {/* Sections */}
            {schema.sections.map((sec, secIdx) => (
              <div key={sec.id} className="space-y-3">
                {(schema.sections.length > 1 || sec.title || sec.description) && (
                  <div className="border-2 border-line bg-navy px-4 py-3 text-paper">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-phosphor">
                        SECTION {secIdx + 1} OF {schema.sections.length}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {secIdx > 0 && (
                          <button
                            type="button"
                            onClick={() => moveSection(secIdx, -1)}
                            className="inline-flex h-7 w-7 items-center justify-center border border-paper/40 text-xs text-paper hover:border-phosphor"
                            title="Move section up"
                          >
                            ↑
                          </button>
                        )}
                        {secIdx < schema.sections.length - 1 && (
                          <button
                            type="button"
                            onClick={() => moveSection(secIdx, 1)}
                            className="inline-flex h-7 w-7 items-center justify-center border border-paper/40 text-xs text-paper hover:border-phosphor"
                            title="Move section down"
                          >
                            ↓
                          </button>
                        )}
                        {schema.sections.length > 1 && (
                          <button
                            type="button"
                            onClick={() => deleteSection(secIdx)}
                            className="inline-flex h-7 items-center border border-signal px-2 text-xs text-signal hover:bg-signal hover:text-white"
                            title="Delete section"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        value={sec.title}
                        onChange={(e) => updateSection(secIdx, (s) => ({ ...s, title: e.target.value }))}
                        placeholder={secIdx === 0 ? "Section title (optional)" : "Section title (e.g. Team Members)"}
                        className="h-9 w-full border-b border-paper/35 bg-transparent text-sm font-semibold text-paper placeholder:text-glow/45 focus:border-phosphor focus:outline-none"
                      />
                      <input
                        type="text"
                        value={sec.description ?? ""}
                        onChange={(e) =>
                          updateSection(secIdx, (s) => ({ ...s, description: e.target.value || undefined }))
                        }
                        placeholder="Section description (optional)"
                        className="h-9 w-full border-b border-paper/35 bg-transparent text-xs text-glow placeholder:text-glow/45 focus:border-phosphor focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {/* Question Cards */}
                <div className="space-y-3">
                  {sec.questions.map((q, qIdx) => (
                    <QuestionEditorCard
                      key={q.id}
                      question={q}
                      qIdx={qIdx}
                      totalInSection={sec.questions.length}
                      isActive={activeQuestionId === q.id}
                      sections={schema.sections}
                      currentSectionId={sec.id}
                      allQuestionsList={allQs}
                      earlierQuestions={earlierQuestions(secIdx, qIdx)}
                      onFocus={() => setActiveQuestionId(q.id)}
                      onChange={(updater) => updateQuestion(secIdx, qIdx, updater)}
                      onMove={(dir) => moveQuestion(secIdx, qIdx, dir)}
                      onDuplicate={() => duplicateQuestion(secIdx, qIdx)}
                      onDelete={() => deleteQuestion(secIdx, qIdx)}
                      onDragStart={() => setDragInfo({ secIdx, qIdx })}
                      onDragOver={(e) => {
                        if (dragInfo && dragInfo.secIdx === secIdx) e.preventDefault();
                      }}
                      onDrop={() => {
                        if (dragInfo && dragInfo.secIdx === secIdx) {
                          reorderQuestion(secIdx, dragInfo.qIdx, qIdx);
                        }
                        setDragInfo(null);
                      }}
                    />
                  ))}
                </div>

                {/* Simple Section Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => addQuestion(secIdx, "short_text")}
                      className="inline-flex h-9 items-center border-2 border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:border-acm hover:bg-sky/30"
                    >
                      + Add question
                    </button>
                    {secIdx === schema.sections.length - 1 && (
                      <button
                        type="button"
                        onClick={addSection}
                        className="inline-flex h-9 items-center border-2 border-dashed border-ink/35 bg-panel px-3.5 text-xs font-semibold text-ink/80 hover:border-line hover:text-ink"
                      >
                        + Add section
                      </button>
                    )}
                  </div>

                  {schema.sections.length > 1 && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-ink/70">After section {secIdx + 1}:</span>
                      <select
                        aria-label={`After section ${secIdx + 1}`}
                        value={branchToString(sec.afterAction)}
                        onChange={(e) =>
                          updateSection(secIdx, (s) => ({ ...s, afterAction: stringToBranch(e.target.value) }))
                        }
                        className="h-9 border-2 border-control bg-surface px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                      >
                        <option value="continue">
                          {secIdx + 1 < schema.sections.length ? `Continue to Section ${secIdx + 2}` : "Submit form"}
                        </option>
                        {schema.sections.map((targetSec, ti) =>
                          targetSec.id === sec.id ? null : (
                            <option key={targetSec.id} value={`goto:${targetSec.id}`}>
                              Go to Section {ti + 1}
                              {targetSec.title ? `: ${targetSec.title}` : ""}
                            </option>
                          ),
                        )}
                        <option value="submit">Submit form</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Right Column: Live Split Preview */}
          {showSplit && (
            <aside className="sticky top-[124px] max-h-[calc(100vh-144px)] overflow-y-auto border-2 border-line bg-panel/75 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="mb-3 flex items-center justify-between border-b border-ink/15 pb-2">
                <span className="text-xs font-semibold text-title">Live student preview</span>
                <button
                  type="button"
                  onClick={() => setSplitPreview(false)}
                  className="text-xs text-ink/65 underline hover:text-ink"
                >
                  Close split
                </button>
              </div>
              <FormRunner
                slug={effectiveSlug}
                title={title || "Untitled form"}
                description={description}
                category={category}
                schema={schema}
                confirmationMessage={confirmationMessage}
                preview
                compact
              />
            </aside>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Question Card: Clean & Ruler-Aligned
// ---------------------------------------------------------------------------

function QuestionEditorCard({
  question: q,
  qIdx,
  totalInSection,
  isActive,
  sections,
  currentSectionId,
  allQuestionsList,
  earlierQuestions,
  onFocus,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
  onDragStart,
  onDragOver,
  onDrop,
}: {
  question: FormQuestion;
  qIdx: number;
  totalInSection: number;
  isActive: boolean;
  sections: FormSection[];
  currentSectionId: string;
  allQuestionsList: FormQuestion[];
  earlierQuestions: FormQuestion[];
  onFocus: () => void;
  onChange: (updater: (q: FormQuestion) => FormQuestion) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
}) {
  const typeMeta = QUESTION_TYPES[q.type];
  const [showDesc, setShowDesc] = useState(Boolean(q.description));
  const [showCondition, setShowCondition] = useState(Boolean(q.visibilityRule));

  const conditionSource = q.visibilityRule
    ? allQuestionsList.find((eq) => eq.id === q.visibilityRule!.questionId)
    : undefined;

  function handleTypeChange(nextType: QuestionType) {
    onChange((prev) => {
      const updated: FormQuestion = { ...prev, type: nextType };
      if (QUESTION_TYPES[nextType].hasOptions && (!updated.options || updated.options.length === 0)) {
        updated.options = [
          { id: makeId("opt"), label: "Option 1" },
          { id: makeId("opt"), label: "Option 2" },
        ];
      }
      if (!QUESTION_TYPES[nextType].hasOptions) {
        delete updated.options;
        delete updated.allowOther;
      }
      if (!QUESTION_TYPES[nextType].canBranch) {
        delete updated.branchByOption;
      }
      if (nextType === "linear_scale") {
        updated.min = prev.min ?? 1;
        updated.max = prev.max ?? 5;
      }
      if (nextType !== "date") {
        delete updated.includeTime;
      }
      return updated;
    });
  }

  function addOption() {
    onChange((prev) => ({
      ...prev,
      options: [
        ...(prev.options ?? []),
        { id: makeId("opt"), label: `Option ${(prev.options?.length ?? 0) + 1}` },
      ],
    }));
  }

  // ---- COMPACT UNFOCUSED CARD ----
  if (!isActive) {
    return (
      <div
        draggable
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onClick={onFocus}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onFocus();
          }
        }}
        className="group cursor-pointer border-2 border-ink/20 bg-surface px-4 py-3.5 transition-colors hover:border-acm"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-title">
              {q.label || <span className="italic text-ink/40">Untitled question</span>}
              {q.required && <span className="ml-1 text-signal">*</span>}
            </p>
            {q.description && <p className="mt-0.5 text-xs text-ink/65">{q.description}</p>}

            {q.visibilityRule && conditionSource && (
              <p className="mt-1.5 inline-block bg-sky/35 px-2 py-0.5 text-[11px] font-medium text-title">
                ↳ Only if &ldquo;{conditionSource.label.slice(0, 30)}&rdquo; {q.visibilityRule.operator.replace("_", " ")} &ldquo;{q.visibilityRule.value}&rdquo;
              </p>
            )}

            {typeMeta.hasOptions && q.options && (
              <ul className="mt-2 space-y-1 text-xs text-ink/75">
                {q.options.slice(0, 5).map((opt) => {
                  const branchTxt = q.branchByOption ? branchPillLabel(opt.next, sections) : null;
                  return (
                    <li key={opt.id} className="flex flex-wrap items-center gap-2">
                      <span className="w-4 text-center text-ink/45">
                        {q.type === "multiple_choice" ? "☐" : q.type === "dropdown" ? "•" : "◯"}
                      </span>
                      <span>{opt.label}</span>
                      {branchTxt && (
                        <span className="bg-amber/40 px-1.5 py-0.5 text-[10px] font-semibold text-title">
                          {branchTxt}
                        </span>
                      )}
                    </li>
                  );
                })}
                {q.options.length > 5 && (
                  <li className="text-ink/50">+ {q.options.length - 5} more</li>
                )}
              </ul>
            )}
          </div>

          <span className="shrink-0 bg-panel px-2 py-1 text-[11px] font-medium text-ink/70">
            {typeMeta.label}
            {q.type === "date" && q.includeTime ? " + Time" : ""}
          </span>
        </div>
      </div>
    );
  }

  // ---- ACTIVE FOCUSED EDITOR CARD (Uniform padding & alignment) ----
  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="space-y-3 border-2 border-line border-l-[5px] border-l-acm bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
    >
      {/* Row 1: Title + Type (exact same h-10 height) */}
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          value={q.label}
          onChange={(e) => onChange((prev) => ({ ...prev, label: e.target.value }))}
          placeholder="Question title..."
          className="h-10 min-w-48 flex-1 border-2 border-control bg-surface px-3 text-sm font-semibold text-ink focus:border-acm focus:outline-none"
          maxLength={300}
        />
        <select
          aria-label="Question type"
          value={q.type}
          onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
          className="h-10 border-2 border-control bg-panel px-3 text-xs font-semibold text-ink focus:border-acm focus:outline-none"
        >
          {Object.entries(QUESTION_TYPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </div>

      {/* Optional description */}
      {showDesc && (
        <input
          type="text"
          value={q.description ?? ""}
          onChange={(e) => onChange((prev) => ({ ...prev, description: e.target.value || undefined }))}
          placeholder="Helper text or instructions (optional)"
          className="h-9 w-full border-2 border-ink/25 bg-surface px-3 text-xs text-ink focus:border-acm focus:outline-none"
          maxLength={1000}
        />
      )}

      {/* Type-specific settings */}
      {(q.type === "short_text" || q.type === "long_text" || q.type === "email" || q.type === "phone") && (
        <input
          type="text"
          value={q.placeholder ?? ""}
          onChange={(e) => onChange((prev) => ({ ...prev, placeholder: e.target.value || undefined }))}
          placeholder="Placeholder hint (optional)"
          className="h-9 w-full border border-dashed border-ink/30 bg-panel/30 px-3 text-xs text-ink/80 focus:border-acm focus:outline-none"
          maxLength={160}
        />
      )}

      {q.type === "date" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-dashed border-ink/25 bg-panel/40 px-3 py-2 text-xs">
          <span className="text-ink/75">Calendar date picker with Today / Tomorrow presets</span>
          <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-title">
            <input
              type="checkbox"
              checked={Boolean(q.includeTime)}
              onChange={(e) => onChange((prev) => ({ ...prev, includeTime: e.target.checked || undefined }))}
              className="accent-[var(--color-acm)]"
            />
            <span>Include time</span>
          </label>
        </div>
      )}

      {q.type === "number" && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">
            <span>Min</span>
            <input
              type="number"
              value={q.min ?? ""}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, min: e.target.value === "" ? undefined : Number(e.target.value) }))
              }
              placeholder="Any"
              className="h-9 w-24 border-2 border-control bg-surface px-2.5 text-xs"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span>Max</span>
            <input
              type="number"
              value={q.max ?? ""}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, max: e.target.value === "" ? undefined : Number(e.target.value) }))
              }
              placeholder="Any"
              className="h-9 w-24 border-2 border-control bg-surface px-2.5 text-xs"
            />
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={Boolean(q.integerOnly)}
              onChange={(e) => onChange((prev) => ({ ...prev, integerOnly: e.target.checked || undefined }))}
              className="accent-[var(--color-acm)]"
            />
            <span>Whole numbers only</span>
          </label>
        </div>
      )}

      {q.type === "linear_scale" && (
        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span>From</span>
              <select
                value={q.min ?? 1}
                onChange={(e) => onChange((prev) => ({ ...prev, min: Number(e.target.value) }))}
                className="h-9 border-2 border-control bg-surface px-2.5 text-xs"
              >
                <option value={0}>0</option>
                <option value={1}>1</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>to</span>
              <select
                value={q.max ?? 5}
                onChange={(e) => onChange((prev) => ({ ...prev, max: Number(e.target.value) }))}
                className="h-9 border-2 border-control bg-surface px-2.5 text-xs"
              >
                {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={q.minLabel ?? ""}
              onChange={(e) => onChange((prev) => ({ ...prev, minLabel: e.target.value || undefined }))}
              placeholder={`Label for ${q.min ?? 1} (e.g. Beginner)`}
              className="h-9 border-2 border-ink/25 bg-surface px-3 text-xs"
            />
            <input
              type="text"
              value={q.maxLabel ?? ""}
              onChange={(e) => onChange((prev) => ({ ...prev, maxLabel: e.target.value || undefined }))}
              placeholder={`Label for ${q.max ?? 5} (e.g. Expert)`}
              className="h-9 border-2 border-ink/25 bg-surface px-3 text-xs"
            />
          </div>
        </div>
      )}

      {typeMeta.hasOptions && (
        <div className="space-y-2">
          {(q.options ?? []).map((opt, oi) => (
            <div key={opt.id} className="flex flex-wrap items-center gap-2">
              <span className="w-5 text-center text-xs text-ink/55" aria-hidden>
                {q.type === "multiple_choice" ? "☐" : q.type === "dropdown" ? `${oi + 1}.` : "◯"}
              </span>
              <input
                type="text"
                value={opt.label}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    options: (prev.options ?? []).map((o, i) => (i === oi ? { ...o, label: e.target.value } : o)),
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addOption();
                  }
                }}
                placeholder={`Option ${oi + 1}`}
                className="h-9 min-w-40 flex-1 border-2 border-control bg-surface px-3 text-sm text-ink focus:border-acm focus:outline-none"
                maxLength={200}
              />

              {typeMeta.canBranch && q.branchByOption && (
                <select
                  aria-label={`Destination for ${opt.label}`}
                  value={branchToString(opt.next)}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      options: (prev.options ?? []).map((o, i) =>
                        i === oi ? { ...o, next: stringToBranch(e.target.value) } : o,
                      ),
                    }))
                  }
                  className="h-9 border-2 border-control bg-panel px-2.5 text-xs text-ink focus:border-acm focus:outline-none"
                >
                  <option value="continue">↳ Continue</option>
                  {sections.map((s, si) =>
                    s.id === currentSectionId ? null : (
                      <option key={s.id} value={`goto:${s.id}`}>
                        ↳ Section {si + 1}
                        {s.title ? `: ${s.title}` : ""}
                      </option>
                    ),
                  )}
                  <option value="submit">↳ Submit form</option>
                </select>
              )}

              {(q.options?.length ?? 0) > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      options: (prev.options ?? []).filter((_, i) => i !== oi),
                    }))
                  }
                  className="inline-flex h-9 w-9 items-center justify-center border border-ink/20 text-xs text-ink/60 hover:border-signal hover:text-signal"
                  title="Remove option"
                >
                  ✕
                </button>
              )}
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              onClick={addOption}
              className="font-semibold text-acm-dark underline hover:text-acm"
            >
              + Add option
            </button>
            {q.type !== "dropdown" && (
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(q.allowOther)}
                  onChange={(e) => onChange((prev) => ({ ...prev, allowOther: e.target.checked || undefined }))}
                  className="accent-[var(--color-acm)]"
                />
                <span>Allow &ldquo;Other&rdquo;</span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* Inline Conditional Visibility Rule */}
      {showCondition && (
        <div className="border-2 border-acm/40 bg-sky/20 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-title">Only show this question when:</span>
            <button
              type="button"
              onClick={() => {
                setShowCondition(false);
                onChange((prev) => ({ ...prev, visibilityRule: undefined }));
              }}
              className="text-signal underline"
            >
              Remove
            </button>
          </div>
          {earlierQuestions.length === 0 ? (
            <p className="mt-1 text-ink/70">Add a question above this one first.</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                aria-label="Condition question"
                value={q.visibilityRule?.questionId ?? ""}
                onChange={(e) => {
                  const targetId = e.target.value;
                  const src = earlierQuestions.find((eq) => eq.id === targetId);
                  const firstOpt = src?.options?.[0]?.label ?? "";
                  onChange((prev) => ({
                    ...prev,
                    visibilityRule: targetId
                      ? {
                          questionId: targetId,
                          operator: src?.type === "multiple_choice" ? "includes" : "equals",
                          value: firstOpt,
                        }
                      : undefined,
                  }));
                }}
                className="h-8 max-w-full border-2 border-control bg-surface px-2 text-xs"
              >
                <option value="">Pick an earlier question…</option>
                {earlierQuestions.map((eq) => (
                  <option key={eq.id} value={eq.id}>
                    {eq.label.slice(0, 50)}
                  </option>
                ))}
              </select>

              {q.visibilityRule?.questionId && (
                <>
                  <select
                    aria-label="Condition operator"
                    value={q.visibilityRule.operator}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        visibilityRule: prev.visibilityRule
                          ? { ...prev.visibilityRule, operator: e.target.value as VisibilityOperator }
                          : undefined,
                      }))
                    }
                    className="h-8 border-2 border-control bg-surface px-2 text-xs"
                  >
                    <option value="equals">equals</option>
                    <option value="not_equals">does not equal</option>
                    <option value="includes">includes</option>
                  </select>

                  {conditionSource?.options?.length ? (
                    <select
                      aria-label="Condition value"
                      value={q.visibilityRule.value}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          visibilityRule: prev.visibilityRule
                            ? { ...prev.visibilityRule, value: e.target.value }
                            : undefined,
                        }))
                      }
                      className="h-8 border-2 border-control bg-surface px-2 text-xs"
                    >
                      {conditionSource.options.map((o) => (
                        <option key={o.id} value={o.label}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={q.visibilityRule.value}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          visibilityRule: prev.visibilityRule
                            ? { ...prev.visibilityRule, value: e.target.value }
                            : undefined,
                        }))
                      }
                      placeholder="Value..."
                      className="h-8 w-36 border-2 border-control bg-surface px-2 text-xs"
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Clean, Perfectly Aligned Card Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/15 pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowDesc((v) => !v)}
            className={`underline ${showDesc ? "font-semibold text-acm-dark" : "text-ink/70 hover:text-ink"}`}
          >
            {showDesc ? "Hide help text" : "+ Help text"}
          </button>
          <button
            type="button"
            onClick={() => setShowCondition((v) => !v)}
            className={`underline ${showCondition || q.visibilityRule ? "font-semibold text-acm-dark" : "text-ink/70 hover:text-ink"}`}
          >
            ↳ Show if…
          </button>
          {typeMeta.canBranch && (
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
              <input
                type="checkbox"
                checked={Boolean(q.branchByOption)}
                onChange={(e) => onChange((prev) => ({ ...prev, branchByOption: e.target.checked || undefined }))}
                className="accent-[var(--color-acm)]"
              />
              <span>Branch by answer</span>
            </label>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <label className="mr-2 flex cursor-pointer items-center gap-1.5 font-semibold text-title">
            <input
              type="checkbox"
              checked={q.required}
              onChange={(e) => onChange((prev) => ({ ...prev, required: e.target.checked }))}
              className="accent-[var(--color-signal)]"
            />
            <span>Required</span>
          </label>
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={qIdx === 0}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs hover:border-line disabled:opacity-35"
            title="Move up"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={qIdx === totalInSection - 1}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs hover:border-line disabled:opacity-35"
            title="Move down"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs hover:border-line"
            title="Duplicate"
          >
            ⧉
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex h-8 w-8 items-center justify-center border border-ink/25 bg-panel text-xs text-signal hover:border-signal"
            title="Delete"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
