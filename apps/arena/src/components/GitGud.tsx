"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { abandon, type ActionResult, reroll, roll, solvedIt } from "@/app/quest-actions";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { ABANDON_COOLDOWN_SEC, comboMultiplier, isDoubleWeek, questGp } from "@/lib/scoring";
import { Flash } from "./Flash";

const RATINGS = Array.from({ length: 28 }, (_, i) => 800 + i * 100);

export type QuestProps = {
  problemKey: string;
  problemName: string;
  problemRating: number;
  tags: string[];
  rolledAt: number;
  rerolls: number;
  comboBefore: number;
  ratingAtRoll: number | null;
};

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

function hms(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

/** GIT GUD: roll a quest, solve it on Codeforces, cash in Gud Points. */
export function GitGud({
  quest,
  combo,
  weekGp,
  defaultRating,
  serverNow,
}: {
  quest: QuestProps | null;
  combo: number;
  weekGp: { gp: number; n: number };
  defaultRating: number;
  serverNow: number;
}) {
  const [rating, setRating] = useState(defaultRating);
  const [tag, setTag] = useState("");
  const [result, setResult] = useState<ActionResult | null>(null);
  const [showTags, setShowTags] = useState(false);
  const [pending, start] = useTransition();
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [skew]);
  const doubleWeek = isDoubleWeek(new Date(now));

  const run = (action: () => Promise<ActionResult>) =>
    start(async () => {
      setResult(await action());
      setShowTags(false);
    });

  const status = (
    <div className="flex flex-wrap gap-2 font-pixel text-[9px]">
      <span className={`border-2 border-ink px-2 py-1 ${combo ? "bg-amber" : "bg-white"}`} title="Quests finished in a row. Abandoning one resets it.">
        COMBO ×{comboMultiplier(combo)} · {combo} IN A ROW
      </span>
      <span className="border-2 border-ink bg-white px-2 py-1">
        THIS WEEK: {weekGp.gp} GP · {weekGp.n} QUEST{weekGp.n === 1 ? "" : "S"}
      </span>
      {doubleWeek && (
        <span className="blink-slow border-2 border-ink bg-signal px-2 py-1 text-white" title="Last 7 days of the month: every quest pays double">
          DOUBLE GP WEEK ×2
        </span>
      )}
      <Link href="/leaderboard" className="border-2 border-ink bg-navy px-2 py-1 text-paper hover:bg-acm-dark">
        GITGUDDER SCOREBOARD ▶
      </Link>
    </div>
  );

  if (!quest) {
    return (
      <div className="space-y-4">
        {status}
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label block" htmlFor="gg-rating">Rating</label>
            <select id="gg-rating" value={rating} onChange={(e) => setRating(Number(e.target.value))} className="field mt-1 w-auto">
              {RATINGS.map((r) => (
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
                form.set("tag", tag);
                return roll(form);
              })
            }
          >
            {pending ? "ROLLING…" : "▶ GIT GUD"}
          </button>
        </div>
        <div aria-live="polite">
          {result?.ok && result.message && <Flash kind="ok">{result.message} Roll another one?</Flash>}
          {result && !result.ok && <Flash>{result.error}</Flash>}
        </div>
        <p className="text-xs text-ink/75">
          Your problem becomes a quest: solve it on Codeforces, then press ✔. GP = points × 1.5, ×1.5 if solved within an
          hour (×1.25 within a day), ×1.25 with no reroll, × your combo (up to ×2), and ×2 in the last 7 days of each
          month. You can only abandon after thinking for 2 hours. Quests expire after 7 days.
        </p>
      </div>
    );
  }

  const elapsed = Math.max(0, (now - quest.rolledAt) / 1000);
  const gp = questGp({ problemRating: quest.problemRating, ratingAtRoll: quest.ratingAtRoll, elapsedSec: elapsed, rerolls: quest.rerolls, comboBefore: quest.comboBefore, doubleWeek });
  const nextReroll = questGp({ problemRating: quest.problemRating, ratingAtRoll: quest.ratingAtRoll, elapsedSec: 0, rerolls: quest.rerolls + 1, comboBefore: quest.comboBefore, doubleWeek });
  const abandonIn = ABANDON_COOLDOWN_SEC - elapsed;
  const speedLeft = elapsed <= 3600 ? 3600 - elapsed : elapsed <= 86400 ? 86400 - elapsed : 0;

  return (
    <div className="space-y-4">
      {status}
      <div className="crt px-4 py-3 text-xl">
        <p className="flex flex-wrap justify-between gap-2">
          <span>&gt; ACTIVE QUEST</span>
          <span className="text-amber">⏱ {hms(elapsed)}</span>
        </p>
        <p className="mt-1">
          <a href={problemHref(quest.problemKey)} target="_blank" rel="noreferrer" className="text-paper underline hover:text-phosphor">
            {quest.problemKey.replace("-", "")} · {quest.problemName} ↗
          </a>{" "}
          <span className="text-amber">[{quest.problemRating}]</span>
        </p>
        <p className="mt-2 text-lg">
          if you solve it now: <strong className="text-phosphor">+{gp.total} GP</strong>{" "}
          <span className="opacity-80">
            ({gp.base.toFixed(0)} base
            {gp.speed > 1 && ` · speed ×${gp.speed}`}
            {gp.noReroll > 1 && " · no reroll ×1.25"}
            {gp.rerollPenalty < 1 && ` · rerolls ×${gp.rerollPenalty.toFixed(1)}`}
            {gp.combo > 1 && ` · combo ×${gp.combo}`}
            {gp.double > 1 && " · double week ×2"})
          </span>
        </p>
        {speedLeft > 0 && (
          <p className="text-lg text-sky">
            speed bonus ×{gp.speed} for {hms(speedLeft)} more
          </p>
        )}
        <p className="mt-1 text-lg">
          {showTags ? (
            <span className="opacity-80">tags: {quest.tags.filter((t) => t !== "*special").join(", ") || "none"}</span>
          ) : (
            <button type="button" onClick={() => setShowTags(true)} className="underline opacity-80 hover:opacity-100">
              show tags (spoiler)
            </button>
          )}
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={pending} aria-busy={pending} className="btn" onClick={() => run(solvedIt)}>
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
          onClick={() => {
            if (confirm(combo ? `Abandon this quest? Your ${combo}-quest combo resets to ×1.` : "Abandon this quest?")) run(abandon);
          }}
        >
          ✕ ABANDON{abandonIn > 0 ? ` (in ${hms(abandonIn)})` : ""}
        </button>
      </div>
      <div aria-live="polite">{result && !result.ok && <Flash>{result.error}</Flash>}</div>
    </div>
  );
}
