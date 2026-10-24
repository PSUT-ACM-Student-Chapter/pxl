"use client";

import { useEffect, useState, useTransition } from "react";
import { type ActionResult, trainEnd, trainSkip, trainSolved, trainStart } from "@/app/quest-actions";
import { PROBLEM_RATINGS, TRAINING_MODES, type TrainingMode } from "@/lib/scoring";
import { Flash } from "./Flash";

export type TrainingProps = {
  mode: TrainingMode;
  score: number;
  lives: number | null;
  timeLeftSec: number | null;
  rating: number;
  problemKey: string;
  problemName: string;
  issuedAt: number;
};

/** Like hms() in ./format, but shows a minus sign when the clock has run out. */
function signedHms(sec: number) {
  const s = Math.max(0, Math.floor(Math.abs(sec)));
  return `${sec < 0 ? "−" : ""}${[Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":")}`;
}

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

/** TLE-style training: the ladder card while a run is active, else the mode picker. */
export function Training({ run, defaultRating, serverNow }: { run: TrainingProps | null; defaultRating: number; serverNow: number }) {
  const [mode, setMode] = useState<TrainingMode>("survival");
  const [rating, setRating] = useState(defaultRating);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);

  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(t);
  }, [run, skew]);

  const go = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));
  const flash = (
    <div aria-live="polite">
      {result?.ok && result.message && <Flash kind="ok">{result.message}</Flash>}
      {result && !result.ok && <Flash>{result.error}</Flash>}
    </div>
  );

  if (!run) {
    return (
      <div className="space-y-4">
        <fieldset>
          <legend className="label">Mode</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.keys(TRAINING_MODES) as TrainingMode[]).map((m) => (
              <label
                key={m}
                className={`cursor-pointer border-[3px] border-ink p-3 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber ${mode === m ? "bg-navy text-paper" : "bg-surface hover:bg-beige"}`}
              >
                <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="sr-only" />
                <span className="block font-pixel text-[9px]">{TRAINING_MODES[m].name.toUpperCase()}</span>
                <span className={`block text-xs ${mode === m ? "text-glow" : "text-ink/70"}`}>{TRAINING_MODES[m].blurb}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label block" htmlFor="tr-rating">Start at</label>
            <select id="tr-rating" value={rating} onChange={(e) => setRating(Number(e.target.value))} className="field mt-1 w-auto">
              {PROBLEM_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <button
            type="button"
            disabled={pending}
            aria-busy={pending}
            className="btn btn-danger"
            onClick={() =>
              go(() => {
                const f = new FormData();
                f.set("mode", mode);
                f.set("rating", String(rating));
                return trainStart(f);
              })
            }
          >
            {pending ? "STARTING…" : "▶ START TRAINING"}
          </button>
        </div>
        {flash}
      </div>
    );
  }

  const m = TRAINING_MODES[run.mode];
  const used = (now - run.issuedAt) / 1000;
  const clock = run.timeLeftSec != null ? run.timeLeftSec - used : null;

  return (
    <div className="space-y-4">
      <div className="crt px-4 py-3 text-xl">
        <p className="flex flex-wrap justify-between gap-2">
          <span>&gt; {m.name.toUpperCase()} · SCORE {run.score}</span>
          <span aria-label={run.lives == null ? "unlimited lives" : `${run.lives} lives left`}>
            {run.lives == null ? "∞" : <span className="text-signal">{"♥".repeat(run.lives)}<span className="opacity-30">{"♥".repeat(Math.max(0, 3 - run.lives))}</span></span>}
          </span>
        </p>
        <p className="mt-1">
          <a href={problemHref(run.problemKey)} target="_blank" rel="noreferrer" className="text-paper underline hover:text-phosphor">
            {run.problemKey.replace("-", "")} · {run.problemName} ↗
          </a>{" "}
          <span className="text-amber">[{run.rating}]</span>
        </p>
        <p className="mt-1 text-lg">
          {clock == null ? (
            <>⏱ {signedHms(used)} on this one</>
          ) : clock >= 0 ? (
            <span className="text-amber">⏳ {signedHms(clock)} left on the clock</span>
          ) : (
            <span className="text-signal">⏳ over time by {signedHms(-clock)}: solving now still costs a life</span>
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={pending} aria-busy={pending} className="btn" onClick={() => go(trainSolved)}>
          {pending ? "CHECKING…" : "✔ SOLVED"}
        </button>
        <button
          type="button"
          disabled={pending}
          className="btn btn-ghost"
          onClick={() => {
            if (run.lives == null || confirm(`Skip? You lose a life (${run.lives - 1} left).`)) go(trainSkip);
          }}
        >
          ↷ SKIP (−100{run.lives != null ? ", −1 ♥" : ""})
        </button>
        <button type="button" disabled={pending} className="btn btn-ghost text-signal" onClick={() => { if (confirm("End this training run?")) go(trainEnd); }}>
          ■ END RUN
        </button>
      </div>
      {flash}
    </div>
  );
}
