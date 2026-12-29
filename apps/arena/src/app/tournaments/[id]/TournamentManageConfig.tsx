"use client";

import { useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, Button } from "@/components/ui";
import { Window } from "@/components/Window";
import {
  TIER_LABEL_PRESETS,
  tierLabelFor,
  type TournamentDifficulty,
} from "@/lib/tournament-engine";
import type { TournamentView } from "@/lib/tournaments";
import {
  randomizeSeatsAction,
  setPlayerTierOverrideAction,
  updateTournamentSettingsAction,
} from "../actions";

const fieldCls =
  "min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-2.5 py-1.5 text-xs text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11";

function tierTone(tier: TournamentDifficulty): "success" | "warning" | "danger" {
  if (tier === "easy") return "success";
  if (tier === "hard") return "danger";
  return "warning";
}

export function TournamentManageConfig({ view }: { view: TournamentView }) {
  const t = view.tournament;
  const cfg = t.tierConfig;
  const isLocked = t.status !== "registration" && t.status !== "draft";

  const [easyLabel, setEasyLabel] = useState(cfg.easyLabel);
  const [mediumLabel, setMediumLabel] = useState(cfg.mediumLabel);
  const [hardLabel, setHardLabel] = useState(cfg.hardLabel);

  const seatedCount = view.players.filter((p) => Boolean(p.seatLabel)).length;
  const seedBy = t.seedBy === "arena" ? "arena" : "cf";
  const settingsKey = `${t.seedingMode}:${seedBy}:${cfg.problemRule}:${cfg.teamTierDerivation}:${cfg.publicVisible}`;

  return (
    <div className="space-y-6">
      {/* Configurable Tiers, Matching Rules & Draw Mode */}
      <Window title="TIERS_&_DRAW.CFG">
        <form key={settingsKey} action={updateTournamentSettingsAction} className="space-y-4">
          <input type="hidden" name="tournamentId" value={t.id} />
          {isLocked && <input type="hidden" name="seedingMode" value={t.seedingMode} />}
          {isLocked && <input type="hidden" name="seedBy" value={seedBy} />}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-pixel text-[9px] text-title">TIER NAMES (PRESETS OR CUSTOM)</span>
              <div className="flex flex-wrap gap-1.5">
                {TIER_LABEL_PRESETS.map((preset) => {
                  const isActive =
                    easyLabel.trim().toLowerCase() === preset.easyLabel.toLowerCase() &&
                    mediumLabel.trim().toLowerCase() === preset.mediumLabel.toLowerCase() &&
                    hardLabel.trim().toLowerCase() === preset.hardLabel.toLowerCase();
                  return (
                    <Button
                      key={preset.id}
                      type="button"
                      variant={isActive ? "secondary" : "ghost"}
                      size="sm"
                      aria-pressed={isActive}
                      onClick={() => {
                        setEasyLabel(preset.easyLabel);
                        setMediumLabel(preset.mediumLabel);
                        setHardLabel(preset.hardLabel);
                      }}
                    >
                      {preset.name}
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1 text-xs font-medium text-ink/85">
                <span>🟢 Easy tier label</span>
                <input
                  name="easyLabel"
                  value={easyLabel}
                  onChange={(e) => setEasyLabel(e.target.value)}
                  maxLength={24}
                  required
                  className={fieldCls}
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-ink/85">
                <span>🟡 Medium tier label</span>
                <input
                  name="mediumLabel"
                  value={mediumLabel}
                  onChange={(e) => setMediumLabel(e.target.value)}
                  maxLength={24}
                  required
                  className={fieldCls}
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-ink/85">
                <span>🔴 Hard tier label</span>
                <input
                  name="hardLabel"
                  value={hardLabel}
                  onChange={(e) => setHardLabel(e.target.value)}
                  maxLength={24}
                  required
                  className={fieldCls}
                />
              </label>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium text-ink/85">
              <span>Bracket draw mode</span>
              <select
                name="seedingMode"
                defaultValue={t.seedingMode}
                disabled={isLocked}
                className={`${fieldCls} disabled:cursor-not-allowed disabled:opacity-60`}
              >
                <option value="seeded">Seeded (by rating)</option>
                <option value="random">Pure Random</option>
                <option value="pot_balanced">Pot-Balanced Random (by tier)</option>
              </select>
              {isLocked && (
                <span className="block text-[11px] font-normal text-ink/65">
                  Locked once the bracket starts.
                </span>
              )}
            </label>

            <label className="block space-y-1 text-xs font-medium text-ink/85">
              <span>Rating source (seeding &amp; tiers)</span>
              <select
                name="seedBy"
                defaultValue={seedBy}
                disabled={isLocked}
                className={`${fieldCls} disabled:cursor-not-allowed disabled:opacity-60`}
              >
                <option value="cf">Codeforces Rating</option>
                <option value="arena">PXL Arena Rating (CF fallback)</option>
              </select>
              {isLocked && (
                <span className="block text-[11px] font-normal text-ink/65">
                  Locked once the bracket starts.
                </span>
              )}
            </label>

            <label className="block space-y-1 text-xs font-medium text-ink/85">
              <span>Match problem difficulty rule</span>
              <select name="problemRule" defaultValue={cfg.problemRule} className={fieldCls}>
                <option value="tier_matrix">Tier Matrix (by player/team tiers)</option>
                <option value="round_escalating">Round Escalating (R1 Easy → Final Hard)</option>
              </select>
            </label>

            {t.participantMode === "team" && (
              <label className="block space-y-1 text-xs font-medium text-ink/85">
                <span>Team tier derivation</span>
                <select name="teamTierDerivation" defaultValue={cfg.teamTierDerivation} className={fieldCls}>
                  <option value="max">Strongest member (Max)</option>
                  <option value="avg">Roster average (Avg)</option>
                </select>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
            <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-xs text-ink/85 pointer-coarse:min-h-11">
              <input
                type="checkbox"
                name="publicVisible"
                defaultChecked={cfg.publicVisible}
                className="h-4 w-4 accent-acm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              />
              <span>Show tier badges publicly (uncheck for organizer-only hidden matchmaking)</span>
            </label>
            <SubmitButton pendingText="SAVING…">Save Tier &amp; Draw Settings</SubmitButton>
          </div>
        </form>
      </Window>

      {/* Per-Event Participant Tier Overrides */}
      <Window title={`PARTICIPANT_TIERS (${view.players.length})`}>
        {view.players.length === 0 ? (
          <p className="text-xs text-ink/70">
            No {t.participantMode === "team" ? "teams" : "players"} registered yet. Once participants join, you can override any tier here.
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-ink/70">
              Resolution order: <strong>Event Override</strong> → <strong>Club Skill Tag</strong> → <strong>Rating Cutoffs</strong>.
              {!cfg.publicVisible && " (Currently hidden from students.)"}
            </p>
            <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
              {view.players.map((p) => (
                <li key={p.userId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {p.seed != null && <span className="font-mono text-ink/60">#{p.seed}</span>}
                      <span className="font-semibold text-title">{p.handle}</span>
                      {p.tier && (
                        <Badge tone={tierTone(p.tier)}>
                          {tierLabelFor(p.tier, cfg)}
                        </Badge>
                      )}
                      {p.tierSource && (
                        <span className="font-mono text-[10px] text-ink/60">
                          via {p.tierSource === "override" ? "override" : p.tierSource === "club_tag" ? "club tag" : "rating"}
                        </span>
                      )}
                      {p.seatLabel && <Badge tone="neutral">🪑 {p.seatLabel}</Badge>}
                    </div>
                    {p.team && p.team.members.length > 0 && (
                      <div className="text-[11px] text-ink/65">
                        Roster: {p.team.members.map((m) => m.handle).join(", ")}
                      </div>
                    )}
                  </div>

                  <form
                    key={`${p.userId}:${p.tierOverride ?? "auto"}`}
                    action={setPlayerTierOverrideAction}
                    className="flex items-center gap-1.5"
                  >
                    <input type="hidden" name="tournamentId" value={t.id} />
                    <input type="hidden" name="entryUserId" value={p.userId} />
                    <select
                      name="tierOverride"
                      defaultValue={p.tierOverride ?? ""}
                      aria-label={`Tier override for ${p.handle}`}
                      className="min-h-8 rounded-[2px] border-2 border-control bg-subtle px-2 py-1 text-xs text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                    >
                      <option value="">Auto</option>
                      <option value="easy">{cfg.easyLabel}</option>
                      <option value="medium">{cfg.mediumLabel}</option>
                      <option value="hard">{cfg.hardLabel}</option>
                    </select>
                    <SubmitButton pendingText="…" className="chip">
                      SET
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Window>

      {/* Onsite Seat Randomizer (only for Onsite / Hybrid tournaments) */}
      {t.deliveryMode !== "online" && (
        <Window title="ONSITE_SEAT_RANDOMIZER">
          <form action={randomizeSeatsAction} className="space-y-3">
            <input type="hidden" name="tournamentId" value={t.id} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/75">
              <span>
                Randomly assigns lab PCs so opponents in the same match sit in opposite halves of the room, and places the Final on Stage PCs when provided.
              </span>
              {seatedCount > 0 && (
                <Badge tone="success">
                  {seatedCount}/{view.players.length} seated
                </Badge>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs font-medium text-ink/85">
                <span>Lab seats (range or comma-separated)</span>
                <input
                  name="seatSpec"
                  defaultValue="Lab A-01..24"
                  placeholder="Lab A-01..24 or Lab 201-01..16"
                  className={fieldCls}
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-ink/85">
                <span>Optional Stage PCs for Final round</span>
                <input
                  name="stageSpec"
                  placeholder="Stage-1, Stage-2"
                  className={fieldCls}
                />
              </label>
            </div>
            <div className="flex items-center justify-between gap-2">
              {view.players.length === 0 ? (
                <span className="text-xs text-ink/65">Wait for participants to register before assigning seats.</span>
              ) : (
                <span />
              )}
              {seatedCount > 0 ? (
                <ConfirmButton
                  title="RE-RANDOMIZE ONSITE SEATS"
                  message={`Overwrite the ${seatedCount} already-assigned onsite seat(s) with a fresh random draw?`}
                  confirmLabel="RE-RANDOMIZE SEATS"
                  danger={false}
                  className="btn text-xs"
                >
                  🎲 Re-Randomize Onsite Seats
                </ConfirmButton>
              ) : view.players.length === 0 ? (
                <button
                  type="button"
                  disabled
                  className="btn text-xs opacity-50 cursor-not-allowed"
                >
                  🎲 Randomize Onsite Seats
                </button>
              ) : (
                <SubmitButton pendingText="ASSIGNING…">
                  🎲 Randomize Onsite Seats
                </SubmitButton>
              )}
            </div>
          </form>
        </Window>
      )}
    </div>
  );
}
