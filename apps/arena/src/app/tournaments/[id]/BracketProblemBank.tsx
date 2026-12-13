"use client";

import { useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { parseTournamentProblemInput, type TournamentDifficulty } from "@/lib/tournament-engine";
import type { TournamentView } from "@/lib/tournaments";
import { addProblemAction, removeProblemAction } from "../actions";

const TIERS: {
  id: TournamentDifficulty;
  label: string;
  emoji: string;
  ring: string;
  headerBg: string;
  pillBg: string;
}[] = [
  {
    id: "easy",
    label: "EASY",
    emoji: "🟢",
    ring: "border-phosphor",
    headerBg: "bg-phosphor/20",
    pillBg: "bg-phosphor/30 text-ink",
  },
  {
    id: "medium",
    label: "MEDIUM",
    emoji: "🟡",
    ring: "border-amber",
    headerBg: "bg-amber/25",
    pillBg: "bg-amber/40 text-ink",
  },
  {
    id: "hard",
    label: "HARD",
    emoji: "🔴",
    ring: "border-signal",
    headerBg: "bg-signal/20",
    pillBg: "bg-signal/25 text-ink",
  },
];

export function BracketProblemBank({ view }: { view: TournamentView }) {
  const t = view.tournament;
  const [tier, setTier] = useState<TournamentDifficulty>("easy");
  const [raw, setRaw] = useState("");
  const [customName, setCustomName] = useState("");

  const lines = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedList = lines.map((l) => ({ raw: l, parsed: parseTournamentProblemInput(l) }));
  const validCount = parsedList.filter((x) => x.parsed).length;
  const invalidCount = parsedList.length - validCount;

  const tierRange = (id: TournamentDifficulty) => {
    if (id === "easy") return `avg < ${t.easyMaxRating}`;
    if (id === "medium") return `${t.easyMaxRating}–${t.mediumMaxRating - 1}`;
    return `avg ≥ ${t.mediumMaxRating}`;
  };

  return (
    <div className="space-y-6">
      <Window title={`ADD_PROBLEMS · ${t.title.toUpperCase()}`}>
        <form action={addProblemAction} className="space-y-4">
          <input type="hidden" name="tournamentId" value={t.id} />
          <input type="hidden" name="difficulty" value={tier} />

          <div className="space-y-2">
            <div className="font-pixel text-[10px] text-title">1. CHOOSE DIFFICULTY TIER FOR THIS BRACKET</div>
            <div className="grid gap-2 sm:grid-cols-3">
              {TIERS.map((item) => {
                const active = tier === item.id;
                const count = view.pool.filter((p) => p.difficulty === item.id && !p.usedInMatchId).length;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTier(item.id)}
                    className={`flex items-center justify-between border-2 px-3 py-2.5 text-left transition ${
                      active
                        ? `${item.ring} ${item.headerBg} shadow-[3px_3px_0_0_var(--color-shadow)]`
                        : "border-line/40 bg-surface hover:border-line"
                    }`}
                  >
                    <div>
                      <div className="font-pixel text-[10px]">
                        {item.emoji} {item.label}
                      </div>
                      <div className="mt-0.5 text-xs text-ink/75">Players {tierRange(item.id)}</div>
                    </div>
                    <span className="border border-line/40 bg-panel px-2 py-0.5 font-mono text-xs font-semibold">
                      {count} fresh
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="bank-input" className="font-pixel text-[10px] text-title">
                2. PASTE ONE OR MORE PROBLEM LINKS / IDS
              </label>
              <span className="text-xs text-ink/70">
                Supports Codeforces, Public Gym, or Private Group / Polygon URLs (one per line)
              </span>
            </div>
            <textarea
              id="bank-input"
              name="problem"
              rows={3}
              required
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              placeholder={"1950C\nhttps://codeforces.com/gym/104114/problem/K\nhttps://codeforces.com/group/psutACM/contest/512345/problem/A"}
              className="w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-amber"
            />

            {parsedList.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {validCount > 0 && (
                  <span className="border border-line bg-phosphor/25 px-2 py-0.5 font-semibold">
                    ✔ {validCount} ready to add as {tier.toUpperCase()}
                  </span>
                )}
                {invalidCount > 0 && (
                  <span className="border border-line bg-signal/20 px-2 py-0.5 font-semibold text-signal">
                    ✕ {invalidCount} unrecognized line{invalidCount === 1 ? "" : "s"}
                  </span>
                )}
                {parsedList.slice(0, 4).map(
                  (x, idx) =>
                    x.parsed && (
                      <span key={idx} className="border border-line/40 bg-surface px-2 py-0.5 font-mono">
                        {x.parsed.problemKey} ({x.parsed.groupCode ? "Polygon/Group" : x.parsed.isGym ? "Gym" : "CF"})
                      </span>
                    ),
                )}
              </div>
            )}
          </div>

          {lines.length <= 1 && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink/80">Optional custom title (helpful for Gym / Polygon)</span>
                <input
                  name="name"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Leave blank to auto-fill from Codeforces"
                  className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink/80">Optional estimated rating</span>
                <input
                  name="cfRating"
                  type="number"
                  step={100}
                  placeholder="e.g. 1000"
                  className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm"
                />
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-ink/70">
              Each bracket has its own isolated bank. Problems are pushed randomly by player level and never repeated within the bracket.
            </span>
            <SubmitButton pendingText="ADDING…">
              + ADD TO {tier.toUpperCase()} BANK
            </SubmitButton>
          </div>
        </form>
      </Window>

      {/* 3-Column Easy / Medium / Hard Board */}
      <div className="grid gap-4 lg:grid-cols-3">
        {TIERS.map((col) => {
          const items = view.pool.filter((p) => p.difficulty === col.id);
          const fresh = items.filter((p) => !p.usedInMatchId).length;
          return (
            <div key={col.id} className="flex flex-col border-2 border-line bg-panel shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className={`flex items-center justify-between border-b-2 border-line px-3 py-2.5 ${col.headerBg}`}>
                <div>
                  <div className="font-pixel text-xs">
                    {col.emoji} {col.label}
                  </div>
                  <div className="text-[11px] text-ink/75">{tierRange(col.id)}</div>
                </div>
                <span className="border-2 border-line bg-surface px-2 py-0.5 font-mono text-xs font-bold">
                  {fresh}/{items.length}
                </span>
              </div>

              <div className="flex-1 space-y-2 p-3">
                {items.length === 0 ? (
                  <div className="border-2 border-dashed border-line/30 p-4 text-center text-xs text-ink/60">
                    No {col.label.toLowerCase()} problems yet.
                    {t.cfFallback && (
                      <div className="mt-1 text-[11px]">(Will fall back to CF ~{col.id === "easy" ? t.easyTargetRating : col.id === "medium" ? t.mediumTargetRating : t.hardTargetRating})</div>
                    )}
                  </div>
                ) : (
                  items.map((p) => (
                    <div
                      key={p.id}
                      className={`flex items-start justify-between gap-2 border-2 border-line/70 bg-surface p-2.5 text-xs ${
                        p.usedInMatchId ? "opacity-55" : ""
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <a
                          href={p.problemUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block truncate font-semibold text-acm-dark hover:underline"
                          title={p.problemName}
                        >
                          {p.problemKey} · {p.problemName}
                        </a>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          {p.groupCode ? (
                            <span className="border border-line/50 bg-grape/20 px-1.5 py-0.5 font-semibold">POLYGON/GROUP</span>
                          ) : Number(p.problemKey.split("-")[0]) >= 100000 ? (
                            <span className="border border-line/50 bg-sky px-1.5 py-0.5 font-semibold">GYM</span>
                          ) : (
                            <span className="border border-line/40 bg-panel px-1.5 py-0.5">CF</span>
                          )}
                          {p.cfRating != null && <span className="font-mono text-ink/75">{p.cfRating}</span>}
                          {p.usedInMatchId && (
                            <span className="border border-line bg-signal/20 px-1.5 py-0.5 font-pixel text-[8px] text-signal">
                              USED
                            </span>
                          )}
                        </div>
                      </div>
                      {!p.usedInMatchId && (
                        <form action={removeProblemAction}>
                          <input type="hidden" name="tournamentId" value={t.id} />
                          <input type="hidden" name="problemId" value={p.id} />
                          <ConfirmButton
                            message={`Remove ${p.problemKey} (${p.problemName}) from this bracket's problem bank?`}
                            title="REMOVE PROBLEM"
                            confirmLabel="REMOVE"
                            buttonTitle="Remove problem"
                            className="border border-line/40 px-1.5 py-0.5 font-mono text-xs hover:bg-signal hover:text-white"
                          >
                            ×
                          </ConfirmButton>
                        </form>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
