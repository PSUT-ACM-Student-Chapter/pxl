"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { Window } from "@/components/Window";
import { ConfirmSubmit } from "@/app/training/forms";
import type { HiitDayView, HiitEdition, HiitLeader } from "@/lib/hiit";
import { rankInk } from "@/lib/scoring";
import { deleteEdition, deleteHiitDay, reorderHiitDays, setEditionStatus } from "../actions";
import { AddDaysForm, CreateEditionForm, EditDayForm } from "./forms";

export type ManagedEdition = {
  edition: HiitEdition;
  days: HiitDayView[];
  unlockedCount: number;
  leaderboard: HiitLeader[];
};

const STATUS_DOT = {
  draft: "bg-beige",
  active: "bg-phosphor",
  finished: "bg-sky",
} as const;

const STATUS_META = {
  draft: { label: "📝 DRAFT", activeCls: "bg-beige text-ink", desc: "Hidden from students while you schedule questions." },
  active: { label: "🟢 ACTIVE (LIVE)", activeCls: "bg-phosphor text-ink", desc: "Live on /hiit and highlighted on the Home page!" },
  finished: { label: "🏁 FINISHED", activeCls: "bg-sky text-ink", desc: "Archived on /hiit — everyone can still upsolve." },
} as const;

type DaySort = "manual" | "added_desc" | "added_asc" | "rating_asc" | "rating_desc" | "title_asc";

function sortDays(days: HiitDayView[], sortBy: DaySort): HiitDayView[] {
  if (sortBy === "manual") return days;
  return [...days].sort((a, b) => {
    if (sortBy === "added_desc") return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (sortBy === "added_asc") return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (sortBy === "rating_asc") return (a.rating ?? 9999) - (b.rating ?? 9999);
    if (sortBy === "rating_desc") return (b.rating ?? 0) - (a.rating ?? 0);
    return a.title.localeCompare(b.title);
  });
}

/**
 * Clean Master-Detail workspace for HIIT campaigns:
 * Left sidebar = edition picker + "+ New Campaign";
 * Right pane = interactive 3-state status switcher, 📊 Dashboard + 📅 Questions tabs, drag-and-drop day list, and spacious day editor.
 */
export function HiitWorkspace({
  editions,
  defaultStart,
  defaultEnd,
  memberReach,
  discordInviteUrl,
}: {
  editions: ManagedEdition[];
  defaultStart: string;
  defaultEnd: string;
  memberReach?: { total: number; inApp: number; discord: number; emailBackup: number } | null;
  discordInviteUrl?: string | null;
}) {
  const [selectedId, setSelectedId] = useState<string>(editions[0]?.edition.id ?? "");
  const [creating, setCreating] = useState<boolean>(editions.length === 0);
  const [panelTab, setPanelTab] = useState<"dashboard" | "questions">("questions");
  const [editingDayId, setEditingDayId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<DaySort>("manual");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState<string | null>(null);
  const [pendingOrder, startTransition] = useTransition();

  const current = editions.find((e) => e.edition.id === selectedId) ?? editions[0] ?? null;
  const [localDays, setLocalDays] = useState<HiitDayView[]>(current?.days ?? []);

  useEffect(() => {
    const t = setTimeout(() => {
      setLocalDays(current?.days ?? []);
      setOrderMsg(null);
    }, 0);
    return () => clearTimeout(t);
  }, [current]);

  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const canDrag = !words.length && sortBy === "manual";
  const shownDays = sortDays(
    localDays.filter((d) => {
      if (!words.length) return true;
      const hay = `d${d.dayNumber} day ${d.dayNumber} ${d.day} ${d.title} ${d.topic ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }),
    sortBy,
  );

  const commitReorder = (next: HiitDayView[]) => {
    if (!current) return;
    setLocalDays(next);
    setOrderMsg("Saving…");
    startTransition(async () => {
      const res = await reorderHiitDays(current.edition.id, next.map((d) => d.id));
      setOrderMsg(res.ok ? "✓ Order & dates updated" : res.error ?? "Failed to reorder");
    });
  };

  const moveBy = (id: string, delta: -1 | 1) => {
    const idx = localDays.findIndex((d) => d.id === id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= localDays.length) return;
    const next = [...localDays];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    commitReorder(next);
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId || !canDrag) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const from = localDays.findIndex((d) => d.id === dragId);
    const to = localDays.findIndex((d) => d.id === targetId);
    setDragId(null);
    setOverId(null);
    if (from < 0 || to < 0) return;
    const next = [...localDays];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    commitReorder(next);
  };

  return (
    <div className="space-y-6">
      {creating && (
        <Window title="NEW_HIIT_CAMPAIGN.EXE" tour="hiit-create">
          <div className="space-y-3">
            {editions.length > 0 && (
              <div className="flex justify-end">
                <button type="button" onClick={() => setCreating(false)} className="chip cursor-pointer">
                  ✕ CLOSE
                </button>
              </div>
            )}
            <CreateEditionForm
              defaultStart={defaultStart}
              defaultEnd={defaultEnd}
              memberReach={memberReach}
              discordInviteUrl={discordInviteUrl}
            />
          </div>
        </Window>
      )}

      {editions.length > 0 && (
        <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
          {/* Left Sidebar: Campaigns */}
          <aside className="space-y-3 border-2 border-line bg-surface p-3.5 lg:sticky lg:top-20">
            <div className="flex items-center justify-between gap-2">
              <span className="font-pixel text-[9px] text-ink/75">CAMPAIGNS ({editions.length})</span>
              <button
                type="button"
                data-tour="hiit-new"
                onClick={() => setCreating((v) => !v)}
                className="chip cursor-pointer"
              >
                {creating ? "✕ CLOSE" : "+ NEW"}
              </button>
            </div>
            <ul className="divide-y-2 divide-ink/10">
              {editions.map(({ edition, days }) => {
                const isSelected = current?.edition.id === edition.id;
                return (
                  <li key={edition.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(edition.id);
                        setEditingDayId(null);
                      }}
                      className={`flex w-full cursor-pointer items-start gap-2.5 px-2.5 py-2.5 text-left transition-colors ${
                        isSelected ? "bg-acm text-white" : "hover:bg-beige/70"
                      }`}
                    >
                      <span className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-line ${STATUS_DOT[edition.status]}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{edition.name}</p>
                        <p className={`text-xs ${isSelected ? "text-white/80" : "text-ink/65"}`}>
                          {days.length} day{days.length === 1 ? "" : "s"} · {edition.startsOn}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Right Pane: Focused Campaign Editor */}
          {current && (
            <Window title={`${current.edition.name.toUpperCase()} · ${current.edition.startsOn} → ${current.edition.endsOn}`} tour="hiit-edit">
              <div className="space-y-6">
                {/* Interactive 3-state Status Switcher */}
                <div className="space-y-2.5 border-2 border-line bg-beige/20 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-pixel text-[8px] text-ink/75">CAMPAIGN STATUS</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <CopyButton
                        text={`/hiit?edition=${current.edition.slug}`}
                        label="COPY SHARE PATH"
                      />
                      <Link href={`/hiit?edition=${encodeURIComponent(current.edition.slug)}`} className="chip">
                        PREVIEW ▶
                      </Link>
                      <form action={deleteEdition}>
                        <input type="hidden" name="editionId" value={current.edition.id} />
                        <ConfirmSubmit message={`Delete "${current.edition.name}" and all its scheduled days?`}>DELETE</ConfirmSubmit>
                      </form>
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-3">
                    {(["draft", "active", "finished"] as const).map((st) => {
                      const active = current.edition.status === st;
                      const meta = STATUS_META[st];
                      return (
                        <form key={st} action={setEditionStatus}>
                          <input type="hidden" name="editionId" value={current.edition.id} />
                          <input type="hidden" name="status" value={st} />
                          <button
                            type="submit"
                            className={`w-full cursor-pointer border-2 border-line px-3 py-2 text-left transition-all ${
                              active
                                ? `${meta.activeCls} shadow-[3px_3px_0_0_var(--color-shadow)]`
                                : "bg-surface opacity-75 hover:bg-beige hover:opacity-100"
                            }`}
                          >
                            <span className="block font-pixel text-[9px]">{meta.label}</span>
                            <span className="mt-1 block text-xs leading-snug text-ink/80">{meta.desc}</span>
                          </button>
                        </form>
                      );
                    })}
                  </div>
                </div>

                {/* Campaign Sub-tabs: Questions vs Dashboard */}
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="Campaign views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panelTab === "dashboard"}
                    onClick={() => setPanelTab("dashboard")}
                    className={`cursor-pointer border-2 border-line px-4 py-2 text-sm font-semibold ${
                      panelTab === "dashboard" ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                    }`}
                  >
                    📊 Dashboard ({current.leaderboard.length} players)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panelTab === "questions"}
                    onClick={() => setPanelTab("questions")}
                    className={`cursor-pointer border-2 border-line px-4 py-2 text-sm font-semibold ${
                      panelTab === "questions" ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                    }`}
                  >
                    📅 Questions ({localDays.length})
                  </button>
                </div>

                {/* HIIT Coach Dashboard */}
                {panelTab === "dashboard" && (() => {
                  const unlocked = localDays.filter((d) => d.unlocked);
                  const latest = unlocked.at(-1) ?? null;
                  const totalSolves = unlocked.reduce((n, d) => n + d.solvers, 0);
                  const totalOnTime = unlocked.reduce((n, d) => n + d.onTimeSolvers, 0);
                  const onTimePct = totalSolves > 0 ? Math.round((totalOnTime / totalSolves) * 100) : 0;
                  const maxDaySolvers = Math.max(1, ...unlocked.map((d) => d.solvers));
                  const topLeader = current.leaderboard[0] ?? null;

                  return (
                    <div className="space-y-5">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="border-2 border-line bg-surface p-3.5">
                          <p className="font-pixel text-[8px] text-ink/70">PARTICIPANTS</p>
                          <p className="mt-1.5 font-pixel text-lg text-title">{current.leaderboard.length}</p>
                          <p className="mt-1 font-term text-base text-ink/75">solved ≥ 1 question</p>
                        </div>
                        <div className="border-2 border-line bg-phosphor/20 p-3.5">
                          <p className="font-pixel text-[8px] text-ink/70">LATEST DAY SOLVERS</p>
                          <p className="mt-1.5 font-pixel text-lg text-title">{latest ? latest.solvers : 0}</p>
                          <p className="mt-1 font-term text-base text-ink/75">
                            {latest ? `Day ${latest.dayNumber} (${latest.onTimeSolvers} on time)` : "no unlocked days yet"}
                          </p>
                        </div>
                        <div className="border-2 border-line bg-sky/20 p-3.5">
                          <p className="font-pixel text-[8px] text-ink/70">ON-TIME RATE</p>
                          <p className="mt-1.5 font-pixel text-lg text-title">{onTimePct}%</p>
                          <p className="mt-1 font-term text-base text-ink/75">
                            {totalOnTime} of {totalSolves} solves on time
                          </p>
                        </div>
                        <div className="border-2 border-line bg-amber/20 p-3.5">
                          <p className="font-pixel text-[8px] text-ink/70">TOP STREAK</p>
                          <p className="mt-1.5 font-pixel text-lg text-title">
                            {topLeader ? `🔥 ${topLeader.streak}d` : "—"}
                          </p>
                          <p className="mt-1 truncate font-term text-base text-ink/75">
                            {topLeader ? topLeader.handle : "no leader yet"}
                          </p>
                        </div>
                      </div>

                      {/* Day-by-Day Engagement Bars */}
                      <div className="space-y-2.5 border-2 border-line bg-surface p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-pixel text-[9px] text-title">DAY-BY-DAY ENGAGEMENT ({unlocked.length} UNLOCKED)</p>
                          <div className="flex items-center gap-3 font-term text-base text-ink/75">
                            <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-phosphor" />On time</span>
                            <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-sky" />Upsolved</span>
                          </div>
                        </div>
                        {unlocked.length === 0 ? (
                          <p className="font-term text-lg text-ink/70">&gt; no days have unlocked yet.</p>
                        ) : (
                          <ul className="space-y-2">
                            {unlocked.map((d) => {
                              const onTimeW = Math.round((d.onTimeSolvers / maxDaySolvers) * 100);
                              const upsolveW = Math.round(((d.solvers - d.onTimeSolvers) / maxDaySolvers) * 100);
                              return (
                                <li key={d.id} className="grid items-center gap-2 sm:grid-cols-[12rem_1fr_5rem]">
                                  <span className="truncate text-xs font-semibold">
                                    <span className="mr-1.5 font-pixel text-[8px] text-ink/60">D{d.dayNumber}</span>
                                    {d.title}
                                  </span>
                                  <div className="flex h-4 w-full border border-line bg-beige/30">
                                    {onTimeW > 0 && <div className="h-full bg-phosphor" style={{ width: `${onTimeW}%` }} />}
                                    {upsolveW > 0 && <div className="h-full bg-sky" style={{ width: `${upsolveW}%` }} />}
                                  </div>
                                  <span className="text-right font-term text-base text-ink/80">
                                    {d.solvers} ({d.onTimeSolvers})
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      {/* Top 10 Performers */}
                      {current.leaderboard.length > 0 && (
                        <div className="space-y-2 border-2 border-line bg-surface p-4">
                          <p className="font-pixel text-[9px] text-title">TOP PARTICIPANTS</p>
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[24rem] text-sm">
                              <thead>
                                <tr className="text-left font-pixel text-[8px] text-ink/70">
                                  <th className="py-1.5 pr-2">#</th>
                                  <th className="py-1.5 pr-2">MEMBER</th>
                                  <th className="py-1.5 pr-2 text-right">ON TIME</th>
                                  <th className="py-1.5 pr-2 text-right">UPSOLVED</th>
                                  <th className="py-1.5 text-right">STREAK</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y-2 divide-ink/10">
                                {current.leaderboard.slice(0, 10).map((row, i) => (
                                  <tr key={row.userId}>
                                    <td className="py-1.5 pr-2 font-pixel text-[8px] text-ink/65">{i + 1}</td>
                                    <td className="py-1.5 pr-2 font-semibold">
                                      <Link href={`/u/${encodeURIComponent(row.handle)}`} className="hover:underline" style={{ color: rankInk(row.rating) }}>
                                        {row.handle}
                                      </Link>
                                    </td>
                                    <td className="py-1.5 pr-2 text-right font-term text-lg font-semibold">{row.onTime}</td>
                                    <td className="py-1.5 pr-2 text-right font-term text-lg text-ink/75">{row.upsolved}</td>
                                    <td className="py-1.5 text-right font-term text-lg">🔥 {row.streak}d</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Questions Manager */}
                {panelTab === "questions" && (() => {
                  const editingDay = editingDayId ? localDays.find((d) => d.id === editingDayId) ?? null : null;
                  const editIdx = editingDay ? localDays.findIndex((d) => d.id === editingDay.id) : -1;
                  const prevDay = editIdx > 0 ? localDays[editIdx - 1] : null;
                  const nextDay = editIdx >= 0 && editIdx < localDays.length - 1 ? localDays[editIdx + 1] : null;

                  if (editingDay) {
                    return (
                      <div className="space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2.5 border-2 border-line bg-beige/25 p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingDayId(null)}
                              className="btn btn-ghost px-3 py-1 text-xs"
                            >
                              ← ALL QUESTIONS ({localDays.length})
                            </button>
                            <span className="border-2 border-line bg-navy px-2 py-0.5 font-pixel text-[8px] text-paper">
                              DAY {editingDay.dayNumber}
                            </span>
                            <a
                              href={editingDay.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="text-sm font-semibold text-acm-dark hover:underline"
                            >
                              Open Problem ↗
                            </a>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!prevDay}
                              onClick={() => prevDay && setEditingDayId(prevDay.id)}
                              className="chip cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              ← DAY {prevDay ? prevDay.dayNumber : "—"}
                            </button>
                            <button
                              type="button"
                              disabled={!nextDay}
                              onClick={() => nextDay && setEditingDayId(nextDay.id)}
                              className="chip cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              DAY {nextDay ? nextDay.dayNumber : "—"} →
                            </button>
                          </div>
                        </div>

                        <div className="border-2 border-line bg-surface p-5">
                          <EditDayForm key={editingDay.id} day={editingDay} onClose={() => setEditingDayId(null)} />
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-5">
                      {/* Add Questions (Collapsible when days already exist) */}
                      <details open={localDays.length === 0} className="border-2 border-line bg-surface p-4">
                        <summary className="cursor-pointer font-pixel text-[9px] text-title">+ ADD DAILY QUESTIONS</summary>
                        <div className="mt-3">
                          <AddDaysForm key={current.edition.id} editionId={current.edition.id} />
                        </div>
                      </details>

                      {/* Search + Sort + Drag Hint Bar */}
                      {localDays.length > 0 && (
                        <div className="space-y-2.5 border-2 border-line bg-surface p-3.5">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <input
                              type="search"
                              value={search}
                              onChange={(e) => setSearch(e.target.value)}
                              placeholder="🔍 Search questions by day, title, topic…"
                              className="field min-w-44 flex-1 py-1.5 text-sm"
                            />
                            <div className="flex items-center gap-1.5">
                              <label htmlFor="hiit-sort" className="font-pixel text-[8px] text-ink/70">SORT</label>
                              <select
                                id="hiit-sort"
                                value={sortBy}
                                onChange={(e) => setSortBy(e.target.value as DaySort)}
                                className="field w-auto py-1.5 text-xs font-semibold"
                              >
                                <option value="manual">Manual Day Order</option>
                                <option value="added_desc">Date Added (Newest)</option>
                                <option value="added_asc">Date Added (Oldest)</option>
                                <option value="rating_asc">Rating (Low → High)</option>
                                <option value="rating_desc">Rating (High → Low)</option>
                                <option value="title_asc">Title (A–Z)</option>
                              </select>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/70">
                            <span>
                              {canDrag
                                ? "⋮⋮ Drag any row (or use ↑/↓) to reorder — Day numbers & release dates update automatically."
                                : "Reset search & Sort to Manual Day Order to drag-reorder."}
                            </span>
                            {(pendingOrder || orderMsg) && (
                              <span className="border border-line bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                                {pendingOrder ? "SAVING…" : orderMsg}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Clean Draggable Days List */}
                      {shownDays.length > 0 && (
                        <ul className="space-y-2.5">
                          {shownDays.map((d, idx) => {
                            const isDragging = dragId === d.id;
                            const isOver = overId === d.id && dragId !== d.id;
                            return (
                              <li
                                key={d.id}
                                draggable={canDrag}
                                onDragStart={() => canDrag && setDragId(d.id)}
                                onDragOver={(e) => {
                                  if (!canDrag) return;
                                  e.preventDefault();
                                  if (overId !== d.id) setOverId(d.id);
                                }}
                                onDragLeave={() => {
                                  if (overId === d.id) setOverId(null);
                                }}
                                onDrop={(e) => {
                                  if (!canDrag) return;
                                  e.preventDefault();
                                  handleDrop(d.id);
                                }}
                                onDragEnd={() => {
                                  setDragId(null);
                                  setOverId(null);
                                }}
                                className={`border-2 border-line bg-surface px-3.5 py-3 transition-colors hover:bg-beige/35 ${
                                  isDragging ? "opacity-45" : ""
                                } ${isOver ? "border-t-4 border-t-acm bg-sky/15" : ""}`}
                              >
                                <div className="flex flex-wrap items-center gap-3">
                                  {canDrag && (
                                    <span
                                      title="Drag to reorder"
                                      aria-hidden
                                      className="cursor-grab select-none px-0.5 font-mono text-base text-ink/45 hover:text-ink active:cursor-grabbing"
                                    >
                                      ⋮⋮
                                    </span>
                                  )}
                                  {canDrag && (
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={idx === 0 || pendingOrder}
                                        onClick={() => moveBy(d.id, -1)}
                                        title="Move up"
                                        className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                                      >
                                        ↑
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === localDays.length - 1 || pendingOrder}
                                        onClick={() => moveBy(d.id, 1)}
                                        title="Move down"
                                        className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                                      >
                                        ↓
                                      </button>
                                    </div>
                                  )}

                                  <span className="border-2 border-line bg-navy px-2 py-0.5 font-pixel text-[8px] text-paper">
                                    DAY {d.dayNumber}
                                  </span>
                                  <span className="font-term text-base text-ink/70">{d.day}</span>
                                  <div className="min-w-0 flex-1">
                                    <button
                                      type="button"
                                      onClick={() => setEditingDayId(d.id)}
                                      className="block max-w-full cursor-pointer truncate text-left font-semibold hover:underline"
                                    >
                                      {d.title}
                                    </button>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink/70">
                                      {d.topic && <span className="border border-line/40 bg-beige/60 px-1.5 py-0.5 font-term text-sm leading-none">#{d.topic}</span>}
                                      {d.rating && <span>{d.groupCode || (d.contestId && d.contestId >= 100000) ? `~${d.rating}` : `*${d.rating}`}</span>}
                                      {d.hints.length > 0 && <span>💡 {d.hints.length} hint{d.hints.length === 1 ? "" : "s"}</span>}
                                      {d.editorial && <span>📖 Editorial ready</span>}
                                    </div>
                                  </div>

                                  <div className="flex shrink-0 items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setEditingDayId(d.id)}
                                      className="btn btn-ghost px-3 py-1 text-xs"
                                    >
                                      ✎ EDIT
                                    </button>
                                    <form action={deleteHiitDay}>
                                      <input type="hidden" name="dayId" value={d.id} />
                                      <ConfirmSubmit message={`Remove Day ${d.dayNumber} (${d.title})?`}>REMOVE</ConfirmSubmit>
                                    </form>
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })()}
              </div>
            </Window>
          )}
        </div>
      )}
    </div>
  );
}
