"use client";

import { useState } from "react";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { PlayerPxl } from "@/components/PlayerPxl";
import { SubmitButton } from "@/components/SubmitButton";
import type { AudienceReach } from "@/lib/notify-rules";
import { createTournamentAction } from "./actions";

type PresetId = "open" | "div2" | "custom";

export function CreateTournamentForm({
  memberReach,
  discordInviteUrl,
}: {
  memberReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [preset, setPreset] = useState<PresetId>("open");
  const [notifyOn, setNotifyOn] = useState(true);
  const [title, setTitle] = useState("PSUT Open Bracket");
  const [description, setDescription] = useState(
    "Open to all ratings. Auto-seeded by Codeforces rating; problems scale automatically by player level.",
  );
  const [format, setFormat] = useState<"knockout" | "swiss">("knockout");
  const [maxPlayers, setMaxPlayers] = useState(16);
  const [swissRounds, setSwissRounds] = useState(4);
  const [minRating, setMinRating] = useState("");
  const [maxRating, setMaxRating] = useState("");
  const [allowUnrated, setAllowUnrated] = useState(true);
  const [matchDurationMin, setMatchDurationMin] = useState(45);
  const [easyMaxRating, setEasyMaxRating] = useState(1200);
  const [mediumMaxRating, setMediumMaxRating] = useState(1600);
  const [easyTarget, setEasyTarget] = useState(1000);
  const [mediumTarget, setMediumTarget] = useState(1400);
  const [hardTarget, setHardTarget] = useState(1800);
  const [roundIntervalMin, setRoundIntervalMin] = useState(60);

  const selectPreset = (p: PresetId) => {
    setPreset(p);
    if (p === "open") {
      setTitle("PSUT Open Bracket");
      setDescription("Open to all ratings. Auto-seeded by Codeforces rating; problems scale automatically by player level.");
      setFormat("knockout");
      setMaxPlayers(16);
      setMinRating("");
      setMaxRating("");
      setAllowUnrated(true);
      setMatchDurationMin(45);
      setEasyMaxRating(1200);
      setMediumMaxRating(1600);
      setEasyTarget(1000);
      setMediumTarget(1400);
      setHardTarget(1800);
    } else if (p === "div2") {
      setTitle("Beginners / Div 2 Bracket");
      setDescription("For freshmen & Div 2 (≤ 1200 max CF rating). Friendly 800–1100 problems in Swiss format so everyone plays every round.");
      setFormat("swiss");
      setMaxPlayers(32);
      setSwissRounds(4);
      setMinRating("");
      setMaxRating("1200");
      setAllowUnrated(true);
      setMatchDurationMin(45);
      setEasyMaxRating(950);
      setMediumMaxRating(1100);
      setEasyTarget(800);
      setMediumTarget(1000);
      setHardTarget(1100);
    } else {
      setTitle("");
      setDescription("");
    }
  };

  const pillBtn = (active: boolean) =>
    `border-2 px-3 py-2 font-pixel text-[10px] transition ${
      active
        ? "border-control bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
        : "border-line/40 bg-surface text-ink hover:border-line"
    }`;

  return (
    <form action={createTournamentAction} className="space-y-6">
      <input type="hidden" name="format" value={format} />
      <input type="hidden" name="maxPlayers" value={maxPlayers} />
      <input type="hidden" name="matchDurationMin" value={matchDurationMin} />

      {/* Step 1: Visual Preset Cards */}
      <div className="space-y-2.5">
        <div className="font-pixel text-[10px] text-title">1. PICK A STARTING TEMPLATE</div>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            {
              id: "open" as const,
              seed: "champion-open",
              crown: true,
              name: "OPEN BRACKET",
              meta: "Knockout · 16P · All ratings",
              desc: "Classic single-elimination tree with auto-byes and Easy/Med/Hard scaling.",
            },
            {
              id: "div2" as const,
              seed: "freshman-div2",
              crown: false,
              name: "BEGINNERS / DIV 2",
              meta: "Swiss · ≤ 1200 · 800–1100",
              desc: "Welcoming freshmen bracket where everyone plays all rounds without early knockouts.",
            },
            {
              id: "custom" as const,
              seed: "custom-wizard",
              crown: false,
              name: "CUSTOM BRACKET",
              meta: "Full control",
              desc: "Configure your own rating gates, format, schedule, and difficulty tiers.",
            },
          ].map((card) => {
            const active = preset === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => selectPreset(card.id)}
                className={`flex items-start gap-3 border-2 p-3.5 text-left transition ${
                  active
                    ? "border-control bg-sky/50 shadow-[3px_3px_0_0_var(--color-shadow)]"
                    : "border-line/40 bg-surface hover:border-line"
                }`}
              >
                <PlayerPxl seed={card.seed} size={40} crown={card.crown} animate={active} mood={active ? "happy" : "idle"} />
                <div className="min-w-0 space-y-1">
                  <div className="font-pixel text-[10px] text-title">{card.name}</div>
                  <div className="text-[11px] font-semibold text-acm-dark">{card.meta}</div>
                  <p className="text-xs text-ink/75">{card.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 2: Core Details */}
      <div className="space-y-4 border-t-2 border-ink/10 pt-5">
        <div className="font-pixel text-[10px] text-title">2. BRACKET DETAILS</div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="label text-ink/80">Bracket Title</span>
            <input
              name="title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Spring Open / Freshmen Div 2 Cup"
              className="w-full border-2 border-control bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="label text-ink/80">Short Description</span>
            <input
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Who is this bracket for?"
              className="w-full border-2 border-control bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber"
            />
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <span className="label block text-ink/80">Format</span>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setFormat("knockout")} className={pillBtn(format === "knockout")}>
                ⚔ KNOCKOUT
              </button>
              <button type="button" onClick={() => setFormat("swiss")} className={pillBtn(format === "swiss")}>
                ♟ SWISS
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="label block text-ink/80">Max Players</span>
            <div className="grid grid-cols-3 gap-2">
              {[8, 16, 32].map((n) => (
                <button key={n} type="button" onClick={() => setMaxPlayers(n)} className={pillBtn(maxPlayers === n)}>
                  {n}P
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="label block text-ink/80">Duel Time Limit</span>
            <div className="grid grid-cols-3 gap-2">
              {[30, 45, 60].map((m) => (
                <button key={m} type="button" onClick={() => setMatchDurationMin(m)} className={pillBtn(matchDurationMin === m)}>
                  {m}m
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <span className="label block text-ink/80">Rating Cap (Max CF Rating)</span>
            <div className="flex items-center gap-2">
              <input
                name="maxRating"
                type="number"
                value={maxRating}
                onChange={(e) => setMaxRating(e.target.value)}
                placeholder="No cap (Open)"
                className="w-full border-2 border-control bg-surface px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setMaxRating(maxRating === "1200" ? "" : "1200")}
                className="shrink-0 border-2 border-line bg-panel px-2.5 py-2 text-xs font-semibold hover:bg-amber/30"
              >
                {maxRating === "1200" ? "Clear" : "≤1200"}
              </button>
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="label text-ink/80">Min CF Rating (Optional)</span>
            <input
              name="minRating"
              type="number"
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              placeholder="None"
              className="w-full border-2 border-control bg-surface px-3 py-2 text-sm"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="label text-ink/80">Gap Between Rounds (min)</span>
            <input
              name="roundIntervalMin"
              type="number"
              min={20}
              max={1440}
              value={roundIntervalMin}
              onChange={(e) => setRoundIntervalMin(Number(e.target.value))}
              className="w-full border-2 border-control bg-surface px-3 py-2 text-sm"
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="label text-ink/80">Rating source (seeding &amp; tiers)</span>
            <select
              name="seedBy"
              defaultValue="cf"
              className="min-h-10 w-full border-2 border-control bg-surface px-3 py-2 text-sm text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
            >
              <option value="cf">Codeforces Rating</option>
              <option value="arena">PXL Arena Rating (CF fallback)</option>
            </select>
          </label>
          {format === "swiss" && (
            <label className="block space-y-1.5">
              <span className="label text-ink/80">Number of Swiss Rounds</span>
              <input
                name="swissRounds"
                type="number"
                min={2}
                max={7}
                value={swissRounds}
                onChange={(e) => setSwissRounds(Number(e.target.value))}
                className="w-full border-2 border-control bg-surface px-3 py-2 text-sm"
              />
            </label>
          )}
        </div>
      </div>

      {/* Step 3: Schedule */}
      <div className="space-y-3 border-t-2 border-ink/10 pt-5">
        <div className="font-pixel text-[10px] text-title">3. SCHEDULE (OPTIONAL — CAN ALSO LOCK &amp; START MANUALLY)</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="label text-ink/80">Registration Closes</span>
            <input name="regClosesAt" type="datetime-local" className="w-full border-2 border-control bg-surface px-3 py-2 text-sm" />
          </label>
          <label className="block space-y-1.5">
            <span className="label text-ink/80">Round 1 Kickoff</span>
            <input name="startsAt" type="datetime-local" className="w-full border-2 border-control bg-surface px-3 py-2 text-sm" />
          </label>
        </div>

        <div className="flex flex-wrap gap-5 pt-1 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="allowUnrated" checked={allowUnrated} onChange={(e) => setAllowUnrated(e.target.checked)} />
            Allow unrated freshmen
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="cfFallback" defaultChecked />
            CF fallback if this bracket&apos;s bank runs dry
          </label>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" name="arenaRated" defaultChecked />
            Count toward PXL Arena Rating (All-Time &amp; Semester)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="ratedDuels" />
            Also count matches toward 1v1 Duel Elo
          </label>
        </div>
      </div>

      {/* Collapsible Advanced Difficulty Cutoffs */}
      <details className="border-2 border-line/50 bg-surface/60 p-3">
        <summary className="cursor-pointer font-pixel text-[10px] text-acm-dark">
          ⚙ ADVANCED: ADAPTIVE EASY / MEDIUM / HARD CUTOFFS (Easy &lt; {easyMaxRating} · Med &lt; {mediumMaxRating} · Hard ≥ {mediumMaxRating})
        </summary>
        <div className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">🟢 Easy when match avg rating &lt;</span>
              <input
                name="easyMaxRating"
                type="number"
                value={easyMaxRating}
                onChange={(e) => setEasyMaxRating(Number(e.target.value))}
                className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">🟡 Medium when avg &lt; (else 🔴 Hard)</span>
              <input
                name="mediumMaxRating"
                type="number"
                value={mediumMaxRating}
                onChange={(e) => setMediumMaxRating(Number(e.target.value))}
                className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-xs">Easy CF fallback rating</span>
              <input name="easyTargetRating" type="number" step={100} value={easyTarget} onChange={(e) => setEasyTarget(Number(e.target.value))} className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs">Medium CF fallback rating</span>
              <input name="mediumTargetRating" type="number" step={100} value={mediumTarget} onChange={(e) => setMediumTarget(Number(e.target.value))} className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs">Hard CF fallback rating</span>
              <input name="hardTargetRating" type="number" step={100} value={hardTarget} onChange={(e) => setHardTarget(Number(e.target.value))} className="w-full border-2 border-control bg-surface px-3 py-1.5 text-sm" />
            </label>
          </div>
        </div>
      </details>

      <div className="space-y-2 border-2 border-line bg-surface p-3 text-sm">
        <label className="flex items-start gap-2.5">
          <input type="checkbox" name="ideContestMode" className="mt-0.5 h-4 w-4 accent-signal" />
          <span>
            <strong className="font-mono">Enable PXL IDE Contest Mode for all matches</strong>
            <span className="block text-xs text-ink/75">
              Automatically proctor players in PXL IDE across every spawned bracket match: pastes, tab switches, code replay slider &amp; similarity check.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 pl-6">
          <input type="checkbox" name="ideStrictMode" className="mt-0.5 h-4 w-4 accent-acm" />
          <span className="text-xs text-ink/80">
            <strong className="font-mono text-title">Strict Mode:</strong> a match solve only counts with a real contest file in PXL IDE.
          </span>
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm pt-1">
        <input
          type="checkbox"
          name="notifyMembers"
          checked={notifyOn}
          onChange={(e) => setNotifyOn(e.target.checked)}
          className="h-4 w-4 accent-acm"
        />
        <span>
          <strong>Notify all members</strong> about this tournament (respects their Events notification settings)
        </span>
      </label>

      {notifyOn && (
        <NotificationComposerPreview
          category="events"
          defaultEmailTemplate="contest"
          reach={memberReach}
          defaultTitle={`New Tournament: ${title || "Untitled Bracket"}`}
          defaultBody={description || `Registration is now open for ${title || "this bracket"} (${format}). Sign up on PXL Arena!`}
          previewUrl="/tournaments"
          discordInviteUrl={discordInviteUrl}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <span className="text-xs text-ink/75">
          Next step: you&apos;ll go straight to this bracket&apos;s own Easy / Medium / Hard Problem Bank.
        </span>
        <SubmitButton pendingText="CREATING…">🏆 CREATE BRACKET &amp; OPEN PROBLEM BANK ▶</SubmitButton>
      </div>

      {/* Live Format Preview & Swiss vs Knockout Explainer (Markdown-style preview) */}
      <div className="space-y-4 border-t-2 border-line/40 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-pixel text-[10px] text-title">LIVE FORMAT PREVIEW · HOW YOUR BRACKET WILL LOOK</div>
          <span className="border border-line/50 bg-panel px-2 py-0.5 font-mono text-xs">
            Selected: <strong>{format === "knockout" ? `Knockout (${maxPlayers}P)` : `Swiss (${swissRounds} rounds)`}</strong>
          </span>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Knockout Example Preview */}
          <div
            className={`space-y-3 border-2 p-4 transition ${
              format === "knockout"
                ? "border-control bg-sky/35 shadow-[3px_3px_0_0_var(--color-shadow)]"
                : "border-line/35 bg-surface/70 opacity-80"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-pixel text-[10px] text-title">⚔ KNOCKOUT (SINGLE ELIMINATION)</span>
              {format === "knockout" && (
                <span className="border border-line bg-acm px-1.5 py-0.5 font-pixel text-[7px] text-white">SELECTED</span>
              )}
            </div>
            <p className="text-xs text-ink/80">
              Win to advance, lose once and you&apos;re out. Top seeds get Round 1 byes if signups aren&apos;t an exact power of 2
              (8 / 16 / 32), and #1 &amp; #2 can only meet in the Final. Best for high-stakes Open brackets.
            </p>

            {/* Mini Connected PXL Tree Preview */}
            <div className="overflow-x-auto border-2 border-line/50 bg-panel p-3">
              <div className="flex min-w-[330px] items-center gap-3">
                <div className="space-y-3">
                  <div className="font-pixel text-[7px] text-ink/65">SEMIFINALS</div>
                  {[
                    [
                      { h: "alice", s: 1, w: true },
                      { h: "omar", s: 4, w: false },
                    ],
                    [
                      { h: "zaid", s: 2, w: true },
                      { h: "lina", s: 3, w: false },
                    ],
                  ].map((pair, idx) => (
                    <div key={idx} className="w-36 border-2 border-line bg-surface text-[11px]">
                      {pair.map((p) => (
                        <div
                          key={p.h}
                          className={`flex items-center gap-1.5 px-1.5 py-1 ${p.w ? "bg-phosphor/20 font-bold" : "opacity-60"}`}
                        >
                          <PlayerPxl seed={p.h} size={18} mood={p.w ? "happy" : "sleep"} animate={false} />
                          <span className="truncate">
                            #{p.s} {p.h}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>

                {/* Orthogonal SVG connector preview */}
                <svg width="28" height="106" className="mt-4 shrink-0" aria-hidden>
                  <path d="M 0 24 H 14 V 53 H 28" fill="none" stroke="var(--color-phosphor)" strokeWidth="2.5" />
                  <path d="M 0 82 H 14 V 53 H 28" fill="none" stroke="var(--color-phosphor)" strokeWidth="2.5" />
                </svg>

                <div className="space-y-2">
                  <div className="font-pixel text-[7px] text-amber">🏆 FINAL</div>
                  <div className="w-36 border-2 border-amber bg-surface text-[11px] shadow-[2px_2px_0_0_var(--color-shadow)]">
                    <div className="flex items-center gap-1.5 bg-phosphor/25 px-1.5 py-1 font-bold">
                      <PlayerPxl seed="alice" size={18} mood="happy" crown animate={false} />
                      <span>#1 alice</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-1.5 py-1">
                      <PlayerPxl seed="zaid" size={18} mood="wow" animate={false} />
                      <span>#2 zaid</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Swiss Example Preview + Explanation */}
          <div
            className={`space-y-3 border-2 p-4 transition ${
              format === "swiss"
                ? "border-control bg-sky/35 shadow-[3px_3px_0_0_var(--color-shadow)]"
                : "border-line/35 bg-surface/70 opacity-80"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-pixel text-[10px] text-title">♟ SWISS SYSTEM (NO ELIMINATION)</span>
              {format === "swiss" && (
                <span className="border border-line bg-acm px-1.5 py-0.5 font-pixel text-[7px] text-white">SELECTED</span>
              )}
            </div>
            <p className="text-xs text-ink/80">
              <strong>What is Swiss?</strong> Nobody gets knocked out! Everyone plays all{" "}
              <strong>{format === "swiss" ? swissRounds : 4} rounds</strong>. After each round, players with the same score are paired
              together (never playing the same person twice). Win = 1 pt, Draw = 0.5 pt; ties are broken by{" "}
              <strong>Buchholz</strong> (the total points of the opponents you faced). Ideal for{" "}
              <strong>Beginners / Div 2</strong> brackets!
            </p>

            {/* Mini Swiss Standings Preview */}
            <div className="overflow-x-auto border-2 border-line/50 bg-surface text-[11px]">
              <table className="w-full text-left">
                <thead className="border-b border-line bg-panel font-pixel text-[7px]">
                  <tr>
                    <th className="px-2 py-1">#</th>
                    <th className="px-2 py-1">PXL</th>
                    <th className="px-2 py-1">W-D-L</th>
                    <th className="px-2 py-1">PTS</th>
                    <th className="px-2 py-1">BUCH</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                  {[
                    { rank: 1, h: "sara", wdl: "3-0-0", pts: "3", buch: "5.5", crown: true },
                    { rank: 2, h: "yousef", wdl: "2-0-1", pts: "2", buch: "5", crown: false },
                    { rank: 3, h: "noor", wdl: "2-0-1", pts: "2", buch: "4", crown: false },
                    { rank: 4, h: "karim", wdl: "1-0-2", pts: "1", buch: "4.5", crown: false },
                  ].map((r) => (
                    <tr key={r.h} className={r.rank === 1 ? "bg-phosphor/15 font-semibold" : ""}>
                      <td className="px-2 py-1 font-pixel text-[8px]">{r.rank}</td>
                      <td className="px-2 py-1">
                        <span className="flex items-center gap-1.5">
                          <PlayerPxl seed={r.h} size={18} crown={r.crown} animate={false} />
                          {r.h}
                        </span>
                      </td>
                      <td className="px-2 py-1 font-mono">{r.wdl}</td>
                      <td className="px-2 py-1 font-pixel text-[9px] text-acm-dark">{r.pts}</td>
                      <td className="px-2 py-1 font-mono text-ink/70">{r.buch}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
