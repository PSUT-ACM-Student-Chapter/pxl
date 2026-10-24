"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { submitReview } from "@/app/actions";
import { AlreadyReviewedMessage } from "@/components/AlreadyReviewed";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { COMMENT_MAX, COMMENT_MIN, COMMENTS, CRITERIA, commentIssue, DIFFICULTY } from "@/lib/criteria";
import { useKeptForm } from "@/lib/use-kept-form";

const LABELS = ["", "bad", "meh", "ok", "good", "great"];

const REQUIRED = [...CRITERIA.map((c) => c.key), "difficulty"] as string[];

// Native "required" bubbles can't anchor to visually-hidden radios, so a
// skipped question used to make Submit silently do nothing. We validate
// ourselves and point at exactly what's missing.
function Question({
  name,
  missing,
  children,
  prompt = "↑ PICK ONE",
}: {
  name: string;
  missing: boolean;
  children: React.ReactNode;
  prompt?: string;
}) {
  return (
    <fieldset
      data-question={name}
      aria-invalid={missing}
      className={`space-y-2 ${missing ? "bg-signal/5 outline-3 outline-offset-4 outline-signal outline-solid" : ""}`}
    >
      {children}
      {missing && (
        <p id={`${name}-missing`} className="font-pixel text-[9px] text-signal">
          {prompt}
        </p>
      )}
    </fieldset>
  );
}

function PixelRating({ name, label, hint, missing }: { name: string; label: string; hint: string; missing: boolean }) {
  return (
    <Question name={name} missing={missing}>
      <legend className="label">{label}</legend>
      <p className="text-sm text-ink/70">{hint}</p>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer">
            <input type="radio" name={name} value={n} className="peer sr-only" />
            <span className="flex h-12 w-12 flex-col items-center justify-center border-[3px] border-ink bg-white font-pixel text-xs shadow-pixel-sm transition peer-checked:translate-x-[2px] peer-checked:translate-y-[2px] peer-checked:bg-acm peer-checked:text-white peer-checked:shadow-none peer-focus-visible:outline-3 peer-focus-visible:outline-amber hover:bg-sky">
              {n}
              <span className="font-term text-sm leading-none">{LABELS[n]}</span>
            </span>
          </label>
        ))}
      </div>
    </Question>
  );
}

export function ReviewForm({ code }: { code: string }) {
  // Keeps the student's answers if the server says "session expired" or "lecture full".
  const [state, submit, pending] = useKeptForm(submitReview, {});
  const dialog = useRef<HTMLDialogElement>(null);
  const [missing, setMissing] = useState<string[]>([]);

  function checkBeforeSubmit(e: React.FormEvent<HTMLFormElement>) {
    const data = new FormData(e.currentTarget);
    const gaps = [
      ...REQUIRED.filter((name) => !data.get(name)),
      ...COMMENTS.filter((c) => commentIssue(String(data.get(c.key) ?? ""))).map((c) => c.key),
    ];
    setMissing(gaps);
    if (gaps.length) {
      e.preventDefault();
      e.currentTarget
        .querySelector(`[data-question="${gaps[0]}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    submit(e);
  }

  useEffect(() => {
    if (state.duplicate) dialog.current?.showModal();
  }, [state]);

  return (
    <form
      onSubmit={checkBeforeSubmit}
      onChange={(e) => {
        const target = e.target as EventTarget & { name?: string; value?: string };
        const name = target.name ?? "";
        // A written answer clears its warning once it's long enough; a rating as soon as it's picked.
        const isComment = COMMENTS.some((c) => c.key === name);
        if (missing.includes(name) && (!isComment || !commentIssue(target.value))) setMissing(missing.filter((m) => m !== name));
      }}
      noValidate
      className="space-y-6"
    >
      <input type="hidden" name="code" value={code} />

      <Window title="RATE.EXE" bodyClassName="space-y-6 p-5">
        {CRITERIA.map((c) => (
          <PixelRating key={c.key} name={c.key} label={c.label} hint={c.hint} missing={missing.includes(c.key)} />
        ))}

        <Question name="difficulty" missing={missing.includes("difficulty")}>
          <legend className="label">Difficulty for you</legend>
          <div className="flex flex-wrap gap-2">
            {DIFFICULTY.map((d) => (
              <label key={d.key} className="cursor-pointer">
                <input type="radio" name="difficulty" value={d.key} className="peer sr-only" />
                <span className="block border-[3px] border-ink bg-white px-3 py-2 font-pixel text-[10px] shadow-pixel-sm peer-checked:bg-grape peer-checked:text-white peer-checked:shadow-none peer-focus-visible:outline-3 peer-focus-visible:outline-amber hover:bg-sky">
                  {d.label}
                </span>
              </label>
            ))}
          </div>
        </Question>
      </Window>

      <Window title="NOTES.TXT" bodyClassName="paper-lines space-y-4 p-5">
        {COMMENTS.map((c) => (
          <Question key={c.key} name={c.key} missing={missing.includes(c.key)} prompt={`↑ WRITE AT LEAST ${COMMENT_MIN} CHARACTERS`}>
            <label htmlFor={c.key} className="label block">
              {c.label} <span className="text-signal">(required)</span>
            </label>
            <p id={`${c.key}-hint`} className="text-sm text-ink/70">
              {c.hint}
            </p>
            <textarea
              id={c.key}
              name={c.key}
              rows={3}
              required
              minLength={COMMENT_MIN}
              maxLength={COMMENT_MAX}
              aria-invalid={missing.includes(c.key)}
              aria-describedby={`${c.key}-hint${missing.includes(c.key) ? ` ${c.key}-missing` : ""}`}
              className="field"
            />
          </Question>
        ))}
        <p className="font-term text-lg text-ink/70">
          Tip: don&apos;t write your name or anything that identifies you — comments are shared with the trainer.
        </p>
      </Window>

      {missing.length > 0 && (
        <p role="alert" className="crt px-4 py-3 text-xl !text-amber">
          ! {missing.length} answer{missing.length > 1 ? "s" : ""} still missing (marked in red above). Every rating and both written answers are needed.
        </p>
      )}

      {state.error && (
        <p role="alert" className="crt px-4 py-3 text-xl !text-amber">
          ! {state.error}
          {state.needsCode && (
            <Link href={`/r/${code}`} className="ml-2 underline">enter code ▶</Link>
          )}
        </p>
      )}

      <button className="btn w-full text-sm" disabled={pending}>
        {pending ? "SENDING…" : "SUBMIT REVIEW ▶"}
      </button>

      <dialog
        ref={dialog}
        aria-labelledby="dup-title"
        className="m-auto w-[min(28rem,calc(100%-2rem))] bg-transparent p-0 backdrop:bg-navy/70"
      >
        <Window title="ALREADY_SENT.LOG" bodyClassName="flex flex-col items-center p-5 text-center">
          <Pxl mood="wow" size={96} />
          <div id="dup-title" className="mt-4">
            <AlreadyReviewedMessage />
          </div>
          <Link href="/" className="btn mt-5">OK ▶</Link>
        </Window>
      </dialog>
    </form>
  );
}
