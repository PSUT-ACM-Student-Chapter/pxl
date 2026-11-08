"use client";

import { useActionState, useState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { create, type MinidivState } from "./actions";

const OFFSETS = [
  { v: -300, label: "much easier (avg −300)" },
  { v: -100, label: "easier (avg −100)" },
  { v: 100, label: "a bit harder (avg +100)" },
  { v: 300, label: "harder (avg +300)" },
  { v: 500, label: "brutal (avg +500)" },
];
const STARTS = [
  { v: 5, label: "in 5 minutes" },
  { v: 15, label: "in 15 minutes" },
  { v: 30, label: "in 30 minutes" },
  { v: 60, label: "in 1 hour" },
  { v: 180, label: "in 3 hours" },
  { v: 1440, label: "this time tomorrow" },
];

export function CreateForm({ counts, durations }: { counts: readonly number[]; durations: readonly number[] }) {
  const [state, action] = useActionState<MinidivState, FormData>(create, undefined);
  const [mode, setMode] = useState<"rating" | "letters">("rating");
  const byLetter = mode === "letters";
  return (
    <form action={action} className="space-y-4">
      <div className="max-w-xl">
        <label className="label block" htmlFor="title">Name</label>
        <input id="title" name="title" required maxLength={60} placeholder="Thursday night Mini Div" className="field mt-1" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="label block" htmlFor="problemCount">Problems</label>
          <select id="problemCount" name="problemCount" defaultValue={5} className="field mt-1">
            {counts.map((c) => <option key={c} value={c}>{c} (A–{String.fromCharCode(64 + c)})</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="durationMin">Length</label>
          <select id="durationMin" name="durationMin" defaultValue={120} className="field mt-1">
            {durations.map((d) => <option key={d} value={d}>{d} min</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="startIn">Starts</label>
          <select id="startIn" name="startIn" defaultValue={15} className="field mt-1">
            {STARTS.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="mode">Problems from</label>
          <select id="mode" name="mode" value={mode} onChange={(e) => setMode(e.target.value as "rating" | "letters")} className="field mt-1">
            <option value="rating">around our rating</option>
            <option value="letters">by letter (A from one round, B from another…)</option>
          </select>
        </div>
        {byLetter && (
          <div>
            <label className="label block" htmlFor="letterDiv">Division</label>
            <select id="letterDiv" name="letterDiv" defaultValue="div2" className="field mt-1">
              <option value="div1">Div. 1</option>
              <option value="div2">Div. 2</option>
              <option value="div3">Div. 3</option>
              <option value="div4">Div. 4</option>
              <option value="any">mixed (a random Div. 1–4 per letter)</option>
            </select>
          </div>
        )}
        <div>
          <label className="label block" htmlFor="ratingOffset">Difficulty (vs players&apos; average rating)</label>
          <select id="ratingOffset" name="ratingOffset" defaultValue={100} disabled={byLetter} className="field mt-1 disabled:opacity-50">
            {OFFSETS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="tag">Topic</label>
          <select id="tag" name="tag" defaultValue="" disabled={byLetter} className="field mt-1 disabled:opacity-50">
            <option value="">mixed</option>
            {GIT_GUD_TAGS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
      </div>
      {byLetter && (
        <p className="font-term text-lg text-ink/75">
          &gt; each letter is that letter from a random round of the division (a random Div. 1–4 per letter if mixed), unsolved by every player. Easy/hard versions (C1 + C2) come as a pair.
        </p>
      )}
      <SubmitButton pendingText="CREATING…">▶ HOST MINI DIV</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
    </form>
  );
}
