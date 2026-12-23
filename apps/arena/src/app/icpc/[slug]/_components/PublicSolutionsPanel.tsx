"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PublicAcceptedSubmissionItem } from "@/lib/icpc-code-archive";

type LoadedSolutionSource = {
  filename: string;
  source: string;
  teamName: string;
  problemLetter: string;
  problemTitle: string;
  language: string | null;
  maxRunTimeMs: number | null;
};

export function PublicSolutionsPanel({ slug }: { slug: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [solutions, setSolutions] = useState<PublicAcceptedSubmissionItem[]>([]);

  const [problemFilter, setProblemFilter] = useState<string>("all");
  const [langFilter, setLangFilter] = useState<string>("all");
  const [teamQuery, setTeamQuery] = useState<string>("");

  const [previewSubId, setPreviewSubId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewCache, setPreviewCache] = useState<Record<string, LoadedSolutionSource>>({});
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/icpc/${encodeURIComponent(slug)}/public-solutions`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          solutions?: PublicAcceptedSubmissionItem[];
        } | null;
        if (cancelled) return;
        if (!res.ok || !data?.ok) {
          setError(data?.error ?? "Public Accepted solutions are not available.");
          setLoading(false);
          return;
        }
        setSolutions(data.solutions ?? []);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not load public Accepted solutions.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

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

  const handlePreview = async (subId: string) => {
    if (previewSubId === subId) {
      setPreviewSubId(null);
      return;
    }
    setPreviewSubId(subId);
    setPreviewError(null);
    if (previewCache[subId]) return;

    setPreviewLoading(true);
    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(subId)}`,
        { cache: "no-store" },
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
      setPreviewError("Network error while loading solution source.");
    } finally {
      setPreviewLoading(false);
    }
  };

  const activePreview = previewSubId ? previewCache[previewSubId] ?? null : null;

  const handleCopyPreview = async () => {
    if (!activePreview) return;
    try {
      await navigator.clipboard.writeText(activePreview.source);
      setCopied(true);
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  if (loading) {
    return (
      <div className="border-2 border-line bg-panel p-6 font-mono text-xs text-ink/70">
        Loading public Accepted solutions…
      </div>
    );
  }

  if (error) {
    return (
      <div className="border-2 border-line bg-panel p-6 space-y-1">
        <p className="font-pixel text-xs text-signal">ACCEPTED SOLUTIONS UNAVAILABLE</p>
        <p className="font-term text-sm text-ink/80">{error}</p>
      </div>
    );
  }

  return (
    <div className="border-2 border-line bg-panel p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-line/30 pb-3">
        <div className="space-y-0.5">
          <h2 className="font-pixel text-sm text-title">ACCEPTED SOLUTIONS</h2>
          <p className="font-term text-sm text-ink/75">
            Post-contest Accepted (AC) solutions from participating teams for learning and upsolving. Unsubmitted drafts remain private.
          </p>
        </div>
        <span className="border border-emerald-600/70 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
          {filtered.length} AC {filtered.length === 1 ? "solution" : "solutions"}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setProblemFilter("all")}
            className={`border px-2 py-0.5 font-bold ${
              problemFilter === "all"
                ? "border-line bg-acm text-white"
                : "border-line/40 bg-surface text-ink hover:border-line"
            }`}
          >
            All
          </button>
          {problemLetters.map((letter) => (
            <button
              key={letter}
              type="button"
              onClick={() => setProblemFilter(letter)}
              className={`border px-2 py-0.5 font-bold ${
                problemFilter === letter
                  ? "border-line bg-acm text-white"
                  : "border-line/40 bg-surface text-ink hover:border-line"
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
            className="border border-line/50 bg-surface px-2 py-1 text-xs uppercase"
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
          className="min-w-48 flex-1 border border-line/50 bg-surface px-2.5 py-1 text-xs"
        />
      </div>

      {/* Inline Code Preview Drawer */}
      {previewSubId && (
        <div className="border-2 border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/30 bg-panel px-3 py-2 font-mono text-xs">
            <span className="font-bold text-title">
              {activePreview
                ? `Problem ${activePreview.problemLetter} · ${activePreview.teamName} (${activePreview.filename})`
                : `Submission #${previewSubId}`}
            </span>
            <div className="flex items-center gap-2">
              {activePreview && (
                <button
                  type="button"
                  onClick={handleCopyPreview}
                  className="border border-line/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-title hover:border-line hover:bg-acm hover:text-white"
                >
                  {copied ? "COPIED ✓" : "COPY"}
                </button>
              )}
              <a
                href={`/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(previewSubId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="border border-line/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-title hover:border-line hover:bg-acm hover:text-white"
              >
                OPEN TAB ↗
              </a>
              <button
                type="button"
                onClick={() => setPreviewSubId(null)}
                className="border border-line/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-ink/75 hover:border-line"
              >
                CLOSE ✕
              </button>
            </div>
          </div>
          {previewLoading && !activePreview ? (
            <div className="p-4 font-mono text-xs text-ink/70">Loading source code…</div>
          ) : previewError ? (
            <div className="p-4 font-mono text-xs text-signal">{previewError}</div>
          ) : activePreview ? (
            <pre className="max-h-[420px] overflow-auto p-3 font-mono text-xs leading-5 text-ink whitespace-pre">
              {activePreview.source}
            </pre>
          ) : null}
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="font-term text-base text-ink/70">No Accepted solutions match your filter yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line/40 text-left text-ink/70">
                <th className="py-2 pr-3">Problem</th>
                <th className="py-2 pr-3">Team</th>
                <th className="py-2 pr-3">Lang</th>
                <th className="py-2 pr-3">Runtime</th>
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 text-right">Code</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const isOpen = previewSubId === s.id;
                return (
                  <tr
                    key={s.id}
                    className={`border-b border-line/20 ${isOpen ? "bg-acm/10" : "hover:bg-ink/5"}`}
                  >
                    <td className="py-2 pr-3 font-bold text-title">
                      {s.problemLetter}. {s.problemTitle}
                    </td>
                    <td className="py-2 pr-3">{s.teamName}</td>
                    <td className="py-2 pr-3 uppercase">{s.language}</td>
                    <td className="py-2 pr-3">
                      {s.maxRunTimeMs !== null ? `${s.maxRunTimeMs}ms` : "—"}
                    </td>
                    <td className="py-2 pr-3 text-ink/70">{s.contestTime ?? "—"}</td>
                    <td className="py-2 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => void handlePreview(s.id)}
                        className={`border px-2 py-0.5 text-[11px] font-bold ${
                          isOpen
                            ? "border-line bg-acm text-white"
                            : "border-line/60 bg-surface text-title hover:border-line hover:bg-acm hover:text-white"
                        }`}
                      >
                        {isOpen ? "HIDE" : "VIEW CODE"}
                      </button>
                      <a
                        href={`/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(s.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block border border-line/40 bg-surface px-1.5 py-0.5 text-[11px] text-ink/80 hover:border-line hover:text-title"
                        title="Open in new tab"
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
    </div>
  );
}
