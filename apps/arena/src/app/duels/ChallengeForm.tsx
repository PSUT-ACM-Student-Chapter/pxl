"use client";

import { useActionState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { challenge, type ChallengeState } from "./actions";

const RATINGS = Array.from({ length: 28 }, (_, i) => 800 + i * 100);

export function ChallengeForm({
  members,
  defaultOpponent,
  defaultRating,
  durations,
}: {
  members: { handle: string; name: string }[];
  defaultOpponent?: string;
  defaultRating: number;
  durations: readonly number[];
}) {
  const [state, action] = useActionState<ChallengeState, FormData>(challenge, undefined);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label block" htmlFor="opponent">Opponent (Codeforces handle)</label>
        <input id="opponent" name="opponent" list="members" required defaultValue={defaultOpponent} className="field mt-1" autoComplete="off" />
        <datalist id="members">
          {members.map((m) => (
            <option key={m.handle} value={m.handle}>{m.name}</option>
          ))}
        </datalist>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label block" htmlFor="rating">Problem rating</label>
          <select id="rating" name="rating" defaultValue={defaultRating} className="field mt-1">
            {RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="duration">Time limit</label>
          <select id="duration" name="duration" defaultValue={60} className="field mt-1">
            {durations.map((d) => <option key={d} value={d}>{d} min</option>)}
          </select>
        </div>
      </div>
      <label className="flex items-center gap-3">
        <input type="checkbox" name="rated" defaultChecked className="h-5 w-5 accent-acm" />
        <span>Rated (changes duel rating)</span>
      </label>
      <SubmitButton pendingText="SENDING…">⚔ SEND CHALLENGE</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
    </form>
  );
}
