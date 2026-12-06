"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Meter } from "@/components/Meter";
import { Pagination } from "@/components/Pagination";
import type { TraineePulse } from "@/lib/coach-pulse";
import { paginate } from "@/lib/pagination";
import { signed } from "@/lib/rating-moves";
import { rankInk } from "@/lib/scoring";
import { ConfirmSubmit } from "../training/forms";
import { endPairAction } from "./actions";

export type CoachTraineeItem = {
  pairId: string;
  traineeId: string | null;
  handle: string | null;
  rating: number | null;
  startedLabel: string;
  pulse: TraineePulse | null;
  summary: {
    open: number;
    overdue: number;
    done: number;
    total: number;
    activeBlock: { name: string; startsOn: string; endsOn: string; done: number; total: number } | null;
    nextDueLabel: string | null;
  } | null;
};

type Filter = "all" | "attention" | "ok";
type Sort = "attention" | "overdue" | "inactive" | "solves" | "rating" | "handle";
type View = "cards" | "table";

function flagsOf(t: CoachTraineeItem) {
  const p = t.pulse;
  const overdue = t.summary?.overdue ?? 0;
  const inactive = p ? p.daysSinceLast === null || p.daysSinceLast >= 7 : false;
  const threeDrops = Boolean(p?.threeDrops);
  const lowSolo = p?.soloShare != null && p.soloShare < 0.5;
  const count = (overdue > 0 ? 2 : 0) + (inactive ? 2 : 0) + (threeDrops ? 1 : 0) + (lowSolo ? 1 : 0);
  return { overdue, inactive, threeDrops, lowSolo, needsAttention: count > 0, severity: count };
}

const pill = (active: boolean) =>
  `border-2 border-line px-2.5 py-1 font-pixel text-[8px] leading-relaxed cursor-pointer transition-colors ${
    active ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/50"
  }`;

/**
 * Unified Coach Dashboard: see all active trainees side-by-side as rich triage
 * cards or a compact comparison table, with instant filter, search, sort, and
 * 1-click jumps into every tab of each trainee's workspace.
 */
export function CoachDashboardClient({ trainees }: { trainees: CoachTraineeItem[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("attention");
  const [view, setView] = useState<View>("cards");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);

  const counts = useMemo(() => {
    let attention = 0;
    for (const t of trainees) if (flagsOf(t).needsAttention) attention++;
    return { all: trainees.length, attention, ok: trainees.length - attention };
  }, [trainees]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = trainees.filter((t) => {
      const f = flagsOf(t);
      if (filter === "attention" && !f.needsAttention) return false;
      if (filter === "ok" && f.needsAttention) return false;
      if (q && !(t.handle ?? "").toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === "attention") {
        const diff = flagsOf(b).severity - flagsOf(a).severity;
        if (diff !== 0) return diff;
        const od = (b.summary?.overdue ?? 0) - (a.summary?.overdue ?? 0);
        if (od !== 0) return od;
        return (a.handle ?? "").localeCompare(b.handle ?? "");
      }
      if (sort === "overdue") return (b.summary?.overdue ?? 0) - (a.summary?.overdue ?? 0) || (a.handle ?? "").localeCompare(b.handle ?? "");
      if (sort === "inactive") {
        const da = a.pulse?.daysSinceLast ?? 9999;
        const db = b.pulse?.daysSinceLast ?? 9999;
        return db - da || (a.handle ?? "").localeCompare(b.handle ?? "");
      }
      if (sort === "solves") return (b.pulse?.solves30d ?? -1) - (a.pulse?.solves30d ?? -1);
      if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      return (a.handle ?? "").localeCompare(b.handle ?? "");
    });
  }, [trainees, filter, sort, query]);

  const paged = paginate(shown, page, pageSize);

  if (trainees.length === 0) {
    return (
      <div className="space-y-3 border-2 border-dashed border-line/40 bg-surface/60 p-6 text-center">
        <p className="font-term text-2xl text-ink">&gt; no trainees yet.</p>
        <p className="text-sm text-ink/75">Browse students waiting in the pool and send an offer to start coaching.</p>
        <div className="pt-1">
          <Link href="/coach?tab=pool" className="btn">BROWSE THE POOL ▶</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar: filters, search, sort, view mode */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter trainees">
          <button type="button" onClick={() => { setFilter("all"); setPage(1); }} className={pill(filter === "all")}>
            ALL ({counts.all})
          </button>
          <button type="button" onClick={() => { setFilter("attention"); setPage(1); }} className={pill(filter === "attention")}>
            NEEDS ATTENTION ({counts.attention})
          </button>
          <button type="button" onClick={() => { setFilter("ok"); setPage(1); }} className={pill(filter === "ok")}>
            ON TRACK ({counts.ok})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            placeholder="Filter by handle…"
            aria-label="Filter trainees by handle"
            className="field min-w-40 flex-1 py-1 text-sm sm:w-44 sm:flex-none"
          />
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value as Sort); setPage(1); }}
            aria-label="Sort trainees"
            className="field w-auto py-1 text-sm"
          >
            <option value="attention">Sort: Needs attention</option>
            <option value="overdue">Sort: Most overdue</option>
            <option value="inactive">Sort: Longest inactive</option>
            <option value="solves">Sort: Most solves (30d)</option>
            <option value="rating">Sort: Highest rating</option>
            <option value="handle">Sort: Handle (A–Z)</option>
          </select>
          <div className="flex border-2 border-line" role="group" aria-label="View mode">
            <button
              type="button"
              onClick={() => setView("cards")}
              className={`px-2.5 py-1 font-pixel text-[8px] cursor-pointer ${view === "cards" ? "bg-navy text-paper" : "bg-panel text-ink hover:bg-sky/50"}`}
            >
              CARDS
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              className={`border-l-2 border-line px-2.5 py-1 font-pixel text-[8px] cursor-pointer ${view === "table" ? "bg-navy text-paper" : "bg-panel text-ink hover:bg-sky/50"}`}
            >
              TABLE
            </button>
          </div>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; no trainees match that filter.</p>
      ) : view === "cards" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {paged.items.map((t) => {
            const f = flagsOf(t);
            const p = t.pulse;
            const s = t.summary;
            const maxWk = p ? Math.max(1, ...p.weeks) : 1;
            const base = t.handle ? `/coach/${encodeURIComponent(t.handle)}` : null;

            return (
              <article
                key={t.pairId}
                className={`flex flex-col justify-between gap-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] ${
                  f.needsAttention ? "border-l-[6px] border-l-signal" : "border-l-[6px] border-l-phosphor"
                }`}
              >
                <div className="space-y-3">
                  {/* Top row: handle + rating + sparkline */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {t.handle ? (
                          <Link
                            href={base!}
                            className="text-base font-bold hover:underline"
                            style={{ color: rankInk(t.rating ?? 0) }}
                          >
                            {t.handle}
                          </Link>
                        ) : (
                          <span className="font-semibold">deleted member</span>
                        )}
                        <span className="font-term text-lg text-ink/70">{t.rating ?? "unrated"}</span>
                      </div>
                      <p className="text-xs text-ink/65">since {t.startedLabel}</p>
                    </div>

                    {p && (
                      <div
                        className="flex h-8 items-end gap-0.5 border border-line/20 bg-panel/60 px-1.5 py-1"
                        title={`Solves per week (last 6 weeks): ${p.weeks.join(", ")}`}
                        aria-label="Last 6 weeks activity"
                      >
                        {p.weeks.map((n, idx) => (
                          <span
                            key={idx}
                            className="block w-2 rounded-t-[2px] border border-line/40 bg-acm"
                            style={{ height: `${n ? Math.max(20, Math.round((n / maxWk) * 100)) : 12}%`, opacity: n ? 1 : 0.2 }}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Status badges */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {f.overdue > 0 && (
                      <span className="border border-signal/70 bg-signal/15 px-1.5 py-0.5 font-pixel text-[8px] text-signal">
                        {f.overdue} OVERDUE
                      </span>
                    )}
                    {f.inactive && (
                      <span className="border border-signal/70 bg-signal/15 px-1.5 py-0.5 font-pixel text-[8px] text-signal">
                        {p?.daysSinceLast == null ? "NO SOLVES 6W" : `INACTIVE ${p.daysSinceLast}D`}
                      </span>
                    )}
                    {f.threeDrops && (
                      <span className="border border-signal/70 bg-signal/15 px-1.5 py-0.5 font-pixel text-[8px] text-signal">
                        3× DROP
                      </span>
                    )}
                    {f.lowSolo && (
                      <span className="border border-amber bg-amber/20 px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                        SOLO {Math.round(p!.soloShare! * 100)}%
                      </span>
                    )}
                    {!f.needsAttention && (
                      <span className="border border-phosphor/80 bg-phosphor/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm-dark">
                        ✓ ON TRACK
                      </span>
                    )}
                  </div>

                  {/* Metrics strip */}
                  <div className="grid grid-cols-3 gap-2 border-y border-ink/10 py-2 text-center">
                    <div>
                      <div className="font-term text-xl leading-none font-bold">{p ? p.solves30d : "—"}</div>
                      <div className="text-[11px] text-ink/65">solves 30d</div>
                    </div>
                    <div>
                      <div className="font-term text-xl leading-none font-bold">
                        {s ? `${s.open + s.overdue}` : "—"}
                      </div>
                      <div className="text-[11px] text-ink/65">open tasks</div>
                    </div>
                    <div>
                      <div
                        className={`font-term text-xl leading-none font-bold ${
                          p?.recentDelta != null ? (p.recentDelta >= 0 ? "text-acm-dark" : "text-signal") : ""
                        }`}
                      >
                        {p?.recentDelta != null ? signed(p.recentDelta) : "—"}
                      </div>
                      <div className="text-[11px] text-ink/65">last 3 rounds</div>
                    </div>
                  </div>

                  {/* Active block progress */}
                  {s?.activeBlock ? (
                    <Meter
                      label={`Block: ${s.activeBlock.name}`}
                      value={s.activeBlock.done}
                      max={Math.max(1, s.activeBlock.total)}
                      color="bg-acm"
                    >
                      {s.activeBlock.done}/{s.activeBlock.total} solved · ends {s.activeBlock.endsOn}
                    </Meter>
                  ) : (
                    <p className="text-xs text-ink/65">
                      No active training block{s?.nextDueLabel ? ` · next due ${s.nextDueLabel}` : ""}.
                    </p>
                  )}
                </div>

                {/* Quick workspace deep links + Primary / End action bar */}
                <div className="space-y-2 border-t border-ink/10 pt-3">
                  {base && (
                    <div className="grid grid-cols-4 divide-x divide-line/40 border border-line/60 bg-panel/70 text-center text-xs font-semibold">
                      <Link href={`${base}?tab=plan`} className="py-1.5 transition-colors hover:bg-sky/40">
                        Plan
                      </Link>
                      <Link href={`${base}?tab=targets`} className="py-1.5 transition-colors hover:bg-sky/40">
                        Targets
                      </Link>
                      <Link href={`${base}?tab=progress`} className="py-1.5 transition-colors hover:bg-sky/40">
                        Progress
                      </Link>
                      <Link href={`${base}?tab=notes`} className="py-1.5 transition-colors hover:bg-sky/40">
                        Notes
                      </Link>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {base ? (
                      <Link
                        href={base}
                        className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 border-2 border-control bg-acm px-3 py-1.5 font-pixel text-[8px] text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-acm-dark active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                      >
                        OPEN WORKSPACE ▶
                      </Link>
                    ) : (
                      <span className="flex-1" />
                    )}
                    <form action={endPairAction}>
                      <input type="hidden" name="pair" value={t.pairId} />
                      <ConfirmSubmit
                        message={`Stop coaching ${t.handle ?? "them"}? They go back to the pool.`}
                        className="inline-flex min-h-9 items-center justify-center border-2 border-control bg-panel px-3 py-1.5 font-pixel text-[8px] text-signal shadow-[2px_2px_0_0_var(--color-shadow)] cursor-pointer hover:bg-signal/10 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                      >
                        END
                      </ConfirmSubmit>
                    </form>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto border-2 border-line bg-surface">
          <table className="w-full min-w-[52rem] border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-line bg-panel text-left font-pixel text-[8px] text-ink/75">
                <th className="whitespace-nowrap px-3 py-2.5 align-middle">TRAINEE</th>
                <th className="whitespace-nowrap px-2.5 py-2.5 align-middle">STATUS</th>
                <th className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">SOLVES 30D</th>
                <th className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">SOLO</th>
                <th className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">OPEN / LATE</th>
                <th className="whitespace-nowrap px-2.5 py-2.5 align-middle">ACTIVE BLOCK</th>
                <th className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">3 ROUNDS</th>
                <th className="whitespace-nowrap px-3 py-2.5 text-right align-middle">WORKSPACE</th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-ink/10">
              {paged.items.map((t) => {
                const f = flagsOf(t);
                const p = t.pulse;
                const s = t.summary;
                const base = t.handle ? `/coach/${encodeURIComponent(t.handle)}` : null;
                const blockLabel = s?.activeBlock
                  ? `${s.activeBlock.name} (${s.activeBlock.done}/${s.activeBlock.total})`
                  : null;
                return (
                  <tr key={t.pairId} className="hover:bg-sky/20">
                    <td className="whitespace-nowrap px-3 py-2.5 align-middle">
                      {t.handle && base ? (
                        <Link href={base} className="font-semibold hover:underline" style={{ color: rankInk(t.rating ?? 0) }}>
                          {t.handle}
                        </Link>
                      ) : (
                        "deleted member"
                      )}
                      <span className="ml-1.5 text-xs tabular-nums text-ink/65">{t.rating ?? "unrated"}</span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 align-middle">
                      {f.needsAttention ? (
                        <span className="inline-flex items-center whitespace-nowrap border border-signal/70 bg-signal/15 px-1.5 py-0.5 font-pixel text-[8px] leading-tight text-signal">
                          {f.overdue > 0 ? `${f.overdue} OVERDUE` : f.inactive ? (p?.daysSinceLast == null ? "NO SOLVES" : `${p.daysSinceLast}D IDLE`) : f.threeDrops ? "3× DROP" : "LOW SOLO"}
                        </span>
                      ) : (
                        <span className="inline-flex items-center whitespace-nowrap border border-phosphor/80 bg-phosphor/15 px-1.5 py-0.5 font-pixel text-[8px] leading-tight text-acm-dark">
                          ✓ OK
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle font-term text-lg tabular-nums">
                      {p ? p.solves30d : "—"}
                    </td>
                    <td className={`whitespace-nowrap px-2.5 py-2.5 text-right align-middle font-term text-lg tabular-nums ${f.lowSolo ? "text-signal" : ""}`}>
                      {p?.soloShare != null ? `${Math.round(p.soloShare * 100)}%` : "—"}
                    </td>
                    <td className={`whitespace-nowrap px-2.5 py-2.5 text-right align-middle font-term text-lg tabular-nums ${f.overdue > 0 ? "bg-signal/10 text-signal" : ""}`}>
                      {s ? `${s.open + s.overdue} / ${s.overdue}` : "—"}
                    </td>
                    <td className="max-w-44 truncate px-2.5 py-2.5 align-middle text-xs" title={blockLabel ?? undefined}>
                      {blockLabel ?? <span className="text-ink/55">—</span>}
                    </td>
                    <td className={`whitespace-nowrap px-2.5 py-2.5 text-right align-middle font-term text-lg tabular-nums ${p?.recentDelta != null ? (p.recentDelta >= 0 ? "text-acm-dark" : "text-signal") : ""}`}>
                      {p?.recentDelta != null ? signed(p.recentDelta) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right align-middle">
                      <div className="inline-flex items-center gap-1.5">
                        {base && (
                          <Link href={base} className="chip whitespace-nowrap">
                            MANAGE ▶
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {shown.length > 0 && (
        <Pagination
          page={paged.page}
          total={paged.total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          pageSizeOptions={[12, 24, 50]}
          itemLabel="trainees"
        />
      )}
    </div>
  );
}
