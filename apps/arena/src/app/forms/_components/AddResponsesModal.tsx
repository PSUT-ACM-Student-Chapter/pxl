"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  autoMapSheetHeaders,
  buildImportRecordsFromSheet,
  buildImportTemplateCsv,
  extractEntryEmails,
  mappingTargetKey,
  MAX_BULK_IMPORT_ROWS,
  parseDelimitedSheet,
  parseMappingTargetKey,
  type ColumnMappingTarget,
} from "@/lib/form-bulk-import";
import { emailQuestionIds, formatAnswerValue, type FormQuestion, type FormSchema } from "@/lib/form-schema";
import { adminAddFormResponseAction, adminBulkImportFormResponsesAction } from "../actions";

type ModalMode = "single" | "bulk";

const MAX_CSV_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

function emptyDraft(questions: FormQuestion[]): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const q of questions) {
    out[q.id] = q.type === "multiple_choice" ? [] : "";
  }
  return out;
}

export function AddResponsesModal({
  initialMode = "single",
  formId,
  formStatus,
  slug,
  schema,
  questions,
  onClose,
  onCompleted,
}: {
  initialMode?: ModalMode;
  formId: string;
  formStatus?: "draft" | "open" | "closed";
  slug: string;
  schema: FormSchema;
  questions: FormQuestion[];
  onClose: () => void;
  onCompleted?: (message: string) => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<ModalMode>(initialMode);
  const [pending, startTransition] = useTransition();
  const isDraftForm = formStatus === "draft";
  const [notify, setNotify] = useState(!isDraftForm);

  // Single-entry state
  const [respondentName, setRespondentName] = useState("");
  const [respondentEmail, setRespondentEmail] = useState("");
  const [draft, setDraft] = useState<Record<string, string | string[]>>(() => emptyDraft(questions));
  const [keepOpen, setKeepOpen] = useState(false);
  const [singleFeedback, setSingleFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Bulk-import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [mappingOverrides, setMappingOverrides] = useState<Record<number, ColumnMappingTarget>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [bulkFeedback, setBulkFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Escape to close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, onClose]);

  const parsedSheet = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseDelimitedSheet(rawText);
  }, [rawText]);

  const autoMapping = useMemo(() => {
    if (!parsedSheet) return [];
    return autoMapSheetHeaders(parsedSheet.headers, questions);
  }, [parsedSheet, questions]);

  const effectiveMapping = useMemo(() => {
    return autoMapping.map((target, idx) => mappingOverrides[idx] ?? target);
  }, [autoMapping, mappingOverrides]);

  const mappedCount = useMemo(
    () => effectiveMapping.filter((m) => m.kind !== "ignore").length,
    [effectiveMapping],
  );

  const duplicateTargetKeys = useMemo(() => {
    const seen = new Set<string>();
    const dupes = new Set<string>();
    for (const m of effectiveMapping) {
      if (m.kind === "ignore") continue;
      const key = mappingTargetKey(m);
      if (seen.has(key)) dupes.add(key);
      else seen.add(key);
    }
    return dupes;
  }, [effectiveMapping]);

  const previewQuestions = useMemo(() => {
    const mappedQIds = new Set(
      effectiveMapping
        .filter((m): m is Extract<ColumnMappingTarget, { kind: "question" }> => m.kind === "question")
        .map((m) => m.questionId),
    );
    return questions.filter((q) => mappedQIds.has(q.id)).slice(0, 6);
  }, [effectiveMapping, questions]);

  const builtPreview = useMemo(() => {
    if (!parsedSheet || parsedSheet.rows.length === 0) {
      return { records: [], skippedBlank: 0 };
    }
    return buildImportRecordsFromSheet(parsedSheet.rows, effectiveMapping, schema);
  }, [parsedSheet, effectiveMapping, schema]);

  const emailQIds = useMemo(() => emailQuestionIds(schema), [schema]);

  const singleDetectedEmails = useMemo(
    () => extractEntryEmails(schema, draft, [respondentEmail], emailQIds),
    [schema, draft, respondentEmail, emailQIds],
  );

  const bulkDetectedEmails = useMemo(() => {
    const all = new Set<string>();
    for (const rec of builtPreview.records) {
      for (const email of extractEntryEmails(schema, rec.answers, [rec.respondentEmail], emailQIds)) {
        all.add(email);
      }
    }
    return [...all];
  }, [builtPreview.records, schema, emailQIds]);

  function setSingleField(qId: string, val: string | string[]) {
    setDraft((prev) => ({ ...prev, [qId]: val }));
  }

  function toggleSingleMulti(qId: string, label: string) {
    setDraft((prev) => {
      const cur = Array.isArray(prev[qId]) ? prev[qId] : [];
      return { ...prev, [qId]: cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label] };
    });
  }

  function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSingleFeedback(null);
    const hadEmailTargets = singleDetectedEmails.length > 0;
    startTransition(async () => {
      const res = await adminAddFormResponseAction({
        formId,
        answers: draft,
        respondentName: respondentName.trim() || null,
        respondentEmail: respondentEmail.trim() || null,
        notify,
      });
      if (!res.ok) {
        setSingleFeedback({ kind: "error", text: res.error });
        return;
      }
      router.refresh();
      const baseMsg = res.linkedUser
        ? "Entry added and linked to the matching Arena account"
        : "Entry added";
      const channels: string[] = [];
      if (res.notified.email > 0) channels.push(`${res.notified.email} email`);
      if (res.notified.inApp > 0) channels.push(`${res.notified.inApp} in-app`);
      if (res.notified.discord > 0) channels.push(`${res.notified.discord} Discord`);
      const notifyPart =
        res.notified.reached > 0
          ? ` · notified ${res.notified.reached} ${res.notified.reached === 1 ? "person" : "people"}${
              channels.length > 0 ? ` (${channels.join(", ")})` : ""
            }`
          : notify && (hadEmailTargets || res.linkedUser)
            ? " · no notification sent (already notified recently or delivery disabled)"
            : "";
      if (keepOpen) {
        setRespondentName("");
        setRespondentEmail("");
        setDraft(emptyDraft(questions));
        setSingleFeedback({
          kind: "ok",
          text: `${baseMsg}${notifyPart}. Ready for the next entry.`,
        });
      } else if (onCompleted) {
        onCompleted(`${baseMsg}${notifyPart}.`);
      } else {
        onClose();
      }
    });
  }

  function handleDownloadTemplate() {
    const csv = buildImportTemplateCsv(questions);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}-import-template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_CSV_FILE_BYTES) {
      setBulkFeedback({ kind: "error", text: "File is too large (max 2 MB). Split it into smaller CSV batches." });
      return;
    }
    setFileName(file.name);
    setBulkFeedback(null);
    setMappingOverrides({});
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(typeof reader.result === "string" ? reader.result : "");
    };
    reader.readAsText(file);
  }

  const overCap = builtPreview.records.length > MAX_BULK_IMPORT_ROWS;

  function handleBulkImport() {
    if (builtPreview.records.length === 0 || overCap) return;
    setBulkFeedback(null);
    startTransition(async () => {
      const res = await adminBulkImportFormResponsesAction({
        formId,
        entries: builtPreview.records.map((r) => ({
          respondentName: r.respondentName,
          respondentEmail: r.respondentEmail,
          answers: r.answers,
        })),
        skipDuplicateEmails: skipDuplicates,
        notify,
      });
      if (!res.ok) {
        setBulkFeedback({ kind: "error", text: res.error });
        return;
      }
      router.refresh();
      const parts: string[] = [
        `Imported ${res.imported} entr${res.imported === 1 ? "y" : "ies"}${
          res.linkedUsers > 0 ? ` (${res.linkedUsers} auto-linked to Arena accounts)` : ""
        }`,
      ];
      if (res.notificationsQueued > 0) {
        parts.push(
          `queued notifications for up to ${res.notificationsQueued} ${res.notificationsQueued === 1 ? "person" : "people"} (email, in-app & Discord)`,
        );
      }
      const skipped: string[] = [];
      if (res.skippedDuplicates > 0) skipped.push(`${res.skippedDuplicates} duplicate email${res.skippedDuplicates === 1 ? "" : "s"}`);
      if (res.skippedEmpty + builtPreview.skippedBlank > 0) {
        skipped.push(`${res.skippedEmpty + builtPreview.skippedBlank} blank row${res.skippedEmpty + builtPreview.skippedBlank === 1 ? "" : "s"}`);
      }
      if (skipped.length > 0) parts.push(`skipped ${skipped.join(", ")}`);
      setBulkFeedback({ kind: "ok", text: `${parts.join(" · ")}.` });
      if (res.imported > 0) {
        setRawText("");
        setFileName(null);
        setMappingOverrides({});
      }
    });
  }

  const delimiterLabel =
    parsedSheet?.delimiter === "\t"
      ? "TAB (Google Sheets / Excel)"
      : parsedSheet?.delimiter === ";"
        ? "SEMICOLON (;)"
        : "COMMA (CSV)";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-responses-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !pending) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col border-[3px] border-line bg-surface shadow-[6px_6px_0_0_var(--color-shadow)]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-panel px-4 py-3 sm:px-5">
          <div>
            <h2 id="add-responses-modal-title" className="font-pixel text-xs uppercase text-title sm:text-sm">
              ADD OR IMPORT FORM ENTRIES
            </h2>
            <p className="mt-0.5 text-xs text-ink/75">
              Works even when the form is closed. Emails matching an Arena member auto-link to their account.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="chip !min-h-8 text-xs disabled:opacity-50"
            aria-label="Close modal"
          >
            ✕ CLOSE
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Add entry mode"
          className="flex overflow-x-auto border-b-2 border-line/30 bg-panel/50 px-4 pt-2 sm:px-5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            onClick={() => setMode("single")}
            className={`shrink-0 border-b-[3px] px-4 py-2 font-pixel text-[9px] uppercase transition-colors ${
              mode === "single"
                ? "border-acm bg-surface text-title"
                : "border-transparent text-ink/70 hover:text-ink"
            }`}
          >
            + ADD SINGLE ENTRY
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bulk"}
            onClick={() => setMode("bulk")}
            className={`shrink-0 border-b-[3px] px-4 py-2 font-pixel text-[9px] uppercase transition-colors ${
              mode === "bulk"
                ? "border-acm bg-surface text-title"
                : "border-transparent text-ink/70 hover:text-ink"
            }`}
          >
            ↑ BULK IMPORT (CSV / SHEETS)
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {mode === "single" ? (
            <form id="admin-add-single-form" onSubmit={handleSingleSubmit} className="space-y-4">
              <div className="grid gap-3 border-2 border-line/25 bg-panel/45 p-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="add-resp-name" className="block text-xs font-semibold text-title">
                    Respondent Name <span className="font-normal text-ink/60">(optional)</span>
                  </label>
                  <input
                    id="add-resp-name"
                    type="text"
                    value={respondentName}
                    onChange={(e) => setRespondentName(e.target.value)}
                    placeholder="e.g. Ahmad Al-Ali"
                    maxLength={120}
                    className="field mt-1 w-full text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="add-resp-email" className="block text-xs font-semibold text-title">
                    Respondent Email <span className="font-normal text-ink/60">(optional — auto-links Arena account)</span>
                  </label>
                  <input
                    id="add-resp-email"
                    type="email"
                    value={respondentEmail}
                    onChange={(e) => setRespondentEmail(e.target.value)}
                    placeholder="e.g. ahm20230001@std.psut.edu.jo"
                    maxLength={160}
                    className="field mt-1 w-full text-sm"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {questions.map((q) => {
                  const val = draft[q.id];
                  const strVal = typeof val === "string" ? val : "";
                  const arrVal = Array.isArray(val) ? val : [];
                  const fieldId = `add-q-${q.id}`;
                  const optionLabels = (q.options ?? []).map((o) => o.label);

                  if (q.type === "multiple_choice") {
                    return (
                      <fieldset key={q.id} className="border border-ink/15 bg-panel/35 p-3 text-xs sm:col-span-2">
                        <legend className="font-semibold text-title">{q.label}</legend>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {optionLabels.map((opt) => (
                            <label
                              key={opt}
                              className="inline-flex cursor-pointer items-center gap-1.5 border border-line/40 bg-surface px-2.5 py-1 text-xs text-ink"
                            >
                              <input
                                type="checkbox"
                                checked={arrVal.includes(opt)}
                                onChange={() => toggleSingleMulti(q.id, opt)}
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
                          onChange={(e) => setSingleField(q.id, e.target.value)}
                          className="field mt-1.5 w-full text-sm"
                        />
                      ) : q.type === "single_choice" || q.type === "dropdown" ? (
                        <select
                          id={fieldId}
                          value={strVal}
                          onChange={(e) => setSingleField(q.id, e.target.value)}
                          className="field mt-1.5 w-full text-sm"
                        >
                          <option value="">— (blank) —</option>
                          {optionLabels.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : q.type === "linear_scale" ? (
                        <input
                          id={fieldId}
                          type="number"
                          min={q.min ?? 1}
                          max={q.max ?? 5}
                          step={1}
                          value={strVal}
                          onChange={(e) => setSingleField(q.id, e.target.value)}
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
                                    ? q.includeTime
                                      ? "datetime-local"
                                      : "date"
                                    : "text"
                          }
                          step={q.type === "number" ? (q.integerOnly ? 1 : "any") : undefined}
                          value={strVal}
                          onChange={(e) => setSingleField(q.id, e.target.value)}
                          className="field mt-1.5 w-full text-sm"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {singleFeedback && (
                <p
                  role={singleFeedback.kind === "error" ? "alert" : "status"}
                  className={`border-2 px-3 py-2 text-xs ${
                    singleFeedback.kind === "ok"
                      ? "border-acm bg-panel text-title"
                      : "border-signal bg-surface text-signal"
                  }`}
                >
                  {singleFeedback.text}
                </p>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              {/* Step 1: Upload or Paste */}
              <div className="space-y-3 border-2 border-line/25 bg-panel/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-pixel text-[9px] uppercase text-title">1. UPLOAD CSV OR PASTE FROM GOOGLE SHEETS / EXCEL</p>
                    <p className="mt-0.5 text-xs text-ink/75">
                      Include a header row at the top. Copy-pasting directly from Google Sheets or Excel works automatically.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={handleDownloadTemplate} className="chip text-xs">
                      ↓ TEMPLATE CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="chip text-xs"
                    >
                      📁 CHOOSE CSV / TSV FILE
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </div>
                </div>

                {fileName && (
                  <p className="text-xs font-mono text-acm-dark">
                    Loaded file: <strong>{fileName}</strong>
                  </p>
                )}

                <textarea
                  rows={5}
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    setFileName(null);
                    setMappingOverrides({});
                    setBulkFeedback(null);
                  }}
                  placeholder={`Paste rows from Google Sheets / Excel or CSV here...\nExample:\nRespondent Name,Respondent Email,${questions
                    .slice(0, 2)
                    .map((q) => q.label)
                    .join(",")}`}
                  className="field w-full font-mono text-xs"
                />
              </div>

              {/* Step 2: Column Mapping */}
              {parsedSheet && parsedSheet.headers.length > 0 && (
                <div className="space-y-2.5 border-2 border-line/25 bg-surface p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-pixel text-[9px] uppercase text-title">2. MAP COLUMNS TO FORM FIELDS</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="border border-line/40 bg-panel px-2 py-0.5 font-mono text-[11px] text-ink">
                        {delimiterLabel}
                      </span>
                      <span className="border border-line bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-console">
                        {mappedCount}/{parsedSheet.headers.length} MAPPED
                      </span>
                      {duplicateTargetKeys.size > 0 && (
                        <span className="border border-signal bg-surface px-2 py-0.5 font-pixel text-[8px] text-signal">
                          ⚠ DUPLICATE MAPPING
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {parsedSheet.headers.map((header, idx) => {
                      const currentTarget = effectiveMapping[idx] ?? { kind: "ignore" };
                      const key = mappingTargetKey(currentTarget);
                      const isDupe = currentTarget.kind !== "ignore" && duplicateTargetKeys.has(key);
                      return (
                        <div
                          key={`${header}-${idx}`}
                          className={`border p-2.5 text-xs ${
                            isDupe ? "border-signal bg-signal/10" : "border-ink/15 bg-panel/40"
                          }`}
                        >
                          <label htmlFor={`map-col-${idx}`} className="block truncate font-semibold text-title" title={header}>
                            {header}
                          </label>
                          <select
                            id={`map-col-${idx}`}
                            value={key}
                            onChange={(e) => {
                              const next = parseMappingTargetKey(e.target.value);
                              setMappingOverrides((prev) => ({ ...prev, [idx]: next }));
                            }}
                            className="field mt-1 w-full text-xs"
                          >
                            <option value="ignore">— Ignore column —</option>
                            <option value="respondent_name">Respondent Name</option>
                            <option value="respondent_email">Respondent Email</option>
                            {questions.map((q) => (
                              <option key={q.id} value={`q:${q.id}`}>
                                {q.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 3: Live Preview */}
              {parsedSheet && (
                <div className="space-y-2.5 border-2 border-line/25 bg-surface p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-pixel text-[9px] uppercase text-title">
                      3. PREVIEW ({builtPreview.records.length} READY
                      {builtPreview.skippedBlank > 0 ? ` · ${builtPreview.skippedBlank} BLANK SKIPPED` : ""})
                    </p>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="h-3.5 w-3.5 shrink-0 accent-[var(--color-acm)]"
                      />
                      <span>Skip duplicate emails</span>
                    </label>
                  </div>

                  {overCap && (
                    <p role="alert" className="border-2 border-signal bg-surface px-3 py-1.5 text-xs text-signal">
                      Found <strong>{builtPreview.records.length}</strong> rows — please split into batches of up to{" "}
                      <strong>{MAX_BULK_IMPORT_ROWS}</strong> rows so nothing is skipped.
                    </p>
                  )}

                  {builtPreview.records.length === 0 ? (
                    <p className="text-xs text-ink/70">
                      No non-empty mapped rows yet. Check that at least one column is mapped above and data rows exist below the header.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-line/30">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-line/30 bg-panel font-pixel text-[7px] uppercase text-title">
                            <th className="px-2.5 py-2">#</th>
                            <th className="px-2.5 py-2">Respondent</th>
                            {previewQuestions.map((q) => (
                              <th key={q.id} className="max-w-40 truncate px-2.5 py-2">
                                {q.label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-ink/15">
                          {builtPreview.records.slice(0, 5).map((rec) => (
                            <tr key={rec.rowNumber}>
                              <td className="px-2.5 py-1.5 font-mono text-ink/60">{rec.rowNumber}</td>
                              <td className="whitespace-nowrap px-2.5 py-1.5">
                                <span className="font-medium text-ink">{rec.respondentName || "—"}</span>
                                {rec.respondentEmail && (
                                  <span className="ml-1.5 font-mono text-[11px] text-ink/70">{rec.respondentEmail}</span>
                                )}
                              </td>
                              {previewQuestions.map((q) => (
                                <td key={q.id} className="max-w-40 truncate px-2.5 py-1.5 text-ink/85">
                                  {formatAnswerValue(rec.answers[q.id]) || "—"}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {builtPreview.records.length > 5 && (
                        <p className="border-t border-ink/10 bg-panel/40 px-2.5 py-1.5 text-[11px] text-ink/70">
                          …and {builtPreview.records.length - 5} more row{builtPreview.records.length - 5 === 1 ? "" : "s"}.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {bulkFeedback && (
                <p
                  role={bulkFeedback.kind === "error" ? "alert" : "status"}
                  className={`border-2 px-3 py-2 text-xs ${
                    bulkFeedback.kind === "ok"
                      ? "border-acm bg-panel text-title"
                      : "border-signal bg-surface text-signal"
                  }`}
                >
                  {bulkFeedback.text}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-line bg-panel px-4 py-3 sm:px-5">
          {mode === "single" ? (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={notify}
                    onChange={(e) => setNotify(e.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 accent-[var(--color-acm)]"
                  />
                  <span>
                    Notify added people (email, in-app &amp; Discord)
                    {singleDetectedEmails.length > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-ink/70">
                        ({singleDetectedEmails.length} {singleDetectedEmails.length === 1 ? "email" : "emails"})
                      </span>
                    )}
                    {isDraftForm && (
                      <span className="ml-1 text-[11px] text-ink/60">(draft form)</span>
                    )}
                  </span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={keepOpen}
                    onChange={(e) => setKeepOpen(e.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 accent-[var(--color-acm)]"
                  />
                  <span>Keep open to add another</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} disabled={pending} className="chip text-xs">
                  CANCEL
                </button>
                <button
                  type="submit"
                  form="admin-add-single-form"
                  disabled={pending}
                  className="btn !px-4 !py-1.5 !text-[9px] disabled:opacity-50"
                >
                  {pending ? "ADDING…" : "+ ADD ENTRY"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={notify}
                    onChange={(e) => setNotify(e.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 accent-[var(--color-acm)]"
                  />
                  <span>
                    Notify added people (email, in-app &amp; Discord)
                    {bulkDetectedEmails.length > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-ink/70">
                        ({bulkDetectedEmails.length} {bulkDetectedEmails.length === 1 ? "email" : "emails"})
                      </span>
                    )}
                    {isDraftForm && (
                      <span className="ml-1 text-[11px] text-ink/60">(draft form)</span>
                    )}
                  </span>
                </label>
                <span className="text-xs text-ink/70">
                  {builtPreview.records.length > 0
                    ? `${builtPreview.records.length} row${builtPreview.records.length === 1 ? "" : "s"} parsed`
                    : "Upload a CSV or paste rows"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} disabled={pending} className="chip text-xs">
                  CLOSE
                </button>
                <button
                  type="button"
                  onClick={handleBulkImport}
                  disabled={pending || builtPreview.records.length === 0 || overCap}
                  className="btn !px-4 !py-1.5 !text-[9px] disabled:opacity-50"
                >
                  {pending
                    ? "IMPORTING…"
                    : `IMPORT ${builtPreview.records.length} ENTR${builtPreview.records.length === 1 ? "Y" : "IES"}`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
