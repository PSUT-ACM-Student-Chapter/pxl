"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

const CODE_RE = /^[A-Za-z0-9_-]{2,64}$/;

/**
 * Contestant-by-default quick entry form on `judge.psutacm.com/`.
 * Teams enter their short contest code (or scan a QR code) to jump directly into
 * the contest login; judges can flip the radio pill to enter via `/c/<code>/judge`.
 */
export function PortalJoinForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [role, setRole] = useState<"contestant" | "judge">("contestant");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const clean = code.trim();
    if (!clean) {
      setError("Enter a contest code (for example: PSUT26).");
      return;
    }
    if (!CODE_RE.test(clean)) {
      setError("Contest codes use letters, numbers, hyphens, or underscores only.");
      return;
    }
    setError(null);
    const encoded = encodeURIComponent(clean);
    const dest = role === "judge" ? `/c/${encoded}/judge` : `/c/${encoded}`;
    startTransition(() => {
      router.push(dest);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      <fieldset className="flex flex-wrap items-center gap-2 border-0 p-0 m-0">
        <legend className="sr-only">Entry role</legend>
        <label
          className={`inline-flex min-h-9 cursor-pointer items-center border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-amber ${
            role === "contestant"
              ? "border-control bg-acm-dark text-white shadow-[2px_2px_0_0_var(--color-shadow)] dark:text-console"
              : "border-control bg-surface text-ink hover:bg-panel"
          }`}
        >
          <input
            type="radio"
            name="portal-entry-role"
            value="contestant"
            checked={role === "contestant"}
            onChange={() => setRole("contestant")}
            className="sr-only"
          />
          Contestant / Team
        </label>
        <label
          className={`inline-flex min-h-9 cursor-pointer items-center border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-amber ${
            role === "judge"
              ? "border-control bg-acm-dark text-white shadow-[2px_2px_0_0_var(--color-shadow)] dark:text-console"
              : "border-control bg-surface text-ink hover:bg-panel"
          }`}
        >
          <input
            type="radio"
            name="portal-entry-role"
            value="judge"
            checked={role === "judge"}
            onChange={() => setRole("judge")}
            className="sr-only"
          />
          Judge / Volunteer
        </label>
      </fieldset>

      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="portal-contest-code" className="sr-only">
          Contest short code
        </label>
        <input
          id="portal-contest-code"
          type="text"
          value={code}
          disabled={isPending}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "portal-contest-code-error" : undefined}
          onChange={(e) => {
            setCode(e.target.value);
            if (error) setError(null);
          }}
          placeholder={role === "contestant" ? "Enter contest code (e.g. PSUT26)" : "Enter judge room code"}
          autoComplete="off"
          spellCheck={false}
          className="field flex-1 font-mono text-base uppercase placeholder:normal-case disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={isPending}
          aria-busy={isPending}
          className="btn min-h-11 shrink-0 text-[10px]"
        >
          {isPending ? "OPENING…" : role === "contestant" ? "JOIN CONTEST →" : "OPEN JUDGE ENTRY →"}
        </button>
      </div>

      {error && (
        <p id="portal-contest-code-error" role="alert" className="font-mono text-xs font-bold text-signal">
          {error}
        </p>
      )}
    </form>
  );
}
