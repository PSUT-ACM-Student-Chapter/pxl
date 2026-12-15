"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FormAnswers, FormQuestion } from "@/lib/form-schema";
import { adminEditFormResponseAction } from "../actions";

function toEditableMap(questions: FormQuestion[], initial: FormAnswers): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const q of questions) {
    const val = initial[q.id];
    if (q.type === "multiple_choice") {
      out[q.id] = Array.isArray(val)
        ? val.map((v) => String(v))
        : typeof val === "string" && val.trim()
          ? [val]
          : [];
    } else if (val === undefined || val === null) {
      out[q.id] = "";
    } else if (Array.isArray(val)) {
      out[q.id] = val.join(", ");
    } else {
      out[q.id] = String(val);
    }
  }
  return out;
}

export function ResponseEditPanel({
  responseId,
  questions,
  initialAnswers,
  isLinkedAccount,
  initialRespondentName,
  initialRespondentEmail,
  onCancel,
  onSaved,
}: {
  responseId: string;
  questions: FormQuestion[];
  initialAnswers: FormAnswers;
  isLinkedAccount: boolean;
  initialRespondentName: string | null;
  initialRespondentEmail: string | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<Record<string, string | string[]>>(() =>
    toEditableMap(questions, initialAnswers),
  );
  const [respondentName, setRespondentName] = useState(initialRespondentName ?? "");
  const [respondentEmail, setRespondentEmail] = useState(initialRespondentEmail ?? "");
  const [error, setError] = useState<string | null>(null);

  function setField(qId: string, value: string | string[]) {
    setDraft((prev) => ({ ...prev, [qId]: value }));
  }

  function toggleMulti(qId: string, label: string) {
    setDraft((prev) => {
      const current = Array.isArray(prev[qId]) ? prev[qId] : [];
      const next = current.includes(label) ? current.filter((v) => v !== label) : [...current, label];
      return { ...prev, [qId]: next };
    });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await adminEditFormResponseAction({
        responseId,
        answers: draft,
        ...(!isLinkedAccount
          ? {
              respondentName: respondentName.trim() || null,
              respondentEmail: respondentEmail.trim() || null,
            }
          : {}),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
      onSaved();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-4 border-t-2 border-line/20 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-pixel text-[9px] uppercase text-title">EDITING RESPONSE ENTRY</p>
        <p className="text-xs text-ink/70">
          Leave a field blank to clear it. Changes are logged to the admin audit log (already-created{" "}
          <code className="font-mono">/teams</code> rosters are edited separately on <code className="font-mono">/teams</code>).
        </p>
      </div>

      {!isLinkedAccount && (
        <div className="grid gap-3 border border-line/30 bg-panel/40 p-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`edit-resp-name-${responseId}`} className="block text-xs font-semibold text-ink/80">
              Respondent Name (public entry)
            </label>
            <input
              id={`edit-resp-name-${responseId}`}
              type="text"
              value={respondentName}
              onChange={(e) => setRespondentName(e.target.value)}
              maxLength={120}
              className="field mt-1 w-full text-sm"
            />
          </div>
          <div>
            <label htmlFor={`edit-resp-email-${responseId}`} className="block text-xs font-semibold text-ink/80">
              Respondent Email (public entry)
            </label>
            <input
              id={`edit-resp-email-${responseId}`}
              type="email"
              value={respondentEmail}
              onChange={(e) => setRespondentEmail(e.target.value)}
              maxLength={160}
              className="field mt-1 w-full text-sm"
            />
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {questions.map((q) => {
          const val = draft[q.id];
          const strVal = typeof val === "string" ? val : "";
          const arrVal = Array.isArray(val) ? val : [];
          const fieldId = `edit-q-${responseId}-${q.id}`;
          const optionLabels = (q.options ?? []).map((o) => o.label);

          if (q.type === "multiple_choice") {
            return (
              <fieldset
                key={q.id}
                className="border border-ink/15 bg-panel/35 p-3 text-xs sm:col-span-2"
              >
                <legend className="font-semibold text-title">{q.label}</legend>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {Array.from(new Set([...optionLabels, ...arrVal])).map((opt) => (
                    <label
                      key={opt}
                      className="inline-flex cursor-pointer items-center gap-1.5 border border-line/40 bg-surface px-2.5 py-1 text-xs text-ink"
                    >
                      <input
                        type="checkbox"
                        checked={arrVal.includes(opt)}
                        onChange={() => toggleMulti(q.id, opt)}
                        className="h-3.5 w-3.5 accent-[var(--color-acm)]"
                      />
                      <span>{opt}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          }

          return (
            <div
              key={q.id}
              className={`border border-ink/15 bg-panel/35 p-3 text-xs ${
                q.type === "long_text" ? "sm:col-span-2" : ""
              }`}
            >
              <label htmlFor={fieldId} className="block font-semibold text-title">
                {q.label}
              </label>

              {q.type === "long_text" ? (
                <textarea
                  id={fieldId}
                  rows={3}
                  value={strVal}
                  onChange={(e) => setField(q.id, e.target.value)}
                  className="field mt-1.5 w-full text-sm"
                />
              ) : q.type === "single_choice" || q.type === "dropdown" ? (
                <select
                  id={fieldId}
                  value={strVal}
                  onChange={(e) => setField(q.id, e.target.value)}
                  className="field mt-1.5 w-full text-sm"
                >
                  <option value="">— (blank) —</option>
                  {optionLabels.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  {strVal && !optionLabels.includes(strVal) && (
                    <option value={strVal}>{strVal} (legacy)</option>
                  )}
                </select>
              ) : q.type === "linear_scale" ? (
                <input
                  id={fieldId}
                  type="number"
                  min={q.min ?? 1}
                  max={q.max ?? 5}
                  step={1}
                  value={strVal}
                  onChange={(e) => setField(q.id, e.target.value)}
                  placeholder={`${q.min ?? 1}–${q.max ?? 5}`}
                  className="field mt-1.5 w-full text-sm"
                />
              ) : (
                <input
                  id={fieldId}
                  type={
                    q.type === "number"
                      ? "number"
                      : q.type === "email"
                        ? "email"
                        : q.type === "phone"
                          ? "tel"
                          : q.type === "date"
                            ? "date"
                            : "text"
                  }
                  value={strVal}
                  onChange={(e) => setField(q.id, e.target.value)}
                  className="field mt-1.5 w-full text-sm"
                />
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="border-2 border-rose bg-surface px-3 py-2 text-xs text-rose">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="chip text-xs disabled:opacity-50"
        >
          CANCEL
        </button>
        <button
          type="submit"
          disabled={pending}
          className="btn !px-4 !py-1.5 !text-[9px] disabled:opacity-50"
        >
          {pending ? "SAVING…" : "SAVE CHANGES"}
        </button>
      </div>
    </form>
  );
}
