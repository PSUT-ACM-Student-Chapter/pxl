"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { judgeVerdictBadgeClass } from "@/lib/icpc-judge-alerts";
import type {
  TeamSubmissionArchiveItem,
  TeamWorkspaceFileItem,
} from "@/lib/icpc-code-policy";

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

function CodeBlockWithLines({ code, filename }: { code: string; filename: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const lines = useMemo(() => code.split("\n"), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="border-2 border-line/50 bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/30 bg-panel px-3 py-1.5 font-mono text-xs">
        <span className="font-bold text-title truncate">{filename}</span>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] text-ink/60">{lines.length} lines</span>
          <button
            type="button"
            onClick={handleCopy}
            className="border border-line/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-title hover:border-line hover:bg-acm hover:text-white"
          >
            {copied ? "COPIED ✓" : "COPY"}
          </button>
        </div>
      </div>
      <div className="max-h-[540px] overflow-auto font-mono text-xs leading-5">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-ink/5">
                <td className="select-none border-r border-line/20 px-2.5 py-0 text-right align-top text-[11px] text-ink/45 w-10">
                  {idx + 1}
                </td>
                <td className="px-3 py-0 whitespace-pre text-ink">{line || " "}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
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
  const [teamName, setTeamName] = useState<string | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = useState<TeamWorkspaceFileItem[]>([]);
  const [submissions, setSubmissions] = useState<TeamSubmissionArchiveItem[]>([]);

  const [section, setSection] = useState<"workspace" | "submissions">("workspace");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);

  const [subProblemFilter, setSubProblemFilter] = useState<string>("all");
  const [acOnly, setAcOnly] = useState(false);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [fetchedSubCode, setFetchedSubCode] = useState<Record<string, { filename: string; code: string }>>({});
  const [loadingSubId, setLoadingSubId] = useState<string | null>(null);

  const [importing, setImporting] = useState(false);
  const [importFlash, setImportFlash] = useState<{
    ok: boolean;
    text: string;
    launchUrl?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/icpc/${encodeURIComponent(slug)}/team-code`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as TeamCodeResponse | null;
        if (cancelled) return;
        if (!res.ok || !data?.ok) {
          setError(data?.error ?? "Could not load your team's contest code.");
          setLoading(false);
          return;
        }
        const ws = data.workspaceFiles ?? [];
        const subs = data.submissions ?? [];
        setTeamName(data.team?.name ?? null);
        setWorkspaceFiles(ws);
        setSubmissions(subs);
        if (ws.length > 0) {
          setSelectedFilePath(ws[0].filePath);
          setSection("workspace");
        } else if (subs.length > 0) {
          setSelectedSubId(subs[0].id);
          setSection("submissions");
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Network error while loading your team's contest code.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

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

  // Lazily fetch source code for a selected submission if it wasn't archived inline yet
  useEffect(() => {
    if (section !== "submissions" || !activeSub) return;
    if (activeSub.code !== null || fetchedSubCode[activeSub.id]) return;
    let cancelled = false;
    const subId = activeSub.id;
    const t = setTimeout(() => {
      if (!cancelled) setLoadingSubId(subId);
    }, 0);
    fetch(
      `/api/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(subId)}`,
      { cache: "no-store" },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { ok?: boolean; data?: { files?: Array<{ filename: string; source: string }> } } | null) => {
        if (cancelled) return;
        const first = json?.data?.files?.[0];
        if (first) {
          setFetchedSubCode((prev) => ({
            ...prev,
            [subId]: { filename: first.filename, code: first.source },
          }));
        }
        setLoadingSubId((prev) => (prev === subId ? null : prev));
      })
      .catch(() => {
        if (!cancelled) setLoadingSubId((prev) => (prev === subId ? null : prev));
      });
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [section, activeSub, fetchedSubCode, slug]);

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
            ? ` (${data.skippedLimitCount} skipped due to the 50-file workspace cap)`
            : "";
        setImportFlash({
          ok: true,
          text: `Imported ${data.importedCount ?? 0} file${(data.importedCount ?? 0) === 1 ? "" : "s"} into "${data.targetFolder}"${limitNote}.`,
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
      <div className="border-2 border-line bg-panel p-6 font-mono text-xs text-ink/70">
        Loading your team&apos;s contest code archive…
      </div>
    );
  }

  if (error) {
    return (
      <div className="border-2 border-line bg-panel p-6 space-y-2">
        <p className="font-pixel text-xs text-signal">CODE ARCHIVE UNAVAILABLE</p>
        <p className="font-term text-base text-ink/80">{error}</p>
      </div>
    );
  }

  const totalCount = workspaceFiles.length + submissions.length;

  return (
    <div className="border-2 border-line bg-panel p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-line/30 pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-pixel text-sm text-title">OUR CONTEST CODE</h2>
            {teamName && (
              <span className="border border-acm/70 bg-acm/10 px-2 py-0.5 font-mono text-[11px] font-bold text-acm-dark">
                {teamName}
              </span>
            )}
          </div>
          <p className="font-term text-sm text-ink/75">
            Your team&apos;s private IDE workspace files (including unsubmitted drafts) and submitted solutions from this contest.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {totalCount > 0 && (
            <a
              href={`/api/icpc/${encodeURIComponent(slug)}/team-code/download`}
              className="btn btn-primary text-xs"
            >
              ⬇ DOWNLOAD ALL (.ZIP)
            </a>
          )}
          {totalCount > 0 && isSignedInUser && (
            <button
              type="button"
              disabled={importing}
              onClick={handleImportToIde}
              className="btn btn-ghost text-xs"
            >
              {importing ? "IMPORTING…" : "📥 IMPORT TO MY PXL IDE"}
            </button>
          )}
        </div>
      </div>

      {importFlash && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-2 px-3.5 py-2 font-mono text-xs ${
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
              className="border border-line bg-acm px-2.5 py-1 text-[11px] font-bold text-white hover:brightness-110"
            >
              OPEN PXL IDE ↗
            </a>
          )}
        </div>
      )}

      {!isSignedInUser && totalCount > 0 && (
        <p className="font-mono text-[11px] text-ink/65">
          Tip: download the <strong>.zip</strong> now, or sign in with your Arena account to import these files directly into your PXL IDE cloud workspace.
        </p>
      )}

      {/* Sub-section Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSection("workspace")}
          className={`border-2 px-3 py-1 font-mono text-xs font-bold ${
            section === "workspace"
              ? "border-line bg-acm text-white"
              : "border-line/40 bg-surface text-ink hover:border-line"
          }`}
        >
          IDE WORKSPACE FILES ({workspaceFiles.length})
        </button>
        <button
          type="button"
          onClick={() => setSection("submissions")}
          className={`border-2 px-3 py-1 font-mono text-xs font-bold ${
            section === "submissions"
              ? "border-line bg-acm text-white"
              : "border-line/40 bg-surface text-ink hover:border-line"
          }`}
        >
          SUBMITTED SOLUTIONS ({submissions.length})
        </button>
      </div>

      {section === "workspace" && (
        workspaceFiles.length === 0 ? (
          <div className="border border-line/40 bg-surface p-6 text-center font-term text-base text-ink/70">
            No IDE workspace files or snapshots were recorded for your team in this contest.
            {submissions.length > 0 && " Check the Submitted Solutions tab to view your submitted code."}
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
            <div className="space-y-1.5 border border-line/40 bg-surface p-2 max-h-[540px] overflow-y-auto">
              {workspaceFiles.map((f) => {
                const selected = activeFile?.filePath === f.filePath;
                return (
                  <button
                    key={f.filePath}
                    type="button"
                    onClick={() => setSelectedFilePath(f.filePath)}
                    className={`w-full text-left border px-2.5 py-2 font-mono text-xs transition ${
                      selected
                        ? "border-line bg-acm text-white"
                        : "border-transparent bg-panel text-ink hover:border-line/50"
                    }`}
                  >
                    <div className="font-bold truncate">{f.filePath}</div>
                    <div className={`mt-0.5 flex items-center justify-between text-[10px] ${selected ? "text-white/85" : "text-ink/60"}`}>
                      <span className="uppercase">{f.language}</span>
                      <span>{f.source === "snapshot" ? "IDE snapshot" : "IDE file"}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="min-w-0">
              {activeFile && (
                <CodeBlockWithLines code={activeFile.code} filename={activeFile.filePath} />
              )}
            </div>
          </div>
        )
      )}

      {section === "submissions" && (
        submissions.length === 0 ? (
          <div className="border border-line/40 bg-surface p-6 text-center font-term text-base text-ink/70">
            No submitted solutions were found for your team in this contest.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => setSubProblemFilter("all")}
                  className={`border px-2 py-0.5 font-bold ${
                    subProblemFilter === "all"
                      ? "border-line bg-acm text-white"
                      : "border-line/40 bg-surface text-ink hover:border-line"
                  }`}
                >
                  All ({submissions.length})
                </button>
                {problemLetters.map((letter) => (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => setSubProblemFilter(letter)}
                    className={`border px-2 py-0.5 font-bold ${
                      subProblemFilter === letter
                        ? "border-line bg-acm text-white"
                        : "border-line/40 bg-surface text-ink hover:border-line"
                    }`}
                  >
                    {letter}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 font-mono text-xs">
                <input
                  type="checkbox"
                  checked={acOnly}
                  onChange={(e) => setAcOnly(e.target.checked)}
                />
                Accepted only
              </label>
            </div>

            {filteredSubs.length === 0 ? (
              <p className="font-term text-sm text-ink/70">No submissions match this filter.</p>
            ) : (
              <div className="grid gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
                <div className="space-y-1.5 border border-line/40 bg-surface p-2 max-h-[540px] overflow-y-auto">
                  {filteredSubs.map((s) => {
                    const selected = activeSub?.id === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSubId(s.id)}
                        className={`w-full text-left border px-2.5 py-2 font-mono text-xs ${
                          selected
                            ? "border-line bg-acm/15 ring-1 ring-line"
                            : "border-line/20 bg-panel hover:border-line/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-title">
                            Problem {s.problemLetter} · #{s.id}
                          </span>
                          <span className={`border px-1.5 py-0.5 text-[10px] font-bold ${judgeVerdictBadgeClass(s.verdict)}`}>
                            {s.verdict}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-ink/65">
                          <span className="uppercase">
                            {s.language}
                            {s.maxRunTimeMs !== null ? ` · ${s.maxRunTimeMs}ms` : ""}
                          </span>
                          <span>{s.contestTime ?? ""}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="min-w-0 space-y-2">
                  {activeSub && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                        <span className="text-ink/80">
                          <strong>
                            {activeSub.problemLetter}. {activeSub.problemTitle}
                          </strong>{" "}
                          · {activeSub.language.toUpperCase()}
                          {activeSub.maxRunTimeMs !== null ? ` · ${activeSub.maxRunTimeMs}ms` : ""}
                        </span>
                        <a
                          href={`/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(activeSub.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="border border-line/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-title hover:border-line hover:bg-acm hover:text-white"
                        >
                          FULL DETAIL ↗
                        </a>
                      </div>
                      {(() => {
                        const resolvedCode = activeSub.code ?? fetchedSubCode[activeSub.id]?.code ?? null;
                        const resolvedName = fetchedSubCode[activeSub.id]?.filename ?? activeSub.filename;
                        if (loadingSubId === activeSub.id && resolvedCode === null) {
                          return (
                            <div className="border border-line/40 bg-surface p-6 font-mono text-xs text-ink/70">
                              Loading submission source…
                            </div>
                          );
                        }
                        if (resolvedCode === null) {
                          return (
                            <div className="border border-line/40 bg-surface p-6 font-mono text-xs text-ink/70">
                              Source code could not be loaded inline. Try opening the Full Detail link above.
                            </div>
                          );
                        }
                        return <CodeBlockWithLines code={resolvedCode} filename={resolvedName} />;
                      })()}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
