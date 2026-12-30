"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ActionMenu } from "@pxl/ui/action-menu";
import { ClientTabs } from "@pxl/ui/client-tabs";
import { Window } from "@pxl/ui/window";
import { Badge, Button, Card, Inset, StatusStrip } from "@/components/ui";
import { ConfirmSubmit } from "@/app/training/forms";
import type {
  HiitDayView,
  HiitEdition,
  HiitEditorInviteRow,
  HiitEditorRow,
  HiitLeader,
  HiitRole,
  HiitSlotClaimRow,
} from "@/lib/hiit";
import { buildHiitCalendarSlots, hiitDayReadiness, hiitDraftStorageKey } from "@/lib/hiit-rules";
import { rankInk } from "@/lib/scoring";
import {
  bulkDeleteHiitDays,
  deleteEdition,
  deleteHiitDay,
  reorderHiitDays,
  setEditionStatus,
  toggleSlotClaim,
} from "../actions";
import { AddQuestionsDialog } from "./AddQuestionsDialog";
import { EditorsPanel } from "./EditorsPanel";
import { CreateEditionForm, EditDayForm, EditionSettingsForm, type DiscordChannelOption } from "./forms";

export type ManagedEditionSummary = {
  id: string;
  slug: string;
  name: string;
  startsOn: string;
  status: HiitEdition["status"];
  role: HiitRole;
  filledCount: number;
};

export type ManagedEdition = {
  edition: HiitEdition;
  role: HiitRole;
  days: HiitDayView[];
  unlockedCount: number;
  leaderboardTotal: number;
  leaderboardTop: HiitLeader[];
  editors: HiitEditorRow[];
  invites: HiitEditorInviteRow[];
  slotClaims: HiitSlotClaimRow[];
};

const STATUS_DOT = {
  draft: "bg-beige",
  active: "bg-phosphor",
  finished: "bg-acm",
} as const;

const STATUS_TONE = {
  draft: "neutral",
  active: "success",
  finished: "info",
} as const;

const STATUS_META = {
  draft: { label: "Draft", desc: "Hidden from students while you schedule questions." },
  active: { label: "Active (Live)", desc: "Live on /hiit and highlighted on the Home page." },
  finished: { label: "Finished", desc: "Archived on /hiit — everyone can still upsolve." },
} as const;

type DaySort = "manual" | "added_desc" | "added_asc" | "rating_asc" | "rating_desc" | "title_asc";
type SlotFilter = "all" | "filled" | "empty" | "needs_prep";
type StatusBanner = { text: string; tone: "success" | "danger" } | null;

function sourceBadge(d: HiitDayView): { label: string; tone: "info" | "warning" | "accent" | "neutral" } {
  if (d.groupCode) return { label: "GROUP", tone: "accent" };
  if (d.contestId && d.contestId >= 100_000) return { label: "GYM", tone: "warning" };
  if (d.problemKey) return { label: "CF", tone: "info" };
  return { label: "LINK", tone: "neutral" };
}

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
 * Calm Master-Detail workspace for HIIT campaigns:
 * Left sidebar = server-navigated edition picker (+ New Campaign for global leads);
 * Right pane = compact header + "+ Add Questions" dialog (Search/Single + persisted-draft Bulk Paste),
 * ClientTabs (Schedule Day 1..N calendar slots, Team & Invites, Settings, Dashboard), and spacious day editor.
 */
export function HiitWorkspace({
  editions,
  selected,
  viewerUserId,
  canCreateEdition,
  canLookupByEmail,
  defaultStart,
  defaultEnd,
  memberReach,
  discordInviteUrl,
  discordChannels = [],
  memberSuggestions = [],
}: {
  editions: ManagedEditionSummary[];
  selected: ManagedEdition | null;
  viewerUserId: string;
  canCreateEdition: boolean;
  canLookupByEmail: boolean;
  defaultStart: string;
  defaultEnd: string;
  memberReach?: { total: number; inApp: number; discord: number; emailBackup: number } | null;
  discordInviteUrl?: string | null;
  discordChannels?: DiscordChannelOption[];
  memberSuggestions?: Array<{ handle: string; name: string | null }>;
}) {
  const [creating, setCreating] = useState<boolean>(editions.length === 0 && canCreateEdition);
  const [editingDayId, setEditingDayId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<DaySort>("manual");
  const [slotFilter, setSlotFilter] = useState<SlotFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<StatusBanner>(null);
  const [pendingAction, startTransition] = useTransition();

  // Unified "+ Add Questions" modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalTab, setAddModalTab] = useState<"single" | "bulk">("single");
  const [addTargetDay, setAddTargetDay] = useState<number | null>(null);
  const [hasBulkDraft, setHasBulkDraft] = useState(false);
  const [notifyLaunch, setNotifyLaunch] = useState(true);
  const deleteEditionFormRef = useRef<HTMLFormElement>(null);

  const current = selected;
  const currentEditionId = current?.edition.id ?? "";
  const [localDays, setLocalDays] = useState<HiitDayView[]>(current?.days ?? []);

  // Keep localDays in sync with revalidated RSC props without wiping user feedback banner.
  useEffect(() => {
    const t = setTimeout(() => {
      setLocalDays(current?.days ?? []);
    }, 0);
    return () => clearTimeout(t);
  }, [current?.days]);

  // Reset per-edition transient UI state only when switching to a different campaign.
  useEffect(() => {
    const t = setTimeout(() => {
      setEditingDayId(null);
      setStatusBanner(null);
      setSelectedIds(new Set());
      if (currentEditionId && typeof window !== "undefined") {
        try {
          setHasBulkDraft(Boolean(window.localStorage.getItem(hiitDraftStorageKey(currentEditionId))?.trim()));
        } catch {
          setHasBulkDraft(false);
        }
      } else {
        setHasBulkDraft(false);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [currentEditionId]);

  const calendarSlots = useMemo(
    () => (current ? buildHiitCalendarSlots(current.edition.startsOn, current.edition.endsOn, localDays) : []),
    [current, localDays],
  );
  const openSlotNumbers = useMemo(
    () => calendarSlots.filter((s) => !s.item).map((s) => s.dayNumber),
    [calendarSlots],
  );
  const claimsByDay = useMemo(
    () => new Map((current?.slotClaims ?? []).map((c) => [c.dayNumber, c])),
    [current],
  );

  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const canDrag = !words.length && sortBy === "manual" && (slotFilter === "all" || slotFilter === "filled");

  const openAddDialog = (opts?: { tab?: "single" | "bulk"; dayNumber?: number | null }) => {
    setAddModalTab(opts?.tab ?? (hasBulkDraft && !opts?.dayNumber ? "bulk" : "single"));
    setAddTargetDay(opts?.dayNumber ?? null);
    setAddModalOpen(true);
  };

  const commitReorder = (next: HiitDayView[]) => {
    if (!current) return;
    setLocalDays(next);
    setStatusBanner({ text: "Saving order…", tone: "success" });
    startTransition(async () => {
      const res = await reorderHiitDays(current.edition.id, next.map((d) => d.id));
      setStatusBanner(
        res.ok
          ? { text: "✓ Order & dates updated", tone: "success" }
          : { text: res.error ?? "Failed to reorder", tone: "danger" },
      );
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

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkRemove = () => {
    if (!current || selectedIds.size === 0) return;
    if (
      !window.confirm(
        `Move ${selectedIds.size} selected question${selectedIds.size === 1 ? "" : "s"} to Trash (kept for 30 days)? Their day slots will stay open.`,
      )
    ) {
      return;
    }
    const ids = [...selectedIds];
    setStatusBanner({ text: "Removing selected…", tone: "success" });
    startTransition(async () => {
      const res = await bulkDeleteHiitDays(current.edition.id, ids);
      if (res.ok) {
        setSelectedIds(new Set());
        const count = res.count ?? ids.length;
        setStatusBanner({ text: `✓ Moved ${count} question${count === 1 ? "" : "s"} to Trash`, tone: "success" });
      } else {
        setStatusBanner({ text: res.error ?? "Bulk remove failed", tone: "danger" });
      }
    });
  };

  const isCoLead = current?.role === "co_lead";

  const renderSchedulePanel = () => {
    if (!current) return null;
    const editingDay = editingDayId ? localDays.find((d) => d.id === editingDayId) ?? null : null;
    const editIdx = editingDay ? localDays.findIndex((d) => d.id === editingDay.id) : -1;
    const prevDay = editIdx > 0 ? localDays[editIdx - 1] : null;
    const nextDay = editIdx >= 0 && editIdx < localDays.length - 1 ? localDays[editIdx + 1] : null;

    if (editingDay) {
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-2 border-line-soft bg-panel p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditingDayId(null)}>
                ← Schedule ({localDays.length}/{calendarSlots.length})
              </Button>
              <Badge tone="accent">DAY {editingDay.dayNumber}</Badge>
              <a href={editingDay.url} target="_blank" rel="noreferrer noopener" className="text-sm font-semibold text-acm-dark hover:underline">
                Open Problem ↗
              </a>
            </div>
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="ghost" size="sm" disabled={!prevDay} onClick={() => prevDay && setEditingDayId(prevDay.id)}>
                ← Day {prevDay ? prevDay.dayNumber : "—"}
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={!nextDay} onClick={() => nextDay && setEditingDayId(nextDay.id)}>
                Day {nextDay ? nextDay.dayNumber : "—"} →
              </Button>
            </div>
          </div>
          <Card tone="default" padding="md">
            <EditDayForm key={editingDay.id} day={editingDay} editionUnlockTime={current.edition.unlockTime} onClose={() => setEditingDayId(null)} />
          </Card>
        </div>
      );
    }

    const useSlotMode = sortBy === "manual" && !words.length;
    const filteredFilled = sortDays(
      localDays.filter((d) => {
        if (slotFilter === "needs_prep" && hiitDayReadiness(d).ready) return false;
        if (!words.length) return true;
        const hay = `d${d.dayNumber} day ${d.dayNumber} ${d.day} ${d.title} ${d.topic ?? ""} ${d.authorHandle ?? ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      }),
      sortBy,
    );

    const visibleSlots = useSlotMode
      ? calendarSlots.filter((s) => {
          if (slotFilter === "filled") return Boolean(s.item);
          if (slotFilter === "empty") return !s.item;
          if (slotFilter === "needs_prep") return Boolean(s.item && !hiitDayReadiness(s.item).ready);
          return true;
        })
      : filteredFilled.map((item) => ({ dayNumber: item.dayNumber, day: item.day, item }));

    const readyCount = localDays.filter((d) => hiitDayReadiness(d).ready).length;

    return (
      <div className="space-y-4">
        <StatusStrip
          items={[
            { label: "Scheduled", value: `${localDays.length} / ${calendarSlots.length}`, tone: localDays.length === calendarSlots.length ? "ok" : "neutral" },
            { label: "Open slots", value: openSlotNumbers.length, tone: openSlotNumbers.length > 0 ? "warn" : "neutral" },
            { label: "Fully prepped", value: `${readyCount}/${localDays.length}`, tone: readyCount === localDays.length && localDays.length > 0 ? "ok" : "neutral" },
            { label: "Daily unlock", value: `${current.edition.unlockTime} Amman`, tone: "neutral" },
          ]}
        />

        {/* Calm filter & sort bar */}
        <Inset tone="neutral" className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by day, title, topic, author…"
              className="field min-w-48 flex-1 py-1.5 text-sm"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "All"],
                  ["empty", `Open (${openSlotNumbers.length})`],
                  ["filled", `Filled (${localDays.length})`],
                  ["needs_prep", "Needs prep"],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={slotFilter === val}
                  onClick={() => setSlotFilter(val)}
                  className={`cursor-pointer border px-2 py-1 text-xs font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                    slotFilter === val
                      ? "border-line bg-acm text-white"
                      : "border-line-soft bg-surface text-ink hover:border-line hover:bg-subtle"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <select
              aria-label="Sort questions"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as DaySort)}
              className="field w-auto py-1.5 text-xs font-semibold"
            >
              <option value="manual">Calendar Slot Order</option>
              <option value="added_desc">Date Added (Newest)</option>
              <option value="added_asc">Date Added (Oldest)</option>
              <option value="rating_asc">Rating (Low → High)</option>
              <option value="rating_desc">Rating (High → Low)</option>
              <option value="title_asc">Title (A–Z)</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/70">
            <span>
              {canDrag
                ? "Drag any filled row (or use ↑/↓) to reorder while keeping empty slots intact."
                : "Clear search & switch to Calendar Slot Order to drag-reorder."}
            </span>
            {(pendingAction || statusBanner) && (
              <Badge tone={pendingAction ? "info" : statusBanner?.tone === "danger" ? "danger" : "success"}>
                {pendingAction ? "Saving…" : statusBanner?.text}
              </Badge>
            )}
          </div>
        </Inset>

        {/* Bulk-select action bar */}
        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-amber/20 px-3.5 py-2 text-xs">
            <span className="font-semibold text-title">
              {selectedIds.size} question{selectedIds.size === 1 ? "" : "s"} selected
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="danger" size="sm" disabled={pendingAction} onClick={handleBulkRemove}>
                Remove selected
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                Clear
              </Button>
            </div>
          </div>
        )}

        {/* Day 1..N Calendar Slot List */}
        {visibleSlots.length === 0 ? (
          <Card tone="default" padding="md">
            <p className="text-sm text-ink/75">No days match that filter.</p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {visibleSlots.map((slot) => {
              const d = slot.item;
              if (!d) {
                const claim = claimsByDay.get(slot.dayNumber);
                const isMine = claim?.userId === viewerUserId;
                const canUnclaim = isMine || isCoLead;
                return (
                  <li
                    key={`empty-${slot.dayNumber}`}
                    className="flex flex-wrap items-center justify-between gap-3 border-2 border-dashed border-line-soft bg-panel/60 px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                      <Badge tone="neutral">DAY {slot.dayNumber}</Badge>
                      <span className="font-term text-base text-ink/70">{slot.day}</span>
                      <span className="text-xs italic text-ink/65">
                        {claim
                          ? `Claimed by ${claim.handle ? `@${claim.handle}` : claim.name ?? "author"}`
                          : "Open calendar slot — no question yet"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {(!claim || canUnclaim) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={pendingAction}
                          onClick={() => {
                            const fd = new FormData();
                            fd.set("editionId", current.edition.id);
                            fd.set("dayNumber", String(slot.dayNumber));
                            startTransition(() => toggleSlotClaim(fd));
                          }}
                        >
                          {claim ? (isMine ? "Release claim" : "Clear claim") : "Claim slot"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => openAddDialog({ tab: "single", dayNumber: slot.dayNumber })}
                      >
                        + Fill Day {slot.dayNumber}
                      </Button>
                    </div>
                  </li>
                );
              }

              const filledIdx = localDays.findIndex((x) => x.id === d.id);
              const isDragging = dragId === d.id;
              const isOver = overId === d.id && dragId !== d.id;
              const readiness = hiitDayReadiness(d);
              const src = sourceBadge(d);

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
                  className={`border-2 border-line bg-surface px-3.5 py-2.5 transition-colors hover:bg-subtle/40 ${
                    isDragging ? "opacity-45" : ""
                  } ${isOver ? "border-t-4 border-t-acm bg-sky/15" : ""}`}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Select Day ${d.dayNumber}: ${d.title}`}
                      checked={selectedIds.has(d.id)}
                      onChange={() => toggleSelect(d.id)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-acm"
                    />
                    {canDrag && (
                      <div className="flex shrink-0 items-center gap-1">
                        <span title="Drag to reorder" aria-hidden className="cursor-grab select-none px-0.5 font-mono text-sm text-ink/45">
                          ⋮⋮
                        </span>
                        <button
                          type="button"
                          disabled={filledIdx <= 0 || pendingAction}
                          onClick={() => moveBy(d.id, -1)}
                          aria-label={`Move Day ${d.dayNumber} up`}
                          title="Move up"
                          className="grid h-7 w-7 cursor-pointer place-items-center border border-line-soft bg-panel text-xs hover:border-line focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-35 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={filledIdx < 0 || filledIdx >= localDays.length - 1 || pendingAction}
                          onClick={() => moveBy(d.id, 1)}
                          aria-label={`Move Day ${d.dayNumber} down`}
                          title="Move down"
                          className="grid h-7 w-7 cursor-pointer place-items-center border border-line-soft bg-panel text-xs hover:border-line focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-35 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
                        >
                          ↓
                        </button>
                      </div>
                    )}

                    <Badge tone="accent">DAY {d.dayNumber}</Badge>
                    <span className="font-term text-base text-ink/70">{d.day}</span>
                    <Badge tone={src.tone}>{src.label}</Badge>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setEditingDayId(d.id)}
                        className="block max-w-full cursor-pointer truncate text-left font-semibold text-title hover:underline"
                      >
                        {d.title}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink/70">
                        {d.topic && <span className="font-term text-sm">#{d.topic}</span>}
                        {d.rating && (
                          <span>{d.groupCode || (d.contestId && d.contestId >= 100_000) ? `~${d.rating}` : `*${d.rating}`}</span>
                        )}
                        {d.authorHandle && <span>by @{d.authorHandle}</span>}
                        {readiness.ready ? (
                          <Badge tone="success">Ready</Badge>
                        ) : (
                          readiness.missing.map((m) => (
                            <Badge key={m} tone="warning">
                              No {m}
                            </Badge>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingDayId(d.id)}>
                        ✎ Edit
                      </Button>
                      <ActionMenu
                        label={`More actions for Day ${d.dayNumber}`}
                        items={[
                          {
                            id: `open-${d.id}`,
                            kind: "link",
                            label: "Open problem ↗",
                            href: d.url,
                            external: true,
                          },
                          { id: `div-${d.id}`, kind: "divider" },
                          {
                            id: `rm-open-${d.id}`,
                            kind: "button",
                            label: "Remove (keep slot open)",
                            danger: true,
                            onSelect: () => {
                              if (!window.confirm(`Remove Day ${d.dayNumber} ("${d.title}") and leave Day ${d.dayNumber} open?`)) return;
                              const fd = new FormData();
                              fd.set("dayId", d.id);
                              startTransition(() => deleteHiitDay(fd));
                            },
                          },
                          {
                            id: `rm-shift-${d.id}`,
                            kind: "button",
                            label: "Remove & shift later days up",
                            danger: true,
                            onSelect: () => {
                              if (!window.confirm(`Remove Day ${d.dayNumber} ("${d.title}") and shift later days up by 1?`)) return;
                              const fd = new FormData();
                              fd.set("dayId", d.id);
                              fd.set("shift", "1");
                              startTransition(() => deleteHiitDay(fd));
                            },
                          },
                        ]}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  const renderDashboardPanel = () => {
    if (!current) return null;
    const unlocked = localDays.filter((d) => d.unlocked);
    const latest = unlocked.at(-1) ?? null;
    const totalSolves = unlocked.reduce((n, d) => n + d.solvers, 0);
    const totalOnTime = unlocked.reduce((n, d) => n + d.onTimeSolvers, 0);
    const onTimePct = totalSolves > 0 ? Math.round((totalOnTime / totalSolves) * 100) : 0;
    const maxDaySolvers = Math.max(1, ...unlocked.map((d) => d.solvers));
    const topLeader = current.leaderboardTop[0] ?? null;

    return (
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card tone="default" padding="sm">
            <p className="font-pixel text-[8px] text-ink/70">PARTICIPANTS</p>
            <p className="mt-1.5 font-pixel text-lg text-title">{current.leaderboardTotal}</p>
            <p className="mt-1 font-term text-base text-ink/75">solved ≥ 1 question</p>
          </Card>
          <Card tone="default" padding="sm">
            <p className="font-pixel text-[8px] text-ink/70">LATEST DAY SOLVERS</p>
            <p className="mt-1.5 font-pixel text-lg text-title">{latest ? latest.solvers : 0}</p>
            <p className="mt-1 font-term text-base text-ink/75">
              {latest ? `Day ${latest.dayNumber} (${latest.onTimeSolvers} on time)` : "no unlocked days yet"}
            </p>
          </Card>
          <Card tone="default" padding="sm">
            <p className="font-pixel text-[8px] text-ink/70">ON-TIME RATE</p>
            <p className="mt-1.5 font-pixel text-lg text-title">{onTimePct}%</p>
            <p className="mt-1 font-term text-base text-ink/75">
              {totalOnTime} of {totalSolves} solves on time
            </p>
          </Card>
          <Card tone="default" padding="sm">
            <p className="font-pixel text-[8px] text-ink/70">TOP STREAK</p>
            <p className="mt-1.5 font-pixel text-lg text-title">{topLeader ? `🔥 ${topLeader.streak}d` : "—"}</p>
            <p className="mt-1 truncate font-term text-base text-ink/75">{topLeader ? topLeader.handle : "no leader yet"}</p>
          </Card>
        </div>

        <Card tone="default" padding="md" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-pixel text-[9px] text-title">DAY-BY-DAY ENGAGEMENT ({unlocked.length} UNLOCKED)</p>
            <div className="flex items-center gap-3 font-term text-base text-ink/75">
              <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-phosphor" />On time</span>
              <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-acm" />Upsolved</span>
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
                    <div className="flex h-4 w-full border border-line bg-panel">
                      {onTimeW > 0 && <div className="h-full bg-phosphor" style={{ width: `${onTimeW}%` }} />}
                      {upsolveW > 0 && <div className="h-full bg-acm" style={{ width: `${upsolveW}%` }} />}
                    </div>
                    <span className="text-right font-term text-base text-ink/80">
                      {d.solvers} ({d.onTimeSolvers})
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {current.leaderboardTop.length > 0 && (
          <Card tone="default" padding="md" className="space-y-2">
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
                  {current.leaderboardTop.map((row, i) => (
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
          </Card>
        )}
      </div>
    );
  };

  const renderSettingsPanel = () => {
    if (!current || !isCoLead) return null;
    return (
      <div className="space-y-5">
        <Card tone="default" padding="md" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[9px] text-title">CAMPAIGN STATUS</h3>
            {current.edition.status === "draft" && (
              <label className="flex items-center gap-2 text-xs text-ink/80">
                <input type="checkbox" checked={notifyLaunch} onChange={(e) => setNotifyLaunch(e.target.checked)} className="shrink-0" />
                Broadcast launch notification when activating
              </label>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {(["draft", "active", "finished"] as const).map((st) => {
              const active = current.edition.status === st;
              const meta = STATUS_META[st];
              return (
                <form key={st} action={setEditionStatus}>
                  <input type="hidden" name="editionId" value={current.edition.id} />
                  <input type="hidden" name="status" value={st} />
                  {current.edition.status === "draft" && st === "active" && notifyLaunch && (
                    <input type="hidden" name="notifyMembers" value="on" />
                  )}
                  <button
                    type="submit"
                    disabled={active}
                    aria-pressed={active}
                    className={`w-full border-2 border-line px-3 py-2 text-left transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      active ? "cursor-default bg-acm text-white" : "cursor-pointer bg-panel text-ink hover:bg-subtle"
                    }`}
                  >
                    <span className="block font-pixel text-[9px]">{meta.label}</span>
                    <span className={`mt-1 block text-xs leading-snug ${active ? "text-white/85" : "text-ink/75"}`}>{meta.desc}</span>
                  </button>
                </form>
              );
            })}
          </div>
        </Card>

        <Card tone="default" padding="md" className="space-y-3">
          <h3 className="font-pixel text-[9px] text-title">EDITION DETAILS &amp; SCHEDULE</h3>
          <EditionSettingsForm key={current.edition.id} edition={current.edition} discordChannels={discordChannels} />
        </Card>

        <Card tone="danger" padding="md" className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-pixel text-[9px] text-signal">DANGER ZONE</p>
            <p className="mt-1 text-xs text-ink/75">Moves this edition to Trash (recoverable for 30 days).</p>
          </div>
          <form action={deleteEdition}>
            <input type="hidden" name="editionId" value={current.edition.id} />
            <ConfirmSubmit message={`Delete "${current.edition.name}" and all its scheduled days?`}>DELETE EDITION</ConfirmSubmit>
          </form>
        </Card>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {creating && canCreateEdition && (
        <Window title="NEW_HIIT_CAMPAIGN.EXE" tour="hiit-create">
          <div className="space-y-3">
            {editions.length > 0 && (
              <div className="flex justify-end">
                <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>
                  ✕ Close
                </Button>
              </div>
            )}
            <CreateEditionForm
              defaultStart={defaultStart}
              defaultEnd={defaultEnd}
              memberReach={memberReach}
              discordInviteUrl={discordInviteUrl}
              discordChannels={discordChannels}
            />
          </div>
        </Window>
      )}

      {editions.length > 0 && (
        <div className="grid items-start gap-6 lg:grid-cols-[17.5rem_1fr]">
          {/* Left Sidebar: Server-navigated Campaigns */}
          <aside className="space-y-3 border-2 border-line bg-surface p-3.5 lg:sticky lg:top-20">
            <div className="flex items-center justify-between gap-2">
              <span className="font-pixel text-[9px] text-ink/75">CAMPAIGNS ({editions.length})</span>
              {canCreateEdition && (
                <Button type="button" variant="ghost" size="sm" data-tour="hiit-new" onClick={() => setCreating((v) => !v)}>
                  {creating ? "✕ Close" : "+ New"}
                </Button>
              )}
            </div>
            <ul className="divide-y divide-line/15">
              {editions.map((item) => {
                const isSelected = current?.edition.id === item.id;
                return (
                  <li key={item.id}>
                    <Link
                      href={`/hiit/manage?edition=${encodeURIComponent(item.slug)}`}
                      aria-current={isSelected ? "page" : undefined}
                      className={`flex w-full items-start gap-2.5 px-2.5 py-2.5 text-left transition-colors ${
                        isSelected ? "bg-acm text-white" : "hover:bg-subtle/60"
                      }`}
                    >
                      <span className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-line ${STATUS_DOT[item.status]}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{item.name}</p>
                        <p className={`text-xs ${isSelected ? "text-white/80" : "text-ink/65"}`}>
                          {item.filledCount} filled · {item.startsOn} · {item.role === "co_lead" ? "Co-Lead" : "Author"}
                        </p>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Right Pane: Focused Campaign Editor */}
          {current && (
            <Window title={`${current.edition.name.toUpperCase()} · ${current.edition.startsOn} → ${current.edition.endsOn}`} tour="hiit-edit">
              <div className="space-y-5">
                {/* Calm top action bar (1 primary button + secondary ActionMenu) */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line-soft pb-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={STATUS_TONE[current.edition.status]}>{STATUS_META[current.edition.status].label}</Badge>
                    <Badge tone={isCoLead ? "accent" : "info"}>{isCoLead ? "CO-LEAD" : "AUTHOR"}</Badge>
                    <span className="text-xs text-ink/70">Unlocks {current.edition.unlockTime} Amman</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="primary" size="sm" onClick={() => openAddDialog()}>
                      + Add Questions{hasBulkDraft ? " •" : ""}
                    </Button>
                    <ActionMenu
                      label="Campaign actions"
                      items={[
                        {
                          id: "preview-public",
                          kind: "link",
                          label: "Preview public /hiit ▶",
                          href: `/hiit?edition=${encodeURIComponent(current.edition.slug)}`,
                        },
                        {
                          id: "copy-share",
                          kind: "button",
                          label: "Copy share link",
                          onSelect: () => {
                            const url = `${window.location.origin}/hiit?edition=${encodeURIComponent(current.edition.slug)}`;
                            if (!navigator.clipboard?.writeText) {
                              setStatusBanner({ text: "Clipboard unavailable in this browser.", tone: "danger" });
                              return;
                            }
                            navigator.clipboard
                              .writeText(url)
                              .then(() => setStatusBanner({ text: "✓ Copied share link", tone: "success" }))
                              .catch(() => setStatusBanner({ text: "Could not copy link.", tone: "danger" }));
                          },
                        },
                        {
                          id: "open-bulk",
                          kind: "button",
                          label: hasBulkDraft ? "Resume saved bulk draft" : "Open bulk paste",
                          onSelect: () => openAddDialog({ tab: "bulk" }),
                        },
                        ...(isCoLead
                          ? [
                              { id: "div-danger", kind: "divider" as const },
                              {
                                id: "delete-edition",
                                kind: "button" as const,
                                label: "Delete edition",
                                danger: true,
                                onSelect: () => {
                                  if (!window.confirm(`Delete "${current.edition.name}" and all its scheduled days?`)) return;
                                  deleteEditionFormRef.current?.requestSubmit();
                                },
                              },
                            ]
                          : []),
                      ]}
                    />
                    {isCoLead && (
                      <form ref={deleteEditionFormRef} action={deleteEdition} className="hidden">
                        <input type="hidden" name="editionId" value={current.edition.id} />
                      </form>
                    )}
                  </div>
                </div>

                {/* Unified ClientTabs for Schedule, Team, Settings, and Dashboard */}
                <ClientTabs
                  key={current.edition.id}
                  label="HIIT edition workspace sections"
                  defaultId="schedule"
                  panels={[
                    {
                      id: "schedule",
                      label: "Schedule",
                      icon: "📅",
                      count: localDays.length,
                      content: renderSchedulePanel(),
                    },
                    {
                      id: "team",
                      label: "Team & Invites",
                      icon: "👥",
                      count: current.editors.length,
                      content: (
                        <EditorsPanel
                          editionId={current.edition.id}
                          viewerRole={current.role}
                          canLookupByEmail={canLookupByEmail}
                          editors={current.editors}
                          invites={current.invites}
                          memberSuggestions={memberSuggestions}
                        />
                      ),
                    },
                    ...(isCoLead
                      ? [
                          {
                            id: "settings",
                            label: "Settings",
                            icon: "⚙",
                            content: renderSettingsPanel(),
                          },
                        ]
                      : []),
                    {
                      id: "dashboard",
                      label: "Dashboard",
                      icon: "📊",
                      count: current.leaderboardTotal,
                      content: renderDashboardPanel(),
                    },
                  ]}
                />

                <AddQuestionsDialog
                  open={addModalOpen}
                  onClose={() => setAddModalOpen(false)}
                  editionId={current.edition.id}
                  editionName={current.edition.name}
                  defaultTab={addModalTab}
                  targetDayNumber={addTargetDay}
                  openSlotNumbers={openSlotNumbers}
                  onDraftChange={setHasBulkDraft}
                  onSuccessMessage={(msg) => setStatusBanner({ text: `✓ ${msg}`, tone: "success" })}
                />
              </div>
            </Window>
          )}
        </div>
      )}
    </div>
  );
}
