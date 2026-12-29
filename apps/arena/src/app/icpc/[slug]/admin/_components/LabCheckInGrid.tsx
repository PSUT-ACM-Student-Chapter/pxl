"use client";

import { useState } from "react";
import { dateTimeSecFmt } from "@/components/format";
import type { StudioTeam } from "../_types";

const UNASSIGNED_LAB = "Unassigned Lab";
const CHECKIN_ONLINE_MS = 5 * 60 * 1000;

export function LabCheckInGrid({
  teams,
  serverNowMs,
  onRefresh,
  onSelectTeam,
}: {
  teams: StudioTeam[];
  serverNowMs: number;
  onRefresh: () => void;
  onSelectTeam: (teamId: string) => void;
}) {
  const [presenceFilter, setPresenceFilter] = useState<"all" | "missing" | "online" | "seen">("all");
  const [labFilter, setLabFilter] = useState<string>("ALL");

  let onlineCount = 0;
  let seenEarlierCount = 0;
  const allLabsSet = new Set<string>();
  const statesByTeamId = new Map<
    string,
    { state: "online" | "seen" | "missing"; labName: string; seenMs: number }
  >();

  for (const t of teams) {
    const seenMs = t.lastSeenAt ? Date.parse(t.lastSeenAt) : Number.NaN;
    const state: "online" | "seen" | "missing" = !Number.isFinite(seenMs)
      ? "missing"
      : serverNowMs - seenMs <= CHECKIN_ONLINE_MS
        ? "online"
        : "seen";
    if (state === "online") onlineCount++;
    else if (state === "seen") seenEarlierCount++;

    const labName = t.lab?.trim() || UNASSIGNED_LAB;
    allLabsSet.add(labName);
    statesByTeamId.set(t.id, { state, labName, seenMs });
  }

  const effectiveLabFilter = labFilter !== "ALL" && allLabsSet.has(labFilter) ? labFilter : "ALL";
  const byLab = new Map<string, StudioTeam[]>();
  for (const t of teams) {
    const meta = statesByTeamId.get(t.id)!;
    if (presenceFilter !== "all" && meta.state !== presenceFilter) continue;
    if (effectiveLabFilter !== "ALL" && meta.labName !== effectiveLabFilter) continue;
    const list = byLab.get(meta.labName) ?? [];
    list.push(t);
    byLab.set(meta.labName, list);
  }

  const notCheckedInCount = teams.length - onlineCount - seenEarlierCount;
  const allLabs = Array.from(allLabsSet).sort((a, b) => {
    if (a === UNASSIGNED_LAB) return 1;
    if (b === UNASSIGNED_LAB) return -1;
    return a.localeCompare(b, undefined, { numeric: true });
  });

  const labEntries = Array.from(byLab.entries())
    .sort(([a], [b]) => {
      if (a === UNASSIGNED_LAB) return 1;
      if (b === UNASSIGNED_LAB) return -1;
      return a.localeCompare(b, undefined, { numeric: true });
    })
    .map(([labName, labTeams]) => [
      labName,
      [...labTeams].sort((a, b) => {
        const sa = a.seat?.trim() || "";
        const sb = b.seat?.trim() || "";
        if (!sa && !sb) return a.name.localeCompare(b.name);
        if (!sa) return 1;
        if (!sb) return -1;
        return sa.localeCompare(sb, undefined, { numeric: true });
      }),
    ] as const);

  return (
    <div id="studio-checkin" className="scroll-mt-24 border-2 border-line bg-panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-pixel text-sm text-title">LIVE LAB CHECK-IN DESK</h3>
          <p className="font-term text-sm text-ink/70">
            Teams light up automatically on sign-in. Click any desk to inspect team details, submissions, and questions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <button
            type="button"
            onClick={() => setPresenceFilter("all")}
            className={`border px-2 py-1 ${
              presenceFilter === "all" ? "border-line bg-acm text-white font-bold" : "border-line/40 bg-surface text-ink"
            }`}
          >
            ALL ({teams.length})
          </button>
          <button
            type="button"
            onClick={() => setPresenceFilter("online")}
            className={`border px-2 py-1 ${
              presenceFilter === "online"
                ? "border-line bg-acm text-white font-bold"
                : "border-phosphor/60 bg-phosphor/15 text-ink"
            }`}
          >
            ● {onlineCount} ONLINE
          </button>
          <button
            type="button"
            onClick={() => setPresenceFilter("seen")}
            className={`border px-2 py-1 ${
              presenceFilter === "seen"
                ? "border-line bg-acm text-white font-bold"
                : "border-amber/60 bg-amber/15 text-ink"
            }`}
          >
            ● {seenEarlierCount} SEEN
          </button>
          <button
            type="button"
            onClick={() => setPresenceFilter("missing")}
            className={`border px-2 py-1 ${
              presenceFilter === "missing"
                ? "border-signal bg-signal text-white font-bold"
                : "border-line/40 bg-surface text-ink/80"
            }`}
          >
            ○ {notCheckedInCount} NOT CHECKED IN
          </button>
          {allLabs.length > 1 && (
            <select
              value={effectiveLabFilter}
              onChange={(e) => setLabFilter(e.target.value)}
              className="border border-line/50 bg-surface px-2 py-1 font-mono text-xs"
            >
              <option value="ALL">All Labs</option>
              {allLabs.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          )}
          <button type="button" onClick={onRefresh} className="btn btn-ghost text-xs">
            REFRESH
          </button>
        </div>
      </div>

      {labEntries.length === 0 ? (
        <p className="py-4 text-center font-term text-sm text-ink/65">
          No teams match this check-in filter.
        </p>
      ) : (
        <div className="space-y-4">
          {labEntries.map(([labName, labTeams]) => (
            <div key={labName} className="space-y-2">
              <p className="font-mono text-xs font-bold uppercase text-ink/75">
                {labName} ({labTeams.length})
              </p>
              <div className="grid gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {labTeams.map((t) => {
                  const { state, seenMs } = statesByTeamId.get(t.id)!;
                  const cardCls =
                    state === "online"
                      ? "border-phosphor/60 bg-phosphor/15 hover:border-line"
                      : state === "seen"
                        ? "border-amber/60 bg-amber/15 hover:border-line"
                        : "border-line/30 bg-surface/60 opacity-85 hover:border-line hover:opacity-100";
                  const dotCls =
                    state === "online"
                      ? "bg-phosphor"
                      : state === "seen"
                        ? "bg-amber"
                        : "bg-ink/30";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTeam(t.id)}
                      className={`border-2 px-2.5 py-2 text-left transition-colors ${cardCls}`}
                      title={
                        Number.isFinite(seenMs)
                          ? `${t.name} · Last seen ${dateTimeSecFmt.format(new Date(seenMs))} · Click for details`
                          : `${t.name} · Not checked in yet · Click for details`
                      }
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[11px] font-bold">
                          {t.seat || "No seat"}
                        </span>
                        <span className={`inline-block h-2 w-2 rounded-full ${dotCls}`} />
                      </div>
                      <p className="truncate font-term text-sm font-semibold">{t.name}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
