"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import {
  CONTEST_CLASSES,
  CONTEST_CLASS_ORDER,
  getRankTiers,
  normalizeRatingConfig,
  simulateSampleContest,
  TUNING_PRESETS,
  type ArenaRatingConfig,
  type ContestClassId,
  type RankLadderPresetId,
} from "@pxl/rating";
import { ArenaDeltaText, ArenaTierBadge, MascotClassIcon } from "@/components/ArenaRatingUi";
import { fullDateFmt } from "@/components/format";
import { Badge, Button, Card, Field, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { Window } from "@/components/Window";
import {
  previewGlobalRecomputeAction,
  recomputeAllRatingsAction,
  saveArenaRatingConfigAction,
} from "../rating-actions";

const CONTROL_FOCUS_CLS =
  "focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11";

export type LedgerRow = {
  id: string;
  sourceType: "icpc" | "tournament" | "minidiv";
  title: string;
  contestClass: ContestClassId | null;
  weight: number;
  occurredAt: string;
  status: "finalized" | "voided";
  ratedCount: number;
  semesterName: string;
  href: string;
};

type RecomputeShift = {
  userId: string;
  handle: string | null;
  name: string;
  oldRating: number;
  newRating: number;
  delta: number;
};

export function ArenaRatingsClient({
  initialConfig,
  ledger,
}: {
  initialConfig: ArenaRatingConfig;
  ledger: LedgerRow[];
}) {
  const [config, setConfig] = useState<ArenaRatingConfig>(initialConfig);
  const [savedConfig, setSavedConfig] = useState<ArenaRatingConfig>(() => normalizeRatingConfig(initialConfig));
  const [draftNums, setDraftNums] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const [pendingAction, setPendingAction] = useState<"save" | "preview-recompute" | "recompute" | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [recomputeDialog, setRecomputeDialog] = useState<{ eventCount: number; topShifts: RecomputeShift[] } | null>(null);

  const normalized = useMemo(() => normalizeRatingConfig(config), [config]);
  const isDirty = useMemo(
    () => JSON.stringify(normalized) !== JSON.stringify(savedConfig),
    [normalized, savedConfig],
  );
  const simRows = useMemo(() => simulateSampleContest(normalized), [normalized]);
  const tiers = useMemo(() => getRankTiers(normalized.rankLadder), [normalized.rankLadder]);
  const isBusy = pending || pendingAction !== null;

  const applyPreset = (id: keyof typeof TUNING_PRESETS) => {
    setFlash(null);
    setDraftNums({});
    setConfig((prev) => ({
      ...TUNING_PRESETS[id].config,
      rankLadder: prev.rankLadder,
    }));
  };

  const numValue = (fieldKey: string, current: number) =>
    Object.prototype.hasOwnProperty.call(draftNums, fieldKey) ? draftNums[fieldKey] : String(current);

  const clearDraft = (fieldKey: string) => {
    setDraftNums((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, fieldKey)) return prev;
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
  };

  const setNum = (
    key: keyof Pick<ArenaRatingConfig, "initialMean" | "initialSigma" | "beta" | "drift" | "sigmaFloor" | "rampFactor" | "provisionalCount">,
    val: string,
  ) => {
    setDraftNums((prev) => ({ ...prev, [key]: val }));
    const trimmed = val.trim();
    if (trimmed === "") return;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return;
    setConfig((prev) => ({ ...prev, preset: "custom", [key]: n }));
  };

  const setWeight = (key: keyof ArenaRatingConfig["weights"], val: string) => {
    const fieldKey = `weights.${key}`;
    setDraftNums((prev) => ({ ...prev, [fieldKey]: val }));
    const trimmed = val.trim();
    if (trimmed === "") return;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return;
    setConfig((prev) => ({ ...prev, preset: "custom", weights: { ...prev.weights, [key]: n } }));
  };

  const setMinPlayers = (key: keyof ArenaRatingConfig["minParticipants"], val: string) => {
    const fieldKey = `minParticipants.${key}`;
    setDraftNums((prev) => ({ ...prev, [fieldKey]: val }));
    const trimmed = val.trim();
    if (trimmed === "") return;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return;
    setConfig((prev) => ({ ...prev, preset: "custom", minParticipants: { ...prev.minParticipants, [key]: n } }));
  };

  const handleSave = () => {
    setFlash(null);
    setPendingAction("save");
    startTransition(async () => {
      try {
        const res = await saveArenaRatingConfigAction(normalized);
        if (!res.ok) setFlash({ kind: "err", text: res.error });
        else {
          setConfig(res.config);
          setSavedConfig(normalizeRatingConfig(res.config));
          setDraftNums({});
          setFlash({
            kind: "ok",
            text: "Saved Arena Rating settings. New events will use these values; past published events keep their snapshotted config unless you recompute history.",
          });
        }
      } catch (err) {
        setFlash({ kind: "err", text: err instanceof Error ? err.message : "Could not save Arena Rating settings." });
      } finally {
        setPendingAction(null);
      }
    });
  };

  const handleOpenRecompute = () => {
    setFlash(null);
    setPendingAction("preview-recompute");
    startTransition(async () => {
      try {
        const res = await previewGlobalRecomputeAction();
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        setRecomputeDialog({ eventCount: res.eventCount, topShifts: res.topShifts });
      } catch (err) {
        setFlash({ kind: "err", text: err instanceof Error ? err.message : "Could not preview recompute." });
      } finally {
        setPendingAction(null);
      }
    });
  };

  const handleConfirmRecompute = () => {
    setPendingAction("recompute");
    startTransition(async () => {
      try {
        const res = await recomputeAllRatingsAction();
        setRecomputeDialog(null);
        if (!res.ok) setFlash({ kind: "err", text: res.error });
        else {
          setFlash({
            kind: "ok",
            text: `Recomputed ${res.eventCount} finalized event(s) across ${res.ratedUsers} rated member(s) using the saved settings.`,
          });
        }
      } catch (err) {
        setRecomputeDialog(null);
        setFlash({ kind: "err", text: err instanceof Error ? err.message : "Recompute failed." });
      } finally {
        setPendingAction(null);
      }
    });
  };

  return (
    <div className="space-y-6">
      <Window title="ARENA RATING ENGINE & TUNING">
        <div className="space-y-5">
          {flash ? (
            <Inset tone={flash.kind === "err" ? "danger" : "success"}>
              <p className={`text-xs font-medium ${flash.kind === "err" ? "text-signal" : "text-ink"}`}>{flash.text}</p>
            </Inset>
          ) : null}

          {/* 1. One-click tuning presets */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="label text-ink/80">1. Quick Presets</p>
              <Badge tone="neutral">Active: {config.preset.replace("_", " ")}</Badge>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {(Object.entries(TUNING_PRESETS) as Array<[keyof typeof TUNING_PRESETS, (typeof TUNING_PRESETS)["small_club"]]>).map(
                ([id, preset]) => {
                  const active = config.preset === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyPreset(id)}
                      className={`cursor-pointer rounded-[2px] border-2 p-3 text-left transition-colors ${CONTROL_FOCUS_CLS} ${
                        active
                          ? "border-acm bg-acm/10"
                          : "border-line-soft bg-surface hover:border-control hover:bg-beige/30"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-ink">{preset.label}</span>
                        {active ? <Badge tone="info">SELECTED</Badge> : null}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-ink/70">{preset.summary}</p>
                    </button>
                  );
                },
              )}
            </div>
          </div>

          {/* 2. Rank Ladder Switcher */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="label text-ink/80">2. Player Rank Ladder</p>
                <p className="text-xs text-ink/70">
                  Choose the tier names and colors shown on the Arena Rating leaderboard and member profiles.
                </p>
              </div>
              <div
                className="inline-flex flex-wrap rounded-[2px] border-2 border-control bg-surface p-0.5"
                role="group"
                aria-label="Player rank ladder"
              >
                {(
                  [
                    { id: "pxl" as RankLadderPresetId, label: "PXL Bit → Peta (Default)" },
                    { id: "cf" as RankLadderPresetId, label: "Codeforces Names" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={config.rankLadder === opt.id}
                    onClick={() => setConfig((prev) => ({ ...prev, rankLadder: opt.id }))}
                    className={`cursor-pointer rounded-[1px] px-3 py-1 font-mono text-xs font-semibold transition-colors ${CONTROL_FOCUS_CLS} ${
                      config.rankLadder === opt.id ? "bg-acm text-white" : "text-ink/75 hover:bg-beige/40"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {tiers.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1 text-xs">
                  <ArenaTierBadge rating={t.minRating} rankLadder={normalized.rankLadder} />
                  <span className="font-mono text-[11px] text-ink/55">{t.minRating}+</span>
                </span>
              ))}
            </div>
          </Card>

          {/* 3. Plain-English Tuning Knobs */}
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="space-y-3">
              <p className="label text-ink/80">3. Calibration &amp; Spread (Elo-MMR)</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Starting Skill"
                  htmlFor="ar-initial-mean"
                  hint="Hidden baseline before a member's 1st event (default 1500)."
                >
                  <input
                    id="ar-initial-mean"
                    type="number"
                    min={800}
                    max={2200}
                    step={50}
                    value={numValue("initialMean", config.initialMean)}
                    onChange={(e) => setNum("initialMean", e.target.value)}
                    onBlur={() => clearDraft("initialMean")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Newcomer Speed"
                  htmlFor="ar-initial-sigma"
                  hint="Higher = newcomers calibrate faster over their first 3–4 rounds (120–500)."
                >
                  <input
                    id="ar-initial-sigma"
                    type="number"
                    min={120}
                    max={500}
                    step={10}
                    value={numValue("initialSigma", config.initialSigma)}
                    onChange={(e) => setNum("initialSigma", e.target.value)}
                    onBlur={() => clearDraft("initialSigma")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Upset Dampening"
                  htmlFor="ar-beta"
                  hint="Higher = treats single-round upsets more gently (80–500, default 200)."
                >
                  <input
                    id="ar-beta"
                    type="number"
                    min={80}
                    max={500}
                    step={10}
                    value={numValue("beta", config.beta)}
                    onChange={(e) => setNum("beta", e.target.value)}
                    onBlur={() => clearDraft("beta")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Between-Event Drift"
                  htmlFor="ar-drift"
                  hint="Loosens old ratings slightly each round so improving players aren't stuck (0–150)."
                >
                  <input
                    id="ar-drift"
                    type="number"
                    min={0}
                    max={150}
                    step={5}
                    value={numValue("drift", config.drift)}
                    onChange={(e) => setNum("drift", e.target.value)}
                    onBlur={() => clearDraft("drift")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Provisional Ramp Strength"
                  htmlFor="ar-ramp"
                  hint="Holds brand-new players slightly conservative until calibrated (0–2.5, default 1.25)."
                >
                  <input
                    id="ar-ramp"
                    type="number"
                    min={0}
                    max={2.5}
                    step={0.05}
                    value={numValue("rampFactor", config.rampFactor)}
                    onChange={(e) => setNum("rampFactor", e.target.value)}
                    onBlur={() => clearDraft("rampFactor")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Provisional Events"
                  htmlFor="ar-prov-count"
                  hint="Show PROVISIONAL badge until a member completes this many rated events (1–10)."
                >
                  <input
                    id="ar-prov-count"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={numValue("provisionalCount", config.provisionalCount)}
                    onChange={(e) => setNum("provisionalCount", e.target.value)}
                    onBlur={() => clearDraft("provisionalCount")}
                    className="field font-mono text-sm"
                  />
                </Field>
              </div>
            </Card>

            <Card className="space-y-3">
              <p className="label text-ink/80">4. Event Weights &amp; Minimum Turnout</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Solo ICPC Weight"
                  htmlFor="ar-w-icpc"
                  hint="Impact of one full Solo ICPC round (default 1.0)."
                >
                  <input
                    id="ar-w-icpc"
                    type="number"
                    min={0.2}
                    max={2.0}
                    step={0.05}
                    value={numValue("weights.icpcSolo", config.weights.icpcSolo)}
                    onChange={(e) => setWeight("icpcSolo", e.target.value)}
                    onBlur={() => clearDraft("weights.icpcSolo")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Tournament Match Weight"
                  htmlFor="ar-w-tourn"
                  hint="Impact of each played 1v1 match inside a tournament (default 0.35)."
                >
                  <input
                    id="ar-w-tourn"
                    type="number"
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    value={numValue("weights.tournamentMatch", config.weights.tournamentMatch)}
                    onChange={(e) => setWeight("tournamentMatch", e.target.value)}
                    onBlur={() => clearDraft("weights.tournamentMatch")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Solo ICPC Recommended Min"
                  htmlFor="ar-min-icpc"
                  hint="Warn below this many active submitters (hard floor is always 4)."
                >
                  <input
                    id="ar-min-icpc"
                    type="number"
                    min={4}
                    max={100}
                    step={1}
                    value={numValue("minParticipants.icpcSolo", config.minParticipants.icpcSolo)}
                    onChange={(e) => setMinPlayers("icpcSolo", e.target.value)}
                    onBlur={() => clearDraft("minParticipants.icpcSolo")}
                    className="field font-mono text-sm"
                  />
                </Field>
                <Field
                  label="Tournament Min Players"
                  htmlFor="ar-min-tourn"
                  hint="Minimum active players with played matches (hard floor 4)."
                >
                  <input
                    id="ar-min-tourn"
                    type="number"
                    min={4}
                    max={64}
                    step={1}
                    value={numValue("minParticipants.tournament", config.minParticipants.tournament)}
                    onChange={(e) => setMinPlayers("tournament", e.target.value)}
                    onBlur={() => clearDraft("minParticipants.tournament")}
                    className="field font-mono text-sm"
                  />
                </Field>
              </div>

              <div className="border-t border-line-soft pt-3">
                <p className="label mb-2 text-ink/75">Mascot Contest Classes (Solo ICPC Presets)</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {CONTEST_CLASS_ORDER.map((id) => {
                    const c = CONTEST_CLASSES[id];
                    return (
                      <div key={id} className="flex items-center gap-2 rounded-[2px] border border-line-soft bg-surface px-2.5 py-1.5">
                        <MascotClassIcon contestClass={id} size={22} />
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-ink">{c.name}</div>
                          <div className="truncate text-[11px] text-ink/65">{c.tagline}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </Card>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
            <p className="text-xs text-ink/70">
              Each published contest snapshots its config, so saving only affects <strong>future</strong> rounds unless you recompute history below.
            </p>
            <Button type="button" variant="primary" disabled={isBusy} onClick={handleSave}>
              {pendingAction === "save" ? "Saving…" : isDirty ? "Save Rating Settings" : "Settings Saved"}
            </Button>
          </div>
        </div>
      </Window>

      {/* Live 6-player Sample Contest Impact Simulator */}
      <Window title="LIVE IMPACT SIMULATOR (SAMPLE 6-PLAYER SOLO ROUND)">
        <div className="space-y-3">
          <p className="text-xs text-ink/75">
            Updates instantly as you adjust any knob above—showing how a brand-new player vs a calibrated veteran responds to the same field.
          </p>
          <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line-soft bg-beige/30 font-mono text-xs uppercase text-ink/70">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Sample Player</th>
                  <th className="px-3 py-2 text-right">Perf</th>
                  <th className="px-3 py-2 text-right">Rating</th>
                  <th className="px-3 py-2 text-right">Delta</th>
                  <th className="px-3 py-2">Resulting Tier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft/60">
                {simRows.map((row) => (
                  <tr key={row.label}>
                    <td className="px-3 py-2 font-mono text-xs font-semibold tabular-nums text-ink/70">{row.rank}</td>
                    <td className="px-3 py-2">
                      <span className="font-medium text-ink">{row.label}</span>{" "}
                      <Badge tone={row.role === "newcomer" ? "info" : "neutral"}>{row.role}</Badge>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-ink/75">{row.performance}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                      <span className="text-ink/55">{row.oldRating ?? "—"}</span>
                      <span className="mx-1 text-ink/40">→</span>
                      <span className="font-semibold text-ink">{row.newRating}</span>
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      <ArenaDeltaText delta={row.delta} oldRating={row.oldRating} />
                    </td>
                    <td className="px-3 py-2">
                      <ArenaTierBadge rating={row.newRating} rankLadder={normalized.rankLadder} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Window>

      {/* Published Events Ledger + Global Recompute */}
      <Window title={`PUBLISHED RATING LEDGER (${ledger.length})`}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink/75">
              Append-only audit trail of published &amp; voided Arena-rated events. Recomputing replays every finalized event deterministically from scratch.
              {isDirty ? " Save your settings above before recomputing history." : ""}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isBusy || ledger.length === 0 || isDirty}
              onClick={handleOpenRecompute}
            >
              {pendingAction === "preview-recompute" ? "Checking…" : "Recompute All History…"}
            </Button>
          </div>

          {ledger.length === 0 ? (
            <Inset>
              <p className="text-sm text-ink/70">
                No rated Solo ICPC contests or Tournaments published yet. Create one with <strong>Arena Rated</strong> enabled, finish it, and publish from its page.
              </p>
            </Inset>
          ) : (
            <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line-soft bg-beige/30 font-mono text-xs uppercase text-ink/70">
                    <th className="px-3 py-2">Event</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Semester</th>
                    <th className="px-3 py-2 text-right">Rated</th>
                    <th className="px-3 py-2 text-right">Weight</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft/60">
                  {ledger.map((ev) => (
                    <tr key={ev.id} className="hover:bg-beige/20">
                      <td className="px-3 py-2">
                        <Link href={ev.href} className="font-medium text-ink hover:underline">
                          {ev.title}
                        </Link>
                        <div className="font-mono text-[11px] text-ink/55">{fullDateFmt.format(new Date(ev.occurredAt))}</div>
                      </td>
                      <td className="px-3 py-2">
                        {ev.contestClass ? (
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                            <MascotClassIcon contestClass={ev.contestClass} size={16} />
                            {CONTEST_CLASSES[ev.contestClass].name}
                          </span>
                        ) : (
                          <Badge tone="neutral">{ev.sourceType}</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-ink/75">{ev.semesterName}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{ev.ratedCount}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-ink/70">{ev.weight}</td>
                      <td className="px-3 py-2">
                        <Badge tone={ev.status === "finalized" ? "success" : "warning"}>{ev.status.toUpperCase()}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Window>

      {/* Confirmation dialog for Recompute All History */}
      <Dialog
        open={recomputeDialog !== null}
        onClose={() => {
          if (!isBusy) setRecomputeDialog(null);
        }}
        title="RECOMPUTE ALL ARENA RATINGS?"
        size="lg"
      >
        {recomputeDialog ? (
          <div className="space-y-4">
            <p className="text-sm text-ink/80">
              This will replay all <strong>{recomputeDialog.eventCount}</strong> finalized event(s) using your currently saved Arena Rating settings and update both All-Time and Semester leaderboards.
            </p>
            {recomputeDialog.topShifts.length > 0 ? (
              <div className="max-h-72 overflow-y-auto rounded-[2px] border border-line-soft bg-surface">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-line-soft bg-beige/30 font-mono uppercase text-ink/70">
                      <th className="px-3 py-2">Member</th>
                      <th className="px-3 py-2 text-right">Current → New</th>
                      <th className="px-3 py-2 text-right">Shift</th>
                      <th className="px-3 py-2">New Tier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft/60">
                    {recomputeDialog.topShifts.map((s) => (
                      <tr key={s.userId}>
                        <td className="px-3 py-1.5 font-medium text-ink">
                          {s.name} {s.handle ? <span className="font-mono text-ink/55">({s.handle})</span> : null}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                          {s.oldRating} → <strong>{s.newRating}</strong>
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <ArenaDeltaText delta={s.delta} oldRating={s.oldRating} />
                        </td>
                        <td className="px-3 py-1.5">
                          <ArenaTierBadge rating={s.newRating} rankLadder={normalized.rankLadder} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Inset>
                <p className="text-xs text-ink/70">No rating shifts detected.</p>
              </Inset>
            )}
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" disabled={isBusy} onClick={() => setRecomputeDialog(null)}>
                Cancel
              </Button>
              <Button type="button" variant="primary" size="sm" disabled={isBusy} onClick={handleConfirmRecompute}>
                {pendingAction === "recompute" ? "Recomputing…" : "Confirm & Recompute All"}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
