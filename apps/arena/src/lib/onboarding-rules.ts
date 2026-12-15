// Pure onboarding rules (no DB imports, unit-tested).
// Batch-year extraction lives in ./batch (`batchFromStudentEmail`).

import { NOTIFICATION_CATEGORIES, type ChannelPrefs, type NotifyCategory, type NotifyPrefs } from "./notify-rules";
import { sanitizeNextPath } from "./safe-next";

export type WelcomeStep = 1 | 2 | 3;

export const CLIENT_ONBOARDING_EVENT_KINDS = ["started", "step_viewed", "push_enabled"] as const;
export type ClientOnboardingEventKind = (typeof CLIENT_ONBOARDING_EVENT_KINDS)[number];

export const ONBOARDING_EVENT_KINDS = [
  ...CLIENT_ONBOARDING_EVENT_KINDS,
  "discord_clicked",
  "discord_linked",
  "cf_started",
  "cf_verified",
  "step_skipped",
  "profile_saved",
  "apikey_connected",
  "completed",
] as const;

export type OnboardingEventKind = (typeof ONBOARDING_EVENT_KINDS)[number];

const CLIENT_EVENT_SET = new Set<string>(CLIENT_ONBOARDING_EVENT_KINDS);

export function isClientOnboardingEventKind(raw: string): raw is ClientOnboardingEventKind {
  return CLIENT_EVENT_SET.has(raw);
}

/** True when a user has neither a verified Codeforces handle nor finished/skipped onboarding. */
export function needsOnboarding(user: { cfHandle?: string | null; onboardingCompletedAt?: Date | string | null }): boolean {
  return !user.cfHandle && !user.onboardingCompletedAt;
}

/**
 * Decide where to send a user immediately after Google or dev sign-in:
 * - Event forms (`/forms/...`) always win so registrants aren't interrupted mid-form.
 * - New users without a CF handle or `onboardingCompletedAt` go to `/welcome` (carrying `?next=`).
 * - Everyone else goes to `next ?? "/"`.
 */
export function postLoginDestination(
  user: { cfHandle?: string | null; onboardingCompletedAt?: Date | string | null },
  rawNext: string | null | undefined,
): string {
  const next = sanitizeNextPath(rawNext);
  if (next?.startsWith("/forms/")) return next;
  if (needsOnboarding(user)) {
    const carry = next && next !== "/" && !next.startsWith("/welcome") && !next.startsWith("/me") ? next : null;
    return welcomeHref(1, carry);
  }
  return next ?? "/";
}

export function parseWelcomeStep(raw: string | string[] | null | undefined): WelcomeStep {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "2") return 2;
  if (val === "3") return 3;
  return 1;
}

export function welcomeHref(
  step: WelcomeStep,
  next?: string | null,
  extra?: Record<string, string | null | undefined>,
): string {
  const params = new URLSearchParams();
  if (step !== 1) params.set("step", String(step));
  const safeNext = sanitizeNextPath(next);
  if (safeNext && safeNext !== "/" && !safeNext.startsWith("/welcome")) {
    params.set("next", safeNext);
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v) params.set(k, v);
    }
  }
  const qs = params.toString();
  return qs ? `/welcome?${qs}` : "/welcome";
}

export type OnboardingNotifPreset = "recommended" | "all" | "quiet";

export function isOnboardingNotifPreset(raw: string | null | undefined): raw is OnboardingNotifPreset {
  return raw === "recommended" || raw === "all" || raw === "quiet";
}

/** Infer which preset best matches a user's stored notification preferences. */
export function inferOnboardingPreset(prefs: NotifyPrefs | null | undefined): OnboardingNotifPreset {
  if (!prefs?.categories) return "recommended";
  const entries = Object.values(prefs.categories).filter(Boolean);
  if (entries.length === 0) return "recommended";
  if (prefs.discordFallbackToEmail === false && entries.every((c) => !c?.discord && !c?.email)) {
    return "quiet";
  }
  if (entries.every((c) => Boolean(c?.inApp && c?.discord))) {
    const anyEmailOff = entries.some((c) => c?.email === false);
    if (!anyEmailOff) return "all";
  }
  return "recommended";
}

/** Build a NotifyPrefs payload for one of the 3 onboarding presets. */
export function buildPresetNotifyPrefs(
  preset: OnboardingNotifPreset,
  categories: NotifyCategory[],
  emailReady: boolean,
  mutedTracks: string[] = [],
): {
  categories: Partial<Record<NotifyCategory, ChannelPrefs>>;
  mutedTracks: string[];
  discordFallbackToEmail: boolean;
} {
  const out: Partial<Record<NotifyCategory, ChannelPrefs>> = {};
  for (const cat of categories) {
    const def = NOTIFICATION_CATEGORIES[cat].defaults;
    if (preset === "recommended") {
      out[cat] = { ...def, email: emailReady && def.email };
    } else if (preset === "all") {
      out[cat] = { inApp: true, discord: true, email: emailReady };
    } else {
      out[cat] = { inApp: true, discord: false, email: false };
    }
  }
  return {
    categories: out,
    mutedTracks,
    discordFallbackToEmail: preset !== "quiet",
  };
}
