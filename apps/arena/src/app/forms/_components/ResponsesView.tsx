"use client";

import { useMemo, useState } from "react";
import {
  allQuestions,
  buildResponsesExport,
  formatAnswerValue,
  summarizeDailyTimeline,
  summarizeQuestion,
  type FormAnswers,
  type FormCategory,
  type FormSchema,
  type TeamSeeker,
} from "@/lib/form-schema";
import { deleteResponseAction } from "../actions";
import { ConfirmActionButton } from "./CopyShareButton";
import { EngagementPanel, type SerializedEngagement } from "./EngagementPanel";
import { TeamFinderBoard } from "./TeamFinderBoard";

export type SerializedResponse = {
  id: string;
  submittedIso: string;
  submittedDay: string;
  submittedLabel: string;
  accountHandle: string | null;
  accountName: string | null;
  accountEmail: string | null;
  answers: FormAnswers;
};

export type ResponseDashboardStats = {
  statusLabel: string;
  statusTone: "open" | "closed" | "draft" | "warn";
  maxResponses: number | null;
  deadlineLabel: string | null;
  last24hCount: number;
  latestLabel: string | null;
};

const BAR_COLORS = [
  "bg-acm",
  "bg-phosphor",
  "bg-grape",
  "bg-amber",
  "bg-signal",
  "bg-navy",
  "bg-acm-dark",
];

export function ResponsesView({
  formId,
  formTitle,
  formCategory,
  slug,
  schema,
  responses,
  engagements = [],
  teamSeekers = [],
  stats,
}: {
  formId: string;
  formTitle: string;
  formCategory: FormCategory;
  slug: string;
  schema: FormSchema;
  responses: SerializedResponse[];
  engagements?: SerializedEngagement[];
  teamSeekers?: TeamSeeker[];
  stats: ResponseDashboardStats;
}) {
  const [tab, setTab] = useState<"summary" | "table" | "individual" | "activity" | "team_finder">("summary");
  const [query, setQuery] = useState("");
  const [indIdx, setIndIdx] = useState(0);
  const [sheetsCopied, setSheetsCopied] = useState(false);

  const openedTotal = engagements.length;
  const startedUnfinished = engagements.filter((e) => e.stage === "started").length;
  const openedOnly = engagements.filter((e) => e.stage === "opened").length;
  const unfinishedCount = startedUnfinished + openedOnly;
  const submittedTracked = engagements.filter((e) => e.stage === "submitted").length;
  const completionPct = openedTotal > 0 ? Math.round((submittedTracked / openedTotal) * 100) : null;

  const questions = useMemo(() => allQuestions(schema), [schema]);
  const allAnswerMaps = useMemo(() => responses.map((r) => r.answers), [responses]);
  const timeline = useMemo(
    () => summarizeDailyTimeline(responses.map((r) => r.submittedDay)),
    [responses],
  );
  const maxDayCount = Math.max(1, ...timeline.map((t) => t.count));

  const signedInCount = responses.filter((r) => r.accountEmail || r.accountHandle).length;
  const publicCount = responses.length - signedInCount;
  const capacityPct =
    stats.maxResponses != null && stats.maxResponses > 0
      ? Math.min(100, Math.round((responses.length / stats.maxResponses) * 100))
      : null;

  const qLower = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!qLower) return responses;
    return responses.filter((r) => {
      const hay = [
        r.accountHandle,
        r.accountName,
        r.accountEmail,
        ...Object.values(r.answers).map((v) => formatAnswerValue(v)),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(qLower);
    });
  }, [responses, qLower]);

  const safeIndIdx = Math.min(indIdx, Math.max(0, filtered.length - 1));
  const currentInd = filtered[safeIndIdx];

  async function copyForSheets() {
    const tsv = buildResponsesExport(
      questions,
      responses.map((r) => ({
        submittedAt: r.submittedIso,
        accountHandle: r.accountHandle,
        accountName: r.accountName,
        accountEmail: r.accountEmail,
        answers: r.answers,
      })),
      "\t",
    );
    try {
      await navigator.clipboard.writeText(tsv);
      setSheetsCopied(true);
      setTimeout(() => setSheetsCopied(false), 4000);
    } catch {
      window.location.href = `/forms/${slug}/export?format=tsv`;
    }
  }

  const statusPill =
    stats.statusTone === "open"
      ? "bg-phosphor text-ink"
      : stats.statusTone === "warn"
        ? "bg-amber text-ink"
        : stats.statusTone === "draft"
          ? "bg-beige text-ink"
          : "bg-console text-paper";

  return (
    <div className="space-y-5">
      {/* KPI Status Dashboard Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">TOTAL RESPONSES</p>
          <p className="mt-2 font-pixel text-xl text-title">
            {responses.length}
            {stats.maxResponses != null && (
              <span className="text-xs text-ink/60"> / {stats.maxResponses}</span>
            )}
          </p>
          {capacityPct != null ? (
            <div className="mt-2 space-y-1">
              <div className="h-2.5 w-full border border-line bg-panel">
                <div
                  className={`h-full ${capacityPct >= 100 ? "bg-signal" : "bg-acm"}`}
                  style={{ width: `${capacityPct}%` }}
                />
              </div>
              <p className="text-xs text-ink/70">{capacityPct}% of capacity</p>
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-ink/70">Unlimited capacity</p>
          )}
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">FORM STATUS</p>
          <p className="mt-2">
            <span className={`inline-block px-2 py-1 font-pixel text-[9px] uppercase ${statusPill}`}>
              {stats.statusLabel}
            </span>
          </p>
          <p className="mt-2 text-xs text-ink/75">
            {stats.deadlineLabel ? `Closes ${stats.deadlineLabel}` : "No closing deadline"}
          </p>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">RECENT ACTIVITY</p>
          <p className="mt-2 font-pixel text-lg text-acm-dark">+{stats.last24hCount}</p>
          <p className="mt-1 text-xs text-ink/75">
            in the last 24h{stats.latestLabel ? ` · last ${stats.latestLabel}` : ""}
          </p>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">RESPONDENTS</p>
          <p className="mt-2 text-sm font-semibold text-title">
            {signedInCount} signed-in · {publicCount} public
          </p>
          <p className="mt-1 text-xs text-ink/75">
            {questions.length} question{questions.length === 1 ? "" : "s"} in {schema.sections.length} section
            {schema.sections.length === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      {/* Engagement Funnel Strip */}
      {openedTotal > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
            <span className="font-pixel text-[8px] text-title">FUNNEL</span>
            <span>
              👁 Opened: <strong className="text-title">{openedTotal}</strong>
            </span>
            <span>
              ✎ Started (unfinished): <strong className="text-amber-900 dark:text-amber">{startedUnfinished}</strong>
            </span>
            <span>
              👀 Opened only: <strong className="text-title">{openedOnly}</strong>
            </span>
            <span>
              ✔ Submitted: <strong className="text-acm-dark">{submittedTracked}</strong>
              {completionPct != null ? ` (${completionPct}%)` : ""}
            </span>
          </div>
          {unfinishedCount > 0 && responses.length > 0 && tab !== "activity" && (
            <button type="button" onClick={() => setTab("activity")} className="chip text-xs">
              VIEW {unfinishedCount} UNFINISHED &amp; NUDGE →
            </button>
          )}
        </div>
      )}

      {/* Export Bar: CSV & Google Sheets */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-3">
        <div className="text-xs text-ink/80">
          <strong className="font-pixel text-[8px] text-title">EXPORT DATA:</strong> Download CSV/TSV or copy directly for Google Sheets.
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/forms/${slug}/export?format=csv`} className="chip text-xs">
            ↓ DOWNLOAD CSV
          </a>
          <a href={`/forms/${slug}/export?format=tsv`} className="chip text-xs">
            ↓ DOWNLOAD TSV
          </a>
          <button
            type="button"
            onClick={copyForSheets}
            disabled={responses.length === 0}
            className="btn !px-3.5 !py-1.5 !text-[9px]"
          >
            {sheetsCopied ? "✔ COPIED — PASTE IN SHEETS" : "📋 COPY FOR GOOGLE SHEETS"}
          </button>
          {sheetsCopied && (
            <a
              href="https://sheets.new"
              target="_blank"
              rel="noreferrer"
              className="chip !border-phosphor !bg-phosphor/25 text-xs"
            >
              OPEN SHEETS.NEW ↗
            </a>
          )}
        </div>
      </div>

      {responses.length === 0 ? (
        <div className="space-y-5">
          <div className="window">
            <div className="window-bar">
              <span aria-hidden>▤</span>
              <span>RESPONSES</span>
            </div>
            <div className="p-8 text-center">
              <p className="font-term text-2xl text-ink/75">&gt; no responses yet.</p>
              <p className="mt-1 text-xs text-ink/65">
                Share the form link with students — submissions and charts will appear here live.
              </p>
            </div>
          </div>
          {unfinishedCount > 0 && (
            <EngagementPanel
              formId={formId}
              formTitle={formTitle}
              formCategory={formCategory}
              engagements={engagements}
            />
          )}
        </div>
      ) : (
        <>
          {/* Submissions Over Time Chart */}
          {timeline.length > 0 && (
            <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-pixel text-[9px] text-title">SUBMISSIONS BY DAY (AMMAN TIME)</h2>
                <span className="text-xs text-ink/65">Last {timeline.length} active day{timeline.length === 1 ? "" : "s"}</span>
              </div>
              <div className="mt-4 flex h-32 items-end gap-2 overflow-x-auto pb-1">
                {timeline.map((t) => {
                  const pct = Math.max(8, Math.round((t.count / maxDayCount) * 100));
                  return (
                    <div key={t.day} className="flex min-w-12 flex-1 flex-col items-center gap-1">
                      <span className="text-xs font-semibold text-title">{t.count}</span>
                      <div className="flex h-20 w-full items-end">
                        <div
                          className="w-full border-2 border-line bg-acm transition-all"
                          style={{ height: `${pct}%` }}
                          title={`${t.day}: ${t.count} response(s)`}
                        />
                      </div>
                      <span className="text-[11px] text-ink/70">{t.day.slice(5)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* View Tabs + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap border-2 border-line bg-surface">
              {(
                [
                  ["summary", "▤ SUMMARY"],
                  ["table", "⊞ TABLE"],
                  ["individual", `≡ INDIVIDUAL (${responses.length})`],
                  ["activity", `👁 UNFINISHED (${unfinishedCount})`],
                  ...(schema.teamFinder?.enabled
                    ? ([["team_finder", `🤝 TEAM FINDER (${teamSeekers.length})`]] as const)
                    : []),
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`px-3.5 py-2 font-pixel text-[9px] ${
                    tab === id ? "bg-navy text-paper" : "text-ink hover:bg-sky/40"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {(tab === "table" || tab === "individual") && (
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setIndIdx(0);
                }}
                placeholder="Filter by name, handle, or answer..."
                className="field max-w-xs !py-1.5 text-xs"
              />
            )}
          </div>

          {tab === "activity" && (
            <EngagementPanel
              formId={formId}
              formTitle={formTitle}
              formCategory={formCategory}
              engagements={engagements}
            />
          )}

          {tab === "team_finder" && schema.teamFinder?.enabled && (
            <TeamFinderBoard
              seekers={teamSeekers}
              teamSize={schema.teamFinder.teamSize ?? 3}
              pairingMode={schema.teamFinder.pairingMode ?? "similar"}
              autoSuggest={schema.teamFinder.autoSuggest !== false}
              managerView
            />
          )}

          {/* SUMMARY VIEW */}
          {tab === "summary" && (
            <div className="space-y-4">
              {questions.map((q) => {
                const summary = summarizeQuestion(q, allAnswerMaps);
                return (
                  <div
                    key={q.id}
                    className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-title">{q.label}</h3>
                      <span className="text-xs text-ink/65">
                        {summary.total} response{summary.total === 1 ? "" : "s"}
                      </span>
                    </div>

                    {summary.kind === "choices" && (
                      <div className="mt-3 space-y-3">
                        {/* Segmented visual breakdown bar for single choice / dropdown */}
                        {q.type !== "multiple_choice" && summary.total > 0 && (
                          <div className="flex h-4 w-full overflow-hidden border-2 border-line bg-panel">
                            {summary.counts.map((c, idx) =>
                              c.count > 0 ? (
                                <div
                                  key={c.label}
                                  className={`h-full ${BAR_COLORS[idx % BAR_COLORS.length]} border-r border-line/40 last:border-r-0`}
                                  style={{ width: `${(c.count / summary.total) * 100}%` }}
                                  title={`${c.label}: ${c.count} (${c.pct}%)`}
                                />
                              ) : null,
                            )}
                          </div>
                        )}

                        <div className="space-y-2">
                          {summary.counts.map((c, idx) => (
                            <div key={c.label} className="space-y-1 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-2 font-medium text-ink">
                                  <span
                                    className={`inline-block h-2.5 w-2.5 shrink-0 border border-line ${BAR_COLORS[idx % BAR_COLORS.length]}`}
                                  />
                                  {c.label}
                                </span>
                                <span className="shrink-0 font-semibold text-ink/80">
                                  {c.count} ({c.pct}%)
                                </span>
                              </div>
                              <div className="h-2.5 w-full border border-line/60 bg-panel">
                                <div
                                  className={`h-full ${BAR_COLORS[idx % BAR_COLORS.length]} transition-all`}
                                  style={{ width: `${c.pct}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {summary.kind === "scale" && (
                      <div className="mt-3 space-y-3">
                        {summary.average != null && (
                          <p className="text-xs text-ink/80">
                            Average: <strong className="font-pixel text-xs text-acm-dark">{summary.average}</strong> / {summary.max}
                          </p>
                        )}
                        <div className="space-y-2">
                          {summary.counts.map((c) => (
                            <div key={c.label} className="flex items-center gap-3 text-xs">
                              <span className="w-6 text-right font-pixel text-[9px]">{c.label}</span>
                              <div className="h-3 flex-1 border border-line bg-panel">
                                <div className="h-full bg-phosphor" style={{ width: `${c.pct}%` }} />
                              </div>
                              <span className="w-16 text-right font-semibold text-ink/80">
                                {c.count} ({c.pct}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {summary.kind === "number" && (
                      <div className="mt-3 space-y-3">
                        {summary.total === 0 ? (
                          <p className="text-xs text-ink/60">No numeric answers yet.</p>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                              {[
                                ["AVERAGE", summary.average],
                                ["MEDIAN", summary.median],
                                ["MIN", summary.min],
                                ["MAX", summary.max],
                              ].map(([label, val]) => (
                                <div key={String(label)} className="border border-ink/20 bg-panel/60 p-2.5 text-center">
                                  <p className="font-pixel text-[7px] text-ink/65">{label}</p>
                                  <p className="mt-1 font-pixel text-xs text-title">{val}</p>
                                </div>
                              ))}
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-xs">
                              {summary.values.slice(0, 40).map((n, i) => (
                                <span key={i} className="border border-ink/20 bg-panel/40 px-2 py-0.5">
                                  {n}
                                </span>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {summary.kind === "text" && (
                      <div className="mt-3">
                        {summary.values.length === 0 ? (
                          <p className="text-xs text-ink/60">No answers yet.</p>
                        ) : (
                          <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs">
                            {summary.values.map((val, i) => (
                              <li key={i} className="whitespace-pre-line border border-ink/15 bg-panel/60 px-3 py-1.5">
                                {val}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TABLE VIEW (Spreadsheet Preview) */}
          {tab === "table" && (
            <div className="overflow-x-auto border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
              {filtered.length === 0 ? (
                <p className="p-6 text-center text-sm text-ink/70">No responses match &ldquo;{query}&rdquo;.</p>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b-2 border-line bg-navy text-paper">
                      <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">SUBMITTED</th>
                      <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">ACCOUNT</th>
                      {questions.map((q) => (
                        <th key={q.id} className="min-w-36 px-3 py-2.5 font-pixel text-[8px]">
                          {q.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink/15">
                    {filtered.map((r) => (
                      <tr key={r.id} className="hover:bg-sky/20">
                        <td className="whitespace-nowrap px-3 py-2 text-ink/75">{r.submittedLabel}</td>
                        <td className="whitespace-nowrap px-3 py-2 font-medium">
                          {r.accountHandle ? `@${r.accountHandle}` : r.accountName ?? "Public"}
                        </td>
                        {questions.map((q) => (
                          <td key={q.id} className="max-w-xs whitespace-pre-line px-3 py-2 text-ink">
                            {formatAnswerValue(r.answers[q.id]) || <span className="text-ink/35">—</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* INDIVIDUAL VIEW (Google Forms Stepper) */}
          {tab === "individual" && (
            <div className="space-y-3">
              {filtered.length === 0 || !currentInd ? (
                <p className="border-2 border-dashed border-ink/30 bg-surface p-6 text-center text-sm text-ink/70">
                  No responses match &ldquo;{query}&rdquo;.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-panel px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIndIdx((i) => Math.max(0, i - 1))}
                        disabled={safeIndIdx === 0}
                        className="chip !min-h-7 text-xs"
                      >
                        ← PREV
                      </button>
                      <span className="font-pixel text-[9px] text-title">
                        {safeIndIdx + 1} OF {filtered.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => setIndIdx((i) => Math.min(filtered.length - 1, i + 1))}
                        disabled={safeIndIdx >= filtered.length - 1}
                        className="chip !min-h-7 text-xs"
                      >
                        NEXT →
                      </button>
                    </div>
                    <ConfirmActionButton
                      action={deleteResponseAction}
                      fields={{ responseId: currentInd.id, slug }}
                      label="DELETE RESPONSE"
                      confirmText="Delete this response permanently?"
                      danger
                    />
                  </div>

                  <div className="border-2 border-line bg-surface p-5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-ink/10 pb-3 text-xs">
                      <div>
                        <span className="text-sm font-semibold text-title">
                          {currentInd.accountName ?? "Public respondent"}
                          {currentInd.accountHandle ? ` (@${currentInd.accountHandle})` : ""}
                        </span>
                        {currentInd.accountEmail && (
                          <span className="ml-2 text-ink/70">{currentInd.accountEmail}</span>
                        )}
                      </div>
                      <span className="text-ink/70">{currentInd.submittedLabel}</span>
                    </div>

                    <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                      {questions.map((q) => {
                        const val = formatAnswerValue(currentInd.answers[q.id]);
                        if (!val) return null;
                        return (
                          <div key={q.id} className="border border-ink/15 bg-panel/35 p-3 text-xs">
                            <dt className="font-semibold text-ink/70">{q.label}</dt>
                            <dd className="mt-1 whitespace-pre-line text-sm text-ink">{val}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
