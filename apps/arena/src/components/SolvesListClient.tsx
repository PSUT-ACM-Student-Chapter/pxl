"use client";

import { useMemo, useState } from "react";
import { Empty } from "@/components/Empty";
import { rankInk } from "@/lib/scoring";

export type ClientSolve = {
  key: string;
  name: string;
  rating: number | null;
  tags: string[];
  at: number;
  wrong: number | null;
  viewerSolved: boolean;
};

const PER_OPTIONS = [10, 15, 20] as const;

function problemHref(key: string) {
  const [cid, idx] = key.split("-");
  return Number(cid) >= 100000
    ? `https://codeforces.com/gym/${cid}/problem/${idx}`
    : `https://codeforces.com/problemset/problem/${cid}/${idx}`;
}

function ago(at: number, now: number) {
  const days = Math.max(0, Math.floor((now - at) / 86400_000));
  return days === 0 ? "today" : days === 1 ? "yesterday" : days < 60 ? `${days}d ago` : new Date(at).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "Asia/Amman" });
}

/**
 * Instant, zero-reload filterable problem list for /u/[handle]?tab=solves
 * and external Codeforces profiles: uniform-height controls, search by name/ID,
 * rating min–max, topic dropdown, sort toggle, quick presets, and rows-per-page.
 */
export function SolvesListClient({
  solves,
  tags,
  now,
  canCompare,
  hasTryData,
  initial,
}: {
  solves: ClientSolve[];
  tags: string[];
  now: number;
  canCompare: boolean;
  hasTryData: boolean;
  initial: {
    sort: "recent" | "hardest";
    from: number;
    to: number;
    tag: string;
    onlyUnsolved: boolean;
    onlyStruggles: boolean;
    recentDays: number;
    per: number;
    page: number;
  };
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"recent" | "hardest">(initial.sort);
  const [minRating, setMinRating] = useState(initial.from ? String(initial.from) : "");
  const [maxRating, setMaxRating] = useState(initial.to < 4000 ? String(initial.to) : "");
  const [tag, setTag] = useState(initial.tag);
  const [only30d, setOnly30d] = useState(initial.recentDays === 30);
  const [onlyStruggles, setOnlyStruggles] = useState(initial.onlyStruggles);
  const [onlyUnsolved, setOnlyUnsolved] = useState(initial.onlyUnsolved);
  const [per, setPer] = useState<number>(initial.per);
  const [page, setPage] = useState(initial.page);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const lo = Number(minRating) || 0;
    const hi = Number(maxRating) || 4000;
    const cutoff30 = now - 30 * 86400_000;

    return solves
      .filter((s) => {
        if (q && !s.name.toLowerCase().includes(q) && !s.key.replace("-", "").toLowerCase().includes(q)) return false;
        if (lo > 0 && (s.rating ?? 0) < lo) return false;
        if (hi < 4000 && (s.rating == null || s.rating > hi)) return false;
        if (tag && !s.tags.includes(tag)) return false;
        if (only30d && s.at < cutoff30) return false;
        if (onlyStruggles && (s.wrong ?? 0) < 2) return false;
        if (onlyUnsolved && s.viewerSolved) return false;
        return true;
      })
      .sort((a, b) => (sort === "hardest" ? (b.rating ?? 0) - (a.rating ?? 0) || b.at - a.at : b.at - a.at));
  }, [solves, search, minRating, maxRating, tag, only30d, onlyStruggles, onlyUnsolved, sort, now]);

  const pages = Math.max(1, Math.ceil(filtered.length / per));
  const safePage = Math.min(page, pages);
  const shown = filtered.slice((safePage - 1) * per, safePage * per);

  const hasFilters = Boolean(search || minRating || maxRating || tag || only30d || onlyStruggles || onlyUnsolved || sort !== "recent");

  const resetAll = () => {
    setSearch("");
    setSort("recent");
    setMinRating("");
    setMaxRating("");
    setTag("");
    setOnly30d(false);
    setOnlyStruggles(false);
    setOnlyUnsolved(false);
    setPage(1);
  };

  return (
    <div className="space-y-3">
      {/* Row 1: Clean, uniform-height filter toolbar (instant, no Apply button needed) */}
      <div className="grid items-center gap-2.5 border-b-2 border-ink/10 pb-3 sm:grid-cols-2 lg:grid-cols-[minmax(12rem,1.4fr)_auto_minmax(10rem,1fr)_auto]">
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search problem name or ID…"
          aria-label="Search solved problems"
          className="field !h-10 w-full !py-1.5 text-sm leading-normal"
        />

        <div className="flex items-center gap-1.5" role="group" aria-label="Problem rating range">
          <input
            type="number"
            step={100}
            min={800}
            max={3500}
            value={minRating}
            onChange={(e) => {
              setMinRating(e.target.value);
              setPage(1);
            }}
            placeholder="Min 800"
            aria-label="Minimum problem rating"
            className="field !h-10 w-28 !py-1.5 text-sm leading-normal"
          />
          <span className="text-ink/50" aria-hidden>–</span>
          <input
            type="number"
            step={100}
            min={800}
            max={3500}
            value={maxRating}
            onChange={(e) => {
              setMaxRating(e.target.value);
              setPage(1);
            }}
            placeholder="Max 3500"
            aria-label="Maximum problem rating"
            className="field !h-10 w-28 !py-1.5 text-sm leading-normal"
          />
        </div>

        <select
          value={tag}
          onChange={(e) => {
            setTag(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by topic"
          className="field !h-10 w-full !py-1.5 text-sm leading-normal"
        >
          <option value="">All topics</option>
          {tags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <div className="flex h-10 items-center gap-1.5" role="group" aria-label="Sort order">
          <button
            type="button"
            onClick={() => {
              setSort("recent");
              setPage(1);
            }}
            className={`h-full px-3 ${sort === "recent" ? "btn !py-0 !text-[9px]" : "chip !py-0"}`}
          >
            RECENT
          </button>
          <button
            type="button"
            onClick={() => {
              setSort("hardest");
              setPage(1);
            }}
            className={`h-full px-3 ${sort === "hardest" ? "btn !py-0 !text-[9px]" : "chip !py-0"}`}
          >
            HARDEST
          </button>
        </div>
      </div>

      {/* Row 2: Quick filter pills + match count */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setOnly30d((v) => !v);
              setPage(1);
            }}
            className={only30d ? "btn !py-1 !text-[9px]" : "chip"}
          >
            LAST 30D
          </button>
          {hasTryData && (
            <button
              type="button"
              onClick={() => {
                setOnlyStruggles((v) => !v);
                setPage(1);
              }}
              className={onlyStruggles ? "btn !py-1 !text-[9px]" : "chip"}
            >
              2+ WAs
            </button>
          )}
          {canCompare && (
            <button
              type="button"
              onClick={() => {
                setOnlyUnsolved((v) => !v);
                setPage(1);
              }}
              className={onlyUnsolved ? "btn !py-1 !text-[9px]" : "chip"}
            >
              UNSOLVED BY ME
            </button>
          )}
          {hasFilters && (
            <button type="button" onClick={resetAll} className="chip">
              RESET ×
            </button>
          )}
        </div>
        <span className="font-term text-base text-ink/70">
          {filtered.length} of {solves.length} solved
        </span>
      </div>

      {/* Problem rows: mobile stacked cards (< md) + compact desktop list (md+) */}
      {shown.length === 0 ? (
        <Empty>nothing matches those filters.</Empty>
      ) : (
        <ul className="space-y-2.5 md:space-y-0 md:divide-y-2 md:divide-ink/10">
          {shown.map((s) => {
            const visibleTags = s.tags.filter((t) => t !== "*special").slice(0, 3);
            const waTone =
              s.wrong === 0
                ? "border-phosphor/60 bg-phosphor/10 text-acm-dark"
                : (s.wrong ?? 0) >= 3
                  ? "border-signal/60 bg-signal/10 text-signal"
                  : "border-amber/70 bg-amber/15 text-ink";
            return (
              <li
                key={s.key}
                className="rounded-[2px] border-2 border-line-soft bg-surface p-3 shadow-[2px_2px_0_0_var(--color-shadow)] md:flex md:flex-wrap md:items-center md:gap-x-3 md:gap-y-1 md:rounded-none md:border-0 md:bg-transparent md:px-0 md:py-1.5 md:shadow-none text-sm"
              >
                <div className="flex items-start justify-between gap-2 md:contents">
                  <div className="flex min-w-0 flex-1 items-baseline gap-2 md:contents">
                    <span
                      className="w-12 shrink-0 font-term text-lg font-semibold tabular-nums"
                      style={{ color: s.rating ? rankInk(s.rating) : undefined }}
                    >
                      {s.rating ?? "?"}
                    </span>
                    <a
                      href={problemHref(s.key)}
                      target="_blank"
                      rel="noreferrer"
                      className="min-w-0 flex-1 line-clamp-2 font-medium text-title hover:underline md:line-clamp-none md:truncate md:text-ink"
                    >
                      {s.key.replace("-", "")} · {s.name}
                    </a>
                  </div>
                  <span className="shrink-0 font-term text-base text-ink/75 md:hidden">{ago(s.at, now)}</span>
                </div>

                {/* Metadata + tags row (always visible on mobile cards; inline on md+) */}
                <div className="mt-2 flex flex-wrap items-center gap-1.5 md:mt-0 md:contents">
                  {s.wrong !== null && (
                    <span
                      className={`shrink-0 rounded-[3px] border px-1.5 py-0.5 font-pixel text-[8px] ${waTone}`}
                      title={s.wrong === 0 ? "Solved on first attempt" : `${s.wrong} wrong attempt${s.wrong === 1 ? "" : "s"} before AC`}
                    >
                      {s.wrong === 0 ? "1ST TRY" : `${s.wrong} WA${s.wrong === 1 ? "" : "s"}`}
                    </span>
                  )}
                  {visibleTags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {visibleTags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          aria-pressed={tag === t}
                          onClick={() => {
                            setTag(tag === t ? "" : t);
                            setPage(1);
                          }}
                          className={`inline-flex cursor-pointer items-center border px-1.5 py-0.5 text-[11px] pointer-coarse:min-h-10 pointer-coarse:px-2.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber hover:bg-subtle hover:text-title ${
                            tag === t ? "border-acm bg-sky text-title" : "border-line/40 bg-panel text-ink/80 md:bg-surface"
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                  {s.viewerSolved && (
                    <span className="border border-phosphor/70 bg-phosphor/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm-dark">
                      ✓ SOLVED
                    </span>
                  )}
                </div>

                <span className="hidden shrink-0 font-term text-lg text-ink/75 md:inline">{ago(s.at, now)}</span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Pagination + Rows per page dropdown */}
      {filtered.length > 0 && (
        <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/10 pt-3 font-term text-lg">
          <div className="flex flex-wrap items-center gap-2">
            {safePage > 1 && (
              <button type="button" onClick={() => setPage(safePage - 1)} className="chip">
                ◀ PREV
              </button>
            )}
            <span className="text-ink/80">
              showing {(safePage - 1) * per + 1}–{Math.min(safePage * per, filtered.length)} of {filtered.length} · page {safePage} of {pages}
            </span>
            {safePage < pages && (
              <button type="button" onClick={() => setPage(safePage + 1)} className="chip">
                NEXT ▶
              </button>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-ink/75">
            <span className="font-pixel text-[8px] tracking-wider">ROWS PER PAGE</span>
            <select
              value={String(per)}
              onChange={(e) => {
                setPer(Number(e.target.value));
                setPage(1);
              }}
              className="field !h-8 !w-auto !py-0 !text-xs"
            >
              {PER_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} rows
                </option>
              ))}
            </select>
          </label>
        </nav>
      )}
    </div>
  );
}
