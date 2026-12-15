"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Flash } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { OnboardingCatGuide } from "@/components/OnboardingCatGuide";
import { PushToggle } from "@/components/PushToggle";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { welcomeHref, type OnboardingNotifPreset, type WelcomeStep } from "@/lib/onboarding-rules";
import {
  logOnboardingClientEvent,
  welcomeCancelCfCheck,
  welcomeConfirmCfCheck,
  welcomeConnectApiKey,
  welcomeFinish,
  welcomeSaveStep2,
  welcomeSkipStep,
  welcomeStartCfCheck,
  type WelcomeFormState,
} from "./actions";

export type WelcomeWizardProps = {
  step: WelcomeStep;
  next: string | null;
  discordBanner: string | null;
  user: {
    name: string;
    email: string;
    cfHandle: string | null;
    cfRating: number | null;
    discordId: string | null;
    cfApiKeyConnected: boolean;
    batch: number | null;
    inferredBatch: number | null;
    hidden: boolean;
    initialPreset: OnboardingNotifPreset;
  };
  check: {
    handle: string;
    contestId: number;
    problemIndex: string;
    problemName: string;
    problemUrl: string;
    expiresLabel: string;
    live: boolean;
  } | null;
  checkMinutes: number;
  discordInviteUrl: string | null;
  vapidKey: string | null;
  years: number[];
};

const STEPS: { num: WelcomeStep; short: string; label: string }[] = [
  { num: 1, short: "ACCOUNTS", label: "Discord & CF" },
  { num: 2, short: "PROFILE", label: "Batch & Alerts" },
  { num: 3, short: "FINISH", label: "Private Solves" },
];

const PRESET_CARDS: {
  id: OnboardingNotifPreset;
  title: string;
  tag: string;
  desc: string;
  channels: string;
}[] = [
  {
    id: "recommended",
    title: "Recommended",
    tag: "DEFAULT",
    desc: "Balanced alerts for duels, training sheets, and contest reminders via Discord DM (with email backup).",
    channels: "In-App · Discord DM · Backup Email",
  },
  {
    id: "all",
    title: "All On",
    tag: "EVERYTHING",
    desc: "Never miss a thing — instant alerts for every duel, sheet, contest, coaching note, and club event across all channels.",
    channels: "In-App · Discord DM · Email",
  },
  {
    id: "quiet",
    title: "Quiet",
    tag: "MINIMAL",
    desc: "Keep things calm — check updates only inside the Arena bell icon and inbox, with no Discord DMs or emails.",
    channels: "In-App Inbox Only",
  },
];

// Dark-mode safe badge styles (semantic contrast in both light & dark themes).
const BADGE_DONE =
  "border border-emerald-600/50 bg-emerald-500/15 text-emerald-900 dark:border-emerald-400/45 dark:bg-emerald-400/15 dark:text-emerald-200";
const BADGE_MUTED = "border border-line/30 bg-surface text-ink/75";
const BADGE_INFO = "border border-acm/50 bg-acm/12 text-title";

export function WelcomeWizard(props: WelcomeWizardProps) {
  const { step, next, discordBanner, user, check, checkMinutes, discordInviteUrl, vapidKey, years } = props;

  const loggedRef = useRef<Set<string>>(new Set());

  // Server action `recordOnboardingEvent` is the single source of truth for both
  // Postgres (`onboarding_events`) and PostHog (`trackServer`) — no double client capture.
  useEffect(() => {
    const key = `step:${step}`;
    if (loggedRef.current.has(key)) return;
    loggedRef.current.add(key);

    if (step === 1 && !loggedRef.current.has("started")) {
      loggedRef.current.add("started");
      void logOnboardingClientEvent("started", 1, { hasNext: Boolean(next) });
    }
    void logOnboardingClientEvent("step_viewed", step);
  }, [step, next]);

  const firstName = user.name.trim().split(/\s+/)[0] || "there";

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-2">
      {/* Compact step progress bar */}
      <nav aria-label="Account setup steps" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-pixel text-[9px] uppercase text-acm">
            STEP {step} OF 3 · {STEPS[step - 1].short}
          </span>
          <span className="text-ink/70">Under a minute · everything is optional</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {STEPS.map((s) => {
            const active = s.num === step;
            const passed = s.num < step;
            return (
              <Link
                key={s.num}
                href={welcomeHref(s.num, next)}
                aria-current={active ? "step" : undefined}
                className={`flex items-center justify-center gap-1.5 border-2 px-2 py-1.5 text-center transition-colors ${
                  active
                    ? "border-line bg-acm text-white shadow-[2px_2px_0_var(--color-shadow)]"
                    : passed
                      ? "border-emerald-600/50 bg-emerald-500/15 text-emerald-900 hover:bg-emerald-500/25 dark:border-emerald-400/45 dark:bg-emerald-400/15 dark:text-emerald-200"
                      : "border-line/30 bg-surface text-ink/75 hover:border-line hover:text-title"
                }`}
              >
                <span className="font-pixel text-[8px]">{passed ? "✓" : s.num}</span>
                <span className="truncate text-xs font-semibold">{s.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {step === 1 && (
        <Step1Accounts
          firstName={firstName}
          next={next}
          discordBanner={discordBanner}
          user={user}
          check={check}
          checkMinutes={checkMinutes}
          discordInviteUrl={discordInviteUrl}
        />
      )}

      {step === 2 && (
        <Step2ProfileAlerts
          next={next}
          user={user}
          vapidKey={vapidKey}
          years={years}
        />
      )}

      {step === 3 && (
        <Step3ApiKeyFinish
          next={next}
          user={user}
        />
      )}
    </div>
  );
}

function Step1Accounts({
  firstName,
  next,
  discordBanner,
  user,
  check,
  checkMinutes,
  discordInviteUrl,
}: {
  firstName: string;
  next: string | null;
  discordBanner: string | null;
  user: WelcomeWizardProps["user"];
  check: WelcomeWizardProps["check"];
  checkMinutes: number;
  discordInviteUrl: string | null;
}) {
  const [startState, startAction] = useActionState<WelcomeFormState, FormData>(welcomeStartCfCheck, undefined);
  const [confirmState, confirmAction] = useActionState<WelcomeFormState, FormData>(welcomeConfirmCfCheck, undefined);

  const bothDone = Boolean(user.discordId && user.cfHandle);
  const eitherDone = Boolean(user.discordId || user.cfHandle);
  const pxlMood = bothDone ? "wow" : eitherDone ? "happy" : check?.live ? "think" : "idle";
  const catPose = bothDone || eitherDone ? "happy" : "sit";

  const catMessage = bothDone
    ? `Awesome, ${firstName}! Both Discord and Codeforces are connected.`
    : check?.live
      ? `Submit anything that doesn't compile — a compile error never hurts your Codeforces rating!`
      : `Welcome, ${firstName}! Connect Discord & Codeforces below — don't have one yet? No stress, you can skip!`;

  const discordReturn = welcomeHref(1, next);

  return (
    <div className="space-y-4">
      <OnboardingCatGuide
        cat="luna"
        pose={catPose}
        outfit="scarf"
        pxlMood={pxlMood}
        message={catMessage}
        tip="A compile error on Codeforces never affects your rating or stats — and linking Discord takes just 1 click!"
      />

      <Window title="STEP_1_ACCOUNTS.EXE">
        <div className="space-y-5">
          {/* 1. Discord (top: instant 1-click win) */}
          <section className="space-y-2.5 border-b-2 border-line/20 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-pixel text-[10px] uppercase text-title">1. CONNECT DISCORD</h2>
              <span className={`px-2 py-0.5 font-pixel text-[8px] ${user.discordId ? BADGE_DONE : BADGE_MUTED}`}>
                {user.discordId ? "CONNECTED ✓" : "OPTIONAL · 1 CLICK"}
              </span>
            </div>

            {discordBanner === "linked" && (
              <Flash kind="ok">✓ Discord connected! PXL can now DM you for duels, sheets &amp; contests.</Flash>
            )}
            {discordBanner === "setup" && (
              <Flash>
                1-click Discord connect isn&apos;t available right now. Join the PSUT ACM Discord and type{" "}
                <code>/link</code> in <code>#arena</code> anytime.
              </Flash>
            )}
            {discordBanner === "error" && (
              <Flash>Couldn&apos;t finish Discord connect. Try again or skip for now.</Flash>
            )}

            {user.discordId ? (
              <p className="text-sm text-ink/85">
                ✓ Your Discord is linked — you&apos;ll get instant DM alerts and PXL bot commands (
                <code className="bg-surface px-1">/rank</code>, <code className="bg-surface px-1">/profile</code>).
              </p>
            ) : (
              <div className="space-y-2.5">
                <p className="text-sm text-ink/85">
                  Get instant DM alerts for duels, training sheets, and contests — plus club bot commands.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/auth/discord?src=onboarding&next=${encodeURIComponent(discordReturn)}`}
                    className="btn inline-flex"
                  >
                    💬 CONNECT DISCORD (1 CLICK) ▶
                  </a>
                  {discordInviteUrl && (
                    <a
                      href={discordInviteUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="btn btn-ghost inline-flex"
                    >
                      JOIN PSUT ACM DISCORD ↗
                    </a>
                  )}
                </div>
                <p className="text-xs text-ink/70">
                  Or type <code className="bg-surface px-1">/link</code> in{" "}
                  <code className="bg-surface px-1">#arena</code> on Discord. Don&apos;t have Discord?{" "}
                  <a
                    href="https://discord.com/register"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="font-semibold text-acm underline"
                  >
                    Create a free account ↗
                  </a>{" "}
                  or skip for now.
                </p>
              </div>
            )}
          </section>

          {/* 2. Codeforces */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-pixel text-[10px] uppercase text-title">2. LINK CODEFORCES</h2>
              <span className={`px-2 py-0.5 font-pixel text-[8px] ${user.cfHandle ? BADGE_DONE : BADGE_INFO}`}>
                {user.cfHandle ? "VERIFIED ✓" : "RECOMMENDED · 30 SEC"}
              </span>
            </div>

            {user.cfHandle && !check ? (
              <p className="text-sm">
                ✓ Linked as <Handle handle={user.cfHandle} rating={user.cfRating} /> — your solves &amp; rating are
                syncing in the background!
              </p>
            ) : check?.live ? (
              <div className="space-y-3 border-2 border-line bg-surface p-3.5">
                <p className="font-term text-lg text-title">
                  &gt; prove <strong>{check.handle}</strong> is yours:
                </p>
                <ol className="list-decimal space-y-2 pl-5 text-sm">
                  <li>
                    Log in to Codeforces as <strong>{check.handle}</strong>.
                  </li>
                  <li>
                    Open{" "}
                    <a
                      href={check.problemUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-acm underline"
                    >
                      {check.contestId}
                      {check.problemIndex} · {check.problemName} ↗
                    </a>{" "}
                    and submit anything that <strong>doesn&apos;t compile</strong>:
                    <span className="mt-1.5 flex flex-wrap items-center gap-2">
                      <code className="border border-line/30 bg-panel px-2 py-0.5 font-mono text-xs text-title">
                        hello pxl
                      </code>
                      <CopyButton text="hello pxl" label="📋 COPY SNIPPET" className="chip text-xs" />
                    </span>
                  </li>
                  <li>
                    Come back and press the button before <strong>{check.expiresLabel}</strong> (Amman time).
                  </li>
                </ol>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <form action={confirmAction}>
                    <SubmitButton pendingText="CHECKING CODEFORCES…">✓ I SUBMITTED IT</SubmitButton>
                  </form>
                  <form action={welcomeCancelCfCheck}>
                    <SubmitButton pendingText="…" className="btn btn-ghost">
                      CANCEL
                    </SubmitButton>
                  </form>
                </div>
                {confirmState?.error && <Flash>{confirmState.error}</Flash>}
                {confirmState?.ok && <Flash kind="ok">{confirmState.ok}</Flash>}
              </div>
            ) : (
              <div className="space-y-2.5">
                {check && <Flash>Your last check expired. Enter your handle again.</Flash>}
                <p className="text-sm text-ink/85">
                  <strong>You&apos;ll use Codeforces a lot in PSUT ACM</strong> — it powers training sheets, Daily Gud,
                  Duels, club contests, and leaderboards ({checkMinutes}-min compile-error check).
                </p>
                <form action={startAction} className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <input
                      id="welcome-cf-handle"
                      name="handle"
                      required
                      defaultValue={check?.handle ?? ""}
                      placeholder="Your Codeforces handle (e.g. tourist)"
                      autoComplete="off"
                      className="field min-w-48 flex-1"
                    />
                    <SubmitButton pendingText="…" className="btn shrink-0">
                      VERIFY ▶
                    </SubmitButton>
                  </div>
                  {startState?.error && <Flash>{startState.error}</Flash>}
                </form>
                <p className="text-xs text-ink/70">
                  New to Codeforces?{" "}
                  <a
                    href="https://codeforces.com/register"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="font-semibold text-acm underline"
                  >
                    Create a free account in 1 min ↗
                  </a>{" "}
                  — or skip for now and browse Training, Events &amp; the IDE right away.
                </p>
              </div>
            )}
          </section>

          {/* Footer navigation */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-line/20 pt-4">
            <form action={welcomeSkipStep}>
              <input type="hidden" name="step" value="1" />
              {next && <input type="hidden" name="next" value={next} />}
              <SubmitButton pendingText="…" className="btn btn-ghost">
                {eitherDone ? "SKIP REST →" : "SKIP FOR NOW →"}
              </SubmitButton>
            </form>

            <Link href={welcomeHref(2, next)} className="btn">
              NEXT: BATCH &amp; ALERTS ▶
            </Link>
          </div>
        </div>
      </Window>
    </div>
  );
}

function Step2ProfileAlerts({
  next,
  user,
  vapidKey,
  years,
}: {
  next: string | null;
  user: WelcomeWizardProps["user"];
  vapidKey: string | null;
  years: number[];
}) {
  const [state, action] = useActionState<WelcomeFormState, FormData>(welcomeSaveStep2, undefined);
  const [preset, setPreset] = useState<OnboardingNotifPreset>(user.initialPreset);
  const defaultBatch = user.batch ?? user.inferredBatch;
  const wasAutoDetected = Boolean(user.inferredBatch && defaultBatch === user.inferredBatch);

  return (
    <div className="space-y-4">
      <OnboardingCatGuide
        cat="whiskers"
        pose={wasAutoDetected ? "happy" : "sit"}
        outfit="bowtie"
        pxlMood={wasAutoDetected ? "happy" : "idle"}
        message={
          wasAutoDetected
            ? `I spotted batch ${defaultBatch} from your PSUT ID and picked smart alert defaults for you!`
            : "Pick your batch year and how you'd like PXL to reach you — everything here is optional."
        }
        tip="Email is only a backup if Discord isn't linked or working — turn on phone push too so you never miss a duel!"
      />

      <Window title="STEP_2_PROFILE.CFG">
        <div className="space-y-5">
          <form action={action} className="space-y-5">
            {next && <input type="hidden" name="next" value={next} />}
            <input type="hidden" name="preset" value={preset} />

            {/* 1. Batch & Privacy */}
            <section className="space-y-3 border-b-2 border-line/20 pb-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-pixel text-[10px] uppercase text-title" htmlFor="welcome-batch">
                  1. BATCH &amp; PRIVACY
                </label>
                {wasAutoDetected && (
                  <span className={`px-2 py-0.5 font-pixel text-[8px] ${BADGE_DONE}`}>
                    AUTO-FILLED FROM PSUT ID ✓
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  id="welcome-batch"
                  name="batch"
                  defaultValue={defaultBatch ?? ""}
                  className="field max-w-44"
                >
                  <option value="">Not set / Skip</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-ink/75">
                  {wasAutoDetected
                    ? "Detected from your PSUT email — change anytime if needed."
                    : "The year you joined PSUT (puts you on your batch leaderboard)."}
                </span>
              </div>

              <label className="flex items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  name="hidden"
                  defaultChecked={user.hidden}
                  className="mt-0.5 h-4 w-4 accent-acm"
                />
                <span>
                  <strong className="text-title">Hide me from public scoreboards and profiles.</strong>
                  <span className="block text-xs text-ink/70">You still see your own stats and can duel.</span>
                </span>
              </label>
            </section>

            {/* 2. Notifications Preset */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-pixel text-[10px] uppercase text-title">2. NOTIFICATION PRESET</span>
                <span className={`px-2 py-0.5 font-pixel text-[8px] ${BADGE_MUTED}`}>PREFILLED · OPTIONAL</span>
              </div>

              <p className="text-xs text-ink/80">
                Alerts reach you in-app and via Discord DM — your email (<strong>{user.email}</strong>) is only used as
                a backup if Discord isn&apos;t linked or a DM can&apos;t reach you.
              </p>

              <div className="grid grid-cols-1 items-stretch gap-2.5 sm:grid-cols-3">
                {PRESET_CARDS.map((card) => {
                  const selected = preset === card.id;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => setPreset(card.id)}
                      aria-pressed={selected}
                      className={`flex h-full flex-col justify-between gap-2.5 border-2 p-3 text-left transition-all ${
                        selected
                          ? "border-acm bg-acm/12 shadow-[2px_2px_0_var(--color-acm)]"
                          : "border-line/30 bg-surface hover:border-line"
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex min-h-[22px] items-center justify-between gap-1.5">
                          <span className="text-sm font-semibold text-title">{card.title}</span>
                          <span
                            className={`shrink-0 px-1.5 py-0.5 font-pixel text-[7px] ${
                              selected ? "bg-acm text-white" : BADGE_MUTED
                            }`}
                          >
                            {card.tag}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-ink/80">{card.desc}</p>
                      </div>
                      <p className="border-t border-line/15 pt-1.5 text-[11px] font-medium text-ink/65">
                        {card.channels}
                      </p>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-ink/70">
                You can fine-tune individual topics or channels anytime in <strong>Settings → Notifications</strong>.
              </p>
            </section>

            {state?.error && <Flash>{state.error}</Flash>}

            {/* Submit / nav buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-line/20 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={welcomeHref(1, next)} className="btn btn-ghost">
                  ← BACK
                </Link>
                <button type="submit" form="welcome-skip-step-2" className="btn btn-ghost">
                  SKIP →
                </button>
              </div>
              <SubmitButton pendingText="SAVING…">SAVE &amp; NEXT ▶</SubmitButton>
            </div>
          </form>

          {/* 3. Phone & Browser Push Notifications (exact same PushToggle as Notification Settings) */}
          {vapidKey && (
            <section className="space-y-3 border-t-2 border-line/20 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-pixel text-[10px] uppercase text-title">3. PHONE &amp; BROWSER PUSH</span>
                <span className={`px-2 py-0.5 font-pixel text-[8px] ${BADGE_MUTED}`}>OPTIONAL</span>
              </div>

              <PushToggle
                publicKey={vapidKey}
                onEnabled={() => {
                  void logOnboardingClientEvent("push_enabled", 2);
                }}
              />

              <details className="border-2 border-line/25 bg-surface px-3.5 py-2.5 text-xs">
                <summary className="cursor-pointer font-semibold text-title">
                  📱 How to enable push notifications on iPhone, Android &amp; Desktop
                </summary>
                <div className="mt-2.5 space-y-2 border-t border-line/15 pt-2.5 text-ink/80">
                  <p>
                    <strong className="text-title">iPhone / iPad (iOS 16.4+ · Safari required):</strong>
                    <br />
                    1. Open PXL Arena in <strong>Safari</strong> → tap the <strong>Share</strong> button (□↑) →{" "}
                    <strong>Add to Home Screen</strong>.
                    <br />
                    2. Launch the installed <strong>PXL Arena</strong> icon from your Home Screen.
                    <br />
                    3. Tap <strong>ENABLE PUSH</strong> above (or in Settings → Notifications) and tap{" "}
                    <strong>Allow</strong>.
                  </p>
                  <p>
                    <strong className="text-title">Android (Chrome / Edge / Firefox):</strong>
                    <br />
                    Tap <strong>ENABLE PUSH</strong> above and choose <strong>Allow</strong>. You can also install PXL
                    Arena from Chrome&apos;s menu → <em>Add to Home screen</em>.
                  </p>
                  <p>
                    <strong className="text-title">Desktop (Chrome / Edge / Firefox / Safari 16+):</strong>
                    <br />
                    Tap <strong>ENABLE PUSH</strong> above → <strong>Allow</strong>, then click{" "}
                    <strong>SEND TEST</strong> to verify it arrives.
                  </p>
                </div>
              </details>
            </section>
          )}

          <form id="welcome-skip-step-2" action={welcomeSkipStep} className="hidden">
            <input type="hidden" name="step" value="2" />
            {next && <input type="hidden" name="next" value={next} />}
          </form>
        </div>
      </Window>
    </div>
  );
}

function Step3ApiKeyFinish({
  next,
  user,
}: {
  next: string | null;
  user: WelcomeWizardProps["user"];
}) {
  const [state, action] = useActionState<WelcomeFormState, FormData>(welcomeConnectApiKey, undefined);
  const apiConnected = user.cfApiKeyConnected || Boolean(state?.ok);

  return (
    <div className="space-y-4">
      <OnboardingCatGuide
        cat="socks"
        pose={apiConnected || user.cfHandle ? "happy" : "sit"}
        outfit="crown"
        pxlMood={apiConnected || user.cfHandle ? "happy" : "idle"}
        message={
          apiConnected
            ? "Purr-fect! Private group solves are connected — you're 100% ready for PXL Arena!"
            : user.cfHandle
              ? "Last optional step! Connect a read-only Codeforces API key if you want private ACM training sheets counted."
              : "You're all set to explore PXL Arena! You can link Discord or Codeforces anytime from Settings."
        }
        tip="Most students skip the API key at first and add it later once they join an ACM training track."
      />

      <Window title="STEP_3_FINISH.EXE">
        <div className="space-y-5">
          {/* Dark-safe status recap (reflects actual saved state only) */}
          <div className="flex flex-wrap gap-2 border-b-2 border-line/20 pb-4 text-xs">
            <span className={`px-2 py-1 font-semibold ${user.discordId ? BADGE_DONE : BADGE_MUTED}`}>
              {user.discordId ? "✓ Discord linked" : "○ Discord skipped"}
            </span>
            <span className={`px-2 py-1 font-semibold ${user.cfHandle ? BADGE_DONE : BADGE_MUTED}`}>
              {user.cfHandle ? `✓ CF: ${user.cfHandle}` : "○ Codeforces skipped"}
            </span>
            {user.batch != null && (
              <span className={`px-2 py-1 font-semibold ${BADGE_INFO}`}>Batch {user.batch}</span>
            )}
          </div>

          {/* Optional CF API Key */}
          {user.cfHandle ? (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-pixel text-[10px] uppercase text-title">PRIVATE GROUP SOLVES (API KEY)</h2>
                <span className={`px-2 py-0.5 font-pixel text-[8px] ${apiConnected ? BADGE_DONE : BADGE_MUTED}`}>
                  {apiConnected ? "CONNECTED ✓" : "OPTIONAL"}
                </span>
              </div>

              {apiConnected ? (
                <Flash kind="ok">
                  🔑 Key connected! Private ACM group &amp; mashup solves will be counted (problem names stay hidden).
                </Flash>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-ink/85">
                    Codeforces hides solves inside <strong>private groups &amp; mashups</strong> (like ACM training
                    sheets). Add a read-only API key to include them.
                  </p>
                  <ol className="list-decimal space-y-1 pl-5 text-xs text-ink/80">
                    <li>
                      Open{" "}
                      <a
                        href="https://codeforces.com/settings/api"
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-acm underline"
                      >
                        codeforces.com/settings/api ↗
                      </a>{" "}
                      → press <strong>Add API key</strong> (name it &quot;PXL Arena&quot;).
                    </li>
                    <li>Paste the key and secret below (stored encrypted, read-only).</li>
                  </ol>

                  <form action={action} className="space-y-3" autoComplete="off">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="label block" htmlFor="welcome-api-key">
                          Key
                        </label>
                        <input
                          id="welcome-api-key"
                          name="key"
                          required
                          className="field mt-1 font-mono text-sm"
                          spellCheck={false}
                        />
                      </div>
                      <div>
                        <label className="label block" htmlFor="welcome-api-secret">
                          Secret
                        </label>
                        <input
                          id="welcome-api-secret"
                          name="secret"
                          type="password"
                          required
                          className="field mt-1 font-mono text-sm"
                          spellCheck={false}
                        />
                      </div>
                    </div>
                    <SubmitButton pendingText="CHECKING WITH CODEFORCES…" className="btn btn-ghost">
                      🔑 CONNECT API KEY
                    </SubmitButton>
                    {state?.error && <Flash>{state.error}</Flash>}
                  </form>
                </div>
              )}
            </section>
          ) : (
            <section className="space-y-2.5 border-2 border-line/25 bg-surface p-4 text-sm">
              <p className="font-semibold text-title">No Codeforces handle linked yet — totally fine!</p>
              <p className="text-xs text-ink/75">
                You can browse Training tracks, Club Forms, Contests &amp; the IDE right away. Whenever you create or
                want to link a Codeforces handle (which you&apos;ll use a lot in PSUT ACM), head to{" "}
                <strong>Settings</strong>.
              </p>
              <Link href={welcomeHref(1, next)} className="chip inline-block text-xs">
                ← Link Codeforces or Discord now
              </Link>
            </section>
          )}

          {/* Footer: Finish / Skip */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-line/20 pt-4">
            <Link href={welcomeHref(2, next)} className="btn btn-ghost">
              ← BACK
            </Link>

            <div className="flex flex-wrap items-center gap-2">
              {user.cfHandle && !apiConnected && (
                <form action={welcomeSkipStep}>
                  <input type="hidden" name="step" value="3" />
                  {next && <input type="hidden" name="next" value={next} />}
                  <SubmitButton pendingText="…" className="btn btn-ghost">
                    SKIP &amp; ENTER ARENA ▶
                  </SubmitButton>
                </form>
              )}

              <form action={welcomeFinish}>
                {next && <input type="hidden" name="next" value={next} />}
                <SubmitButton pendingText="ENTERING…">
                  {apiConnected || !user.cfHandle ? "ENTER PXL ARENA ▶" : "FINISH ▶"}
                </SubmitButton>
              </form>
            </div>
          </div>
        </div>
      </Window>
    </div>
  );
}
