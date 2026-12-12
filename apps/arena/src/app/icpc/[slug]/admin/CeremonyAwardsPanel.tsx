"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { updateIcpcCeremonyConfigAction } from "@/app/icpc/actions";
import type {
  CeremonySpecialPrize,
  IcpcCeremonyConfig,
  SpecialPrizeAccent,
  SpecialPrizeKind,
} from "@/lib/icpc-ceremony";

type ProblemOption = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
};

type TeamOption = {
  id: string;
  name: string;
  affiliation: string | null;
};

const ACCENT_OPTIONS: Array<{ value: SpecialPrizeAccent; label: string }> = [
  { value: "amber", label: "Gold" },
  { value: "rose", label: "Crimson" },
  { value: "sky", label: "Sky" },
  { value: "emerald", label: "Emerald" },
  { value: "fuchsia", label: "Violet" },
];

export function CeremonyAwardsPanel({
  slug,
  initialConfig,
  problems,
  teams,
  onNotify,
}: {
  slug: string;
  initialConfig: IcpcCeremonyConfig;
  problems: ProblemOption[];
  teams: TeamOption[];
  onNotify: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const [config, setConfig] = useState<IcpcCeremonyConfig>(initialConfig);
  const [pending, start] = useTransition();

  const hasFirstBlood = config.specialPrizes.some((p) => p.kind === "first_blood");
  const atPrizeLimit = config.specialPrizes.length >= 30;
  const clampMedal = (raw: string) => Math.min(50, Math.max(0, Math.floor(Number(raw) || 0)));

  function updatePrize(id: string, patch: Partial<CeremonySpecialPrize>) {
    setConfig((prev) => ({
      ...prev,
      specialPrizes: prev.specialPrizes.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }

  function removePrize(id: string) {
    setConfig((prev) => ({
      ...prev,
      specialPrizes: prev.specialPrizes.filter((p) => p.id !== id),
    }));
  }

  function addPrize(kind: SpecialPrizeKind) {
    if (config.specialPrizes.length >= 30) return;
    const rand = new Uint32Array(1);
    crypto.getRandomValues(rand);
    const uid = `${kind}-${Date.now().toString(36)}-${rand[0].toString(36).slice(0, 6)}`;
    if (kind === "first_blood") {
      setConfig((prev) => ({
        ...prev,
        specialPrizes: [
          ...prev.specialPrizes,
          {
            id: uid,
            title: "First Blood",
            subtitle: "First accepted submission of the contest",
            kind: "first_blood",
            problemLetter: null,
            teamId: null,
            winnerName: null,
            accent: "rose",
          },
        ],
      }));
      return;
    }
    if (kind === "first_to_solve") {
      const usedLetters = new Set(
        config.specialPrizes
          .filter((p) => p.kind === "first_to_solve" && p.problemLetter)
          .map((p) => p.problemLetter!.toUpperCase()),
      );
      const nextProb = problems.find((p) => !usedLetters.has(p.letter.toUpperCase())) ?? problems[0];
      const letter = nextProb?.letter ?? "A";
      setConfig((prev) => ({
        ...prev,
        specialPrizes: [
          ...prev.specialPrizes,
          {
            id: uid,
            title: `First to Solve ${letter}`,
            subtitle: nextProb?.title ?? null,
            kind: "first_to_solve",
            problemLetter: letter,
            teamId: null,
            winnerName: null,
            accent: "sky",
          },
        ],
      }));
      return;
    }
    setConfig((prev) => ({
      ...prev,
      specialPrizes: [
        ...prev.specialPrizes,
        {
          id: uid,
          title: "Special Award",
          subtitle: null,
          kind: "custom",
          problemLetter: null,
          teamId: null,
          winnerName: null,
          accent: "emerald",
        },
      ],
    }));
  }

  function addAllFirstToSolve() {
    const existing = new Set(
      config.specialPrizes
        .filter((p) => p.kind === "first_to_solve" && p.problemLetter)
        .map((p) => p.problemLetter!.toUpperCase()),
    );
    const additions: CeremonySpecialPrize[] = [];
    for (const prob of problems) {
      if (existing.has(prob.letter.toUpperCase())) continue;
      additions.push({
        id: `fts-${prob.letter.toLowerCase()}-${Date.now().toString(36)}`,
        title: `First to Solve ${prob.letter}`,
        subtitle: prob.title || null,
        kind: "first_to_solve",
        problemLetter: prob.letter,
        teamId: null,
        winnerName: null,
        accent: "sky",
      });
    }
    if (additions.length === 0) return;
    setConfig((prev) => ({
      ...prev,
      specialPrizes: [...prev.specialPrizes, ...additions].slice(0, 30),
    }));
  }

  function handleSave() {
    start(async () => {
      const res = await updateIcpcCeremonyConfigAction(slug, config);
      if (res.ok && res.data) {
        setConfig(res.data.config);
      }
      onNotify(res);
    });
  }

  const totalMedalSlides =
    config.medals.enabled && config.showMedalSlides
      ? config.medals.gold + config.medals.silver + config.medals.bronze
      : 0;
  const totalPrizeSlides = config.showSpecialPrizeSlides ? config.specialPrizes.length : 0;

  return (
    <section
      id="studio-ceremony-awards"
      className="scroll-mt-6 border-2 border-line bg-panel p-6 space-y-6 shadow-hard"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line/25 pb-4">
        <div className="space-y-1">
          <h2 className="font-pixel text-sm text-title">MEDALS &amp; SPECIAL PRIZE SLIDES</h2>
          <p className="font-term text-base text-ink/75">
            Configure medal cutoffs and special prizes presented as individual spotlight slides
            during and at the end of the Closing-Ceremony Resolver.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/icpc/${encodeURIComponent(slug)}/resolver`}
            className="btn btn-primary text-xs"
          >
            🎬 LAUNCH RESOLVER →
          </Link>
        </div>
      </div>

      {/* Medal Counts & Slide Toggles */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-5 font-mono text-xs text-ink">
          <label className="flex cursor-pointer items-center gap-2 font-bold">
            <input
              type="checkbox"
              checked={config.medals.enabled}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  medals: { ...prev.medals, enabled: e.target.checked },
                }))
              }
              className="h-4 w-4 accent-acm"
            />
            Award Medals
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={config.showMedalSlides}
              disabled={!config.medals.enabled}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, showMedalSlides: e.target.checked }))
              }
              className="h-4 w-4 accent-acm"
            />
            Individual Medal Slides (Bronze → Silver → Gold)
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={config.showSpecialPrizeSlides}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, showSpecialPrizeSlides: e.target.checked }))
              }
              className="h-4 w-4 accent-acm"
            />
            Special Prize Slides
          </label>
        </div>

        {config.medals.enabled && (
          <div className="grid max-w-xl gap-4 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="block font-mono text-xs font-bold text-ink/80">🥇 Gold Medals</span>
              <input
                type="number"
                min={0}
                max={50}
                value={config.medals.gold}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    medals: { ...prev.medals, gold: clampMedal(e.target.value) },
                  }))
                }
                className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="block font-mono text-xs font-bold text-ink/80">🥈 Silver Medals</span>
              <input
                type="number"
                min={0}
                max={50}
                value={config.medals.silver}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    medals: { ...prev.medals, silver: clampMedal(e.target.value) },
                  }))
                }
                className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="block font-mono text-xs font-bold text-ink/80">🥉 Bronze Medals</span>
              <input
                type="number"
                min={0}
                max={50}
                value={config.medals.bronze}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    medals: { ...prev.medals, bronze: clampMedal(e.target.value) },
                  }))
                }
                className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
              />
            </label>
          </div>
        )}
      </div>

      {/* Special Prizes List */}
      <div className="space-y-3 border-t border-line/25 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-mono text-xs font-bold uppercase text-title">
              SPECIAL PRIZES ({config.specialPrizes.length}/30)
            </h3>
            <p className="font-term text-sm text-ink/70">
              Each prize gets its own full-screen slide during live resolution and in the awards
              deck. First Blood &amp; First-to-Solve auto-resolve from final standings.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {!hasFirstBlood && (
              <button
                type="button"
                disabled={atPrizeLimit}
                onClick={() => addPrize("first_blood")}
                className="btn btn-ghost text-xs disabled:opacity-40"
              >
                + FIRST BLOOD
              </button>
            )}
            <button
              type="button"
              disabled={atPrizeLimit}
              onClick={() => addPrize("first_to_solve")}
              className="btn btn-ghost text-xs disabled:opacity-40"
            >
              + FIRST TO SOLVE
            </button>
            {problems.length > 0 && (
              <button
                type="button"
                disabled={atPrizeLimit}
                onClick={addAllFirstToSolve}
                className="btn btn-ghost text-xs disabled:opacity-40"
              >
                + ALL PROBLEMS FTS
              </button>
            )}
            <button
              type="button"
              disabled={atPrizeLimit}
              onClick={() => addPrize("custom")}
              className="btn btn-ghost text-xs disabled:opacity-40"
            >
              + CUSTOM PRIZE
            </button>
          </div>
        </div>

        {config.specialPrizes.length === 0 ? (
          <p className="border border-dashed border-line/40 bg-surface px-4 py-3 font-term text-sm text-ink/65">
            No special prize slides configured. Use the buttons above to add First Blood,
            First-to-Solve, or custom awards.
          </p>
        ) : (
          <div className="space-y-2.5">
            {config.specialPrizes.map((prize) => {
              const missingProblem =
                prize.kind === "first_to_solve" &&
                Boolean(prize.problemLetter) &&
                !problems.some((p) => p.letter.toUpperCase() === prize.problemLetter!.toUpperCase());
              const missingTeam =
                prize.kind === "custom" &&
                Boolean(prize.teamId) &&
                !teams.some((t) => t.id === prize.teamId);

              return (
              <div
                key={prize.id}
                className="grid gap-2.5 border border-line/40 bg-surface p-3 sm:grid-cols-12 sm:items-end"
              >
                <label className="block space-y-1 sm:col-span-2">
                  <span className="block font-mono text-[10px] uppercase text-ink/65">Type</span>
                  <select
                    value={prize.kind}
                    onChange={(e) => {
                      const nextKind = e.target.value as SpecialPrizeKind;
                      updatePrize(prize.id, {
                        kind: nextKind,
                        problemLetter:
                          nextKind === "first_to_solve"
                            ? prize.problemLetter ?? problems[0]?.letter ?? "A"
                            : null,
                        teamId: nextKind === "custom" ? prize.teamId : null,
                        winnerName: nextKind === "custom" ? prize.winnerName : null,
                      });
                    }}
                    className="w-full border border-line/60 bg-panel px-2 py-1.5 font-mono text-xs"
                  >
                    <option value="first_blood">First Blood</option>
                    <option value="first_to_solve">First to Solve</option>
                    <option value="custom">Custom Award</option>
                  </select>
                </label>

                <label className="block space-y-1 sm:col-span-3">
                  <span className="block font-mono text-[10px] uppercase text-ink/65">
                    Slide Title
                  </span>
                  <input
                    value={prize.title}
                    onChange={(e) => updatePrize(prize.id, { title: e.target.value })}
                    placeholder="e.g. Best Freshman Team"
                    maxLength={100}
                    className="w-full border border-line/60 bg-panel px-2.5 py-1.5 font-term text-sm"
                  />
                </label>

                <label className="block space-y-1 sm:col-span-3">
                  <span className="block font-mono text-[10px] uppercase text-ink/65">
                    Subtitle (optional)
                  </span>
                  <input
                    value={prize.subtitle ?? ""}
                    onChange={(e) => updatePrize(prize.id, { subtitle: e.target.value || null })}
                    placeholder="Short description on slide"
                    maxLength={200}
                    className="w-full border border-line/60 bg-panel px-2.5 py-1.5 font-term text-sm"
                  />
                </label>

                <div className="space-y-1 sm:col-span-2">
                  {prize.kind === "first_blood" ? (
                    <>
                      <span className="block font-mono text-[10px] uppercase text-ink/65">
                        Winner
                      </span>
                      <p className="border border-line/30 bg-panel/60 px-2 py-1.5 font-mono text-[11px] text-ink/70">
                        Auto (earliest AC)
                      </p>
                    </>
                  ) : prize.kind === "first_to_solve" ? (
                    <label className="block space-y-1">
                      <span className="block font-mono text-[10px] uppercase text-ink/65">
                        Problem
                      </span>
                      {problems.length > 0 ? (
                        <select
                          value={prize.problemLetter ?? ""}
                          onChange={(e) =>
                            updatePrize(prize.id, { problemLetter: e.target.value || null })
                          }
                          className="w-full border border-line/60 bg-panel px-2 py-1.5 font-mono text-xs"
                        >
                          {missingProblem && (
                            <option value={prize.problemLetter!}>
                              {prize.problemLetter} (missing)
                            </option>
                          )}
                          {problems.map((p) => (
                            <option key={p.id} value={p.letter}>
                              {p.letter} · {p.title}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={prize.problemLetter ?? ""}
                          onChange={(e) =>
                            updatePrize(prize.id, {
                              problemLetter: e.target.value.toUpperCase().slice(0, 4) || null,
                            })
                          }
                          placeholder="A"
                          className="w-full border border-line/60 bg-panel px-2 py-1.5 font-mono text-xs uppercase"
                        />
                      )}
                    </label>
                  ) : (
                    <label className="block space-y-1">
                      <span className="block font-mono text-[10px] uppercase text-ink/65">
                        Winner Team / Name
                      </span>
                      {teams.length > 0 ? (
                        <select
                          value={prize.teamId ?? ""}
                          onChange={(e) =>
                            updatePrize(prize.id, {
                              teamId: e.target.value || null,
                              winnerName: e.target.value ? null : prize.winnerName,
                            })
                          }
                          className="w-full border border-line/60 bg-panel px-2 py-1.5 font-mono text-xs"
                        >
                          <option value="">— Custom text —</option>
                          {missingTeam && (
                            <option value={prize.teamId!}>Archived/removed team</option>
                          )}
                          {teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {!prize.teamId && (
                        <input
                          value={prize.winnerName ?? ""}
                          onChange={(e) =>
                            updatePrize(prize.id, { winnerName: e.target.value || null })
                          }
                          placeholder="Winner name"
                          maxLength={120}
                          className="w-full border border-line/60 bg-panel px-2.5 py-1.5 font-term text-sm"
                        />
                      )}
                    </label>
                  )}
                </div>

                <div className="flex items-end gap-1.5 sm:col-span-2">
                  <label className="flex-1 space-y-1">
                    <span className="block font-mono text-[10px] uppercase text-ink/65">Color</span>
                    <select
                      value={prize.accent}
                      onChange={(e) =>
                        updatePrize(prize.id, { accent: e.target.value as SpecialPrizeAccent })
                      }
                      className="w-full border border-line/60 bg-panel px-2 py-1.5 font-mono text-xs"
                    >
                      {ACCENT_OPTIONS.map((a) => (
                        <option key={a.value} value={a.value}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => removePrize(prize.id)}
                    aria-label={`Remove ${prize.title}`}
                    className="border border-signal/50 bg-signal/10 px-2.5 py-1.5 font-mono text-xs font-bold text-signal hover:bg-signal hover:text-white"
                  >
                    ✕
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/25 pt-4">
        <p className="font-mono text-xs text-ink/70">
          Deck preview: <strong>{totalPrizeSlides}</strong> special prize slide
          {totalPrizeSlides === 1 ? "" : "s"} + up to <strong>{totalMedalSlides}</strong> medal
          slide{totalMedalSlides === 1 ? "" : "s"}.
        </p>
        <button
          type="button"
          disabled={pending}
          onClick={handleSave}
          className="btn btn-primary text-xs"
        >
          {pending ? "SAVING…" : "SAVE CEREMONY AWARDS"}
        </button>
      </div>
    </section>
  );
}
