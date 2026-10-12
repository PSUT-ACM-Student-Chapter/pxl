"use client";

import { useState, useTransition } from "react";
import { gitGud, type GitGudResult } from "@/app/gitgud-actions";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { Flash } from "./Flash";

const RATINGS = Array.from({ length: 28 }, (_, i) => 800 + i * 100);

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

/** Press the button, get a random problem at your chosen rating that you've never solved. */
export function GitGud({ defaultRating }: { defaultRating: number }) {
  const [rating, setRating] = useState(defaultRating);
  const [tag, setTag] = useState("");
  const [result, setResult] = useState<GitGudResult | null>(null);
  const [showTags, setShowTags] = useState(false);
  const [pending, start] = useTransition();

  const roll = () =>
    start(async () => {
      const form = new FormData();
      form.set("rating", String(rating));
      form.set("tag", tag);
      if (result?.ok) form.set("skip", result.problem.key);
      setResult(await gitGud(form));
      setShowTags(false);
    });

  const problem = result?.ok ? result.problem : null;

  return (
    <div className="space-y-4">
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
        <button type="button" onClick={roll} disabled={pending} aria-busy={pending} className="btn btn-danger">
          {pending ? "ROLLING…" : problem ? "↻ REROLL" : "▶ GIT GUD"}
        </button>
      </div>

      <div aria-live="polite">
        {result && !result.ok && <Flash>{result.error}</Flash>}
        {problem && (
          <div className="crt px-4 py-3 text-xl">
            <p>&gt; PXL picked one you&apos;ve never solved:</p>
            <p className="mt-1">
              <a href={problemHref(problem.key)} target="_blank" rel="noreferrer" className="text-paper underline hover:text-phosphor">
                {problem.key.replace("-", "")} · {problem.name} ↗
              </a>{" "}
              <span className="text-amber">[{problem.rating}]</span>
            </p>
            <p className="mt-1 text-lg">
              {showTags ? (
                <span className="opacity-80">tags: {problem.tags.filter((t) => t !== "*special").join(", ") || "none"}</span>
              ) : (
                <button type="button" onClick={() => setShowTags(true)} className="underline opacity-80 hover:opacity-100">
                  show tags (spoiler)
                </button>
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
