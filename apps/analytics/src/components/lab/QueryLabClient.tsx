"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PXL_EVENT_CATALOG } from "@pxl/analytics/events";
import { CsvExportButton } from "@/components/charts/CsvExportButton";
import { DataTable } from "@/components/charts/DataTable";
import { useModalA11y } from "@/components/useModalA11y";
import type { DashboardSummary } from "@/lib/dashboards";
import { VIZ_TYPES, type VizType } from "@/lib/datasets";
import type { QueryAuditItem, SavedQueryItem } from "@/lib/query-lab";
import type { AnalyticsQueryResponse } from "@/lib/query-runner";
import { ALLOWED_ANALYTICS_VIEWS, type AnalyticsQueryEngine } from "@/lib/sql-guard";

const ENGINES: readonly { id: AnalyticsQueryEngine; label: string; short: string; placeholder: string }[] = [
  {
    id: "hogql",
    label: "PostHog HogQL",
    short: "HogQL",
    placeholder:
      "SELECT toString(toDate(timestamp)) AS day, count() AS events\nFROM events\nWHERE timestamp >= now() - INTERVAL 14 DAY\nGROUP BY day\nORDER BY day ASC\nLIMIT 100",
  },
  {
    id: "postgres_arena",
    label: "Arena DB (Read-Only)",
    short: "Arena SQL",
    placeholder:
      "SELECT day, SUM(solve_count) AS solves, SUM(total_gp) AS total_gp\nFROM analytics.solves_daily\nWHERE day >= CURRENT_DATE - 30\nGROUP BY day\nORDER BY day ASC",
  },
  {
    id: "postgres_reviews",
    label: "Reviews DB (Coarse)",
    short: "Reviews SQL",
    placeholder:
      "SELECT semester_slug, level, review_count, avg_overall\nFROM analytics.reviews_ratings_aggregate\nORDER BY semester_slug DESC, level ASC",
  },
  {
    id: "postgres_ide",
    label: "IDE DB (Read-Only)",
    short: "IDE SQL",
    placeholder:
      "SELECT day, join_mode, SUM(rooms_created) AS rooms\nFROM analytics.ide_rooms_daily\nWHERE day >= CURRENT_DATE - 30\nGROUP BY day, join_mode\nORDER BY day ASC",
  },
];

const ENGINE_SHORT_LABEL = new Map<AnalyticsQueryEngine, string>(ENGINES.map((e) => [e.id, e.short]));

const QUICK_TEMPLATES: Record<AnalyticsQueryEngine, readonly { label: string; query: string }[]> = {
  hogql: [
    {
      label: "Top Events (14d)",
      query:
        "SELECT event, count() AS total, count(DISTINCT person_id) AS users\nFROM events\nWHERE timestamp >= now() - INTERVAL 14 DAY AND event NOT LIKE '$%'\nGROUP BY event\nORDER BY total DESC\nLIMIT 25",
    },
    {
      label: "Nav Experiment Exposures",
      query:
        "SELECT toString(properties.$feature_flag_response) AS variant, count(DISTINCT person_id) AS users\nFROM events\nWHERE timestamp >= now() - INTERVAL 30 DAY\n  AND event = '$feature_flag_called'\n  AND properties.$feature_flag = 'arena_nav_layout'\nGROUP BY variant\nORDER BY users DESC",
    },
  ],
  postgres_arena: [
    {
      label: "Daily Solves (30d)",
      query:
        "SELECT to_char(day, 'YYYY-MM-DD') AS day, SUM(solve_count)::int AS solves, SUM(total_gp)::int AS total_gp\nFROM analytics.solves_daily\nWHERE day >= CURRENT_DATE - 30\nGROUP BY day\nORDER BY day ASC",
    },
    {
      label: "Open Menu Tabs",
      query:
        "SELECT tab_key, open_users_count\nFROM analytics.nav_tabs_summary\nORDER BY open_users_count DESC",
    },
  ],
  postgres_reviews: [
    {
      label: "Semester Ratings",
      query:
        "SELECT semester_slug, level, review_count, avg_overall, avg_clarity, avg_pace\nFROM analytics.reviews_ratings_aggregate\nORDER BY semester_slug DESC, level ASC",
    },
    {
      label: "Lecture Totals",
      query:
        "SELECT to_char(held_day, 'YYYY-MM-DD') AS day, semester_slug, SUM(total_attendance)::int AS attendance, SUM(total_reviews)::int AS reviews\nFROM analytics.reviews_lectures_aggregate\nGROUP BY 1, 2\nORDER BY 1 DESC\nLIMIT 50",
    },
  ],
  postgres_ide: [
    {
      label: "Collab Rooms (30d)",
      query:
        "SELECT to_char(day, 'YYYY-MM-DD') AS day, join_mode, SUM(rooms_created)::int AS rooms\nFROM analytics.ide_rooms_daily\nWHERE day >= CURRENT_DATE - 30\nGROUP BY 1, 2\nORDER BY 1 ASC",
    },
  ],
};

const LAB_VIZ_OPTIONS = VIZ_TYPES.filter((v) => v.id !== "funnel" && v.id !== "dual_overlay");

export function QueryLabClient({
  initialSavedQueries,
  initialAuditLog,
  editableDashboards,
}: {
  initialSavedQueries: SavedQueryItem[];
  initialAuditLog: QueryAuditItem[];
  editableDashboards: DashboardSummary[];
}) {
  const [engine, setEngine] = useState<AnalyticsQueryEngine>("postgres_arena");
  const [drafts, setDrafts] = useState<Record<AnalyticsQueryEngine, string>>({
    hogql: QUICK_TEMPLATES.hogql[0].query,
    postgres_arena: QUICK_TEMPLATES.postgres_arena[0].query,
    postgres_reviews: QUICK_TEMPLATES.postgres_reviews[0].query,
    postgres_ide: QUICK_TEMPLATES.postgres_ide[0].query,
  });
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AnalyticsQueryResponse | null>(null);
  const [savedQueries, setSavedQueries] = useState<SavedQueryItem[]>(initialSavedQueries);
  const [auditLog, setAuditLog] = useState<QueryAuditItem[]>(initialAuditLog);
  const [bottomTab, setBottomTab] = useState<"saved" | "audit">("saved");
  const [banner, setBanner] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  // Save query drawer state
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");
  const [saveVisibility, setSaveVisibility] = useState<"private" | "shared">("private");
  const [savingQuery, setSavingQuery] = useState(false);

  // Add to Dashboard modal state
  const pinDialogRef = useRef<HTMLFormElement>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinSlug, setPinSlug] = useState<string>(editableDashboards[0]?.slug ?? "");
  const [pinTitle, setPinTitle] = useState("");
  const [pinViz, setPinViz] = useState<VizType>("table");
  const [pinSpan, setPinSpan] = useState<1 | 2>(2);
  const [pinning, setPinning] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      runAbortRef.current?.abort();
    };
  }, []);

  const closePinModal = () => {
    if (!pinning) setPinOpen(false);
  };
  useModalA11y(pinOpen, pinDialogRef, closePinModal);

  const query = drafts[engine];
  const setQuery = (next: string | ((prev: string) => string)) => {
    setDrafts((prev) => ({
      ...prev,
      [engine]: typeof next === "function" ? next(prev[engine]) : next,
    }));
  };

  const abortInFlightRun = () => {
    runAbortRef.current?.abort();
    runAbortRef.current = null;
    setRunning(false);
  };

  const runQuery = async (bypassCache = false) => {
    if (running || !query.trim()) return;
    runAbortRef.current?.abort();
    const controller = new AbortController();
    runAbortRef.current = controller;

    const executedEngine = engine;
    const executedQuery = query.trim();

    setRunning(true);
    setBanner(null);
    try {
      const res = await fetch("/api/lab/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engine: executedEngine, query: executedQuery, bypassCache }),
        signal: controller.signal,
      });
      const json = (await res.json()) as { result?: AnalyticsQueryResponse; error?: string };
      if (controller.signal.aborted) return;

      if (!res.ok || !json.result) {
        setResult({
          ok: false,
          status: "error",
          error: json.error ?? "Query execution failed.",
          durationMs: 0,
          cached: false,
        });
        return;
      }

      setResult(json.result);
      const preview = executedQuery.replace(/\s+/g, " ").slice(0, 240);
      setAuditLog((prev) =>
        [
          {
            id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            actorHandle: "you",
            engine: executedEngine,
            source: "lab" as const,
            queryPreview: preview,
            rowCount: json.result!.ok ? json.result!.rows.length : 0,
            durationMs: json.result!.durationMs,
            cached: json.result!.cached,
            status: json.result!.ok ? ("ok" as const) : json.result!.status,
            errorDetail: json.result!.ok ? null : json.result!.error,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ].slice(0, 40),
      );
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (controller.signal.aborted) return;
      setResult({
        ok: false,
        status: "error",
        error: "Network error while executing query.",
        durationMs: 0,
        cached: false,
      });
    } finally {
      if (runAbortRef.current === controller) {
        runAbortRef.current = null;
        setRunning(false);
      }
    }
  };

  const handleEngineSwitch = (next: AnalyticsQueryEngine) => {
    abortInFlightRun();
    setEngine(next);
    setResult(null);
  };

  const handleSaveQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveTitle.trim() || !query.trim()) return;
    setSavingQuery(true);
    setBanner(null);
    try {
      const res = await fetch("/api/lab/queries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: saveTitle.trim(),
          engine,
          queryText: query,
          visibility: saveVisibility,
        }),
      });
      const json = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !json.id) {
        setBanner({ kind: "error", text: json.error ?? "Could not save query." });
        return;
      }
      setSavedQueries((prev) => [
        {
          id: json.id!,
          title: saveTitle.trim(),
          description: null,
          engine,
          queryText: query.trim(),
          ownerUserId: "me",
          ownerHandle: "you",
          visibility: saveVisibility,
          updatedAt: new Date().toISOString(),
          canDelete: true,
        },
        ...prev,
      ]);
      setSaveTitle("");
      setSaveOpen(false);
      setBanner({ kind: "info", text: "Query saved." });
    } catch {
      setBanner({ kind: "error", text: "Network error while saving query." });
    } finally {
      setSavingQuery(false);
    }
  };

  const handleDeleteSaved = async (id: string) => {
    setDeletingId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/lab/queries/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        setSavedQueries((prev) => prev.filter((q) => q.id !== id));
        setConfirmDeleteId(null);
      } else {
        setBanner({ kind: "error", text: "Could not delete saved query." });
      }
    } catch {
      setBanner({ kind: "error", text: "Network error while deleting saved query." });
    } finally {
      setDeletingId(null);
    }
  };

  const handlePinToDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinSlug || !pinTitle.trim()) {
      setPinError("Select a dashboard and enter a widget title.");
      return;
    }
    setPinning(true);
    setPinError(null);
    try {
      const res = await fetch(`/api/dashboards/${encodeURIComponent(pinSlug)}/widgets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: pinTitle.trim(),
          vizType: pinViz,
          span: pinSpan,
          querySpec: {
            kind: "raw",
            engine,
            query: query.trim(),
          },
        }),
      });
      const json = (await res.json()) as { id?: string; error?: string };
      if (!res.ok) {
        setPinError(json.error ?? "Could not add widget to dashboard.");
        return;
      }
      setPinOpen(false);
      setBanner({ kind: "info", text: `Pinned "${pinTitle.trim()}" to dashboard.` });
    } catch {
      setPinError("Network error while pinning widget.");
    } finally {
      setPinning(false);
    }
  };

  const currentEngineMeta = ENGINES.find((e) => e.id === engine) ?? ENGINES[0];
  const engineViews = ALLOWED_ANALYTICS_VIEWS.filter((v) => v.engine === engine);

  return (
    <div className="space-y-6">
      <section className="panel flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="kicker text-acm-dark">Developer &amp; Admin Tool</p>
          <h1 className="text-2xl font-bold tracking-tight text-title">Query Lab</h1>
          <p className="max-w-2xl text-xs leading-relaxed text-ink/80 sm:text-sm">
            Run ad-hoc PostHog HogQL or read-only Postgres queries against curated, zero-PII views. Every query is 5-second bounded and audit-logged.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSaveOpen((v) => !v)}
            aria-expanded={saveOpen}
            disabled={!query.trim()}
            className="btn btn-ghost text-xs"
          >
            Save Query
          </button>
          <button
            type="button"
            onClick={() => {
              setPinTitle("");
              setPinError(null);
              setPinOpen(true);
            }}
            disabled={!query.trim()}
            className="btn text-xs"
          >
            + Add to Dashboard
          </button>
        </div>
      </section>

      {banner && (
        <div
          role={banner.kind === "error" ? "alert" : "status"}
          className={`border-2 px-4 py-2.5 text-xs font-medium text-title ${
            banner.kind === "error" ? "border-signal bg-signal/10" : "border-line bg-panel"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Engine selector */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Query engine">
        {ENGINES.map((eng) => (
          <button
            key={eng.id}
            type="button"
            aria-pressed={engine === eng.id}
            onClick={() => handleEngineSwitch(eng.id)}
            className={`min-h-10 cursor-pointer border-2 px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              engine === eng.id
                ? "border-line bg-acm-hover text-white"
                : "border-line-soft bg-surface text-ink hover:bg-subtle"
            }`}
          >
            {eng.label}
          </button>
        ))}
      </div>

      {/* Editor + Schema Explorer */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <section className="panel space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-title">Templates:</span>
                {QUICK_TEMPLATES[engine].map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => setQuery(tpl.query)}
                    className="chip cursor-pointer text-[11px] hover:bg-subtle"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-ink/65">Ctrl/⌘ + Enter to run</span>
            </div>

            <label htmlFor="lab-query-editor" className="sr-only">
              Query editor
            </label>
            <textarea
              id="lab-query-editor"
              rows={9}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  if (!running && query.trim()) {
                    void runQuery(false);
                  }
                }
              }}
              spellCheck={false}
              placeholder={currentEngineMeta.placeholder}
              className="field min-h-44 resize-y font-mono text-xs leading-relaxed"
            />

            {saveOpen && (
              <form
                onSubmit={(e) => void handleSaveQuery(e)}
                className="flex flex-wrap items-end gap-2 border border-line-soft bg-surface p-3"
              >
                <div className="min-w-44 flex-1">
                  <label htmlFor="sq-title" className="block text-[11px] font-semibold text-title">
                    Saved Query Name
                  </label>
                  <input
                    id="sq-title"
                    type="text"
                    required
                    maxLength={80}
                    value={saveTitle}
                    onChange={(e) => setSaveTitle(e.target.value)}
                    className="field mt-1 py-1.5 text-xs"
                    placeholder="e.g. Weekly Verified Signups"
                  />
                </div>
                <div>
                  <label htmlFor="sq-vis" className="block text-[11px] font-semibold text-title">
                    Visibility
                  </label>
                  <select
                    id="sq-vis"
                    value={saveVisibility}
                    onChange={(e) => setSaveVisibility(e.target.value as "private" | "shared")}
                    className="field mt-1 py-1.5 text-xs"
                  >
                    <option value="private">Private</option>
                    <option value="shared">Shared with Staff</option>
                  </select>
                </div>
                <button type="submit" disabled={savingQuery || !query.trim()} className="btn min-h-9 text-xs">
                  {savingQuery ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => setSaveOpen(false)}
                  className="btn btn-ghost min-h-9 text-xs"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runQuery(false)}
                  disabled={running || !query.trim()}
                  className="btn text-xs"
                >
                  {running ? "Running…" : "Run Query"}
                </button>
                <button
                  type="button"
                  onClick={() => void runQuery(true)}
                  disabled={running || !query.trim()}
                  className="btn btn-ghost text-xs"
                  title="Bypass 5-minute query cache"
                >
                  Run Fresh
                </button>
              </div>
              <span className="text-[11px] text-ink/65">
                Read-only · 5s timeout · 1,000-row cap
              </span>
            </div>
          </section>

          {/* Results panel */}
          <section className="surface-card p-4 sm:p-5" aria-busy={running}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft pb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-title">Results</h2>
                {running && (
                  <span className="chip text-[10px] text-title">Running…</span>
                )}
              </div>
              {result?.ok && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink/75">
                  <span>{result.rows.length.toLocaleString()} rows</span>
                  <span>· {result.durationMs}ms</span>
                  {result.cached && <span className="chip text-[10px]">Cached</span>}
                  {result.rows.length > 0 && (
                    <CsvExportButton filename={`query-lab-${engine}`} columns={result.columns} rows={result.rows} />
                  )}
                </div>
              )}
            </div>

            <div className={`mt-4 transition-opacity ${running && result ? "opacity-60" : ""}`}>
              {running && !result ? (
                <p className="py-10 text-center text-xs text-ink/75">Running query…</p>
              ) : !result ? (
                <p className="py-10 text-center text-xs text-ink/70">
                  Run a query to inspect results, sort columns, export CSV, or pin to a dashboard.
                </p>
              ) : !result.ok ? (
                <div role="alert" className="border-2 border-signal bg-signal/10 p-3.5 text-xs text-ink/90">
                  <p className="font-semibold text-title">
                    {result.status === "timeout" ? "Query timed out" : "Query rejected or failed"}
                  </p>
                  <p className="mt-1 break-words font-mono text-[11px]">{result.error}</p>
                </div>
              ) : (
                <DataTable
                  columns={result.columns}
                  rows={result.rows}
                  truncated={result.truncated}
                  maxHeightClass="max-h-96"
                />
              )}
            </div>
          </section>
        </div>

        {/* Schema Explorer Sidebar */}
        <aside className="panel h-fit min-w-0 space-y-3 p-4 sm:p-5">
          <h2 className="text-sm font-bold text-title">
            {engine === "hogql" ? "Tracked Event Catalog" : "Allowlisted Views"}
          </h2>
          <p className="text-xs text-ink/75">
            {engine === "hogql"
              ? "Click any event name to append it into your HogQL query."
              : "Click a view to load a starter SELECT query."}
          </p>

          {engine === "hogql" ? (
            <ul className="max-h-[30rem] space-y-2 overflow-y-auto pr-1 text-xs">
              {PXL_EVENT_CATALOG.map((ev) => (
                <li key={ev.event} className="border border-line-soft bg-surface p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setQuery((q) => `${q}\n-- event: '${ev.event}'`)}
                      className="min-w-0 cursor-pointer truncate font-mono font-semibold text-acm-dark hover:underline"
                      title="Append event reference"
                    >
                      {ev.event}
                    </button>
                    <span className="chip shrink-0 text-[10px] uppercase">{ev.app}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-ink/70">{ev.description}</p>
                  {"commonProperties" in ev && ev.commonProperties.length > 0 && (
                    <p className="mt-1 break-words font-mono text-[10px] text-ink/60">
                      props: {ev.commonProperties.join(", ")}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="max-h-[30rem] space-y-2.5 overflow-y-auto pr-1 text-xs">
              {engineViews.map((v) => (
                <li key={v.view} className="border border-line-soft bg-surface p-3">
                  <button
                    type="button"
                    onClick={() =>
                      setQuery(`SELECT ${v.columns.join(", ")}\nFROM ${v.view}\nLIMIT 100`)
                    }
                    className="cursor-pointer break-all text-left font-mono font-semibold text-acm-dark hover:underline"
                  >
                    {v.view}
                  </button>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink/75">{v.description}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {v.columns.map((col) => (
                      <span key={col} className="border border-line-soft bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink/85">
                        {col}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      {/* Saved Queries & Audit Log */}
      <section className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2 border-b border-line-soft pb-3">
          <button
            type="button"
            onClick={() => setBottomTab("saved")}
            aria-pressed={bottomTab === "saved"}
            className={`btn min-h-9 text-xs ${bottomTab === "saved" ? "" : "btn-ghost"}`}
          >
            Saved Queries ({savedQueries.length})
          </button>
          <button
            type="button"
            onClick={() => setBottomTab("audit")}
            aria-pressed={bottomTab === "audit"}
            className={`btn min-h-9 text-xs ${bottomTab === "audit" ? "" : "btn-ghost"}`}
          >
            Recent Audit Log ({auditLog.length})
          </button>
        </div>

        {bottomTab === "saved" ? (
          savedQueries.length === 0 ? (
            <p className="py-8 text-center text-xs text-ink/70">
              No saved queries yet. Write a query above and click “Save Query” to reuse it later.
            </p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {savedQueries.map((sq) => {
                const isDeleting = deletingId === sq.id;
                return (
                  <div key={sq.id} className="flex min-w-0 flex-col justify-between gap-2.5 border border-line-soft bg-surface p-3.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="chip text-[10px]">{ENGINE_SHORT_LABEL.get(sq.engine) ?? sq.engine}</span>
                        <span className="text-[10px] capitalize text-ink/65">{sq.visibility}</span>
                      </div>
                      <p className="truncate text-sm font-bold text-title">{sq.title}</p>
                      <p className="line-clamp-2 font-mono text-[11px] text-ink/70">{sq.queryText}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          abortInFlightRun();
                          setEngine(sq.engine);
                          setDrafts((prev) => ({ ...prev, [sq.engine]: sq.queryText }));
                          setResult(null);
                        }}
                        className="min-h-8 cursor-pointer font-semibold text-acm-dark hover:underline"
                      >
                        Load in Editor
                      </button>
                      {sq.canDelete &&
                        (confirmDeleteId === sq.id ? (
                          <span className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteSaved(sq.id)}
                              disabled={isDeleting}
                              className="btn btn-danger min-h-8 px-2.5 py-1 text-[11px]"
                            >
                              {isDeleting ? "…" : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                              className="min-h-8 cursor-pointer px-1.5 text-[11px] text-ink/75 hover:underline"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(sq.id)}
                            className="min-h-8 cursor-pointer px-1 text-[11px] text-ink/70 hover:text-title hover:underline"
                          >
                            Delete
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : auditLog.length === 0 ? (
          <p className="py-8 text-center text-xs text-ink/70">No query executions recorded yet.</p>
        ) : (
          <div className="mt-4 max-h-80 overflow-auto border border-line-soft">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-panel text-title">
                <tr className="border-b border-line">
                  <th scope="col" className="px-3 py-2 font-semibold">Time</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Staff</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Engine</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Source</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Status</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Rows</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Query Preview</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft bg-surface">
                {auditLog.map((row) => (
                  <tr key={row.id} className="hover:bg-subtle/50">
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-ink/75">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-[11px]">
                      {row.actorHandle ? `@${row.actorHandle}` : "staff"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-[11px]">
                      {ENGINE_SHORT_LABEL.get(row.engine) ?? row.engine}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-[11px] capitalize">{row.source}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-[11px]">
                      <span
                        className={`chip text-[10px] ${
                          row.status === "ok" ? "bg-phosphor/20" : "bg-signal/15"
                        }`}
                      >
                        {row.status} ({row.durationMs}ms)
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px]">{row.rowCount}</td>
                    <td className="max-w-md truncate px-3 py-1.5 font-mono text-[11px] text-ink/75" title={row.queryPreview}>
                      {row.queryPreview}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pin to Dashboard Modal */}
      {pinOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pin-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePinModal();
          }}
        >
          <form
            ref={pinDialogRef}
            tabIndex={-1}
            onSubmit={(e) => void handlePinToDashboard(e)}
            className="panel flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between border-b-2 border-line bg-navy px-5 py-3.5 text-paper">
              <h2 id="pin-modal-title" className="text-sm font-bold">
                Add Query to Dashboard
              </h2>
              <button
                type="button"
                onClick={closePinModal}
                disabled={pinning}
                aria-label="Close modal"
                className="grid h-8 w-8 cursor-pointer place-items-center border border-paper/40 text-sm hover:bg-paper/15 disabled:cursor-not-allowed disabled:opacity-50"
              >
                ×
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {pinError && (
                <div role="alert" className="border-2 border-signal bg-signal/10 p-3 text-xs text-title">
                  {pinError}
                </div>
              )}

              {editableDashboards.length === 0 ? (
                <p className="text-xs leading-relaxed text-ink/80">
                  You don&apos;t have any custom dashboards yet.{" "}
                  <Link href="/" className="font-semibold text-acm-dark underline">
                    Create one on the Dashboards page
                  </Link>{" "}
                  first, then pin this query to it.
                </p>
              ) : (
                <>
                  <div>
                    <label htmlFor="pin-dash" className="block text-xs font-semibold text-title">
                      Target Dashboard
                    </label>
                    <select
                      id="pin-dash"
                      value={pinSlug}
                      onChange={(e) => setPinSlug(e.target.value)}
                      className="field mt-1"
                    >
                      {editableDashboards.map((d) => (
                        <option key={d.id} value={d.slug}>
                          {d.title} ({d.visibility})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="pin-title" className="block text-xs font-semibold text-title">
                      Widget Title
                    </label>
                    <input
                      id="pin-title"
                      type="text"
                      required
                      maxLength={80}
                      value={pinTitle}
                      onChange={(e) => setPinTitle(e.target.value)}
                      className="field mt-1"
                      placeholder="e.g. Custom Weekly Trend"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="pin-viz" className="block text-xs font-semibold text-title">
                        Visualization
                      </label>
                      <select
                        id="pin-viz"
                        value={pinViz}
                        onChange={(e) => setPinViz(e.target.value as VizType)}
                        className="field mt-1"
                      >
                        {LAB_VIZ_OPTIONS.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="block text-xs font-semibold text-title">Card Width</span>
                      <div className="mt-1 flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPinSpan(1)}
                          aria-pressed={pinSpan === 1}
                          className={`btn flex-1 text-xs ${pinSpan === 1 ? "" : "btn-ghost"}`}
                        >
                          Half
                        </button>
                        <button
                          type="button"
                          onClick={() => setPinSpan(2)}
                          aria-pressed={pinSpan === 2}
                          className={`btn flex-1 text-xs ${pinSpan === 2 ? "" : "btn-ghost"}`}
                        >
                          Full
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t-2 border-line bg-panel px-5 py-3.5">
              <button type="button" onClick={closePinModal} disabled={pinning} className="btn btn-ghost text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={pinning || editableDashboards.length === 0}
                className="btn text-xs"
              >
                {pinning ? "Adding…" : "Add Widget"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
