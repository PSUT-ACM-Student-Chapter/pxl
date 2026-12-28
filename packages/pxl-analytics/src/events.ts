// Unified cross-app analytics event taxonomy for PXL apps.
// Reconciled verbatim against emitted `trackServer`, `captureArenaEvent`, and `captureIdeEvent` calls
// so Visual Builder & HogQL queries in `apps/analytics` match production PostHog events.
//
// PRIVACY INVARIANT: Student review pages (`/r/[code]` in apps/reviews) NEVER emit PostHog events.

import type { AnalyticsApp } from "./config";

export type PxlEventDefinition = {
  readonly event: string;
  readonly app: AnalyticsApp;
  readonly label: string;
  readonly category: "navigation" | "onboarding" | "practice" | "competitive" | "ide" | "community" | "site" | "experiments";
  readonly description: string;
  readonly commonProperties?: readonly string[];
};

export const PXL_EVENT_CATALOG = [
  // Navigation & UX experiments (Arena)
  {
    event: "nav_clicked",
    app: "arena",
    label: "Navigation Click",
    category: "navigation",
    description: "User clicked a navigation link across topbar, rail, sidebar, drawer, or MRU strip.",
    commonProperties: ["surface", "group", "href", "variant"],
  },
  {
    event: "nav_opened",
    app: "arena",
    label: "Nav Panel Opened",
    category: "navigation",
    description: "User opened a navigation menu, rail panel, or drawer.",
    commonProperties: ["surface", "group", "variant"],
  },
  {
    event: "nav_abandoned",
    app: "arena",
    label: "Nav Panel Abandoned",
    category: "navigation",
    description: "User closed a navigation menu or drawer without navigating.",
    commonProperties: ["surface", "variant"],
  },
  {
    event: "nav_group_toggled",
    app: "arena",
    label: "Nav Group Toggled",
    category: "navigation",
    description: "User expanded or collapsed a navigation panel section.",
    commonProperties: ["group", "open", "surface"],
  },
  {
    event: "nav_state_snapshot",
    app: "arena",
    label: "Open Menu Tabs Snapshot",
    category: "navigation",
    description: "Session snapshot of which menu groups a user keeps open.",
    commonProperties: ["open_groups", "open_count", "variant"],
  },
  {
    event: "nav_experiment_feedback",
    app: "arena",
    label: "Nav Experiment Feedback",
    category: "navigation",
    description: "Member submitted quick thumbs feedback on an active navigation experiment.",
    commonProperties: ["sentiment", "variant"],
  },
  // Onboarding & activation (Arena)
  {
    event: "account_created",
    app: "arena",
    label: "Account Created",
    category: "onboarding",
    description: "New member created an Arena account.",
    commonProperties: ["kind", "from_invite"],
  },
  {
    event: "account_signed_in",
    app: "arena",
    label: "Account Signed In",
    category: "onboarding",
    description: "Member signed into Arena.",
    commonProperties: ["provider", "is_verified", "is_new"],
  },
  {
    event: "handle_verification_started",
    app: "arena",
    label: "CF Verification Started",
    category: "onboarding",
    description: "Member started Codeforces handle verification.",
  },
  {
    event: "handle_verification_failed",
    app: "arena",
    label: "CF Verification Failed",
    category: "onboarding",
    description: "Codeforces handle verification attempt failed.",
    commonProperties: ["reason"],
  },
  {
    event: "discord_linked",
    app: "arena",
    label: "Discord Linked",
    category: "onboarding",
    description: "Member linked their Discord account.",
    commonProperties: ["source"],
  },
  {
    event: "first_post_onboarding_action",
    app: "arena",
    label: "First Post-Onboarding Action",
    category: "onboarding",
    description: "First meaningful Arena destination visited after verifying.",
    commonProperties: ["action"],
  },
  // Practice & gamification (Arena)
  {
    event: "gitgud_rolled",
    app: "arena",
    label: "Gitgud Rolled",
    category: "practice",
    description: "Member rolled a new Gitgud practice challenge.",
    commonProperties: ["mode", "has_tag", "source"],
  },
  {
    event: "gitgud_rerolled",
    app: "arena",
    label: "Gitgud Rerolled",
    category: "practice",
    description: "Member rerolled their active Gitgud challenge.",
    commonProperties: ["source"],
  },
  {
    event: "gitgud_completed",
    app: "arena",
    label: "Gitgud Completed",
    category: "practice",
    description: "Member solved or abandoned a Gitgud challenge.",
    commonProperties: ["outcome", "gp_earned", "source"],
  },
  {
    event: "daily_checked",
    app: "arena",
    label: "Daily Gud Checked",
    category: "practice",
    description: "Member checked/completed Daily Gud tiers.",
    commonProperties: ["tiers_count"],
  },
  {
    event: "hiit_checked_in",
    app: "arena",
    label: "HIIT Checked In",
    category: "practice",
    description: "Member checked in to a HIIT practice session.",
  },
  {
    event: "training_problem_checked",
    app: "arena",
    label: "Training Problem Checked",
    category: "practice",
    description: "Member checked progress on a training track problem.",
  },
  {
    event: "training_lecture_completed",
    app: "arena",
    label: "Training Lecture Completed",
    category: "practice",
    description: "Member completed a training track lecture.",
  },
  // Competitive & community (Arena + Discord)
  {
    event: "duel_challenged",
    app: "arena",
    label: "Duel Challenged",
    category: "competitive",
    description: "Member sent a 1v1 duel challenge.",
  },
  {
    event: "duel_challenge_resolved",
    app: "arena",
    label: "Duel Challenge Resolved",
    category: "competitive",
    description: "Duel challenge was accepted, declined, or canceled.",
    commonProperties: ["resolution"],
  },
  {
    event: "minidiv_joined",
    app: "arena",
    label: "Mini Div Joined",
    category: "competitive",
    description: "Member joined a Mini Div contest.",
  },
  {
    event: "tournament_registered",
    app: "arena",
    label: "Tournament Registered",
    category: "competitive",
    description: "Member registered for a chapter tournament.",
  },
  {
    event: "form_viewed",
    app: "arena",
    label: "Form Viewed",
    category: "community",
    description: "Member viewed a chapter form.",
    commonProperties: ["form_slug"],
  },
  {
    event: "form_submitted",
    app: "arena",
    label: "Form Submitted",
    category: "community",
    description: "Member submitted a chapter form.",
    commonProperties: ["form_slug"],
  },
  {
    event: "help_feedback_submitted",
    app: "arena",
    label: "Help Feedback Submitted",
    category: "community",
    description: "Member submitted a bug report or feature idea.",
    commonProperties: ["kind", "from_path"],
  },
  {
    event: "discord_command_used",
    app: "discord",
    label: "Discord Slash Command",
    category: "community",
    description: "Chapter Discord bot slash command invoked.",
    commonProperties: ["command"],
  },
  // IDE events
  {
    event: "ide_run",
    app: "ide",
    label: "IDE Code Run",
    category: "ide",
    description: "User compiled/ran code in PXL IDE.",
    commonProperties: ["language", "has_expected"],
  },
  {
    event: "ide_share",
    app: "ide",
    label: "IDE Share Link Created",
    category: "ide",
    description: "User generated a shareable code link in PXL IDE.",
    commonProperties: ["language"],
  },
  {
    event: "ide_room_created",
    app: "ide",
    label: "IDE Collab Room Created",
    category: "ide",
    description: "User created a live collaborative coding room.",
    commonProperties: ["join_mode", "default_role"],
  },
  // Experiment exposures
  {
    event: "$feature_flag_called",
    app: "arena",
    label: "Experiment Exposure",
    category: "experiments",
    description: "User was exposed to an experiment variant.",
    commonProperties: ["$feature_flag", "$feature_flag_response"],
  },
] as const satisfies readonly PxlEventDefinition[];

export type PxlEventName = (typeof PXL_EVENT_CATALOG)[number]["event"];

export function eventsForApp(app: AnalyticsApp): readonly PxlEventDefinition[] {
  return PXL_EVENT_CATALOG.filter((e) => e.app === app);
}
