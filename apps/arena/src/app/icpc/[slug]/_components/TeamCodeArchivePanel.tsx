"use client";

import { useEffect, useMemo, useState } from "react";
import { judgeVerdictBadgeClass } from "@/lib/icpc-judge-alerts";
import type {
  TeamSubmissionArchiveItem,
  TeamWorkspaceFileItem,
} from "@/lib/icpc-code-policy";
import { CodeArchiveViewer } from "./CodeArchiveViewer";

type TeamCodeResponse = {
  ok: boolean;
  error?: string;
  team?: { id: string; name: string };
  workspaceFiles?: TeamWorkspaceFileItem[];
  submissions?: TeamSubmissionArchiveItem[];
};

type ImportIdeResult = {
  ok: boolean;
  error?: string;
  targetFolder?: string;
  importedCount?: number;
  skippedExistingCount?: number;
  skippedLimitCount?: number;
  launchUrl?: string;
};

function formatShortTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return null;
  }
}

function splitPathDisplay(filePath: string): { folder: string | null; name: string } {
  const idx = filePath.lastIndexOf("/");
  if (idx < 0) return { folder: null, name: filePath };
  return { folder: filePath.slice(0, idx), name: filePath.slice(idx + 1) };
}

export function TeamCodeArchivePanel({
  slug,
  isSignedInUser,
}: {
  slug: string;
  isSignedInUser: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [teamName, setTeamName] = useState<string | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = useState<TeamWorkspaceFileItem[]>([]);
  const [submissions, setSubmissions] = useState<TeamSubmissionArchiveItem[]>([]);

  const [section, setSection] = useState<"workspace" | "submissions">("workspace");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);

  const [subProblemFilter, setSubProblemFilter] = useState<string>("all");
  const [acOnly, setAcOnly] = useState(false);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [fetchedSubCode, setFetchedSubCode] = useState<Record<string, { filename: string; code: string }>>({});
  const [failedSubIds, setFailedSubIds] = useState<Record<string, boolean>>({});

  const [importing, setImporting] = useState(false);
  const [importFlash, setImportFlash] = useState<{
    ok: boolean;
    text: string;
    launchUrl?: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/icpc/${encodeURIComponent(slug)}/team-code`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as TeamCodeResponse | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !data?.ok) {
          setError(data?.error ?? "Could not load your team's contest code.");
          setLoading(false);
          return;
        }
        const ws = data.workspaceFiles ?? [];
        const subs = data.submissions ?? [];
        setError(null);
        setTeamName(data.team?.name ?? null);
        setWorkspaceFiles(ws);
        setSubmissions(subs);
        if (ws.length > 0) {
          setSelectedFilePath((prev) => prev ?? ws[0].filePath);
        } else if (subs.length > 0) {
          setSelectedSubId((prev) => prev ?? subs[0].id);
          setSection("submissions");
        }
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Network error while loading your team's contest code.");
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [slug, reloadNonce]);

  const activeFile = useMemo(
    () => workspaceFiles.find((f) => f.filePath === selectedFilePath) ?? workspaceFiles[0] ?? null,
    [workspaceFiles, selectedFilePath],
  );

  const problemLetters = useMemo(() => {
    const set = new Set<string>();
    for (const s of submissions) {
      if (s.problemLetter) set.add(s.problemLetter);
    }
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [submissions]);

  const filteredSubs = useMemo(() => {
    return submissions.filter((s) => {
      if (subProblemFilter !== "all" && s.problemLetter !== subProblemFilter) return false;
      if (acOnly && s.verdict.toUpperCase() !== "AC") return false;
      return true;
    });
  }, [submissions, subProblemFilter, acOnly]);

  const activeSub = useMemo(
    () => filteredSubs.find((s) => s.id === selectedSubId) ?? filteredSubs[0] ?? null,
    [filteredSubs, selectedSubId],
  );

  const acCount = useMemo(
    () => submissions.filter((s) => s.verdict.toUpperCase() === "AC").length,
    [submissions],
  );

  // Lazily fetch source code for a selected submission if not archived inline yet.
  // Tracks `failedSubIds` so loading state never flashes an error frame and failed fetches never loop.
  useEffect(() => {
    if (section !== "submissions" || !activeSub) return;
    if (activeSub.code !== null || fetchedSubCode[activeSub.id] || failedSubIds[activeSub.id]) return;
    const controller = new AbortController();
    const subId = activeSub.id;
    fetch(
      `/api/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(subId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { ok?: boolean; data?: { files?: Array<{ filename: string; source: string }> } } | null) => {
        if (controller.signal.aborted) return;
        const first = json?.data?.files?.[0];
        if (first) {
          setFetchedSubCode((prev) => ({
            ...prev,
            [subId]: { filename: first.filename, code: first.source },
          }));
        } else {
          setFailedSubIds((prev) => ({ ...prev, [subId]: true }));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailedSubIds((prev) => ({ ...prev, [subId]: true }));
        }
      });
    return () => {
      controller.abort();
    };
  }, [section, activeSub, fetchedSubCode, failedSubIds, slug]);

  const handleImportToIde = async () => {
    if (importing) return;
    setImporting(true);
    setImportFlash(null);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/team-code/import-ide`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as ImportIdeResult | null;
      if (!res.ok || !data?.ok) {
        setImportFlash({ ok: false, text: data?.error ?? "Could not import files into PXL IDE." });
      } else if ((data.importedCount ?? 0) === 0 && (data.skippedExistingCount ?? 0) > 0) {
        setImportFlash({
          ok: true,
          text: `Already imported in your PXL IDE folder "${data.targetFolder}".`,
          launchUrl: data.launchUrl,
        });
      } else {
        const limitNote =
          (data.skippedLimitCount ?? 0) > 0
            ? ` (${data.skippedLimitCount} skipped due to the 50-file workspace limit)`
            : "";
        setImportFlash({
          ok: true,
          text: `Imported ${data.importedCount ?? 0} ${data.importedCount === 1 ? "file" : "files"} into "${data.targetFolder}"${limitNote}.`,
          launchUrl: data.launchUrl,
        });
      }
    } catch {
      setImportFlash({ ok: false, text: "Network error while importing to PXL IDE." });
    } finally {
      setImporting(false);
    }
  };

  if (loading) {
    return (
      <div className="border-2 border-line bg-panel p-8 text-center font-mono text-xs text-ink/70">
        Loading your team&apos;s contest code archive…
      </div>
    );
  }

  if (error) {
    return (
      <div className="border-2 border-line bg-panel p-8 space-y-3">
        <p className="font-pixel text-xs text-signal">CODE ARCHIVE UNAVAILABLE</p>
        <p className="font-term text-base text-ink/80">{error}</p>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setLoading(true);
            setReloadNonce((n) => n + 1);
          }}
          className="btn btn-ghost text-xs min-h-9"
        >
          RETRY
        </button>
      </div>
    );
  }

  const totalCount = workspaceFiles.length + submissions.length;

  return (
    <section className="border-2 border-line bg-panel p-6 sm:p-7 space-y-6">
      {/* Header & Primary Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line pb-5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-pixel text-sm sm:text-base text-title">OUR CONTEST CODE</h2>
            {teamName && (
              <span className="border border-acm bg-acm/12 px-2.5 py-0.5 font-mono text-xs font-bold text-title">
                {teamName}
              </span>
            )}
          </div>
          <p className="font-term text-base text-ink/75 max-w-2xl">
            Private archive of your team&apos;s IDE workspace files (including unsubmitted drafts) and all submitted solutions from this contest.
          </p>
        </div>

        {totalCount > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              href={`/api/icpc/${encodeURIComponent(slug)}/team-code/download`}
              className="btn btn-primary text-xs px-4 py-2 min-h-9"
            >
              ⬇ DOWNLOAD ALL (.ZIP)
            </a>
            {isSignedInUser && (
              <button
                type="button"
                disabled={importing}
                onClick={handleImportToIde}
                className="btn btn-ghost text-xs px-4 py-2 min-h-9"
              >
                {importing ? "IMPORTING…" : "📥 IMPORT TO PXL IDE"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Import confirmation banner */}
      {importFlash && (
        <div
          role="status"
          aria-live="polite"
          className={`flex flex-wrap items-center justify-between gap-3 border-2 px-4 py-3 font-mono text-xs ${
            importFlash.ok
              ? "border-emerald-600/80 bg-emerald-500/15 text-ink"
              : "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span>{importFlash.text}</span>
          {importFlash.launchUrl && (
            <a
              href={importFlash.launchUrl}
              target="_blank"
              rel="noreferrer"
              className="min-h-9 inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 text-xs font-bold text-white hover:brightness-110"
            >
              OPEN PXL IDE ↗
            </a>
          )}
        </div>
      )}

      {!isSignedInUser && totalCount > 0 && (
        <div className="border border-control/75 bg-surface px-4 py-2.5 font-mono text-xs text-ink/75">
          Download the <strong>.zip</strong> anytime, or sign in with your Arena account to import these files directly into your PXL IDE cloud workspace.
        </div>
      )}

      {/* Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Team code sections" className="flex flex-wrap gap-2">
          <button
            type="button"
            role="tab"
            id="team-code-tab-workspace"
            aria-controls="team-code-panel-workspace"
            aria-selected={section === "workspace"}
            onClick={() => setSection("workspace")}
            className={`min-h-9 border-2 px-4 py-2 font-mono text-xs font-bold transition ${
              section === "workspace"
                ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                : "border-control bg-surface text-ink hover:border-line"
            }`}
          >
            IDE WORKSPACE FILES ({workspaceFiles.length})
          </button>
          <button
            type="button"
            role="tab"
            id="team-code-tab-submissions"
            aria-controls="team-code-panel-submissions"
            aria-selected={section === "submissions"}
            onClick={() => setSection("submissions")}
            className={`min-h-9 border-2 px-4 py-2 font-mono text-xs font-bold transition ${
              section === "submissions"
                ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                : "border-control bg-surface text-ink hover:border-line"
            }`}
          >
            SUBMITTED SOLUTIONS ({submissions.length})
          </button>
        </div>

        {submissions.length > 0 && (
          <span className="font-mono text-xs text-ink/70">
            {acCount} Accepted · {submissions.length} total{" "}
            {submissions.length === 1 ? "submission" : "submissions"}
          </span>
        )}
      </div>

      {/* IDE Workspace Files */}
      {section === "workspace" && (
        <div role="tabpanel" id="team-code-panel-workspace" aria-labelledby="team-code-tab-workspace">
          {workspaceFiles.length === 0 ? (
            <div className="border-2 border-dashed border-control bg-surface p-10 text-center space-y-2">
              <p className="font-pixel text-xs text-title">NO IDE WORKSPACE FILES RECORDED</p>
              <p className="font-term text-base text-ink/70 max-w-lg mx-auto">
                No saved IDE drafts or snapshots were found for your team in this contest.
                {submissions.length > 0 &&
                  " Switch to Submitted Solutions above to inspect or copy all code you submitted."}
              </p>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
              <div className="space-y-2 border-2 border-line bg-surface p-3 max-h-60 lg:max-h-[660px] overflow-y-auto">
                <div className="px-1.5 pb-1 font-mono text-[11px] font-bold uppercase tracking-wide text-ink/65">
                  Files ({workspaceFiles.length})
                </div>
                {workspaceFiles.map((f) => {
                  const selected = activeFile?.filePath === f.filePath;
                  const { folder, name } = splitPathDisplay(f.filePath);
                  const when = formatShortTime(f.updatedAt);
                  return (
                    <button
                      key={f.filePath}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      onClick={() => setSelectedFilePath(f.filePath)}
                      className={`w-full text-left border-2 px-3 py-2.5 font-mono text-xs transition ${
                        selected
                          ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                          : "border-control/75 bg-panel text-ink hover:border-line"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {folder && (
                          <span
                            className={`shrink-0 border px-1.5 py-0.5 text-[10px] font-bold ${
                              selected
                                ? "border-white/50 bg-white/15 text-white"
                                : "border-control/75 bg-surface text-title"
                            }`}
                          >
                            {folder}
                          </span>
                        )}
                        <span className="font-bold truncate">{name}</span>
                      </div>
                      <div
                        className={`mt-1.5 flex items-center justify-between gap-2 text-[11px] ${
                          selected ? "text-white/85" : "text-ink/65"
                        }`}
                      >
                        <span className="uppercase font-semibold">{f.language}</span>
                        <span className="truncate">
                          {when ?? (f.source === "snapshot" ? "IDE snapshot" : "IDE file")}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="min-w-0">
                {activeFile && (
                  <CodeArchiveViewer
                    key={`ws:${activeFile.filePath}`}
                    code={activeFile.code}
                    displayTitle={activeFile.filePath}
                    downloadName={activeFile.filePath}
                    language={activeFile.language}
                    subtitle={
                      activeFile.source === "snapshot"
                        ? `Captured from Contest Mode IDE snapshot${formatShortTime(activeFile.updatedAt) ? ` · ${formatShortTime(activeFile.updatedAt)}` : ""}`
                        : `Synced from PXL IDE${formatShortTime(activeFile.updatedAt) ? ` · ${formatShortTime(activeFile.updatedAt)}` : ""}`
                    }
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Submitted Solutions */}
      {section === "submissions" && (
        <div role="tabpanel" id="team-code-panel-submissions" aria-labelledby="team-code-tab-submissions">
          {submissions.length === 0 ? (
            <div className="border-2 border-dashed border-control bg-surface p-10 text-center space-y-2">
              <p className="font-pixel text-xs text-title">NO SUBMITTED SOLUTIONS</p>
              <p className="font-term text-base text-ink/70">
                No submissions were recorded for your team in this contest.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-control bg-surface px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  <button
                    type="button"
                    aria-pressed={subProblemFilter === "all"}
                    onClick={() => setSubProblemFilter("all")}
                    className={`min-h-9 border px-3 py-1 font-bold transition ${
                      subProblemFilter === "all"
                        ? "border-line bg-acm text-white"
                        : "border-control bg-panel text-ink hover:border-line"
                    }`}
                  >
                    All ({submissions.length})
                  </button>
                  {problemLetters.map((letter) => (
                    <button
                      key={letter}
                      type="button"
                      aria-pressed={subProblemFilter === letter}
                      onClick={() => setSubProblemFilter(letter)}
                      className={`min-h-9 border px-3 py-1 font-bold transition ${
                        subProblemFilter === letter
                          ? "border-line bg-acm text-white"
                          : "border-control bg-panel text-ink hover:border-line"
                      }`}
                    >
                      {letter}
                    </button>
                  ))}
                </div>
                <label className="min-h-9 flex items-center gap-2 font-mono text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acOnly}
                    onChange={(e) => setAcOnly(e.target.checked)}
                  />
                  Accepted only
                </label>
              </div>

              {filteredSubs.length === 0 ? (
                <div className="border border-control bg-surface p-8 text-center space-y-3">
                  <p className="font-term text-base text-ink/75">
                    No submissions match the selected filters.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSubProblemFilter("all");
                      setAcOnly(false);
                    }}
                    className="btn btn-ghost text-xs min-h-9"
                  >
                    CLEAR FILTERS
                  </button>
                </div>
              ) : (
                <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
                  <div className="space-y-2 border-2 border-line bg-surface p-3 max-h-60 lg:max-h-[660px] overflow-y-auto">
                    <div className="px-1.5 pb-1 font-mono text-[11px] font-bold uppercase tracking-wide text-ink/65">
                      Submissions ({filteredSubs.length})
                    </div>
                    {filteredSubs.map((s) => {
                      const selected = activeSub?.id === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-current={selected ? "true" : undefined}
                          onClick={() => setSelectedSubId(s.id)}
                          className={`w-full text-left border-2 px-3 py-2.5 font-mono text-xs transition ${
                            selected
                              ? "border-line bg-acm/15 ring-1 ring-acm"
                              : "border-control/75 bg-panel hover:border-line"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-title">
                              Problem {s.problemLetter} · #{s.id}
                            </span>
                            <span
                              className={`border px-2 py-0.5 text-[10px] font-bold ${judgeVerdictBadgeClass(s.verdict)}`}
                            >
                              {s.verdict}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-ink/65">
                            <span className="uppercase">
                              {s.language}
                              {s.maxRunTimeMs !== null ? ` · ${s.maxRunTimeMs}ms` : ""}
                            </span>
                            <span>{s.contestTime ?? formatShortTime(s.submittedAt) ?? ""}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="min-w-0">
                    {activeSub && (() => {
                      const resolvedCode = activeSub.code ?? fetchedSubCode[activeSub.id]?.code ?? null;
                      const resolvedName = fetchedSubCode[activeSub.id]?.filename ?? activeSub.filename;
                      const detailHref = `/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(activeSub.id)}`;
                      const detailLink = (
                        <a
                          href={detailHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-9 inline-flex items-center border border-control bg-surface px-3 py-1.5 font-mono text-xs font-bold text-title hover:bg-ink/5"
                        >
                          FULL DETAIL ↗
                        </a>
                      );
                      if (resolvedCode === null && !failedSubIds[activeSub.id]) {
                        return (
                          <div className="border-2 border-line bg-surface p-8 text-center font-mono text-xs text-ink/70">
                            Loading submission source…
                          </div>
                        );
                      }
                      if (resolvedCode === null) {
                        return (
                          <div className="border-2 border-line bg-surface p-8 text-center space-y-3">
                            <p className="font-mono text-xs text-ink/75">
                              Source code could not be loaded inline.
                            </p>
                            {detailLink}
                          </div>
                        );
                      }
                      return (
                        <CodeArchiveViewer
                          key={`sub:${activeSub.id}`}
                          code={resolvedCode}
                          displayTitle={`${activeSub.problemLetter}. ${activeSub.problemTitle} — ${resolvedName}`}
                          downloadName={resolvedName}
                          language={activeSub.language}
                          subtitle={`${activeSub.verdict}${activeSub.maxRunTimeMs !== null ? ` · ${activeSub.maxRunTimeMs}ms` : ""}${activeSub.contestTime ? ` · ${activeSub.contestTime}` : ""}`}
                          beforeActions={detailLink}
                        />
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
