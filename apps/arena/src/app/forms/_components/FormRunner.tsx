"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import {
  FORM_CATEGORIES,
  isQuestionVisible,
  resolveNextSectionIndex,
  validateSectionAnswers,
  type FormAnswers,
  type FormCategory,
  type FormQuestion,
  type FormSchema,
} from "@/lib/form-schema";
import { submitFormResponseAction } from "../actions";
import { ArenaPromoCard } from "./ArenaPromoCard";
import { CopyShareButton } from "./CopyShareButton";
import { DateTimeField } from "./DateTimeField";

export type FormRunnerProps = {
  slug: string;
  title: string;
  description?: string | null;
  category: FormCategory;
  schema: FormSchema;
  confirmationMessage?: string | null;
  deadlineLabel?: string | null;
  spotsLeft?: number | null;
  viewer?: { name: string; email: string; handle: string | null } | null;
  /** When true, runs locally in the builder preview without writing to the database. */
  preview?: boolean;
  /** Compact spacing for split-screen live preview. */
  compact?: boolean;
};

export function FormRunner({
  slug,
  title,
  description,
  category,
  schema,
  confirmationMessage,
  deadlineLabel,
  spotsLeft,
  viewer,
  preview = false,
  compact = false,
}: FormRunnerProps) {
  const sections = schema.sections;
  const [sectionIdx, setSectionIdx] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [answers, setAnswers] = useState<FormAnswers>({});
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [otherSelected, setOtherSelected] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const safeIdx = sectionIdx < sections.length ? sectionIdx : 0;
  const currentSection = sections[safeIdx] ?? sections[0];
  if (!currentSection) return null;

  const visibleQuestions = currentSection.questions.filter((q) => isQuestionVisible(q, answers));
  const nextIdx = resolveNextSectionIndex(sections, safeIdx, answers);
  const willSubmit = nextIdx === null;
  const nextSectionTitle = nextIdx != null ? sections[nextIdx]?.title.trim() : "";

  function setAnswer(qId: string, value: string | number | string[] | undefined) {
    setAnswers((prev) => {
      const next = { ...prev };
      if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
        delete next[qId];
      } else {
        next[qId] = value;
      }
      return next;
    });
    setErrors((prev) => {
      if (!prev[qId]) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
    setFormError(null);
  }

  function handleBack() {
    if (history.length === 0) return;
    const prevIdx = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setSectionIdx(prevIdx);
    setErrors({});
    setFormError(null);
    if (!compact) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleReset() {
    setSectionIdx(0);
    setHistory([]);
    setAnswers({});
    setOtherText({});
    setOtherSelected({});
    setErrors({});
    setFormError(null);
    setSubmittedMsg(null);
  }

  function handleContinueOrSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const sectionErrors = validateSectionAnswers(currentSection, answers);
    if (Object.keys(sectionErrors).length > 0) {
      setErrors(sectionErrors);
      if (!compact) {
        const firstId = Object.keys(sectionErrors)[0];
        document.getElementById(`q-${firstId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    if (!willSubmit && nextIdx !== null) {
      if (history.includes(nextIdx) || nextIdx === safeIdx) {
        setFormError("This form has a circular section link. Please contact the committee.");
        return;
      }
      setHistory((h) => [...h, safeIdx]);
      setSectionIdx(nextIdx);
      setErrors({});
      if (!compact) window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (preview) {
      setSubmittedMsg(
        confirmationMessage?.trim() || "Thanks! Your response has been recorded. (Preview mode — nothing was saved.)",
      );
      return;
    }

    startTransition(async () => {
      const res = await submitFormResponseAction(slug, answers);
      if (res.ok) {
        setSubmittedMsg(res.confirmationMessage);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        setFormError(res.error);
        if (res.fieldErrors) setErrors(res.fieldErrors);
        if (res.firstErrorSectionId) {
          const idx = sections.findIndex((s) => s.id === res.firstErrorSectionId);
          if (idx >= 0 && idx !== safeIdx) {
            setSectionIdx(idx);
          }
        }
      }
    });
  }

  if (submittedMsg) {
    return (
      <div className={compact ? "" : "mx-auto max-w-2xl"}>
        <div className="window">
          <div className="window-bar bg-phosphor/20">
            <span aria-hidden>✔</span>
            <span>{preview ? "PREVIEW SUBMITTED" : "RESPONSE RECORDED"}</span>
          </div>
          <div className="space-y-5 p-6">
            <div className="space-y-2">
              <h2 className="font-pixel text-sm leading-relaxed text-title">{title || "Untitled form"}</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{submittedMsg}</p>
            </div>
            {preview ? (
              <div className="flex flex-wrap gap-3 pt-1">
                <button type="button" onClick={handleReset} className="btn">
                  ↻ TEST AGAIN
                </button>
              </div>
            ) : (
              <>
                <ArenaPromoCard viewer={viewer} />
                <div className="flex flex-wrap items-center gap-2">
                  <CopyShareButton path={`/forms/${slug}`} />
                  <Link href="/forms" className="chip text-xs">
                    ← ALL FORMS
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const cat = FORM_CATEGORIES[category];
  const progressPct = Math.round(((safeIdx + 1) / sections.length) * 100);

  return (
    <form onSubmit={handleContinueOrSubmit} noValidate className={`${compact ? "space-y-4" : "mx-auto max-w-2xl space-y-5"}`}>
      {/* Form Header Card */}
      <div className="border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div className="h-2.5 w-full border-b-2 border-line bg-acm" />
        <div className={compact ? "space-y-2.5 p-4" : "space-y-3 p-5 sm:p-6"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              {preview && <span className="bg-amber px-2 py-0.5 font-pixel text-[8px] text-ink">LIVE PREVIEW</span>}
              {deadlineLabel && (
                <span className="bg-panel px-2 py-0.5 text-xs font-semibold text-ink/80">Closes {deadlineLabel}</span>
              )}
              {spotsLeft != null && (
                <span className="bg-sky px-2 py-0.5 text-xs font-semibold text-ink">
                  {spotsLeft} spot{spotsLeft === 1 ? "" : "s"} left
                </span>
              )}
            </div>
            {!preview && slug && <CopyShareButton path={`/forms/${slug}`} />}
          </div>
          <h1 className={`font-pixel leading-relaxed text-title ${compact ? "text-sm" : "text-base sm:text-lg"}`}>
            {title || "Untitled form"}
          </h1>
          {description && <p className="whitespace-pre-line text-sm leading-relaxed text-ink/85">{description}</p>}
          {viewer && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/15 pt-2.5 text-xs text-ink/75">
              <span>
                Signed in as <strong className="text-ink">{viewer.name}</strong>
                {viewer.handle ? ` (@${viewer.handle})` : ""} · {viewer.email}
              </span>
            </div>
          )}
          <p className="text-xs text-signal">* Required</p>
        </div>
      </div>

      {/* Section Header & Progress */}
      {(sections.length > 1 || currentSection.title || currentSection.description) && (
        <div className="border-2 border-line bg-navy px-4 py-3 text-paper shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-pixel text-[8px] text-phosphor">
              {sections.length > 1 ? `STEP ${safeIdx + 1} OF ${sections.length}` : "SECTION"}
            </span>
            {sections.length > 1 && <span className="text-xs text-glow/85">{progressPct}%</span>}
          </div>
          {sections.length > 1 && (
            <div className="mt-2 h-1.5 w-full bg-paper/20">
              <div className="h-full bg-phosphor transition-all" style={{ width: `${progressPct}%` }} />
            </div>
          )}
          {currentSection.title && (
            <h2 className="mt-2 font-pixel text-xs leading-relaxed text-paper">{currentSection.title}</h2>
          )}
          {currentSection.description && (
            <p className="mt-1 whitespace-pre-line text-xs text-glow/90">{currentSection.description}</p>
          )}
        </div>
      )}

      {formError && (
        <div role="alert" className="border-2 border-signal bg-signal/10 px-4 py-3 text-sm font-semibold text-signal">
          {formError}
        </div>
      )}

      {/* Questions */}
      <div className="space-y-3.5">
        {visibleQuestions.length === 0 ? (
          <div className="border-2 border-dashed border-ink/25 bg-surface p-6 text-center text-sm text-ink/70">
            No questions in this section yet.
          </div>
        ) : (
          visibleQuestions.map((q) => (
            <QuestionField
              key={q.id}
              question={q}
              value={answers[q.id]}
              error={errors[q.id]}
              otherSelected={Boolean(otherSelected[q.id])}
              otherText={otherText[q.id] ?? ""}
              compact={compact}
              onChange={(val) => setAnswer(q.id, val)}
              onOtherChange={(selected, text) => {
                setOtherSelected((prev) => ({ ...prev, [q.id]: selected }));
                setOtherText((prev) => ({ ...prev, [q.id]: text }));
              }}
            />
          ))
        )}
      </div>

      {/* Navigation Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <button type="button" onClick={handleBack} disabled={pending} className="btn btn-ghost">
              ← BACK
            </button>
          )}
          <button
            type="button"
            onClick={handleReset}
            disabled={pending}
            className="px-2 py-1 text-xs text-ink/65 underline hover:text-signal"
          >
            Clear form
          </button>
        </div>

        <button type="submit" disabled={pending} className="btn">
          {pending
            ? "SUBMITTING..."
            : willSubmit
              ? "SUBMIT FORM ✔"
              : nextSectionTitle
                ? `NEXT: ${nextSectionTitle.slice(0, 22).toUpperCase()} →`
                : "NEXT →"}
        </button>
      </div>
    </form>
  );
}

function QuestionField({
  question: q,
  value,
  error,
  otherSelected,
  otherText,
  compact,
  onChange,
  onOtherChange,
}: {
  question: FormQuestion;
  value: string | number | string[] | undefined;
  error?: string;
  otherSelected: boolean;
  otherText: string;
  compact: boolean;
  onChange: (value: string | number | string[] | undefined) => void;
  onOtherChange: (selected: boolean, text: string) => void;
}) {
  const inputId = `q-${q.id}`;
  const optionLabels = (q.options ?? []).map((o) => o.label);

  return (
    <div
      id={inputId}
      className={`border-2 bg-surface transition-colors focus-within:border-acm ${
        compact ? "p-4" : "p-4 sm:p-5"
      } ${error ? "border-signal" : "border-line"} shadow-[2px_2px_0_0_var(--color-shadow)]`}
    >
      <div className="mb-3">
        <label htmlFor={`${inputId}-input`} className="block text-sm font-semibold text-title">
          {q.label || <span className="italic text-ink/45">Untitled question</span>}
          {q.required && (
            <span className="ml-1 text-signal" aria-label="required">
              *
            </span>
          )}
        </label>
        {q.description && <p className="mt-1 whitespace-pre-line text-xs text-ink/75">{q.description}</p>}
      </div>

      {q.type === "short_text" && (
        <input
          id={`${inputId}-input`}
          type="text"
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "Your answer"}
          maxLength={500}
        />
      )}

      {q.type === "long_text" && (
        <textarea
          id={`${inputId}-input`}
          rows={3}
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "Write your answer..."}
          maxLength={5000}
        />
      )}

      {q.type === "number" && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={`${inputId}-input`}
            type="number"
            className="field max-w-44"
            value={value === undefined ? "" : String(value)}
            min={q.min}
            max={q.max}
            step={q.integerOnly ? 1 : "any"}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") onChange(undefined);
              else {
                const n = Number(raw);
                onChange(Number.isFinite(n) ? n : raw);
              }
            }}
            placeholder={q.placeholder || "0"}
          />
          {(q.min != null || q.max != null || q.integerOnly) && (
            <span className="bg-panel px-2 py-1 text-xs text-ink/75">
              {q.min != null && q.max != null
                ? `${q.min} – ${q.max}`
                : q.min != null
                  ? `Min ${q.min}`
                  : q.max != null
                    ? `Max ${q.max}`
                    : ""}
              {q.integerOnly ? `${q.min != null || q.max != null ? " · " : ""}whole numbers` : ""}
            </span>
          )}
        </div>
      )}

      {q.type === "email" && (
        <input
          id={`${inputId}-input`}
          type="email"
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "name@std.psut.edu.jo"}
          maxLength={254}
        />
      )}

      {q.type === "phone" && (
        <input
          id={`${inputId}-input`}
          type="tel"
          className="field max-w-sm"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "07X XXX XXXX"}
          maxLength={40}
        />
      )}

      {q.type === "date" && (
        <DateTimeField
          id={`${inputId}-input`}
          value={typeof value === "string" ? value : ""}
          onChange={(v) => onChange(v || undefined)}
          includeTime={Boolean(q.includeTime)}
          presetMode="student"
        />
      )}

      {q.type === "dropdown" && (
        <select
          id={`${inputId}-input`}
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <option value="">Choose an option…</option>
          {(q.options ?? []).map((opt) => (
            <option key={opt.id} value={opt.label}>
              {opt.label}
            </option>
          ))}
        </select>
      )}

      {q.type === "single_choice" && (
        <div role="radiogroup" aria-label={q.label} className="space-y-2">
          {(q.options ?? []).map((opt) => {
            const checked = !otherSelected && value === opt.label;
            return (
              <label
                key={opt.id}
                className={`flex cursor-pointer items-center gap-3 border-2 px-3.5 py-2.5 text-sm transition-colors ${
                  checked
                    ? "border-acm bg-sky/35 font-semibold text-title"
                    : "border-ink/15 bg-panel/35 hover:border-ink/40 hover:bg-panel/70"
                }`}
              >
                <input
                  type="radio"
                  name={inputId}
                  checked={checked}
                  onChange={() => {
                    onOtherChange(false, otherText);
                    onChange(opt.label);
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span className="flex-1">{opt.label}</span>
              </label>
            );
          })}
          {q.allowOther && (
            <div
              className={`flex flex-wrap items-center gap-3 border-2 px-3.5 py-2 text-sm ${
                otherSelected ? "border-acm bg-sky/35" : "border-ink/15 bg-panel/35"
              }`}
            >
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name={inputId}
                  checked={otherSelected}
                  onChange={() => {
                    onOtherChange(true, otherText);
                    onChange(otherText.trim() || undefined);
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span>Other:</span>
              </label>
              <input
                type="text"
                className="field min-w-48 flex-1 !py-1"
                value={otherText}
                placeholder="Type your answer..."
                onFocus={() => {
                  if (!otherSelected) {
                    onOtherChange(true, otherText);
                    if (otherText.trim()) onChange(otherText.trim());
                  }
                }}
                onChange={(e) => {
                  const t = e.target.value;
                  onOtherChange(true, t);
                  onChange(t.trim() || undefined);
                }}
              />
            </div>
          )}
        </div>
      )}

      {q.type === "multiple_choice" && (
        <div role="group" aria-label={q.label} className="space-y-2">
          {(q.options ?? []).map((opt) => {
            const currentArr = Array.isArray(value) ? value : [];
            const checked = currentArr.includes(opt.label);
            return (
              <label
                key={opt.id}
                className={`flex cursor-pointer items-center gap-3 border-2 px-3.5 py-2.5 text-sm transition-colors ${
                  checked
                    ? "border-acm bg-sky/35 font-semibold text-title"
                    : "border-ink/15 bg-panel/35 hover:border-ink/40 hover:bg-panel/70"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...currentArr, opt.label]
                      : currentArr.filter((x) => x !== opt.label);
                    onChange(next);
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span className="flex-1">{opt.label}</span>
              </label>
            );
          })}
          {q.allowOther && (
            <div
              className={`flex flex-wrap items-center gap-3 border-2 px-3.5 py-2 text-sm ${
                otherSelected ? "border-acm bg-sky/35" : "border-ink/15 bg-panel/35"
              }`}
            >
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={otherSelected}
                  onChange={(e) => {
                    const currentArr = Array.isArray(value) ? value : [];
                    const withoutOldOther = currentArr.filter((x) => optionLabels.includes(x));
                    if (e.target.checked) {
                      onOtherChange(true, otherText);
                      onChange(otherText.trim() ? [...withoutOldOther, otherText.trim()] : withoutOldOther);
                    } else {
                      onOtherChange(false, otherText);
                      onChange(withoutOldOther);
                    }
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span>Other:</span>
              </label>
              <input
                type="text"
                className="field min-w-48 flex-1 !py-1"
                value={otherText}
                placeholder="Type another option..."
                onChange={(e) => {
                  const t = e.target.value;
                  onOtherChange(true, t);
                  const currentArr = Array.isArray(value) ? value : [];
                  const base = currentArr.filter((x) => optionLabels.includes(x));
                  onChange(t.trim() ? [...base, t.trim()] : base);
                }}
              />
            </div>
          )}
        </div>
      )}

      {q.type === "linear_scale" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {Array.from({ length: (q.max ?? 5) - (q.min ?? 1) + 1 }, (_, i) => (q.min ?? 1) + i).map((num) => {
              const active = value === num;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => onChange(num)}
                  className={`h-11 min-w-11 border-2 px-3 font-pixel text-xs transition-all ${
                    active
                      ? "border-line bg-acm text-white shadow-none"
                      : "border-control bg-panel text-ink shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-sky/50"
                  }`}
                >
                  {num}
                </button>
              );
            })}
          </div>
          {(q.minLabel || q.maxLabel) && (
            <div className="flex justify-between text-xs text-ink/70">
              <span>{q.minLabel ? `${q.min ?? 1} · ${q.minLabel}` : ""}</span>
              <span>{q.maxLabel ? `${q.max ?? 5} · ${q.maxLabel}` : ""}</span>
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs font-semibold text-signal">
          ▲ {error}
        </p>
      )}
    </div>
  );
}
