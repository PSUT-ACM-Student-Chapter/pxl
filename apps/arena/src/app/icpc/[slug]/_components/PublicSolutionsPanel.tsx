"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PublicAcceptedSubmissionItem } from "@/lib/icpc-code-archive";
import { CodeArchiveViewer } from "./CodeArchiveViewer";

type LoadedSolutionSource = {
  filename: string;
  source: string;
  teamName: string;
  problemLetter: string;
  problemTitle: string;
  language: string | null;
  maxRunTimeMs: number | null;
};

export function PublicSolutionsPanel({
  slug,
  isPubliclyPublished = true,
}: {
  slug: string;
  isPubliclyPublished?: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [solutions, setSolutions] = useState<PublicAcceptedSubmissionItem[]>([]);

  const [problemFilter, setProblemFilter] = useState<string>("all");
  const [langFilter, setLangFilter] = useState<string>("all");
  const [teamQuery, setTeamQuery] = useState<string>("");

  const [previewSubId, setPreviewSubId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewCache, setPreviewCache] = useState<Record<string, LoadedSolutionSource>>({});

  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort();
    };
  }, []);

  // Close preview drawer with Escape
  useEffect(() => {
    if (!previewSubId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        previewAbortRef.current?.abort();
        setPreviewSubId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewSubId]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/icpc/${encodeURIComponent(slug)}/public-solutions`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          solutions?: PublicAcceptedSubmissionItem[];
        } | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !data?.ok) {
          setError(data?.error ?? "Public Accepted solutions are not available.");
          setLoading(false);
          return;
        }
        setError(null);
        setSolutions(data.solutions ?? []);
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Could not load public Accepted solutions.");
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [slug, reloadNonce]);

  const problemLetters = useMemo(() => {
    const set = new Set<string>();
    for (const s of solutions) set.add(s.problemLetter);
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [solutions]);

  const languages = useMemo(() => {
    const set = new Set<string>();
    for (const s of solutions) set.add(s.language);
    return [...set].sort();
  }, [solutions]);

  const filtered = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    return solutions.filter((s) => {
      if (problemFilter !== "all" && s.problemLetter !== problemFilter) return false;
      if (langFilter !== "all" && s.language !== langFilter) return false;
      if (q && !s.teamName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [solutions, problemFilter, langFilter, teamQuery]);

  const hasActiveFilters = problemFilter !== "all" || langFilter !== "all" || teamQuery.trim() !== "";

  const handlePreview = async (subId: string) => {
    if (previewSubId === subId) {
      previewAbortRef.current?.abort();
      setPreviewSubId(null);
      setPreviewLoading(false);
      setPreviewError(null);
      return;
    }

    previewAbortRef.current?.abort();
    const seq = ++previewSeqRef.current;
    setPreviewSubId(subId);
    setPreviewError(null);

    // Bring preview drawer into view and move focus cleanly for keyboard/mobile users.
    requestAnimationFrame(() => {
      drawerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      drawerRef.current?.focus({ preventScroll: true });
    });

    if (previewCache[subId]) {
      setPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    previewAbortRef.current = controller;
    setPreviewLoading(true);

    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(subId)}`,
        { cache: "no-store", signal: controller.signal },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        data?: {
          files?: Array<{ filename: string; source: string }>;
          team?: { name: string };
          problem?: { letter: string; title: string };
          language?: string | null;
          maxRunTimeMs?: number | null;
        };
      } | null;
      if (controller.signal.aborted || seq !== previewSeqRef.current) return;
      if (!res.ok || !json?.ok || !json.data?.files?.[0]) {
        setPreviewError(json?.error ?? "Could not load solution source.");
      } else {
        const first = json.data.files[0];
        setPreviewCache((prev) => ({
          ...prev,
          [subId]: {
            filename: first.filename,
            source: first.source,
            teamName: json.data?.team?.name ?? "Team",
            problemLetter: json.data?.problem?.letter ?? "?",
            problemTitle: json.data?.problem?.title ?? "",
            language: json.data?.language ?? null,
            maxRunTimeMs: json.data?.maxRunTimeMs ?? null,
          },
        }));
      }
    } catch {
      if (!controller.signal.aborted && seq === previewSeqRef.current) {
        setPreviewError("Network error while loading solution source.");
      }
    } finally {
      if (!controller.signal.aborted && seq === previewSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  };

  const activePreview = previewSubId ? previewCache[previewSubId] ?? null : null;

  if (loading) {
    return (
      <div className="border-2 border-line bg-panel p-8 text-center font-mono text-xs text-ink/70">
        Loading Accepted solutions…
      </div>
    );
  }

  if (error) {
    return (
      <div className="border-2 border-line bg-panel p-8 space-y-3">
        <p className="font-pixel text-xs text-signal">ACCEPTED SOLUTIONS UNAVAILABLE</p>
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

  return (
    <section className="border-2 border-line bg-panel p-6 sm:p-7 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line pb-5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-pixel text-sm sm:text-base text-title">ACCEPTED SOLUTIONS</h2>
            {!isPubliclyPublished && (
              <span className="border border-amber bg-amber/20 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                STAFF PREVIEW · NOT PUBLIC
              </span>
            )}
          </div>
          <p className="font-term text-base text-ink/75 max-w-2xl">
            {isPubliclyPublished
              ? "Browse post-contest Accepted (AC) solutions from participating teams for learning and upsolving. Unsubmitted drafts remain private."
              : "Staff-only preview of Accepted (AC) solutions. Contestants and visitors cannot see this tab until you enable Public Accepted Solutions in Admin Studio."}
          </p>
        </div>
        <span className="border border-emerald-600/80 bg-emerald-500/15 px-3 py-1 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-200 shrink-0">
          {filtered.length} AC {filtered.length === 1 ? "solution" : "solutions"}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 border border-control bg-surface px-4 py-3 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={problemFilter === "all"}
            onClick={() => setProblemFilter("all")}
            className={`min-h-9 border px-3 py-1.5 font-bold transition ${
              problemFilter === "all"
                ? "border-line bg-acm text-white"
                : "border-control bg-panel text-ink hover:border-line"
            }`}
          >
            All
          </button>
          {problemLetters.map((letter) => (
            <button
              key={letter}
              type="button"
              aria-pressed={problemFilter === letter}
              onClick={() => setProblemFilter(letter)}
              className={`min-h-9 border px-3 py-1.5 font-bold transition ${
                problemFilter === letter
                  ? "border-line bg-acm text-white"
                  : "border-control bg-panel text-ink hover:border-line"
              }`}
            >
              {letter}
            </button>
          ))}
        </div>

        {languages.length > 1 && (
          <select
            value={langFilter}
            onChange={(e) => setLangFilter(e.target.value)}
            aria-label="Filter by language"
            className="min-h-9 border border-control bg-panel px-3 py-1.5 text-xs uppercase text-ink"
          >
            <option value="all">All languages</option>
            {languages.map((lang) => (
              <option key={lang} value={lang}>
                {lang.toUpperCase()}
              </option>
            ))}
          </select>
        )}

        <input
          type="search"
          value={teamQuery}
          onChange={(e) => setTeamQuery(e.target.value)}
          placeholder="Search team name…"
          aria-label="Search by team name"
          className="min-h-9 min-w-48 flex-1 border border-control bg-panel px-3 py-1.5 text-xs text-ink"
        />
      </div>

      {/* Inline Code Preview Drawer */}
      {previewSubId && (
        <CodeArchiveViewer
          key={`pub:${previewSubId}`}
          code={activePreview?.source ?? null}
          displayTitle={
            activePreview
              ? `Problem ${activePreview.problemLetter} · ${activePreview.teamName}`
              : `Submission #${previewSubId}`
          }
          downloadName={activePreview?.filename}
          language={activePreview?.language}
          subtitlePrefix={activePreview?.filename}
          subtitle={
            activePreview && activePreview.maxRunTimeMs !== null
              ? `${activePreview.maxRunTimeMs}ms`
              : null
          }
          loading={previewLoading}
          error={previewError}
          maxHeightClass="max-h-[480px]"
          containerRef={drawerRef}
          tabIndex={-1}
          className="focus:outline-none focus:ring-2 focus:ring-acm"
          afterActions={
            <>
              <a
                href={`/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(previewSubId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-9 inline-flex items-center border border-control bg-surface px-3 py-1.5 font-mono text-xs font-bold text-title hover:bg-ink/5"
              >
                OPEN TAB ↗
              </a>
              <button
                type="button"
                onClick={() => {
                  previewAbortRef.current?.abort();
                  setPreviewSubId(null);
                }}
                aria-label="Close code preview"
                className="min-h-9 border border-control bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink/85 hover:border-line"
              >
                CLOSE ✕
              </button>
            </>
          }
        />
      )}

      {filtered.length === 0 ? (
        <div className="border-2 border-dashed border-control bg-surface p-10 text-center space-y-3">
          <p className="font-term text-base text-ink/75">
            {hasActiveFilters
              ? "No Accepted solutions match your current filters."
              : "No Accepted solutions have been recorded for this contest yet."}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setProblemFilter("all");
                setLangFilter("all");
                setTeamQuery("");
              }}
              className="btn btn-ghost text-xs min-h-9"
            >
              CLEAR FILTERS
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto border-2 border-line bg-surface">
          <table className="w-full min-w-[640px] border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line bg-panel text-left text-ink/75">
                <th className="py-3 pl-4 pr-4">Problem</th>
                <th className="py-3 pr-4">Team</th>
                <th className="py-3 pr-4">Language</th>
                <th className="py-3 pr-4">Runtime</th>
                <th className="py-3 pr-4">Time</th>
                <th className="py-3 pr-4 text-right">Code</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const isOpen = previewSubId === s.id;
                return (
                  <tr
                    key={s.id}
                    className={`border-b border-control/30 last:border-b-0 transition ${
                      isOpen ? "bg-acm/12" : "hover:bg-ink/5"
                    }`}
                  >
                    <td className="py-3 pl-4 pr-4 font-bold text-title">
                      {s.problemLetter}. {s.problemTitle}
                    </td>
                    <td className="py-3 pr-4 text-ink">{s.teamName}</td>
                    <td className="py-3 pr-4 uppercase text-ink/85">{s.language}</td>
                    <td className="py-3 pr-4 text-ink/85">
                      {s.maxRunTimeMs !== null ? `${s.maxRunTimeMs}ms` : "—"}
                    </td>
                    <td className="py-3 pr-4 text-ink/70">{s.contestTime ?? "—"}</td>
                    <td className="py-3 pr-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => void handlePreview(s.id)}
                        className={`min-h-9 border px-3 py-1 text-xs font-bold transition ${
                          isOpen
                            ? "border-line bg-acm text-white"
                            : "border-control bg-panel text-title hover:border-line hover:bg-acm hover:text-white"
                        }`}
                      >
                        {isOpen ? "HIDE CODE" : "VIEW CODE"}
                      </button>
                      <a
                        href={`/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(s.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-9 inline-flex items-center border border-control bg-panel px-2.5 py-1 text-xs text-ink/85 hover:border-line hover:text-title"
                        title="Open in new tab"
                        aria-label={`Open submission ${s.id} in new tab`}
                      >
                        ↗
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
