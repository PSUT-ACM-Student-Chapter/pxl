"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { abandon, type ActionResult, harder, reroll, roll, rollByLetter, solvedIt, switchTo } from "@/app/quest-actions";
import { DIVISIONS, type DivisionId, GIT_GUD_TAGS, type Letter, LETTERS, MAX_POSITIONS, type Position, positionLabel } from "@/lib/gitgud";
import { ABANDON_COOLDOWN_SEC, isDoubleWeek, PROBLEM_RATINGS, questGp } from "@/lib/scoring";
import { ConfirmModal } from "./ConfirmButton";
import { Flash } from "./Flash";
import { hms } from "./format";
import { PostActionTip } from "./TipsAndTricks";

export type QuestProps = {
  problemKey: string;
  problemName: string;
  problemRating: number;
  tags: string[];
  rolledAt: number;
  rerolls: number;
  comboBefore: number;
  ratingAtRoll: number | null;
  /** "Div. 2 D" when it was rolled BY LETTER. */
  position?: string | null;
  /** "1400–1700" when it was rolled from a rating range. */
  ratingRange?: string | null;
  /** BY LETTER on a split problem: all its versions (C1, C2…), to switch between. */
  versions?: { key: string; index: string; rating: number }[];
};

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

/** GIT GUD: roll a quest, solve it on Codeforces, cash in Gud Points. */
export function GitGud({
  quest,
  combo,
  defaultRating,
  defaultTag = "",
  serverNow,
}: {
  quest: QuestProps | null;
  combo: number;
  defaultRating: number;
  defaultTag?: string;
  serverNow: number;
}) {
  const [rating, setRating] = useState(defaultRating);
  // The top of the range: the same as `rating` for a single rating.
  const [ratingTo, setRatingTo] = useState(defaultRating);
  const [tag, setTag] = useState(defaultTag);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  // BY RATING (a rating and topic) or BY LETTER (a division and problem letter, e.g. a Div. 2 D).
  const [mode, setMode] = useState<"rating" | "letter">("rating");
  const [div, setDiv] = useState<DivisionId>("div2");
  const [letter, setLetter] = useState<Letter>("C");
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  // BY LETTER picks (PXL rolls one of them at random), remembered in this browser.
  const [picks, setPicks] = useState<Position[]>([]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        const saved = JSON.parse(localStorage.getItem("pxl-gg-picks") ?? "[]") as Position[];
        if (Array.isArray(saved) && saved.length) setPicks(saved.slice(0, MAX_POSITIONS));
      } catch {
        // Nothing saved.
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, []);
  const savePicks = (next: Position[]) => {
    setPicks(next);
    try {
      localStorage.setItem("pxl-gg-picks", JSON.stringify(next));
    } catch {
      // Fine: they just won't be remembered.
    }
  };
  const addPick = () => {
    if (picks.some((p) => p.div === div && p.letter === letter) || picks.length >= MAX_POSITIONS) return;
    savePicks([...picks, { div, letter }]);
  };
  const [result, setResult] = useState<ActionResult | null>(null);
  const [solvedCount, setSolvedCount] = useState(0);
  const [justSolved, setJustSolved] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const [pending, start] = useTransition();
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew]);
  const doubleWeek = isDoubleWeek(new Date(now));

  const run = (action: () => Promise<ActionResult>, isSolve = false) =>
    start(async () => {
      const res = await action();
      setResult(res);
      if (isSolve && res.ok) {
        setSolvedCount((n) => n + 1);
        setJustSolved(true);
      } else {
        setJustSolved(false);
      }
      setShowTags(false);
    });

  if (!quest) {
    return (
      <div className="space-y-4">
        {justSolved && solvedCount > 0 && (
          <PostActionTip
            key={solvedCount}
            surface="post-problem"
            variant="popup"
            heading="PROBLEM CRACKED! TIP"
            seed={solvedCount}
          />
        )}
        <div role="radiogroup" aria-label="How to pick" className="inline-flex border-[3px] border-line shadow-[3px_3px_0_0_var(--color-shadow)]">
          {(
            [
              { id: "rating", label: "BY RATING" },
              { id: "letter", label: "BY LETTER" },
            ] as const
          ).map((m, i) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`px-3 py-1.5 font-pixel text-[9px] leading-relaxed ${i > 0 ? "border-l-[3px] border-line" : ""} ${mode === m.id ? "bg-acm text-white" : "bg-surface hover:bg-beige"}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        {mode === "letter" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="label block" htmlFor="gg-div">Division</label>
              <select id="gg-div" value={div} onChange={(e) => setDiv(e.target.value as DivisionId)} className="field mt-1 w-auto">
                {DIVISIONS.map((d) => (
                  <option key={d.id} value={d.id}>{d.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label block" htmlFor="gg-letter">Problem</label>
              <select id="gg-letter" value={letter} onChange={(e) => setLetter(e.target.value as Letter)} className="field mt-1 w-auto">
                {LETTERS.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
            <button type="button" onClick={addPick} disabled={picks.length >= MAX_POSITIONS} className="btn btn-ghost">
              + ADD
            </button>
          </div>
          {/* The picks: PXL rolls one of them at random. */}
          <ul aria-label="Your picks" className="flex flex-wrap gap-2">
            {picks.length === 0 && <li className="font-term text-lg text-ink/70">&gt; add one or more, e.g. Div. 2 C and Div. 3 E.</li>}
            {picks.map((p) => (
              <li key={`${p.div}:${p.letter}`} className="inline-flex items-center gap-1 border-2 border-line bg-surface py-0.5 pr-0.5 pl-2 font-pixel text-[9px] leading-relaxed">
                {positionLabel(p).toUpperCase()}
                <button
                  type="button"
                  aria-label={`Remove ${positionLabel(p)}`}
                  onClick={() => savePicks(picks.filter((x) => x !== p))}
                  className="px-1.5 font-sans text-sm leading-none text-signal hover:bg-signal/10"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={pending || picks.length === 0}
            aria-busy={pending}
            className="btn btn-danger disabled:cursor-not-allowed"
            onClick={() =>
              run(() => {
                const form = new FormData();
                for (const p of picks) form.append("pick", `${p.div}:${p.letter}`);
                return rollByLetter(form);
              })
            }
          >
            {pending ? "ROLLING…" : picks.length > 1 ? `▶ GIT GUD ONE OF THESE (${picks.length})` : picks.length === 1 ? `▶ GIT GUD A ${positionLabel(picks[0]).toUpperCase()}` : "▶ GIT GUD"}
          </button>
        </div>
        ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label block" htmlFor="gg-rating">Rating</label>
            <select
              id="gg-rating"
              value={rating}
              onChange={(e) => {
                const r = Number(e.target.value);
                setRating(r);
                setRatingTo((to) => Math.max(r, to));
              }}
              className="field mt-1 w-auto"
            >
              {PROBLEM_RATINGS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label block" htmlFor="gg-rating-to">to</label>
            <select id="gg-rating-to" value={ratingTo} onChange={(e) => setRatingTo(Number(e.target.value))} className="field mt-1 w-auto">
              {PROBLEM_RATINGS.filter((r) => r >= rating).map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label block" htmlFor="gg-tag">Topic</label>
            <select id="gg-tag" value={tag} onChange={(e) => setTag(e.target.value)} className="field mt-1 w-auto">
              <option value="">any topic</option>
              {GIT_GUD_TAGS.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={pending}
            aria-busy={pending}
            className="btn btn-danger"
            onClick={() =>
              run(() => {
                const form = new FormData();
                form.set("rating", String(rating));
                form.set("ratingTo", String(ratingTo));
                form.set("tag", tag);
                return roll(form);
              })
            }
          >
            {pending ? "ROLLING…" : "▶ GIT GUD"}
          </button>
        </div>
        )}
        <div aria-live="polite">
          {result?.ok && result.message && <Flash kind="ok">{result.message} Roll another one?</Flash>}
          {result && !result.ok && <Flash>{result.error}</Flash>}
        </div>
        {result?.ok && result.next && (
          <button type="button" disabled={pending} aria-busy={pending} className="btn" onClick={() => run(harder)}>
            {pending ? "ROLLING…" : `⬆ HARDER VERSION: ${result.next}`}
          </button>
        )}
        <p className="font-term text-lg text-acm-dark">
          &gt; {mode === "letter" ? "PXL picks one of your picks at random, then that problem from a recent round you haven't solved (D also covers D1, the easy version; switch to D2 once it's rolled). Its rating stays hidden until you solve it; GP still comes from it." : ratingTo > rating ? "PXL picks a problem you've never solved, anywhere in that range. Its rating stays hidden until you solve it; GP still comes from it." : "PXL picks a problem you've never solved."} solve it on Codeforces, then press ✔ I SOLVED IT.
        </p>
        <details>
          <summary className="chip">HOW GP WORKS</summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-ink/80">
            <li>Base: the problem&apos;s points × 1.5</li>
            <li>Speed: ×1.5 if solved within an hour, ×1.25 within a day</li>
            <li>No reroll: ×1.25 (the first reroll is free but loses this)</li>
            <li>Combo: up to ×2 for gitguds solved in a row (abandoning resets it)</li>
            <li>Double week: ×2 in the last 7 days of each month</li>
            <li>You can abandon only after 2 hours of thinking; gitguds expire after 7 days</li>
          </ul>
        </details>
      </div>
    );
  }

  const elapsed = Math.max(0, (now - quest.rolledAt) / 1000);
  const gpInput = { problemRating: quest.problemRating, ratingAtRoll: quest.ratingAtRoll, elapsedSec: elapsed, rerolls: quest.rerolls, comboBefore: quest.comboBefore, doubleWeek };
  const gp = questGp(gpInput);
  const nextReroll = questGp({ problemRating: quest.problemRating, ratingAtRoll: quest.ratingAtRoll, elapsedSec: 0, rerolls: quest.rerolls + 1, comboBefore: quest.comboBefore, doubleWeek });
  const abandonIn = ABANDON_COOLDOWN_SEC - elapsed;
  const speedLeft = elapsed <= 3600 ? 3600 - elapsed : elapsed <= 86400 ? 86400 - elapsed : 0;

  return (
    <div className="space-y-4">
      <div className="crt px-4 py-3 text-xl">
        <p className="flex flex-wrap justify-between gap-2">
          <span>&gt; YOUR GITGUD</span>
          <span className="text-amber">⏱ {hms(elapsed)}</span>
        </p>
        <p className="mt-1">
          <a href={problemHref(quest.problemKey)} target="_blank" rel="noreferrer" className="text-paper underline hover:text-phosphor">
            {quest.problemKey.replace("-", "")} · {quest.problemName} ↗
          </a>{" "}
          {/* BY LETTER and ranges hide the rating: knowing it's a "1900 D" defeats the point. */}
          {quest.position || quest.ratingRange ? <span className="text-glow">· {quest.position ?? quest.ratingRange}</span> : <span className="text-amber">[{quest.problemRating}]</span>}
        </p>
        <p className="mt-2 text-lg">
          if you solve it now: <strong className="text-phosphor">+{gp.total} GP</strong>{" "}
          <span className="opacity-80">
            ({quest.position || quest.ratingRange ? "rating hidden" : `${gp.base.toFixed(0)} base`}
            {gp.speed > 1 && ` · speed ×${gp.speed}`}
            {gp.noReroll > 1 && " · no reroll ×1.25"}
            {gp.rerollPenalty < 1 && ` · rerolls ×${gp.rerollPenalty.toFixed(1)}`}
            {gp.combo > 1 && ` · combo ×${gp.combo}`}
            {gp.double > 1 && " · double week ×2"})
          </span>
        </p>
        {speedLeft > 0 && (
          <p className="text-lg text-glow">
            speed bonus ×{gp.speed} for {hms(speedLeft)} more
          </p>
        )}
        <p className="mt-1 text-lg">
          {showTags ? (
            <span className="opacity-80">tags: {quest.tags.filter((t) => t !== "*special").join(", ") || "none"}</span>
          ) : (
            <button type="button" onClick={() => setShowTags(true)} className="chip chip-dark">
              SHOW TAGS (SPOILER)
            </button>
          )}
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={pending} aria-busy={pending} className="btn" onClick={() => run(solvedIt, true)}>
          {pending ? "CHECKING…" : "✔ I SOLVED IT"}
        </button>
        <button
          type="button"
          disabled={pending}
          className="btn btn-ghost"
          onClick={() => run(reroll)}
          title={quest.rerolls === 0 ? "First reroll is free, but you lose the no-reroll ×1.25 bonus" : "Each extra reroll costs 10% GP"}
        >
          ↻ REROLL {quest.rerolls === 0 ? "(loses ×1.25)" : `(max now ${nextReroll.total} GP)`}
        </button>
        <Link href={`/duels?problem=${encodeURIComponent(quest.problemKey)}`} className="btn btn-ghost">
          ⚔ DUEL A FRIEND ON THIS
        </Link>
        <button
          type="button"
          disabled={pending || abandonIn > 0}
          className="btn btn-ghost text-signal disabled:cursor-not-allowed"
          title={abandonIn > 0 ? "Think more! You can give up 2 hours after rolling (reroll is allowed now)." : undefined}
          onClick={() => setConfirmAbandon(true)}
        >
          ✕ ABANDON{abandonIn > 0 ? ` (in ${hms(abandonIn)})` : ""}
        </button>
        <ConfirmModal
          open={confirmAbandon}
          title="ABANDON GITGUD?"
          message={combo ? `Abandon this gitgud? Your ${combo}-gitgud combo resets to ×1.` : "Abandon this gitgud?"}
          confirmLabel="ABANDON"
          onCancel={() => setConfirmAbandon(false)}
          onConfirm={() => {
            setConfirmAbandon(false);
            run(abandon);
          }}
        />
      </div>
      <ConfirmModal
        open={confirmAbandon}
        title="ABANDON GITGUD"
        message={
          combo
            ? `Abandon this gitgud? Your ${combo}-gitgud combo resets to ×1. This cannot be undone.`
            : "Abandon this gitgud? This cannot be undone."
        }
        confirmLabel="ABANDON"
        onCancel={() => setConfirmAbandon(false)}
        onConfirm={() => {
          setConfirmAbandon(false);
          run(abandon);
        }}
      />
      {/* BY LETTER on a split problem: switch versions freely (not a reroll); GP follows the one you solve. */}
      {quest.versions && quest.versions.length > 1 && (
        <div className="flex flex-wrap gap-3">
          {quest.versions
            .filter((v) => v.key !== quest.problemKey)
            .map((v) => (
              <button
                key={v.key}
                type="button"
                disabled={pending}
                className="btn btn-ghost"
                title="Switch to this version: keeps your timer and isn't a reroll"
                onClick={() =>
                  run(() => {
                    const form = new FormData();
                    form.set("problem", v.key);
                    return switchTo(form);
                  })
                }
              >
                ⇄ {v.index} · +{questGp({ ...gpInput, problemRating: v.rating }).total} GP
              </button>
            ))}
        </div>
      )}
      <div aria-live="polite">
        {result?.ok && result.message && <Flash kind="ok">{result.message}</Flash>}
        {result && !result.ok && <Flash>{result.error}</Flash>}
      </div>
    </div>
  );
}
