"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FormQuestion } from "@/lib/form-schema";
import { adminBulkEditResponsesAction } from "../actions";

export function BulkEditModal({
  formId,
  selectedIds,
  questions,
  onClose,
  onCompleted,
}: {
  formId: string;
  selectedIds: string[];
  questions: FormQuestion[];
  onClose: () => void;
  onCompleted: (message: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [questionId, setQuestionId] = useState<string>(questions[0]?.id ?? "");
  const [mode, setMode] = useState<"set" | "clear">("set");
  const [strVal, setStrVal] = useState("");
  const [arrVal, setArrVal] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const selectedQuestion = questions.find((q) => q.id === questionId) ?? questions[0] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, onClose]);

  if (!selectedQuestion) return null;

  const optionLabels = (selectedQuestion.options ?? []).map((o) => o.label);

  function handleQuestionChange(nextId: string) {
    setQuestionId(nextId);
    setStrVal("");
    setArrVal([]);
    setError(null);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedQuestion) return;
    setError(null);

    const payloadValue = selectedQuestion.type === "multiple_choice" ? arrVal : strVal;

    if (mode === "set") {
      const isEmpty =
        selectedQuestion.type === "multiple_choice"
          ? arrVal.length === 0
          : strVal.trim().length === 0;
      if (isEmpty) {
        setError('Enter a value to apply, or choose "Clear field" instead.');
        return;
      }
    }

    startTransition(async () => {
      const res = await adminBulkEditResponsesAction({
        formId,
        responseIds: selectedIds,
        questionId: selectedQuestion.id,
        mode,
        value: mode === "set" ? payloadValue : undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
      onCompleted(
        `${mode === "clear" ? "Cleared" : "Updated"} "${selectedQuestion.label}" across ${res.updated} entr${
          res.updated === 1 ? "y" : "ies"
        }.`,
      );
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-edit-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !pending) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col border-[3px] border-line bg-surface shadow-[6px_6px_0_0_var(--color-shadow)]">
        <div className="flex items-center justify-between gap-2 border-b-2 border-line bg-panel px-4 py-3">
          <h2 id="bulk-edit-modal-title" className="font-pixel text-xs uppercase text-title">
            BULK EDIT ({selectedIds.length} SELECTED)
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="chip !min-h-7 text-xs"
            aria-label="Close bulk edit modal"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <div>
            <label htmlFor="bulk-edit-question" className="block text-xs font-semibold text-title">
              Field to update
            </label>
            <select
              id="bulk-edit-question"
              value={selectedQuestion.id}
              onChange={(e) => handleQuestionChange(e.target.value)}
              className="field mt-1 w-full text-sm"
            >
              {questions.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setMode("set");
                setError(null);
              }}
              className={`flex-1 border-2 px-3 py-1.5 font-pixel text-[8px] uppercase ${
                mode === "set"
                  ? "border-acm bg-acm text-white"
                  : "border-line bg-panel text-ink hover:bg-surface"
              }`}
            >
              SET NEW VALUE
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("clear");
                setError(null);
              }}
              className={`flex-1 border-2 px-3 py-1.5 font-pixel text-[8px] uppercase ${
                mode === "clear"
                  ? "border-signal bg-signal text-white"
                  : "border-line bg-panel text-ink hover:bg-surface"
              }`}
            >
              CLEAR FIELD
            </button>
          </div>

          {mode === "set" ? (
            <div>
              {selectedQuestion.type === "multiple_choice" ? (
                <fieldset className="border border-line/30 bg-panel/40 p-3 text-xs">
                  <legend className="font-semibold text-title">New options for &ldquo;{selectedQuestion.label}&rdquo;</legend>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {optionLabels.map((opt) => (
                      <label
                        key={opt}
                        className="inline-flex cursor-pointer items-center gap-1.5 border border-line/40 bg-surface px-2.5 py-1 text-xs text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={arrVal.includes(opt)}
                          onChange={() =>
                            setArrVal((cur) => (cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt]))
                          }
                          className="h-3.5 w-3.5 accent-[var(--color-acm)]"
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <>
                  <label htmlFor="bulk-edit-value" className="block text-xs font-semibold text-title">
                    New value
                  </label>
                  {selectedQuestion.type === "long_text" ? (
                    <textarea
                      id="bulk-edit-value"
                      rows={3}
                      value={strVal}
                      onChange={(e) => setStrVal(e.target.value)}
                      className="field mt-1 w-full text-sm"
                    />
                  ) : selectedQuestion.type === "single_choice" || selectedQuestion.type === "dropdown" ? (
                    <select
                      id="bulk-edit-value"
                      value={strVal}
                      onChange={(e) => setStrVal(e.target.value)}
                      className="field mt-1 w-full text-sm"
                    >
                      <option value="">— Choose option —</option>
                      {optionLabels.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : selectedQuestion.type === "linear_scale" ? (
                    <input
                      id="bulk-edit-value"
                      type="number"
                      min={selectedQuestion.min ?? 1}
                      max={selectedQuestion.max ?? 5}
                      step={1}
                      value={strVal}
                      onChange={(e) => setStrVal(e.target.value)}
                      placeholder={`${selectedQuestion.min ?? 1}–${selectedQuestion.max ?? 5}`}
                      className="field mt-1 w-full text-sm"
                    />
                  ) : (
                    <input
                      id="bulk-edit-value"
                      type={
                        selectedQuestion.type === "number"
                          ? "number"
                          : selectedQuestion.type === "email"
                            ? "email"
                            : selectedQuestion.type === "phone"
                              ? "tel"
                              : selectedQuestion.type === "date"
                                ? selectedQuestion.includeTime
                                  ? "datetime-local"
                                  : "date"
                                : "text"
                      }
                      step={
                        selectedQuestion.type === "number"
                          ? selectedQuestion.integerOnly
                            ? 1
                            : "any"
                          : undefined
                      }
                      value={strVal}
                      onChange={(e) => setStrVal(e.target.value)}
                      className="field mt-1 w-full text-sm"
                    />
                  )}
                </>
              )}
            </div>
          ) : (
            <p className="border-2 border-signal/40 bg-panel/60 px-3 py-2 text-xs text-ink">
              This will remove the saved answer for <strong>{selectedQuestion.label}</strong> from all{" "}
              <strong>{selectedIds.length}</strong> selected entries.
            </p>
          )}

          {error && (
            <p role="alert" className="border-2 border-signal bg-surface px-3 py-2 text-xs text-signal">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-line/20 pt-3">
            <button type="button" onClick={onClose} disabled={pending} className="chip text-xs">
              CANCEL
            </button>
            <button
              type="submit"
              disabled={pending}
              className="btn !px-4 !py-1.5 !text-[9px] disabled:opacity-50"
            >
              {pending ? "APPLYING…" : `APPLY TO ${selectedIds.length} ENTR${selectedIds.length === 1 ? "Y" : "IES"}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
