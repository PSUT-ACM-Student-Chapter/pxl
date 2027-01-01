"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { FormResult } from "@/components/Flash";
import { Meter } from "@/components/Meter";
import { Badge, Button, ButtonLink, Card, Inset } from "@/components/ui";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/ActionMenu";
import { Dialog } from "@/components/ui/Dialog";
import type { GoalFormOptions } from "@/lib/coach-goals";
import { formatGoalDuration, type EvaluatedGoalProgress, type GoalKind, type TeamGoalRule } from "@/lib/coach-goals-types";
import { SHEET_RATINGS, tleGoalTitle, tleRangeTotal } from "@/lib/tle-sheet";
import { addGoalAction, deleteGoalAction, moveToBlockAction, tickGoalAction, type CoachState } from "../actions";
import { addTeamGoalAction, deleteTeamGoalAction, toggleTeamGoalAction, type TeamCoachingActionState } from "../teams/actions";

export type UnifiedGoalDisplayItem = {
  id: string;
  kind: GoalKind;
  title: string;
  source: "coach" | "self" | "team";
  dueLabel: string | null;
  late: boolean;
  doneAt: string | null;
  blockId?: string | null;
  progress: EvaluatedGoalProgress;
  canEdit: boolean;
  canMoveBlock?: boolean;
};

const QUICK_KINDS: { id: GoalKind; icon: string; label: string; hint: string }[] = [
  { id: "hiit", icon: "🔥", label: "HIIT", hint: "Daily HIIT days or streak" },
  { id: "solves", icon: "✓", label: "Solves", hint: "Count, rating, tag, or solo" },
  { id: "tle", icon: "#", label: "TLE CP-31", hint: "Clear a CP-31 rating range" },
  { id: "rating", icon: "▲", label: "CF Rating", hint: "Reach a target rating" },
  { id: "contests", icon: "⚔", label: "Contests", hint: "Rated, virtual, or Mini Div" },
  { id: "streak", icon: "⚡", label: "Streak", hint: "Consecutive or active days" },
];

const MORE_KINDS: { id: GoalKind; icon: string; label: string }[] = [
  { id: "gitgud", icon: "★", label: "GitGud" },
  { id: "track", icon: "📘", label: "Track" },
  { id: "study_time", icon: "⏱", label: "Study Time" },
  { id: "custom", icon: "☑", label: "Custom" },
];

const POPULAR_TAGS = [
  "dp",
  "graphs",
  "greedy",
  "math",
  "data structures",
  "binary search",
  "trees",
  "number theory",
  "combinatorics",
  "strings",
  "two pointers",
  "bitmasks",
  "shortest paths",
];

const KIND_BADGE: Record<GoalKind, string> = {
  hiit: "HIIT",
  solves: "Solves",
  tle: "TLE",
  rating: "Rating",
  contests: "Contests",
  streak: "Streak",
  gitgud: "GitGud",
  track: "Track",
  study_time: "Study",
  custom: "Custom",
};

/**
 * Clean `@pxl/ui` Dialog for creating any goal across 1:1, Self-Coach, and Team Coaching.
 * Mounts `<GoalFormBody />` only while open so `useActionState` and fields reset cleanly every time.
 */
export function GoalFormDialog({
  scope,
  pairId,
  teamId,
  options,
  blocks,
  defaultBlockId = null,
  triggerLabel = "+ Add goal",
  triggerVariant = "primary",
  notifyOption = false,
  noteLabel,
}: {
  scope: "solo" | "team";
  pairId?: string;
  teamId?: string;
  options: GoalFormOptions;
  blocks?: { id: string; name: string }[];
  defaultBlockId?: string | null;
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary";
  notifyOption?: boolean;
  noteLabel?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant={triggerVariant} size="sm" onClick={() => setOpen(true)}>
        {triggerLabel}
      </Button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={scope === "team" ? "Add Team Goal" : "Add Goal"}
        description={noteLabel ?? "Auto-tracked goals update automatically from Codeforces, HIIT, GitGud, and Arena."}
        size="md"
      >
        {open && (
          <GoalFormBody
            scope={scope}
            pairId={pairId}
            teamId={teamId}
            options={options}
            blocks={blocks}
            defaultBlockId={defaultBlockId}
            notifyOption={notifyOption}
            onClose={() => setOpen(false)}
          />
        )}
      </Dialog>
    </>
  );
}

function GoalFormBody({
  scope,
  pairId,
  teamId,
  options,
  blocks,
  defaultBlockId = null,
  notifyOption = false,
  onClose,
}: {
  scope: "solo" | "team";
  pairId?: string;
  teamId?: string;
  options: GoalFormOptions;
  blocks?: { id: string; name: string }[];
  defaultBlockId?: string | null;
  notifyOption?: boolean;
  onClose: () => void;
}) {
  const tagsListId = useId();
  const [kind, setKind] = useState<GoalKind>(options.hiitEditions.length > 0 ? "hiit" : "solves");
  const [showMore, setShowMore] = useState(false);

  // Kind-specific local controls
  const [hiitEditionId, setHiitEditionId] = useState<string>(options.hiitEditions[0]?.id ?? "");
  const [hiitMetric, setHiitMetric] = useState<"solved_days" | "on_time_days" | "streak">("solved_days");
  const [tleFrom, setTleFrom] = useState<number>(800);
  const [tleTo, setTleTo] = useState<number>(1000);
  const [contestMode, setContestMode] = useState<"rated" | "virtual" | "minidiv" | "any">(
    scope === "team" ? "virtual" : "any",
  );
  const [streakMode, setStreakMode] = useState<"consecutive_days" | "active_days">("consecutive_days");
  const [gitgudMetric, setGitgudMetric] = useState<"gp" | "quests" | "daily_gud">("quests");
  const [trackId, setTrackId] = useState<string>(options.tracks[0]?.id ?? "");
  const [trackMetric, setTrackMetric] = useState<"problems" | "lectures">("problems");
  const [teamRule, setTeamRule] = useState<TeamGoalRule>("team_total");

  const [soloState, soloAction, soloPending] = useActionState<CoachState, FormData>(addGoalAction, undefined);
  const [teamState, teamAction, teamPending] = useActionState<TeamCoachingActionState, FormData>(
    addTeamGoalAction,
    undefined,
  );

  const state = scope === "team" ? teamState : soloState;
  const action = scope === "team" ? teamAction : soloAction;
  const pending = scope === "team" ? teamPending : soloPending;

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onClose, 0);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);

  const selectedHiit = hiitEditionId ? (options.hiitEditions.find((e) => e.id === hiitEditionId) ?? null) : null;
  const selectedTrack = trackId ? (options.tracks.find((t) => t.id === trackId) ?? null) : null;
  const tleTotal = tleRangeTotal(tleFrom, tleTo);

  return (
    <form action={action} className="space-y-4">
      {scope === "solo" && pairId && <input type="hidden" name="pair" value={pairId} />}
      {scope === "team" && teamId && <input type="hidden" name="teamId" value={teamId} />}
      <input type="hidden" name="kind" value={kind} />
      {scope === "team" && <input type="hidden" name="teamRule" value={teamRule} />}
      {kind === "hiit" && selectedHiit && (
        <>
          <input type="hidden" name="hiitEditionSlug" value={selectedHiit.slug} />
          <input type="hidden" name="hiitEditionName" value={selectedHiit.name} />
        </>
      )}
      {kind === "track" && selectedTrack && <input type="hidden" name="trackName" value={selectedTrack.name} />}

      <FormResult state={state} />

      {/* 1-click Quick Preset Picker */}
      <div className="space-y-2" role="radiogroup" aria-label="Goal type">
        <span className="block font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">
          Goal type
        </span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {QUICK_KINDS.map((k) => {
            const active = kind === k.id;
            return (
              <button
                key={k.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setKind(k.id)}
                className={`flex flex-col items-start rounded-[2px] border-2 p-2.5 text-left transition-colors cursor-pointer ${
                  active
                    ? "border-line bg-navy text-paper shadow-[2px_2px_0_0_var(--color-shadow)]"
                    : "border-line-soft bg-panel text-ink hover:border-line hover:bg-sky/30"
                }`}
              >
                <span className="text-xs font-semibold">
                  <span aria-hidden className="mr-1.5">{k.icon}</span>
                  {k.label}
                </span>
                <span className={`mt-0.5 text-[11px] ${active ? "text-paper/80" : "text-ink/65"}`}>
                  {k.hint}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="font-mono text-xs font-semibold text-acm-dark hover:underline cursor-pointer"
          >
            {showMore ? "▴ Fewer types" : "▾ More types (GitGud, Track, Study, Custom)"}
          </button>
        </div>

        {(showMore || MORE_KINDS.some((m) => m.id === kind)) && (
          <div className="flex flex-wrap gap-1.5">
            {MORE_KINDS.map((m) => {
              const active = kind === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setKind(m.id)}
                  className={`inline-flex items-center gap-1 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? "border-line bg-navy text-paper"
                      : "border-line-soft bg-panel text-ink hover:border-line"
                  }`}
                >
                  <span aria-hidden>{m.icon}</span>
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

          {/* Team aggregation selector (only for measurable team goals) */}
          {scope === "team" && kind !== "custom" && (
            <div className="space-y-1.5">
              <span className="block font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                How team progress counts
              </span>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Team progress rule">
                {(
                  [
                    { id: "team_total", label: kind === "rating" ? "Team avg" : "Team total" },
                    { id: "all_members", label: "Every member" },
                    { id: "any_member", label: "Any member" },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={teamRule === r.id}
                    onClick={() => setTeamRule(r.id)}
                    className={`rounded-[2px] border-2 px-2 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      teamRule === r.id
                        ? "border-line bg-acm text-white"
                        : "border-line-soft bg-panel text-ink hover:border-line"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Kind-specific minimal fields */}
          {kind === "hiit" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="label block">HIIT Edition</span>
                <select
                  name="hiitEditionId"
                  value={hiitEditionId}
                  onChange={(e) => setHiitEditionId(e.target.value)}
                  className="field mt-1 text-sm"
                >
                  <option value="">Active HIIT (auto)</option>
                  {options.hiitEditions.map((ed) => (
                    <option key={ed.id} value={ed.id}>
                      {`${ed.restricted ? "🔒 " : ""}${ed.name} ${ed.totalDays > 0 ? `(${ed.totalDays}d)` : ""}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label block">Track</span>
                <select
                  name="hiitMetric"
                  value={hiitMetric}
                  onChange={(e) => setHiitMetric(e.target.value as "solved_days" | "on_time_days" | "streak")}
                  className="field mt-1 text-sm"
                >
                  <option value="solved_days">Total days solved</option>
                  <option value="on_time_days">On-time days</option>
                  <option value="streak">Consecutive day streak</option>
                </select>
              </label>
              <label className="block">
                <span className="label block">Target days *</span>
                <input
                  name="target"
                  type="number"
                  required
                  min={1}
                  max={365}
                  defaultValue={selectedHiit?.totalDays ? Math.min(20, selectedHiit.totalDays) : 15}
                  className="field mt-1 text-sm"
                />
              </label>
            </div>
          )}

          {kind === "solves" && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="label block">Problems *</span>
                  <input name="target" type="number" required min={1} max={5000} defaultValue={15} className="field mt-1 text-sm" />
                </label>
                <label className="block">
                  <span className="label block">Min rating</span>
                  <input name="minRating" type="number" min={800} max={3500} step={100} placeholder="Any" className="field mt-1 text-sm" />
                </label>
                <label className="block">
                  <span className="label block">Max rating</span>
                  <input name="maxRating" type="number" min={800} max={3500} step={100} placeholder="Any" className="field mt-1 text-sm" />
                </label>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="block min-w-48 flex-1">
                  <span className="label block">Topic tag (optional)</span>
                  <input
                    name="tag"
                    list={tagsListId}
                    placeholder="e.g. dp, graphs, math"
                    className="field mt-1 text-sm"
                  />
                  <datalist id={tagsListId}>
                    {POPULAR_TAGS.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </label>
                <label className="flex min-h-10 items-center gap-2 rounded-[2px] border border-line-soft bg-panel px-3 py-1.5 text-xs font-medium text-ink cursor-pointer">
                  <input type="checkbox" name="soloOnly" className="h-4 w-4 accent-acm" />
                  <span>Solo only (no editorial)</span>
                </label>
              </div>
            </div>
          )}

          {kind === "tle" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="label block">From rating</span>
                <select
                  name="tleFrom"
                  value={tleFrom}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setTleFrom(v);
                    if (tleTo < v) setTleTo(v);
                  }}
                  className="field mt-1 text-sm"
                >
                  {SHEET_RATINGS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label block">To rating</span>
                <select
                  name="tleTo"
                  value={tleTo}
                  onChange={(e) => setTleTo(Number(e.target.value))}
                  className="field mt-1 text-sm"
                >
                  {SHEET_RATINGS.filter((r) => r >= tleFrom).map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label block">Count (blank = all)</span>
                <input
                  name="target"
                  type="number"
                  min={1}
                  max={tleTotal}
                  placeholder={`All (${tleTotal})`}
                  className="field mt-1 text-sm"
                />
              </label>
            </div>
          )}

          {kind === "rating" && (
            <label className="block max-w-xs">
              <span className="label block">Target Codeforces rating *</span>
              <input name="target" type="number" required min={400} max={4000} step={50} placeholder="e.g. 1400" className="field mt-1 text-sm" />
            </label>
          )}

          {kind === "contests" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="label block">Contest type</span>
                <select
                  name="contestMode"
                  value={contestMode}
                  onChange={(e) => setContestMode(e.target.value as "rated" | "virtual" | "minidiv" | "any")}
                  className="field mt-1 text-sm"
                >
                  <option value="virtual">Virtual / Gym contests</option>
                  <option value="rated">Rated Codeforces rounds</option>
                  <option value="minidiv">Arena Mini Divs</option>
                  <option value="any">Any contest (all combined)</option>
                </select>
              </label>
              <label className="block">
                <span className="label block">How many *</span>
                <input name="target" type="number" required min={1} max={200} defaultValue={4} className="field mt-1 text-sm" />
              </label>
            </div>
          )}

          {kind === "streak" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block sm:col-span-2">
                <span className="label block">Consistency mode</span>
                <select
                  name="streakMode"
                  value={streakMode}
                  onChange={(e) => setStreakMode(e.target.value as "consecutive_days" | "active_days")}
                  className="field mt-1 text-sm"
                >
                  <option value="consecutive_days">Consecutive daily solve streak</option>
                  <option value="active_days">Active days in a rolling window</option>
                </select>
              </label>
              <label className="block">
                <span className="label block">Target days *</span>
                <input name="target" type="number" required min={1} max={365} defaultValue={10} className="field mt-1 text-sm" />
              </label>
              {streakMode === "active_days" && (
                <label className="block">
                  <span className="label block">Window (days)</span>
                  <input name="windowDays" type="number" min={7} max={365} defaultValue={14} className="field mt-1 text-sm" />
                </label>
              )}
            </div>
          )}

          {kind === "gitgud" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="label block">GitGud metric</span>
                <select
                  name="gitgudMetric"
                  value={gitgudMetric}
                  onChange={(e) => setGitgudMetric(e.target.value as "gp" | "quests" | "daily_gud")}
                  className="field mt-1 text-sm"
                >
                  <option value="quests">Completed GitGud quests</option>
                  <option value="gp">GitGud GP earned</option>
                  <option value="daily_gud">Daily Gud solves</option>
                </select>
              </label>
              <label className="block">
                <span className="label block">Target *</span>
                <input
                  name="target"
                  type="number"
                  required
                  min={1}
                  max={gitgudMetric === "gp" ? 50000 : 1000}
                  defaultValue={gitgudMetric === "gp" ? 300 : 10}
                  className="field mt-1 text-sm"
                />
              </label>
            </div>
          )}

          {kind === "track" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block sm:col-span-2">
                <span className="label block">Training track *</span>
                <select
                  name="trackId"
                  required
                  value={trackId}
                  onChange={(e) => setTrackId(e.target.value)}
                  className="field mt-1 text-sm"
                >
                  {options.tracks.length === 0 && <option value="">No tracks available</option>}
                  {options.tracks.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label block">Count</span>
                <select
                  name="trackMetric"
                  value={trackMetric}
                  onChange={(e) => setTrackMetric(e.target.value as "problems" | "lectures")}
                  className="field mt-1 text-sm"
                >
                  <option value="problems">Problems</option>
                  <option value="lectures">Lectures</option>
                </select>
              </label>
              <label className="block">
                <span className="label block">Target *</span>
                <input name="target" type="number" required min={1} max={500} defaultValue={10} className="field mt-1 text-sm" />
              </label>
            </div>
          )}

          {kind === "study_time" && (
            <label className="block max-w-xs">
              <span className="label block">Study minutes *</span>
              <input name="target" type="number" required min={15} max={10000} step={15} defaultValue={180} className="field mt-1 text-sm" />
              <span className="mt-1 block text-xs text-ink/65">e.g. 180 = 3 hours via study timer sessions</span>
            </label>
          )}

          {/* Common fields: Title + Due Date + Optional Block */}
          <div className="flex flex-wrap items-end gap-3 border-t border-line-soft pt-3">
            <label className="block min-w-48 flex-1">
              <span className="label block">{kind === "custom" ? "Goal description *" : "Custom title (optional)"}</span>
              <input
                name="title"
                required={kind === "custom"}
                maxLength={200}
                dir="auto"
                placeholder={
                  kind === "tle"
                    ? tleGoalTitle(tleFrom, tleTo)
                    : kind === "custom"
                      ? "e.g. Review Segment Tree lazy notes before Saturday"
                      : "Auto-named if left blank"
                }
                className="field mt-1 text-sm"
              />
            </label>
            <label className="block w-full sm:w-40">
              <span className="label block">Target date</span>
              <input name="dueDate" type="date" className="field mt-1 text-sm" />
            </label>
          </div>

          {blocks && blocks.length > 0 && (
            <label className="block">
              <span className="label block">Training block (optional)</span>
              <select name="block" defaultValue={defaultBlockId ?? ""} className="field mt-1 text-sm">
                <option value="">No block</option>
                {blocks.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
          )}

          {notifyOption && (
            <label className="flex items-center gap-2 text-xs text-ink/80 cursor-pointer">
              <input type="checkbox" name="notifyTrainee" defaultChecked className="h-4 w-4 accent-acm" />
              <span>Notify trainee about this goal</span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-line-soft pt-3">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save goal"}
            </Button>
          </div>
        </form>
  );
}

/**
 * Unified, uncrowded Goal List shared across 1:1, Self-Coach, and Team workspaces.
 * Uses Calm Retro Cards, Meters, compact member chips, and `ActionMenu` (`⋯`) for management.
 */
export function UnifiedGoalList({
  scope,
  teamId,
  goals,
  blocks = [],
  writable = true,
  emptyText = "No goals set yet. Add a HIIT, TLE, contest, or custom goal to track progress automatically.",
}: {
  scope: "solo" | "team";
  teamId?: string;
  goals: UnifiedGoalDisplayItem[];
  blocks?: { id: string; name: string }[];
  writable?: boolean;
  emptyText?: string;
}) {
  const [confirmDelete, setConfirmDelete] = useState<UnifiedGoalDisplayItem | null>(null);
  const [moveGoal, setMoveGoal] = useState<UnifiedGoalDisplayItem | null>(null);
  const [mutating, startMutating] = useTransition();

  if (goals.length === 0) {
    return (
      <Inset tone="neutral" className="text-sm text-ink/75">
        {emptyText}
      </Inset>
    );
  }

  return (
    <>
      <div className="space-y-3">
        {goals.map((g) => {
          const p = g.progress;
          const menuItems: ActionMenuItem[] = [];
          if (writable && g.canMoveBlock && blocks.length > 0) {
            menuItems.push({
              kind: "button",
              id: "move",
              label: "Move to block…",
              icon: "▤",
              onSelect: () => setMoveGoal(g),
            });
          }
          if (writable && g.canEdit) {
            if (menuItems.length > 0) menuItems.push({ kind: "divider", id: "div" });
            menuItems.push({
              kind: "button",
              id: "delete",
              label: "Delete goal",
              icon: "✕",
              danger: true,
              onSelect: () => setConfirmDelete(g),
            });
          }

          return (
            <Card key={g.id} padding="sm" className="space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={p.done ? "success" : g.late ? "danger" : "neutral"}>
                      {p.done ? "✓ Done" : g.late ? "Past due" : KIND_BADGE[g.kind]}
                    </Badge>
                    {g.source === "self" && <Badge tone="info">Self</Badge>}
                    {g.source === "team" && <Badge tone="info">Team</Badge>}
                    {g.dueLabel && (
                      <span className="font-mono text-[11px] text-ink/65">Due {g.dueLabel}</span>
                    )}
                  </div>
                  <p className={`text-sm font-semibold ${p.done ? "text-ink/70 line-through" : "text-title"}`}>
                    {g.title}
                  </p>
                  {p.detail && <p className="text-xs text-ink/65">{p.detail}</p>}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {p.actionHref && p.actionLabel && !p.done && (
                    <ButtonLink href={p.actionHref} variant="secondary" size="sm">
                      {p.actionLabel}
                    </ButtonLink>
                  )}

                  {writable && g.canEdit && g.kind === "custom" && (
                    <form action={scope === "team" ? toggleTeamGoalAction : tickGoalAction}>
                      {scope === "team" && teamId ? (
                        <>
                          <input type="hidden" name="teamId" value={teamId} />
                          <input type="hidden" name="goalId" value={g.id} />
                          <input type="hidden" name="done" value={g.doneAt ? "false" : "true"} />
                        </>
                      ) : (
                        <>
                          <input type="hidden" name="goal" value={g.id} />
                          <input type="hidden" name="done" value={g.doneAt ? "0" : "1"} />
                        </>
                      )}
                      <Button type="submit" variant={g.doneAt ? "ghost" : "secondary"} size="sm">
                        {g.doneAt ? "Reopen" : "✓ Mark done"}
                      </Button>
                    </form>
                  )}

                  {menuItems.length > 0 && <ActionMenu label={`Actions for ${g.title}`} items={menuItems} />}
                </div>
              </div>

              {g.kind !== "custom" && (
                <Meter
                  label={p.label}
                  value={Math.round(p.fraction * 100)}
                  max={100}
                  color={g.late ? "bg-signal" : p.done ? "bg-phosphor" : "bg-acm"}
                >
                  {Math.round(p.fraction * 100)}%
                </Meter>
              )}

              {p.members && p.members.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {p.members.map((m) => (
                    <span
                      key={m.userId}
                      className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-0.5 font-mono text-[11px] ${
                        m.done
                          ? "border-phosphor/70 bg-phosphor/20 font-semibold text-title"
                          : "border-line-soft bg-panel text-ink/80"
                      }`}
                    >
                      <span>{m.done ? "✓" : "·"}</span>
                      <span>{m.handle ?? m.name}</span>
                      <span className="text-ink/65">
                        {g.kind === "study_time"
                          ? `${formatGoalDuration(m.now)}/${formatGoalDuration(m.target)}`
                          : `${m.now}/${m.target}`}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Confirm Delete Dialog */}
      <Dialog
        open={Boolean(confirmDelete)}
        onClose={() => !mutating && setConfirmDelete(null)}
        title="Delete Goal"
        size="sm"
      >
        {confirmDelete && (
          <div className="space-y-4">
            <p className="text-sm text-ink/85">
              Delete goal <strong>{confirmDelete.title}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={mutating} onClick={() => setConfirmDelete(null)}>
                Cancel
              </Button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  startMutating(async () => {
                    if (scope === "team") {
                      await deleteTeamGoalAction(fd);
                    } else {
                      await deleteGoalAction(fd);
                    }
                    setConfirmDelete(null);
                  });
                }}
              >
                {scope === "team" && teamId ? (
                  <>
                    <input type="hidden" name="teamId" value={teamId} />
                    <input type="hidden" name="goalId" value={confirmDelete.id} />
                  </>
                ) : (
                  <input type="hidden" name="goal" value={confirmDelete.id} />
                )}
                <Button type="submit" variant="danger" size="sm" disabled={mutating}>
                  {mutating ? "Deleting…" : "Delete"}
                </Button>
              </form>
            </div>
          </div>
        )}
      </Dialog>

      {/* Move to Block Dialog (solo/self only) */}
      <Dialog
        open={Boolean(moveGoal)}
        onClose={() => !mutating && setMoveGoal(null)}
        title="Move Goal to Block"
        size="sm"
      >
        {moveGoal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              startMutating(async () => {
                await moveToBlockAction(fd);
                setMoveGoal(null);
              });
            }}
            className="space-y-4"
          >
            <input type="hidden" name="what" value="goal" />
            <input type="hidden" name="id" value={moveGoal.id} />
            <label className="block">
              <span className="label block">Training block</span>
              <select name="block" defaultValue={moveGoal.blockId ?? ""} className="field mt-1 text-sm">
                <option value="">No block</option>
                {blocks.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={mutating} onClick={() => setMoveGoal(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={mutating}>
                {mutating ? "Moving…" : "Move"}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
