import type { CapabilityDefinition, FeatureDefinition, PxlApp, RoleRecord } from "./engine";

// ---------------------------------------------------------------------------
// Unified Cross-App Policy Catalog (Arena, Reviews, IDE)
//
// Single typed source of truth for capabilities, features, and default role
// presets across PSUT ACM PXL apps.
//
// Backwards compatibility:
// - Arena keeps its existing capability keys (e.g. "forms.manage", "icpc.manage").
// - Reviews keeps its existing local capability keys (e.g. "moderation.manage")
//   while Arena's central role table grants them under the "reviews.*" namespace
//   (e.g. "reviews.moderation.manage") so Arena's "policy.manage" never collides
//   with Reviews' "policy.manage".
// - Every feature key across Arena, Reviews, and IDE is globally unique.
// ---------------------------------------------------------------------------

export const ARENA_CAPABILITIES = [
  // Policy & System
  { key: "policy.manage", label: "Manage Policy Engine", group: "POLICY & SYSTEM", description: "Create/edit roles, toggle features, target audiences, and inspect policies", app: "arena" },
  { key: "admin.overview", label: "Admin Overview", group: "POLICY & SYSTEM", description: "Open the admin panel and view overview metrics", app: "arena" },
  { key: "admin.log", label: "Activity Log", group: "POLICY & SYSTEM", description: "Inspect the admin audit trail", app: "arena" },
  { key: "admin.data", label: "Sync & Data", group: "POLICY & SYSTEM", description: "Trigger Codeforces syncs and inspect system data tools", app: "arena" },
  { key: "admin.ide", label: "PXL IDE Runner", group: "POLICY & SYSTEM", description: "Manage the IDE sandbox runner and view usage", app: "arena" },
  { key: "admin.feedback", label: "Feedback & Reports", group: "POLICY & SYSTEM", description: "Read and reply to member bug reports and ideas", app: "arena" },
  { key: "admin.test_accounts", label: "Test Accounts", group: "POLICY & SYSTEM", description: "Create and impersonate ephemeral sandbox accounts", app: "arena" },
  { key: "admin.discord", label: "Discord Bot", group: "POLICY & SYSTEM", description: "Configure Discord channels, reminders, and bot actions", app: "arena" },
  { key: "judge.access", label: "DOMjudge Jury Access", group: "POLICY & SYSTEM", description: "Open the DOMjudge Jury UI and manage contest judging", app: "arena" },

  // People & Access
  { key: "admin.members", label: "Manage Members", group: "PEOPLE & ACCESS", description: "Search, edit batch/type, hide, ban, unlink, or delete members", app: "arena" },
  { key: "admin.members.roles", label: "Assign Roles", group: "PEOPLE & ACCESS", description: "Grant or revoke roles on member accounts", app: "arena" },
  { key: "admin.access", label: "Allowlist", group: "PEOPLE & ACCESS", description: "Allow non-PSUT emails to sign in and set expiry dates", app: "arena" },
  { key: "admin.kinds", label: "Member Types", group: "PEOPLE & ACCESS", description: "Create, rename, and remove member identity types", app: "arena" },
  { key: "admin.export", label: "Export Members CSV", group: "PEOPLE & ACCESS", description: "Download member roster CSV exports", app: "arena" },

  // Club & Experiences
  { key: "club.announcements", label: "Announcements", group: "CLUB & EXPERIENCES", description: "Publish or clear the site-wide announcement banner", app: "arena" },
  { key: "club.wrapped", label: "PXL Rewind (Wrapped)", group: "CLUB & EXPERIENCES", description: "Configure annual PXL Rewind editions, sync CF/Discord, rebuild snapshots, and launch", app: "arena" },
  { key: "club.badges", label: "Club Badges", group: "CLUB & EXPERIENCES", description: "Create, award, revoke, and delete event badges", app: "arena" },
  { key: "club.home_layout", label: "Global Home Layout", group: "CLUB & EXPERIENCES", description: "Set the default home block order and visibility for everyone", app: "arena" },
  { key: "club.games", label: "Games Moderation", group: "CLUB & EXPERIENCES", description: "Reroll Daily Gud problems and cancel open duels or Mini Divs", app: "arena" },
  { key: "ratings.manage", label: "Arena Ratings", group: "CLUB & EXPERIENCES", description: "Configure Arena Rating settings, preview/publish contest & tournament ratings, and recompute history", app: "arena" },
  { key: "notifications.broadcast", label: "Notifications & Broadcasts", group: "CLUB & EXPERIENCES", description: "Configure channels, send broadcasts, and inspect delivery logs", app: "arena" },

  // Training & Community
  { key: "training.manage_all", label: "Training & Semesters", group: "TRAINING & COMMUNITY", description: "Manage semesters, tracks, trainers, and heads of training", app: "arena" },
  { key: "hiit.manage", label: "HIIT Campaigns", group: "TRAINING & COMMUNITY", description: "Create and edit HIIT editions, days, and editorials", app: "arena" },
  { key: "coaching.manage", label: "Coaching Manager", group: "TRAINING & COMMUNITY", description: "Approve coaches, pair trainees, and monitor red flags", app: "arena" },
  { key: "forms.manage", label: "Forms & Events", group: "TRAINING & COMMUNITY", description: "Build event/registration forms, export responses, and send connection nudges", app: "arena" },
  { key: "tournaments.manage", label: "Tournaments", group: "TRAINING & COMMUNITY", description: "Create, seed, and moderate chapter tournaments", app: "arena" },
  { key: "teams.manage", label: "Teams & Rosters", group: "TRAINING & COMMUNITY", description: "View all teams (including private/archived), student IDs, and export CSV rosters", app: "arena" },
  { key: "team_coaching.coach", label: "Team Coach", group: "TRAINING & COMMUNITY", description: "Coach assigned competition teams: manage practice sets, goals, notes, and join team PXL IDE rooms", app: "arena" },
  { key: "team_coaching.manage", label: "Team Coaching Manager", group: "TRAINING & COMMUNITY", description: "Assign and unassign team coaches, view all team coaching workspaces, and monitor team progress", app: "arena" },

  // Contests & Problem Vault
  { key: "contests.polygon", label: "Use Problem Vault & Polygon Problems", group: "CONTESTS & VAULT", description: "Attach existing Problem Vault problems to contests and view all Vault statement PDFs (also implied by vault.manage, icpc.manage, icpc.problems.edit, or tournaments.manage)", app: "arena" },
  { key: "vault.manage", label: "Manage Problem Vault", group: "CONTESTS & VAULT", description: "Open /contests/vault to upload Polygon packages, add links, and delete any Vault entry (upload/view also implied by icpc.manage, icpc.problems.edit, or tournaments.manage)", app: "arena" },

  // ICPC Contests
  { key: "icpc.manage", label: "ICPC Contest Admin", group: "ICPC CONTESTS", description: "Create/edit ICPC contests, manage teams & form imports, generate credentials & packets, and toggle freeze", app: "arena" },
  { key: "icpc.problems.edit", label: "ICPC Problems & Rejudge", group: "ICPC CONTESTS", description: "Upload/replace problem packages, manage model solutions, tweak limits/tests/statements, and run shadow rejudges", app: "arena" },
  { key: "icpc.judge", label: "ICPC Judge Console", group: "ICPC CONTESTS", description: "Inspect submission code & verdicts, answer/broadcast clarifications, and trigger single-submission rejudges", app: "arena" },
  { key: "icpc.judge.delegate", label: "ICPC Judge Delegation", group: "ICPC CONTESTS", description: "Share judge invites/room codes, approve or revoke Lab PC judge passes, and assign/remove contest judges", app: "arena" },
  { key: "icpc.balloons.run", label: "ICPC Balloon Runner", group: "ICPC CONTESTS", description: "Open the mobile balloon queue to claim, release, and deliver balloons and special prizes", app: "arena" },
  { key: "icpc.balloons.manage", label: "ICPC Balloon Manager", group: "ICPC CONTESTS", description: "Edit balloon colors & team seats live, override/reassign statuses, edit prize fields, and issue manual deliveries", app: "arena" },
] as const satisfies readonly CapabilityDefinition[];

export type ArenaCapability = (typeof ARENA_CAPABILITIES)[number]["key"];
export const ARENA_CAPABILITY_KEYS: readonly ArenaCapability[] = ARENA_CAPABILITIES.map((c) => c.key);

export const ARENA_FEATURES = [
  { key: "daily", label: "Daily Gud", group: "PRACTICE", description: "4 daily problems shared by everyone", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "hiit", label: "HIIT", group: "PRACTICE", description: "Daily HIIT campaigns and streak board", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "gitgud", label: "Gitgud & Gimme", group: "PRACTICE", description: "Quests, Gimme picker, Upsolve list, and TLE sheet", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "shop", label: "GP Shop", group: "PRACTICE", description: "Spend GIT GUD points on profile cosmetics", defaultMode: "enabled", defaultAudience: { requiresHandle: true }, supportsReadOnly: true, app: "arena" },
  { key: "gifts", label: "Gift Pile", group: "PRACTICE", description: "Seasonal December gift pile experience", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "ide_link", label: "PXL IDE Link", group: "PRACTICE", description: "Navigation link to the standalone PXL IDE", defaultMode: "enabled", supportsReadOnly: false, app: "arena" },

  { key: "training", label: "Training Tracks", group: "LEARN", description: "Semester tracks, lectures, slides, and practice sets", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "coaching", label: "1:1 Coaching", group: "LEARN", description: "Coach/trainee pairing, plans, topics, and notes", defaultMode: "enabled", defaultAudience: { requiresAuth: true }, supportsReadOnly: true, app: "arena" },

  { key: "duels", label: "1v1 Duels", group: "COMPETE", description: "Head-to-head problem races", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "minidiv", label: "Mini Divs", group: "COMPETE", description: "Member-hosted mini contests", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "tournaments", label: "Tournaments", group: "COMPETE", description: "Knockout and Swiss Arena brackets", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "teams", label: "Teams", group: "COMPETE", description: "Form competition teams, track rosters, and launch shared PXL IDE rooms", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "icpc", label: "ICPC Contests", group: "COMPETE", description: "Hosted ICPC-style team contests backed by DOMjudge with IDE cockpit, judging, and balloon queues", defaultMode: "disabled", supportsReadOnly: true, navVisible: false, app: "arena" },
  { key: "icpc_submission_details", label: "ICPC Submission Details", group: "COMPETE", description: "Allow contestants to open their own ICPC submissions (code, verdict, time/memory, per-testcase status & sample I/O only). Judges & admins always have full access.", defaultMode: "enabled", supportsReadOnly: false, navVisible: false, app: "arena" },
  { key: "arena_ratings", label: "PXL Arena Ratings", group: "COMPETE", description: "Chapter-internal Elo-MMR Solo Arena Ratings (All-Time & Semester) for Solo ICPC rounds and Tournaments", defaultMode: "enabled", supportsReadOnly: true, navVisible: false, app: "arena" },

  { key: "wrapped", label: "PXL Rewind (Wrapped)", group: "COMMUNITY", description: "Annual personal & club wrapped slideshows, PXL Champions, and trading cards", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "forms", label: "Forms & Events", group: "COMMUNITY", description: "Event registrations, memberships, and custom forms", defaultMode: "enabled", supportsReadOnly: true, app: "arena" },
  { key: "form_nudges", label: "Form Connection Nudges", group: "COMMUNITY", description: "Smart & manual recommendation nudges to connect form respondents", defaultMode: "enabled", supportsReadOnly: true, navVisible: false, app: "arena" },
  { key: "leaderboard", label: "Scoreboards & Stats", group: "COMMUNITY", description: "Scoreboards, weekly wrapups, round results, and player search", defaultMode: "enabled", supportsReadOnly: false, app: "arena" },
  { key: "todo", label: "To-do list", group: "COMMUNITY", description: "Each member's private study to-do list, exam reminders and /todo on Discord", defaultMode: "enabled", defaultAudience: { requiresAuth: true }, supportsReadOnly: true, app: "arena" },
  { key: "notifications", label: "Notifications", group: "COMMUNITY", description: "In-app inbox and home-page updates feed", defaultMode: "enabled", defaultAudience: { requiresAuth: true }, supportsReadOnly: true, app: "arena" },
] as const satisfies readonly FeatureDefinition[];

export type ArenaFeatureKey = (typeof ARENA_FEATURES)[number]["key"];
export const ARENA_FEATURE_KEYS: readonly ArenaFeatureKey[] = ARENA_FEATURES.map((f) => f.key);

export const ARENA_ROLE_COLOR_CHOICES = [
  { value: "bg-console text-paper", label: "Console (dark)" },
  { value: "bg-grape text-white", label: "Grape" },
  { value: "bg-crt text-phosphor", label: "CRT Terminal" },
  { value: "bg-acm text-white", label: "ACM Blue" },
  { value: "bg-signal text-white", label: "Signal Red" },
  { value: "bg-amber text-console", label: "Amber" },
  { value: "bg-phosphor text-console", label: "Phosphor" },
  { value: "bg-sky text-title", label: "Sky" },
  { value: "bg-panel text-ink", label: "Panel" },
] as const;

export const DEFAULT_ARENA_ROLES: readonly RoleRecord[] = [
  {
    slug: "admin",
    name: "Admin",
    description: "Full chapter committee access across every tool and policy.",
    color: "bg-console text-paper",
    isSystem: true,
    isSuper: true,
    capabilities: ["*"],
    priority: 100,
  },
  {
    slug: "head-of-training",
    name: "Head of Training",
    description: "Leads semester tracks, coaching, HIIT campaigns, tournaments, and training announcements.",
    color: "bg-phosphor text-console",
    isSystem: false,
    isSuper: false,
    capabilities: [
      "admin.overview",
      "training.manage_all",
      "coaching.manage",
      "team_coaching.manage",
      "hiit.manage",
      "forms.manage",
      "club.announcements",
      "tournaments.manage",
      "contests.polygon",
      "vault.manage",
    ],
    priority: 70,
  },
  {
    slug: "committee",
    name: "Committee",
    description: "Organizes chapter events, forms, announcements, badges, teams, and member broadcasts.",
    color: "bg-grape text-white",
    isSystem: true,
    isSuper: false,
    capabilities: [
      "admin.overview",
      "forms.manage",
      "club.announcements",
      "club.badges",
      "tournaments.manage",
      "contests.polygon",
      "vault.manage",
      "teams.manage",
      "notifications.broadcast",
      "analytics.view",
      "analytics.dashboards",
    ],
    priority: 60,
  },
  {
    slug: "moderator",
    name: "Moderator",
    description: "Moderates members, Daily Gud/duels/Mini Divs, and feedback reports without full system access.",
    color: "bg-sky text-title",
    isSystem: false,
    isSuper: false,
    capabilities: ["admin.overview", "admin.members", "admin.feedback", "club.games"],
    priority: 55,
  },
  {
    slug: "icpc-director",
    name: "ICPC Director",
    description: "Runs onsite ICPC contests end-to-end: studio, problems, teams, judges, and balloons.",
    color: "bg-acm text-white",
    isSystem: false,
    isSuper: false,
    capabilities: [
      "icpc.manage",
      "icpc.problems.edit",
      "icpc.judge",
      "icpc.judge.delegate",
      "icpc.balloons.manage",
      "icpc.balloons.run",
      "contests.polygon",
      "vault.manage",
      "judge.access",
      "teams.manage",
    ],
    priority: 55,
  },
  {
    slug: "icpc-judge",
    name: "ICPC Judge",
    description: "Inspects submissions, answers clarifications, manages problem packages, and triggers rejudges.",
    color: "bg-signal text-white",
    isSystem: false,
    isSuper: false,
    capabilities: ["icpc.judge", "icpc.problems.edit", "contests.polygon"],
    priority: 45,
  },
  {
    slug: "team-coach",
    name: "Team Coach",
    description: "Coaches assigned competition teams with practice sets, goals, notes, and shared IDE rooms.",
    color: "bg-amber text-console",
    isSystem: false,
    isSuper: false,
    capabilities: ["team_coaching.coach"],
    priority: 40,
  },
  {
    slug: "developer",
    name: "Developer",
    description: "System tools, test accounts, IDE runner, sync, log, feedback, and analytics.",
    color: "bg-crt text-phosphor",
    isSystem: true,
    isSuper: false,
    capabilities: [
      "admin.overview",
      "admin.test_accounts",
      "admin.data",
      "admin.ide",
      "admin.log",
      "admin.feedback",
      "analytics.view",
      "analytics.dashboards",
      "analytics.sql_lab",
    ],
    priority: 40,
  },
  {
    slug: "balloon-runner",
    name: "Balloon Runner",
    description: "Uses the mobile balloon queue to claim and deliver contest balloons and prizes.",
    color: "bg-panel text-ink",
    isSystem: false,
    isSuper: false,
    capabilities: ["icpc.balloons.run"],
    priority: 30,
  },
];

// ---------------------------------------------------------------------------
// PXL Reviews Catalog
// ---------------------------------------------------------------------------

export const REVIEWS_CAPABILITIES = [
  // Policy & System
  { key: "policy.manage", label: "Manage Policy Engine", group: "POLICY & SYSTEM", description: "Create/edit roles, toggle features, and inspect policies", app: "reviews" },
  { key: "admins.manage", label: "Manage Admins", group: "POLICY & SYSTEM", description: "Invite, deactivate, reset, and assign roles to committee admins", app: "reviews" },
  { key: "audit.view", label: "Activity Log", group: "POLICY & SYSTEM", description: "View the committee and trainer audit log", app: "reviews" },
  { key: "test_accounts.manage", label: "Test Accounts", group: "POLICY & SYSTEM", description: "Create and switch into ephemeral sandbox accounts", app: "reviews" },

  // Operations
  { key: "trainers.manage", label: "Manage Trainers", group: "OPERATIONS", description: "Add trainers, send portal invites, and manage access", app: "reviews" },
  { key: "lectures.manage", label: "Manage Lectures", group: "OPERATIONS", description: "Create, open, close, edit attendance, and delete lectures", app: "reviews" },
  { key: "semesters.manage", label: "Manage Semesters", group: "OPERATIONS", description: "Start new semesters and archive previous ones", app: "reviews" },

  // Moderation & Data
  { key: "moderation.manage", label: "Comment Moderation", group: "MODERATION & DATA", description: "Approve or hide held student comments", app: "reviews" },
  { key: "exports.download", label: "Export Data", group: "MODERATION & DATA", description: "Download anonymized lecture and trainer CSV reports", app: "reviews" },
] as const satisfies readonly CapabilityDefinition[];

export type ReviewsCapability = (typeof REVIEWS_CAPABILITIES)[number]["key"];
export const REVIEWS_CAPABILITY_KEYS: readonly ReviewsCapability[] = REVIEWS_CAPABILITIES.map((c) => c.key);

export type ReviewsNamespacedCapability = `reviews.${ReviewsCapability}`;

export const REVIEWS_NAMESPACED_CAPABILITIES: readonly CapabilityDefinition<ReviewsNamespacedCapability>[] = REVIEWS_CAPABILITIES.map((c) => ({
  key: `reviews.${c.key}` as ReviewsNamespacedCapability,
  label: c.label,
  group: "PXL REVIEWS",
  description: c.description,
  app: "reviews",
}));

export const REVIEWS_NAMESPACED_CAPABILITY_KEYS: readonly ReviewsNamespacedCapability[] =
  REVIEWS_NAMESPACED_CAPABILITIES.map((c) => c.key);

export const REVIEWS_FEATURES = [
  {
    key: "reviews.submissions",
    label: "Review Submissions",
    group: "PUBLIC (ANONYMOUS)",
    description: "Public student lecture review intake (/r/[code]). Global & time-window only — never tracks students.",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "reviews",
  },
  {
    key: "trainer.portal",
    label: "Trainer Portal",
    group: "TRAINER PORTAL",
    description: "Trainer login and dashboard (/trainer)",
    defaultMode: "enabled",
    supportsReadOnly: true,
    app: "reviews",
  },
  {
    key: "trainer.lectures",
    label: "Trainer Self-Manage Lectures",
    group: "TRAINER PORTAL",
    description: "Allow trainers to create, edit, open, and close their own lectures",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "reviews",
  },
  {
    key: "trainer.report_comments",
    label: "Trainer Comment Reporting",
    group: "TRAINER PORTAL",
    description: "Allow trainers to flag comments for committee review",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "reviews",
  },
  {
    key: "exports",
    label: "CSV Exports",
    group: "DATA & TOOLS",
    description: "Anonymized CSV exports for admins and trainers",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "reviews",
  },
  {
    key: "test_accounts",
    label: "Test Accounts Sandbox",
    group: "DATA & TOOLS",
    description: "Ephemeral test admin and trainer accounts",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "reviews",
  },
] as const satisfies readonly FeatureDefinition[];

export type ReviewsFeatureKey = (typeof REVIEWS_FEATURES)[number]["key"];
export const REVIEWS_FEATURE_KEYS: readonly ReviewsFeatureKey[] = REVIEWS_FEATURES.map((f) => f.key);

export const REVIEWS_ROLE_COLOR_CHOICES = [
  { value: "bg-navy text-paper", label: "Navy" },
  { value: "bg-signal text-white", label: "Signal Red" },
  { value: "bg-acm text-white", label: "ACM Blue" },
  { value: "bg-amber text-ink", label: "Amber" },
  { value: "bg-phosphor text-ink", label: "Phosphor" },
  { value: "bg-sky text-ink", label: "Sky" },
  { value: "bg-panel text-ink", label: "Panel" },
] as const;

export const DEFAULT_REVIEWS_ROLES: readonly RoleRecord[] = [
  {
    slug: "super_admin",
    name: "Super Admin",
    description: "Full access across all committee tools, moderation, and policy settings.",
    color: "bg-navy text-paper",
    isSystem: true,
    isSuper: true,
    capabilities: ["*"],
    priority: 100,
  },
  {
    slug: "moderator",
    name: "Moderator",
    description: "Reviews and resolves held student comments.",
    color: "bg-signal text-white",
    isSystem: true,
    isSuper: false,
    capabilities: ["moderation.manage"],
    priority: 60,
  },
  {
    slug: "training_coordinator",
    name: "Training Coordinator",
    description: "Manages trainers, lectures, semesters, and anonymized exports.",
    color: "bg-acm text-white",
    isSystem: true,
    isSuper: false,
    capabilities: ["trainers.manage", "lectures.manage", "semesters.manage", "exports.download"],
    priority: 50,
  },
  {
    slug: "auditor",
    name: "Auditor",
    description: "Read-only access to the activity log and anonymized exports.",
    color: "bg-sky text-ink",
    isSystem: true,
    isSuper: false,
    capabilities: ["audit.view", "exports.download"],
    priority: 30,
  },
  {
    slug: "developer",
    name: "Developer",
    description: "Activity log and ephemeral test account sandbox.",
    color: "bg-phosphor text-ink",
    isSystem: true,
    isSuper: false,
    capabilities: ["audit.view", "test_accounts.manage"],
    priority: 40,
  },
];

// ---------------------------------------------------------------------------
// PXL IDE Catalog
// ---------------------------------------------------------------------------

export const IDE_CAPABILITIES = [
  { key: "ide.admin", label: "IDE Admin Controls", group: "PXL IDE", description: "Configure IDE runner limits, feature toggles, and monitor usage", app: "ide" },
  { key: "ide.contest_host", label: "IDE Contest Mode Host", group: "PXL IDE", description: "Create and manage IDE Contest Mode lockdown sessions", app: "ide" },
  { key: "ide.unlimited_runs", label: "Bypass IDE Run Caps", group: "PXL IDE", description: "Skip standard per-hour IDE execution caps during testing and contests", app: "ide" },
] as const satisfies readonly CapabilityDefinition[];

export type IdeCapability = (typeof IDE_CAPABILITIES)[number]["key"];
export const IDE_CAPABILITY_KEYS: readonly IdeCapability[] = IDE_CAPABILITIES.map((c) => c.key);

export const IDE_FEATURES = [
  {
    key: "ide.public_run",
    label: "IDE Code Execution",
    group: "PXL IDE",
    description: "Execute C++, Java, and Python code through Arena's runner endpoint (/api/ide/public-run)",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "ide",
  },
  {
    key: "ide.collab",
    label: "Collaborative Rooms",
    group: "PXL IDE",
    description: "Real-time shared code editing rooms (/r/<room>)",
    defaultMode: "enabled",
    supportsReadOnly: true,
    app: "ide",
  },
  {
    key: "ide.workspaces",
    label: "Cloud Workspaces",
    group: "PXL IDE",
    description: "Sync IDE files, folders, templates, and trash to signed-in Arena accounts",
    defaultMode: "enabled",
    defaultAudience: { requiresAuth: true },
    supportsReadOnly: true,
    app: "ide",
  },
  {
    key: "ide.contest_mode",
    label: "IDE Contest Mode",
    group: "PXL IDE",
    description: "Supervised contest lockdown sessions with paste, upload, and share restrictions",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "ide",
  },
  {
    key: "ide.share_links",
    label: "URL Share Links",
    group: "PXL IDE",
    description: "Generate and open read-only code snapshot links via URL hash",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "ide",
  },
] as const satisfies readonly FeatureDefinition[];

export type IdeFeatureKey = (typeof IDE_FEATURES)[number]["key"];
export const IDE_FEATURE_KEYS: readonly IdeFeatureKey[] = IDE_FEATURES.map((f) => f.key);

// ---------------------------------------------------------------------------
// PXL Analytics Catalog (analytics.psutacm.com)
// ---------------------------------------------------------------------------

export const ANALYTICS_CAPABILITIES = [
  { key: "analytics.view", label: "Analytics Dashboards", group: "PXL ANALYTICS", description: "Sign in to PXL Analytics and view built-in & shared dashboards, experiment results, and CSV exports", app: "analytics" },
  { key: "analytics.dashboards", label: "Edit & Share Dashboards", group: "PXL ANALYTICS", description: "Create, customize, and share analytics dashboards and configure weekly Discord digests", app: "analytics" },
  { key: "analytics.sql_lab", label: "Analytics Query Lab", group: "PXL ANALYTICS", description: "Run ad-hoc HogQL and allowlisted read-only Postgres SQL queries in the Query Lab", app: "analytics" },
] as const satisfies readonly CapabilityDefinition[];

export type AnalyticsCapability = (typeof ANALYTICS_CAPABILITIES)[number]["key"];
export const ANALYTICS_CAPABILITY_KEYS: readonly AnalyticsCapability[] = ANALYTICS_CAPABILITIES.map((c) => c.key);

export const ANALYTICS_FEATURES = [
  {
    key: "analytics.sql_lab",
    label: "Analytics Query Lab",
    group: "PXL ANALYTICS",
    description: "Ad-hoc HogQL and allowlisted read-only Postgres SQL explorer for authorized staff",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "analytics",
  },
  {
    key: "analytics.digests",
    label: "Weekly Discord Digests",
    group: "PXL ANALYTICS",
    description: "Scheduled weekly Discord webhook summary embeds for saved dashboards",
    defaultMode: "enabled",
    supportsReadOnly: false,
    app: "analytics",
  },
] as const satisfies readonly FeatureDefinition[];

export type AnalyticsFeatureKey = (typeof ANALYTICS_FEATURES)[number]["key"];
export const ANALYTICS_FEATURE_KEYS: readonly AnalyticsFeatureKey[] = ANALYTICS_FEATURES.map((f) => f.key);

// ---------------------------------------------------------------------------
// Unified Cross-App Registry & Helpers
// ---------------------------------------------------------------------------

export const CROSS_APP_CAPABILITIES: readonly CapabilityDefinition<CrossAppCapability>[] = [
  ...ARENA_CAPABILITIES,
  ...REVIEWS_NAMESPACED_CAPABILITIES,
  ...IDE_CAPABILITIES,
  ...ANALYTICS_CAPABILITIES,
];

export type CrossAppCapability =
  | ArenaCapability
  | ReviewsNamespacedCapability
  | IdeCapability
  | AnalyticsCapability;
export const CROSS_APP_CAPABILITY_KEYS: readonly CrossAppCapability[] = CROSS_APP_CAPABILITIES.map((c) => c.key);

export const CROSS_APP_FEATURES: readonly FeatureDefinition<CrossAppFeatureKey>[] = [
  ...ARENA_FEATURES,
  ...REVIEWS_FEATURES,
  ...IDE_FEATURES,
  ...ANALYTICS_FEATURES,
];

export type CrossAppFeatureKey =
  | ArenaFeatureKey
  | ReviewsFeatureKey
  | IdeFeatureKey
  | AnalyticsFeatureKey;
export const CROSS_APP_FEATURE_KEYS: readonly CrossAppFeatureKey[] = CROSS_APP_FEATURES.map((f) => f.key);

const ARENA_CAP_SET = new Set<string>(ARENA_CAPABILITY_KEYS);
const ARENA_FEAT_SET = new Set<string>(ARENA_FEATURE_KEYS);
const REVIEWS_CAP_SET = new Set<string>(REVIEWS_CAPABILITY_KEYS);
const REVIEWS_NS_CAP_SET = new Set<string>(REVIEWS_NAMESPACED_CAPABILITY_KEYS);
const REVIEWS_FEAT_SET = new Set<string>(REVIEWS_FEATURE_KEYS);
const IDE_CAP_SET = new Set<string>(IDE_CAPABILITY_KEYS);
const IDE_FEAT_SET = new Set<string>(IDE_FEATURE_KEYS);
const ANALYTICS_CAP_SET = new Set<string>(ANALYTICS_CAPABILITY_KEYS);
const ANALYTICS_FEAT_SET = new Set<string>(ANALYTICS_FEATURE_KEYS);
const CROSS_CAP_SET = new Set<string>(CROSS_APP_CAPABILITY_KEYS);
const CROSS_FEAT_SET = new Set<string>(CROSS_APP_FEATURE_KEYS);

export function isArenaCapability(value: string): value is ArenaCapability {
  return ARENA_CAP_SET.has(value);
}

export function isArenaFeatureKey(value: string): value is ArenaFeatureKey {
  return ARENA_FEAT_SET.has(value);
}

export function isReviewsCapability(value: string): value is ReviewsCapability {
  return REVIEWS_CAP_SET.has(value);
}

export function isReviewsNamespacedCapability(value: string): value is ReviewsNamespacedCapability {
  return REVIEWS_NS_CAP_SET.has(value);
}

export function isReviewsFeatureKey(value: string): value is ReviewsFeatureKey {
  return REVIEWS_FEAT_SET.has(value);
}

export function isIdeCapability(value: string): value is IdeCapability {
  return IDE_CAP_SET.has(value);
}

export function isIdeFeatureKey(value: string): value is IdeFeatureKey {
  return IDE_FEAT_SET.has(value);
}

export function isAnalyticsCapability(value: string): value is AnalyticsCapability {
  return ANALYTICS_CAP_SET.has(value);
}

export function isAnalyticsFeatureKey(value: string): value is AnalyticsFeatureKey {
  return ANALYTICS_FEAT_SET.has(value);
}

export function isCrossAppCapability(value: string): value is CrossAppCapability {
  return CROSS_CAP_SET.has(value);
}

export function isCrossAppFeatureKey(value: string): value is CrossAppFeatureKey {
  return CROSS_FEAT_SET.has(value);
}

/** Convert a Reviews local capability key ("moderation.manage") to its central namespaced key ("reviews.moderation.manage"). */
export function toReviewsNamespacedCapability(cap: ReviewsCapability): ReviewsNamespacedCapability {
  return `reviews.${cap}`;
}

/** Convert a central namespaced capability ("reviews.moderation.manage") back to a Reviews local capability key, or null. */
export function fromReviewsNamespacedCapability(value: string): ReviewsCapability | null {
  if (!value.startsWith("reviews.")) return null;
  const local = value.slice("reviews.".length);
  return isReviewsCapability(local) ? local : null;
}

/** Project a central role's capability list into a specific target app's local capability keys. */
export function projectCapabilitiesForApp(capabilities: readonly string[], app: PxlApp): string[] {
  if (capabilities.includes("*")) return ["*"];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (c: string) => {
    if (!seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  };
  for (const cap of capabilities) {
    if (app === "arena") {
      if (isArenaCapability(cap)) add(cap);
    } else if (app === "reviews") {
      const local = fromReviewsNamespacedCapability(cap);
      if (local) add(local);
    } else if (app === "ide") {
      if (isIdeCapability(cap)) add(cap);
    } else if (app === "analytics") {
      if (isAnalyticsCapability(cap)) add(cap);
    }
  }
  return out;
}

/** Return the static feature definitions belonging to a specific app. */
export function featuresForApp(app: PxlApp): readonly FeatureDefinition[] {
  if (app === "arena") return ARENA_FEATURES;
  if (app === "reviews") return REVIEWS_FEATURES;
  if (app === "analytics") return ANALYTICS_FEATURES;
  return IDE_FEATURES;
}

/**
 * Pure privilege-escalation & self-lockout guard for role updates.
 * Rejects non-super actors touching any super-admin (via role, legacy flag, or bootstrap email)
 * and prevents a super-admin from removing their own super-admin access.
 */
export function validateRoleChange(params: {
  actorId: string;
  actorIsSuper: boolean;
  targetUserId: string;
  targetHadSuper: boolean;
  targetWillHaveSuper: boolean;
}): { ok: true } | { ok: false; error: string } {
  const { actorId, actorIsSuper, targetUserId, targetHadSuper, targetWillHaveSuper } = params;
  if (!actorIsSuper && (targetHadSuper || targetWillHaveSuper)) {
    return { ok: false, error: "Only a super-admin can modify or assign admin roles." };
  }
  if (actorId === targetUserId && targetHadSuper && !targetWillHaveSuper) {
    return { ok: false, error: "You cannot remove your own admin role." };
  }
  return { ok: true };
}
