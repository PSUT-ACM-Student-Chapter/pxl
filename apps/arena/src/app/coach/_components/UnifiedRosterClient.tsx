"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Meter } from "@/components/Meter";
import { Badge, Button, ButtonLink, Card, FilterBar, Inset } from "@/components/ui";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/ActionMenu";
import { Dialog } from "@/components/ui/Dialog";
import type { TraineePulse } from "@/lib/coach-pulse";
import { signed } from "@/lib/rating-moves";
import { rankInk } from "@/lib/scoring";
import { endPairAction } from "../actions";
import { unassignTeamCoachAction } from "../teams/actions";

export type UnifiedRosterSoloItem = {
  kind: "solo";
  id: string;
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
    activeBlockCount?: number;
    nextDueLabel: string | null;
  } | null;
};

export type UnifiedRosterTeamItem = {
  kind: "team";
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  members: { name: string; cfHandle: string | null }[];
  open: number;
  overdue: number;
  done: number;
  total: number;
  activeRooms: number;
  coachId: string;
};

export type UnifiedRosterItem = UnifiedRosterSoloItem | UnifiedRosterTeamItem;

type KindFilter = "all" | "solo" | "team";
type HealthFilter = "all" | "attention" | "ok";
type ViewMode = "cards" | "table";

function statusOf(item: UnifiedRosterItem) {
  if (item.kind === "team") {
    if (item.overdue > 0) return { needsAttention: true, label: `${item.overdue} overdue`, tone: "danger" as const, severity: 2 };
    return { needsAttention: false, label: "On track", tone: "success" as const, severity: 0 };
  }
  const overdue = item.summary?.overdue ?? 0;
  const p = item.pulse;
  const inactive = p ? p.daysSinceLast === null || p.daysSinceLast >= 7 : false;
  const lowSolo = p?.soloShare != null && p.soloShare < 0.5;
  if (overdue > 0) return { needsAttention: true, label: `${overdue} overdue`, tone: "danger" as const, severity: 3 };
  if (inactive) {
    return {
      needsAttention: true,
      label: p?.daysSinceLast == null ? "Inactive" : `Idle ${p.daysSinceLast}d`,
      tone: "danger" as const,
      severity: 2,
    };
  }
  if (p?.threeDrops) return { needsAttention: true, label: "3× drop", tone: "warning" as const, severity: 1 };
  if (lowSolo) return { needsAttention: true, label: `Solo ${Math.round(p!.soloShare! * 100)}%`, tone: "warning" as const, severity: 1 };
  return { needsAttention: false, label: "On track", tone: "success" as const, severity: 0 };
}

/**
 * Unified, uncrowded Coach Roster showing both 1:1 Trainees and Coached Teams
 * in one calm view. Cards follow strict low-density rules (status + 1 metric/bar + 1 primary CTA + `⋯` ActionMenu).
 */
export function UnifiedRosterClient({
  items,
  writable = true,
  defaultKind = "all",
}: {
  items: UnifiedRosterItem[];
  writable?: boolean;
  defaultKind?: KindFilter;
}) {
  const [kindFilter, setKindFilter] = useState<KindFilter>(defaultKind);
  const [health, setHealth] = useState<HealthFilter>("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ViewMode>("cards");
  const [confirmRemove, setConfirmRemove] = useState<UnifiedRosterItem | null>(null);
  const [removing, startRemoving] = useTransition();

  const soloCount = items.filter((i) => i.kind === "solo").length;
  const teamCount = items.filter((i) => i.kind === "team").length;
  const attentionCount = items.filter((i) => statusOf(i).needsAttention).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((item) => {
        if (kindFilter !== "all" && item.kind !== kindFilter) return false;
        const st = statusOf(item);
        if (health === "attention" && !st.needsAttention) return false;
        if (health === "ok" && st.needsAttention) return false;
        if (q) {
          const hay =
            item.kind === "team"
              ? `${item.name} ${item.contestLabel ?? ""} ${item.members.map((m) => `${m.name} ${m.cfHandle ?? ""}`).join(" ")}`.toLowerCase()
              : `${item.handle ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const diff = statusOf(b).severity - statusOf(a).severity;
        if (diff !== 0) return diff;
        const la = a.kind === "team" ? a.name : (a.handle ?? "");
        const lb = b.kind === "team" ? b.name : (b.handle ?? "");
        return la.localeCompare(lb);
      });
  }, [items, kindFilter, health, query]);

  if (items.length === 0) {
    return (
      <Inset tone="neutral" className="flex flex-wrap items-center justify-between gap-3 py-5">
        <div>
          <p className="text-sm font-semibold text-title">No students or teams yet</p>
          <p className="mt-0.5 text-xs text-ink/75">
            Browse waiting students and competition teams in the Pool to send your first offer.
          </p>
        </div>
        <ButtonLink href="/coach?tab=pool" variant="primary" size="sm">
          Browse pool ▶
        </ButtonLink>
      </Inset>
    );
  }

  const pillCls = (active: boolean) =>
    `rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
      active
        ? "border-line bg-navy text-paper"
        : "border-line-soft bg-surface text-ink hover:border-line hover:bg-sky/35"
    }`;

  return (
    <div className="space-y-4">
      <FilterBar className="justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {soloCount > 0 && teamCount > 0 && (
            <>
              <button type="button" onClick={() => setKindFilter("all")} className={pillCls(kindFilter === "all")}>
                All ({items.length})
              </button>
              <button type="button" onClick={() => setKindFilter("solo")} className={pillCls(kindFilter === "solo")}>
                1:1 ({soloCount})
              </button>
              <button type="button" onClick={() => setKindFilter("team")} className={pillCls(kindFilter === "team")}>
                Teams ({teamCount})
              </button>
              <span className="mx-1 hidden h-4 w-px bg-line-soft sm:inline-block" aria-hidden />
            </>
          )}
          <button
            type="button"
            onClick={() => setHealth(health === "attention" ? "all" : "attention")}
            className={pillCls(health === "attention")}
          >
            Needs attention ({attentionCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search handle or team…"
            aria-label="Search coached students and teams"
            className="field min-w-48 flex-1 py-1 text-sm sm:w-48 sm:flex-none"
          />
          <div className="inline-flex overflow-hidden rounded-[2px] border border-line-soft" role="group" aria-label="View mode">
            <button
              type="button"
              onClick={() => setView("cards")}
              className={`px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                view === "cards" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
              }`}
            >
              Cards
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              className={`border-l border-line-soft px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                view === "table" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
              }`}
            >
              Table
            </button>
          </div>
        </div>
      </FilterBar>

      {filtered.length === 0 ? (
        <Inset tone="neutral" className="text-sm text-ink/75">
          No students or teams match that filter.
        </Inset>
      ) : view === "cards" ? (
        <div className="grid gap-3.5 md:grid-cols-2">
          {filtered.map((item) => {
            const st = statusOf(item);
            const href =
              item.kind === "team"
                ? `/coach/teams/${item.slug}`
                : item.handle
                  ? `/coach/${encodeURIComponent(item.handle)}`
                  : null;

            const menuItems: ActionMenuItem[] = [];
            if (href) {
              menuItems.push(
                { kind: "link", id: "plan", label: "Plan", href: `${href}?tab=plan`, icon: "#" },
                { kind: "link", id: "targets", label: "Targets & Goals", href: `${href}?tab=targets`, icon: "★" },
                { kind: "link", id: "progress", label: "Progress", href: `${href}?tab=progress`, icon: "↗" },
                { kind: "link", id: "notes", label: "Notes", href: `${href}?tab=notes`, icon: "✎" },
              );
            }
            if (item.kind === "team") {
              menuItems.push({ kind: "link", id: "roster", label: "Team page", href: `/teams/${item.slug}`, icon: "👥" });
            }
            if (writable) {
              menuItems.push(
                { kind: "divider", id: "div" },
                {
                  kind: "button",
                  id: "end",
                  label: item.kind === "team" ? "Leave team coaching" : "End 1:1 coaching",
                  icon: "✕",
                  danger: true,
                  onSelect: () => setConfirmRemove(item),
                },
              );
            }

            return (
              <Card
                key={`${item.kind}-${item.id}`}
                padding="md"
                className={`flex flex-col justify-between gap-3.5 border-l-4 ${
                  st.needsAttention ? "border-l-signal" : "border-l-phosphor"
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.kind === "team" ? (
                          <Link href={href!} className="text-base font-bold text-title hover:underline">
                            {item.name}
                          </Link>
                        ) : item.handle && href ? (
                          <Link
                            href={href}
                            className="text-base font-bold hover:underline"
                            style={{ color: rankInk(item.rating ?? 0) }}
                          >
                            {item.handle}
                          </Link>
                        ) : (
                          <span className="font-semibold text-title">Deleted member</span>
                        )}
                        <Badge tone={item.kind === "team" ? "accent" : "neutral"}>
                          {item.kind === "team" ? "Team" : item.rating ?? "Unrated"}
                        </Badge>
                        {item.kind === "team" && item.contestLabel && (
                          <Badge tone="warning">{item.contestLabel}</Badge>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-ink/65">
                        {item.kind === "team"
                          ? item.members.map((m) => (m.cfHandle ? `@${m.cfHandle}` : m.name)).join(" · ")
                          : `Since ${item.startedLabel}${item.pulse ? ` · ${item.pulse.solves30d} solves (30d)` : ""}`}
                      </p>
                    </div>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </div>

                  {/* Single concise progress bar or status line */}
                  {item.kind === "solo" && item.summary?.activeBlock ? (
                    <div className="space-y-1">
                      <Meter
                        label={item.summary.activeBlock.name}
                        value={item.summary.activeBlock.done}
                        max={Math.max(1, item.summary.activeBlock.total)}
                        color="bg-acm"
                      >
                        {item.summary.activeBlock.done}/{item.summary.activeBlock.total} solved
                      </Meter>
                      {(item.summary.activeBlockCount ?? 1) > 1 && (
                        <p className="font-mono text-[11px] text-ink/65">
                          +{(item.summary.activeBlockCount ?? 1) - 1} more active block
                          {(item.summary.activeBlockCount ?? 1) - 1 === 1 ? "" : "s"}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink/75">
                      {item.kind === "team" ? (
                        <>
                          <span>{item.done}/{item.total} tasks done</span>
                          <span>·</span>
                          <span>{item.open} open</span>
                          {item.activeRooms > 0 && (
                            <>
                              <span>·</span>
                              <span>{item.activeRooms} IDE room{item.activeRooms === 1 ? "" : "s"}</span>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <span>{item.summary ? `${item.summary.done}/${item.summary.total} done` : "No tasks yet"}</span>
                          {item.summary && item.summary.open + item.summary.overdue > 0 && (
                            <>
                              <span>·</span>
                              <span>{item.summary.open + item.summary.overdue} open</span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-3">
                  {href ? (
                    <ButtonLink href={href} variant="primary" size="sm" className="flex-1">
                      Open workspace ▶
                    </ButtonLink>
                  ) : (
                    <span className="flex-1" />
                  )}
                  <ActionMenu
                    label={`More actions for ${item.kind === "team" ? item.name : (item.handle ?? "trainee")}`}
                    items={menuItems}
                  />
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[2px] border-2 border-line-soft bg-surface">
          <table className="w-full min-w-[44rem] border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-line-soft bg-panel text-left font-mono text-[11px] font-semibold uppercase text-ink/70">
                <th className="px-3 py-2.5">Student / Team</th>
                <th className="px-2.5 py-2.5">Status</th>
                <th className="px-2.5 py-2.5 text-right">Open / Late</th>
                <th className="px-2.5 py-2.5 text-right">30d Solves</th>
                <th className="px-2.5 py-2.5 text-right">3 Rounds</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {filtered.map((item) => {
                const st = statusOf(item);
                const href =
                  item.kind === "team"
                    ? `/coach/teams/${item.slug}`
                    : item.handle
                      ? `/coach/${encodeURIComponent(item.handle)}`
                      : null;
                const openTotal = item.kind === "team" ? item.open + item.overdue : (item.summary ? item.summary.open + item.summary.overdue : 0);
                const overdue = item.kind === "team" ? item.overdue : (item.summary?.overdue ?? 0);

                return (
                  <tr key={`${item.kind}-${item.id}`} className="hover:bg-subtle/60">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <Badge tone={item.kind === "team" ? "accent" : "neutral"}>
                          {item.kind === "team" ? "Team" : "1:1"}
                        </Badge>
                        {href ? (
                          <Link
                            href={href}
                            className="font-semibold text-title hover:underline"
                            style={item.kind === "solo" && item.rating ? { color: rankInk(item.rating) } : undefined}
                          >
                            {item.kind === "team" ? item.name : item.handle}
                          </Link>
                        ) : (
                          <span>Deleted member</span>
                        )}
                      </div>
                    </td>
                    <td className="px-2.5 py-2.5">
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-xs tabular-nums">
                      {openTotal} / <span className={overdue > 0 ? "font-bold text-signal" : ""}>{overdue}</span>
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-xs tabular-nums">
                      {item.kind === "solo" && item.pulse ? item.pulse.solves30d : "—"}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-xs tabular-nums">
                      {item.kind === "solo" && item.pulse?.recentDelta != null ? (
                        <span className={item.pulse.recentDelta >= 0 ? "text-acm-dark" : "text-signal"}>
                          {signed(item.pulse.recentDelta)}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {href && (
                        <ButtonLink href={href} variant="secondary" size="sm">
                          Open ▶
                        </ButtonLink>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Confirmation dialog for End / Unassign */}
      <Dialog
        open={Boolean(confirmRemove)}
        onClose={() => !removing && setConfirmRemove(null)}
        title={confirmRemove?.kind === "team" ? "Leave Team Coaching" : "End 1:1 Coaching"}
        size="sm"
      >
        {confirmRemove && (
          <div className="space-y-4">
            <p className="text-sm text-ink/85">
              {confirmRemove.kind === "team"
                ? `Stop coaching team ${confirmRemove.name}? Their workspace and notes stay preserved.`
                : `Stop coaching ${confirmRemove.handle ?? "this student"}? They will return to the coaching pool.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={removing} onClick={() => setConfirmRemove(null)}>
                Cancel
              </Button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  const target = confirmRemove;
                  startRemoving(async () => {
                    if (target.kind === "team") {
                      await unassignTeamCoachAction(fd);
                    } else {
                      await endPairAction(fd);
                    }
                    setConfirmRemove(null);
                  });
                }}
              >
                {confirmRemove.kind === "team" ? (
                  <>
                    <input type="hidden" name="teamId" value={confirmRemove.id} />
                    <input type="hidden" name="coachId" value={confirmRemove.coachId} />
                  </>
                ) : (
                  <input type="hidden" name="pair" value={confirmRemove.id} />
                )}
                <Button type="submit" variant="danger" size="sm" disabled={removing}>
                  {removing ? "Saving…" : confirmRemove.kind === "team" ? "Unassign" : "End coaching"}
                </Button>
              </form>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
