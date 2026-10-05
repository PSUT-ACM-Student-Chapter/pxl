"use client";

import { useActionState } from "react";
import { submitReview, type ReviewState } from "@/app/actions";
import { Window } from "@/components/Window";
import { CRITERIA, DIFFICULTY } from "@/lib/criteria";

const LABELS = ["", "bad", "meh", "ok", "good", "great"];

function PixelRating({ name, label, hint }: { name: string; label: string; hint: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="label">{label}</legend>
      <p className="text-sm text-ink/70">{hint}</p>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer">
            <input type="radio" name={name} value={n} required className="peer sr-only" />
            <span className="flex h-12 w-12 flex-col items-center justify-center border-[3px] border-ink bg-white font-pixel text-xs shadow-pixel-sm transition peer-checked:translate-x-[2px] peer-checked:translate-y-[2px] peer-checked:bg-acm peer-checked:text-white peer-checked:shadow-none peer-focus-visible:outline-3 peer-focus-visible:outline-amber hover:bg-sky">
              {n}
              <span className="font-term text-sm leading-none">{LABELS[n]}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ReviewForm({ code }: { code: string }) {
  const [state, action, pending] = useActionState<ReviewState, FormData>(submitReview, {});

  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="code" value={code} />

      <Window title="RATE.EXE" bodyClassName="space-y-6 p-5">
        {CRITERIA.map((c) => (
          <PixelRating key={c.key} name={c.key} label={c.label} hint={c.hint} />
        ))}

        <fieldset className="space-y-2">
          <legend className="label">Difficulty for you</legend>
          <div className="flex flex-wrap gap-2">
            {DIFFICULTY.map((d) => (
              <label key={d.key} className="cursor-pointer">
                <input type="radio" name="difficulty" value={d.key} required className="peer sr-only" />
                <span className="block border-[3px] border-ink bg-white px-3 py-2 font-pixel text-[10px] shadow-pixel-sm peer-checked:bg-grape peer-checked:text-white peer-checked:shadow-none peer-focus-visible:outline-3 peer-focus-visible:outline-amber hover:bg-sky">
                  {d.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </Window>

      <Window title="NOTES.TXT" bodyClassName="paper-lines space-y-4 p-5">
        <div className="space-y-2">
          <label htmlFor="liked" className="label block">What went well? (optional)</label>
          <textarea id="liked" name="liked" rows={3} maxLength={1000} className="field" />
        </div>
        <div className="space-y-2">
          <label htmlFor="improve" className="label block">What could be better? (optional)</label>
          <textarea id="improve" name="improve" rows={3} maxLength={1000} className="field" />
        </div>
        <p className="font-term text-lg text-ink/70">
          Tip: don&apos;t write your name or anything that identifies you — comments are shared with the trainer.
        </p>
      </Window>

      {state.error && (
        <p role="alert" className="crt px-4 py-3 text-xl !text-amber">
          ! {state.error}
        </p>
      )}

      <button className="btn w-full text-sm" disabled={pending}>
        {pending ? "SENDING…" : "SUBMIT REVIEW ▶"}
      </button>
    </form>
  );
}
