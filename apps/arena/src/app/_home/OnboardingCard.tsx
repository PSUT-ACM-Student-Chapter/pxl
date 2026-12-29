"use client";

import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { Badge, Button, ButtonLink, buttonClasses } from "@/components/ui";
import {
  cancelCheck,
  confirmCheck,
  pollHandleCheck,
  saveOnboardingProfile,
  startCheck,
  type FormState,
} from "@/app/me/actions";

export type OnboardingActiveCheck = {
  handle: string;
  contestId: number;
  problemIndex: string;
  problemName: string;
  problemUrl: string;
  expiresAtMs: number;
  expiresLabel: string;
};

export type OnboardingTrackOption = {
  slug: string;
  name: string;
  level: number;
};

export type OnboardingCardProps = {
  userId: string;
  firstName: string;
  initialDismissed: boolean;
  activeCheck: OnboardingActiveCheck | null;
  expiredCheckHandle: string | null;
  batch: number | null;
  inferredBatch: number | null;
  batchYears: number[];
  enrolledTrackSlug: string | null;
  tracks: OnboardingTrackOption[];
  hasDiscord: boolean;
  discordOAuthReady: boolean;
  discordInviteUrl: string | null;
};

type StepId = 1 | 2 | 3;

const POLL_INTERVAL_MS = 15_000;
const MAX_AUTO_POLLS = 20;
const DISMISS_COOKIE = "pxl_onboarding_dismissed";
const DISMISS_MAX_AGE_SEC = 60 * 60 * 24 * 30;

function storageKey(userId: string) {
  return `pxl:onboarding:v1:${userId}`;
}

function readSkipped(userId: string): StepId[] {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { skipped?: unknown };
    return Array.isArray(parsed.skipped)
      ? parsed.skipped.filter((x): x is StepId => x === 1 || x === 2 || x === 3)
      : [];
  } catch {
    return [];
  }
}

function writeSkipped(userId: string, skipped: StepId[]) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify({ skipped }));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function setDismissCookie(userId: string | null) {
  try {
    const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    if (userId) {
      document.cookie = `${DISMISS_COOKIE}=${encodeURIComponent(userId)}; Path=/; Max-Age=${DISMISS_MAX_AGE_SEC}; SameSite=Lax${secure}`;
    } else {
      document.cookie = `${DISMISS_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    }
  } catch {
    // Ignore cookie write failures.
  }
}

/**
 * Calm, skippable 3-step first-time student onboarding card shown on Home
 * for signed-in students who have not verified a Codeforces handle yet.
 */
export function OnboardingCard({
  userId,
  firstName,
  initialDismissed,
  activeCheck,
  expiredCheckHandle,
  batch,
  inferredBatch,
  batchYears,
  enrolledTrackSlug,
  tracks,
  hasDiscord,
  discordOAuthReady,
  discordInviteUrl,
}: OnboardingCardProps) {
  const router = useRouter();
  const [dismissed, setDismissed] = useState(initialDismissed);
  const [skipped, setSkipped] = useState<StepId[]>([]);
  const [activeStep, setActiveStep] = useState<StepId>(1);
  const [selectedTrack, setSelectedTrack] = useState<string>(enrolledTrackSlug ?? "");
  const [trackTouched, setTrackTouched] = useState(false);
  const [batchSaved, setBatchSaved] = useState<number | null>(batch);
  const [step2Notice, setStep2Notice] = useState<string | null>(null);
  const [autoPollOn, setAutoPollOn] = useState(true);
  const [pollNote, setPollNote] = useState<string | null>(null);
  const [pollBusy, setPollBusy] = useState(false);
  const [cancelPending, startCancelTransition] = useTransition();
  const pollCountRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const hydratedUserRef = useRef<string | null>(null);

  const activeCheckKey = activeCheck ? `${activeCheck.handle}:${activeCheck.expiresAtMs}` : "";
  const activeCheckExpiresAtMs = activeCheck?.expiresAtMs ?? 0;

  // Reset poll controls whenever a fresh verification check begins (render-time state reset).
  const [prevCheckKey, setPrevCheckKey] = useState(activeCheckKey);
  if (activeCheckKey !== prevCheckKey) {
    setPrevCheckKey(activeCheckKey);
    if (activeCheckKey) {
      setAutoPollOn(true);
      setPollNote(null);
    }
  }

  const [startState, startAction] = useActionState<FormState, FormData>(startCheck, undefined);
  const [confirmState, confirmAction] = useActionState<FormState, FormData>(async () => confirmCheck(), undefined);
  const [step2State, step2Action] = useActionState<FormState, FormData>(async (prev, form) => {
    const res = await saveOnboardingProfile(prev, form);
    if (res?.ok) {
      const b = Number(form.get("batch"));
      if (Number.isInteger(b)) setBatchSaved(b);
      setTrackTouched(false);
      setStep2Notice(res.ok);
      setActiveStep(3);
    }
    return res;
  }, undefined);

  const step1Done = false; // Card unmounts automatically once cfHandle is verified.
  const step2Done = batchSaved != null;
  const step3Done = hasDiscord;
  const doneCount = Number(step1Done) + Number(step2Done) + Number(step3Done);

  // Hydrate per-user skipped steps once per userId (prevents external prop updates jumping activeStep mid-edit).
  useEffect(() => {
    if (hydratedUserRef.current === userId) return;
    hydratedUserRef.current = userId;
    const t = setTimeout(() => {
      const loaded = readSkipped(userId);
      setSkipped(loaded);
      if (loaded.includes(1) && !step2Done && !loaded.includes(2)) {
        setActiveStep(2);
      } else if (loaded.includes(1) && (step2Done || loaded.includes(2)) && !step3Done && !loaded.includes(3)) {
        setActiveStep(3);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [userId, step2Done, step3Done]);

  const dismissCard = useCallback(() => {
    setDismissed(true);
    setDismissCookie(userId);
  }, [userId]);

  const resumeCard = useCallback(() => {
    setDismissed(false);
    setDismissCookie(null);
    setSkipped([]);
    writeSkipped(userId, []);
    setActiveStep(1);
  }, [userId]);

  const skipStep = useCallback(
    (step: StepId) => {
      const nextSkipped = skipped.includes(step) ? skipped : [...skipped, step];
      setSkipped(nextSkipped);
      writeSkipped(userId, nextSkipped);

      const unhandled: StepId[] = [];
      if (!step1Done && !nextSkipped.includes(1)) unhandled.push(1);
      if (!step2Done && !nextSkipped.includes(2)) unhandled.push(2);
      if (!step3Done && !nextSkipped.includes(3)) unhandled.push(3);

      if (unhandled.length === 0) {
        setDismissed(true);
        setDismissCookie(userId);
      } else {
        const after = unhandled.find((id) => id > step) ?? unhandled[0];
        setActiveStep(after);
      }
    },
    [skipped, step1Done, step2Done, step3Done, userId],
  );

  // Gentle 15-second auto-check while a Codeforces verification check is active and the tab is visible.
  useEffect(() => {
    if (!activeCheckKey || !autoPollOn || dismissed) return;
    pollCountRef.current = 0;

    let cancelled = false;
    const runPoll = async () => {
      if (cancelled || pollInFlightRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (Date.now() > activeCheckExpiresAtMs + 60_000) {
        setPollNote("Verification window expired — start a fresh check below.");
        setAutoPollOn(false);
        return;
      }
      if (pollCountRef.current >= MAX_AUTO_POLLS) {
        setPollNote("Auto-check paused after 5 minutes. Press Check now once you submit.");
        setAutoPollOn(false);
        return;
      }
      pollInFlightRef.current = true;
      pollCountRef.current += 1;
      setPollBusy(true);
      try {
        const res = await pollHandleCheck();
        if (cancelled) return;
        if (res.status === "verified") {
          setPollNote(res.message);
          setAutoPollOn(false);
          setDismissCookie(null);
          router.refresh();
        } else if (res.status === "judging") {
          setPollNote("Submission detected — Codeforces is judging it now…");
        } else if (res.status === "expired" || res.status === "no_check" || res.status === "taken") {
          setPollNote(res.message);
          setAutoPollOn(false);
          router.refresh();
        } else if (res.status === "cf_down") {
          setPollNote("Codeforces is slow right now — will retry automatically.");
        } else if (res.status === "throttled") {
          setPollNote("Auto-checking queued — press Check now anytime.");
        } else {
          setPollNote("Waiting for your compile-error submission…");
        }
      } catch {
        if (!cancelled) setPollNote("Couldn't reach Arena — press Check now to retry.");
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled) setPollBusy(false);
      }
    };

    const timer = window.setInterval(runPoll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeCheckKey, activeCheckExpiresAtMs, autoPollOn, dismissed, router]);

  if (dismissed) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-line-soft bg-surface px-4 py-2.5 text-sm">
        <p className="text-ink/85">
          <span className="font-semibold text-title">Welcome, {firstName}.</span> Finish setting up your Codeforces handle and batch to unlock scoreboards, Daily Gud &amp; Duels.
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={resumeCard}>
          Resume 3-step setup →
        </Button>
      </div>
    );
  }

  const steps: { id: StepId; short: string; done: boolean; optional?: boolean }[] = [
    { id: 1, short: "Verify Codeforces", done: step1Done },
    { id: 2, short: "Batch & Track", done: step2Done },
    { id: 3, short: "Discord", done: step3Done, optional: true },
  ];

  const defaultBatchValue = batchSaved ?? inferredBatch ?? "";

  return (
    <Window
      title={`Quick Setup · ${doneCount}/3`}
      barRight={
        <button
          type="button"
          onClick={dismissCard}
          aria-label="Hide setup checklist"
          className="cursor-pointer rounded-[2px] px-2.5 py-1 font-sans text-xs font-semibold text-ink/75 transition-colors hover:bg-subtle hover:text-title focus-visible:outline-2 focus-visible:outline-amber"
        >
          Hide
        </button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink/85">
          Welcome to PXL Arena, <strong className="text-title">{firstName}</strong>. Three quick steps get you onto the scoreboards and training tracks:
        </p>

        {step2Notice && (
          <div role="status" aria-live="polite">
            <Flash kind="ok">{step2Notice}</Flash>
          </div>
        )}

        {/* 3-step horizontal selector */}
        <ol className="grid gap-2 sm:grid-cols-3" aria-label="Setup steps">
          {steps.map((s) => {
            const isCurrent = activeStep === s.id;
            const isSkipped = !s.done && skipped.includes(s.id);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => setActiveStep(s.id)}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[2px] border-2 px-3 py-2 text-left transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                    isCurrent
                      ? "border-acm bg-sky/35 text-title"
                      : s.done
                        ? "border-line-soft bg-phosphor/15 text-title hover:border-line"
                        : "border-line-soft bg-subtle text-ink/85 hover:border-line hover:bg-surface"
                  }`}
                >
                  <span
                    className={`grid h-6 w-6 shrink-0 place-items-center rounded-[2px] border-2 border-line font-pixel text-[9px] ${
                      s.done
                        ? "bg-phosphor text-console"
                        : isCurrent
                          ? "bg-acm text-white"
                          : "bg-surface text-ink"
                    }`}
                  >
                    {s.done ? "✓" : s.id}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold">{s.short}</span>
                    <span className="block text-[11px] text-ink/65">
                      {s.done ? "Done" : isSkipped ? "Skipped" : s.optional ? "Optional" : "Required"}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        {/* Active step panel */}
        <div className="rounded-[2px] border-2 border-line-soft bg-surface p-4">
          {activeStep === 1 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-pixel text-xs text-title">1. Link &amp; Verify Codeforces Handle</p>
                {activeCheck && <Badge tone="info">Checking @{activeCheck.handle}</Badge>}
              </div>

              {activeCheck ? (
                <div className="space-y-3 text-sm">
                  <p className="text-ink/85">
                    Prove <strong className="text-title">{activeCheck.handle}</strong> is yours with one quick compile error (zero effect on your rating):
                  </p>
                  <ol className="list-decimal space-y-2 pl-5 text-ink/90">
                    <li>
                      Open{" "}
                      <a
                        href={activeCheck.problemUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="font-semibold text-acm-dark underline hover:text-title"
                      >
                        {activeCheck.contestId}
                        {activeCheck.problemIndex} · {activeCheck.problemName} ↗
                      </a>{" "}
                      logged in as <strong>{activeCheck.handle}</strong>.
                    </li>
                    <li>
                      Submit anything that doesn&apos;t compile:
                      <span className="mt-1.5 flex flex-wrap items-center gap-2">
                        <code className="rounded-[2px] border border-line-soft bg-subtle px-2 py-0.5 font-mono text-xs text-title">
                          hello pxl
                        </code>
                        <CopyButton text="hello pxl" label="Copy snippet" className="chip text-xs" />
                      </span>
                    </li>
                    <li>
                      Submit before <strong>{activeCheck.expiresLabel}</strong> (Amman time) — PXL checks automatically or whenever you click below.
                    </li>
                  </ol>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <form action={confirmAction}>
                      <SubmitButton pendingText="Checking Codeforces…">
                        ✓ I submitted it — check now
                      </SubmitButton>
                    </form>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={cancelPending}
                      onClick={() =>
                        startCancelTransition(async () => {
                          await cancelCheck();
                          setPollNote(null);
                        })
                      }
                    >
                      {cancelPending ? "Canceling…" : "Use another handle"}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-line-soft bg-subtle px-3 py-2 text-xs text-ink/80">
                    <span role="status" aria-live="polite" className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className={`inline-block h-2 w-2 rounded-full ${
                          autoPollOn ? (pollBusy ? "bg-amber animate-pulse" : "bg-phosphor") : "bg-ink/35"
                        }`}
                      />
                      {pollNote ?? (autoPollOn ? "Auto-checking every 15s while this tab is open" : "Auto-check paused")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAutoPollOn((v) => !v)}
                      className="cursor-pointer rounded-[2px] px-1.5 py-1 font-semibold text-acm-dark underline hover:text-title focus-visible:outline-2 focus-visible:outline-amber"
                    >
                      {autoPollOn ? "Pause" : "Resume auto-check"}
                    </button>
                  </div>

                  {confirmState?.error && <Flash>{confirmState.error}</Flash>}
                  {confirmState?.ok && <Flash kind="ok">{confirmState.ok}</Flash>}
                </div>
              ) : (
                <div className="space-y-3 text-sm">
                  {expiredCheckHandle && (
                    <Flash>Your previous check for {expiredCheckHandle} expired. Start a fresh one below.</Flash>
                  )}
                  <p className="text-ink/85">
                    Enter your Codeforces handle to unlock Daily Gud, Gitgud quests, Duels, and PSUT scoreboards.
                  </p>
                  <form action={startAction} className="space-y-2.5">
                    <label className="label block" htmlFor="onboarding-cf-handle">
                      Codeforces handle
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id="onboarding-cf-handle"
                        name="handle"
                        required
                        defaultValue={expiredCheckHandle ?? ""}
                        placeholder="e.g. tourist"
                        autoComplete="off"
                        className="field min-w-48 flex-1"
                      />
                      <SubmitButton pendingText="Starting…">Start verification ▶</SubmitButton>
                    </div>
                    {startState?.error && <Flash>{startState.error}</Flash>}
                  </form>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-ink/75">
                    <span>
                      New to Codeforces?{" "}
                      <a
                        href="https://codeforces.com/register"
                        target="_blank"
                        rel="noreferrer noopener"
                        className="font-semibold text-acm-dark underline hover:text-title"
                      >
                        Create a free account ↗
                      </a>
                    </span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => skipStep(1)}>
                      Skip step
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeStep === 2 && (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-pixel text-xs text-title">2. Pick University Batch &amp; Training Track</p>
                {step2Done && <Badge tone="success">Batch {batchSaved} ✓</Badge>}
              </div>
              <p className="text-ink/85">
                Choose the year you joined PSUT for your batch scoreboard, plus an optional training track for weekly lectures and problem sheets.
              </p>
              <form action={step2Action} className="space-y-4">
                <div>
                  <label className="label block" htmlFor="onboarding-batch">
                    University batch (intake year)
                  </label>
                  <select
                    id="onboarding-batch"
                    name="batch"
                    required
                    defaultValue={defaultBatchValue}
                    className="field mt-1 max-w-48"
                  >
                    <option value="" disabled>
                      Pick your batch
                    </option>
                    {batchYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                  {inferredBatch != null && batchSaved == null && (
                    <p className="mt-1 text-xs text-ink/70">Pre-filled from your PSUT email — change if needed.</p>
                  )}
                </div>

                {tracks.length > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="label">Training track (optional)</legend>
                    <input type="hidden" name="track" value={selectedTrack} />
                    <input type="hidden" name="trackTouched" value={trackTouched ? "1" : "0"} />
                    <div className="flex flex-wrap gap-2">
                      {tracks.map((tr) => {
                        const active = selectedTrack === tr.slug;
                        return (
                          <button
                            key={tr.slug}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setTrackTouched(true);
                              setSelectedTrack(active ? "" : tr.slug);
                            }}
                            className={`cursor-pointer rounded-[2px] border-2 px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-amber ${
                              active
                                ? "border-acm bg-acm text-white"
                                : "border-line-soft bg-subtle text-ink hover:border-line hover:bg-surface"
                            }`}
                          >
                            L{tr.level} · {tr.name}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <SubmitButton pendingText="Saving…">Save &amp; continue ▶</SubmitButton>
                  <Button type="button" variant="ghost" size="sm" onClick={() => skipStep(2)}>
                    Skip step
                  </Button>
                </div>
                {step2State?.error && <Flash>{step2State.error}</Flash>}
              </form>
            </div>
          )}

          {activeStep === 3 && (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-pixel text-xs text-title">3. Optional: Connect Discord</p>
                {step3Done && <Badge tone="success">Connected ✓</Badge>}
              </div>

              {step3Done ? (
                <div className="space-y-3">
                  <Flash kind="ok">✓ Your Discord account is connected for duel invites, round alerts, and /rank.</Flash>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setActiveStep(1)}>
                    Back to Step 1 (Verify Codeforces) →
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-ink/85">
                    Link Discord to get DM alerts for duels, training sheets, and contests — or skip and connect anytime in Settings.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {discordOAuthReady ? (
                      <a
                        href={`/auth/discord?src=onboarding&next=${encodeURIComponent("/")}`}
                        className={buttonClasses({ variant: "primary", size: "sm" })}
                      >
                        <span aria-hidden>💬</span> Connect Discord (1 click) <span aria-hidden>→</span>
                      </a>
                    ) : discordInviteUrl ? (
                      <ButtonLink href={discordInviteUrl} external target="_blank" variant="primary" size="sm">
                        <span aria-hidden>💬</span> Join PSUT ACM Discord ↗
                      </ButtonLink>
                    ) : null}
                    {discordOAuthReady && discordInviteUrl && (
                      <ButtonLink href={discordInviteUrl} external target="_blank" variant="secondary" size="sm">
                        Join PSUT ACM Discord ↗
                      </ButtonLink>
                    )}
                    <Button type="button" variant="ghost" size="sm" onClick={() => skipStep(3)}>
                      Skip step
                    </Button>
                  </div>
                  {!discordOAuthReady && (
                    <p className="text-xs text-ink/70">
                      Join the club Discord server and run <code className="bg-subtle px-1">/link</code> in{" "}
                      <code className="bg-subtle px-1">#arena</code> to connect your account.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Window>
  );
}
