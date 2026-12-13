"use client";

import { useActionState, useEffect, useState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { create, type MinidivState } from "./actions";
import { weekdayTimeFmt } from "@/components/format";

const OFFSETS = [
  { v: -300, label: "much easier (avg −300)" },
  { v: -100, label: "easier (avg −100)" },
  { v: 100, label: "a bit harder (avg +100)" },
  { v: 300, label: "harder (avg +300)" },
  { v: 500, label: "brutal (avg +500)" },
];
const MAX_AHEAD_DAYS = 7;

/** A Date as the "YYYY-MM-DDTHH:mm" a datetime-local input wants, in the browser's time zone. */
function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function CreateForm({
  counts,
  durations,
}: {
  counts: readonly number[];
  durations: readonly number[];
  canEnableContestMode?: boolean;
}) {
  const [state, action] = useActionState<MinidivState, FormData>(create, undefined);
  const [mode, setMode] = useState<"rating" | "letters">("rating");
  const byLetter = mode === "letters";
  // The start, picked as a date and time in the browser's time zone. Filled
  // after mount (the server doesn't know the viewer's zone): 15 minutes from
  // now, rounded up to the next 5.
  const [start, setStart] = useState("");
  const [bounds, setBounds] = useState({ min: "", max: "" });
  useEffect(() => {
    const t = setTimeout(() => {
      const now = Date.now();
      setStart(localInput(new Date(Math.ceil((now + 15 * 60_000) / 300_000) * 300_000)));
      setBounds({ min: localInput(new Date(now)), max: localInput(new Date(now + MAX_AHEAD_DAYS * 86400_000)) });
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const startDate = start ? new Date(start) : null;
  const sameZone = Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Amman";
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const fd = new FormData(e.currentTarget);
        captureArenaEvent("minidiv_hosted", {
          mode,
          problem_count: Number(fd.get("problemCount")) || 5,
          duration: Number(fd.get("durationMin")) || 120,
        });
      }}
      className="space-y-4"
    >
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
          <label className="label block" htmlFor="startAt">Starts</label>
          <input
            id="startAt"
            type="datetime-local"
            required
            value={start}
            min={bounds.min}
            max={bounds.max}
            onChange={(e) => setStart(e.target.value)}
            className="field mt-1"
          />
          {/* Sent as an exact moment (ISO, UTC), so the server never guesses the time zone. */}
          <input type="hidden" name="startsAt" value={startDate && !Number.isNaN(startDate.getTime()) ? startDate.toISOString() : ""} />
          {startDate && !sameZone && !Number.isNaN(startDate.getTime()) && (
            <p className="mt-1 text-xs text-ink/75">= {weekdayTimeFmt.format(startDate)} in Amman</p>
          )}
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
      <div className="space-y-2 border-2 border-line bg-surface p-3 text-sm">
        <label className="flex items-start gap-2.5">
          <input type="checkbox" name="enableIdeContestMode" value="1" className="mt-1 h-4 w-4 accent-signal" />
          <span>
            <strong className="font-mono">Enable PXL IDE Contest Mode</strong>
            <span className="block text-xs text-ink/75">
              Track players in PXL IDE: records pastes, tab switches, code snapshots, replay slider &amp; final-code similarity check.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 pl-6">
          <input type="checkbox" name="enableIdeStrictMode" value="1" className="mt-0.5 h-4 w-4 accent-acm" />
          <span className="text-xs text-ink/80">
            <strong className="font-mono text-title">Strict Mode:</strong> a solve only counts if the player wrote a real contest file in PXL IDE.
          </span>
        </label>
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
