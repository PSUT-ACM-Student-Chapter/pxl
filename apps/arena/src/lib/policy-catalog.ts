import type { CapabilityDefinition, FeatureDefinition, RoleRecord } from "./policy-engine";

// ---------------------------------------------------------------------------
// PXL Arena Policy Catalog:
// Single typed source of truth for every capability, admin section mapping,
// controllable feature/experience, and built-in role preset.
// ---------------------------------------------------------------------------

export const ARENA_CAPABILITIES = [
  // Policy & System
  { key: "policy.manage", label: "Manage Policy Engine", group: "POLICY & SYSTEM", description: "Create/edit roles, toggle features, target audiences, and inspect policies" },
  { key: "admin.overview", label: "Admin Overview", group: "POLICY & SYSTEM", description: "Open the admin panel and view overview metrics" },
  { key: "admin.log", label: "Activity Log", group: "POLICY & SYSTEM", description: "Inspect the admin audit trail" },
  { key: "admin.data", label: "Sync & Data", group: "POLICY & SYSTEM", description: "Trigger Codeforces syncs and inspect system data tools" },
  { key: "admin.ide", label: "PXL IDE Runner", group: "POLICY & SYSTEM", description: "Manage the IDE sandbox runner and view usage" },
  { key: "admin.feedback", label: "Feedback & Reports", group: "POLICY & SYSTEM", description: "Read and reply to member bug reports and ideas" },
  { key: "admin.test_accounts", label: "Test Accounts", group: "POLICY & SYSTEM", description: "Create and impersonate ephemeral sandbox accounts" },
  { key: "admin.discord", label: "Discord Bot", group: "POLICY & SYSTEM", description: "Configure Discord channels, reminders, and bot actions" },
  { key: "judge.access", label: "DOMjudge Jury Access", group: "POLICY & SYSTEM", description: "Open the DOMjudge Jury UI and manage contest judging" },

  // People & Access
  { key: "admin.members", label: "Manage Members", group: "PEOPLE & ACCESS", description: "Search, edit batch/type, hide, ban, unlink, or delete members" },
  { key: "admin.members.roles", label: "Assign Roles", group: "PEOPLE & ACCESS", description: "Grant or revoke roles on member accounts" },
  { key: "admin.access", label: "Allowlist", group: "PEOPLE & ACCESS", description: "Allow non-PSUT emails to sign in and set expiry dates" },
  { key: "admin.kinds", label: "Member Types", group: "PEOPLE & ACCESS", description: "Create, rename, and remove member identity types" },
  { key: "admin.export", label: "Export Members CSV", group: "PEOPLE & ACCESS", description: "Download member roster CSV exports" },

  // Club & Experiences
  { key: "club.announcements", label: "Announcements", group: "CLUB & EXPERIENCES", description: "Publish or clear the site-wide announcement banner" },
  { key: "club.wrapped", label: "PXL Rewind (Wrapped)", group: "CLUB & EXPERIENCES", description: "Configure annual PXL Rewind editions, sync CF/Discord, rebuild snapshots, and launch" },
  { key: "club.badges", label: "Club Badges", group: "CLUB & EXPERIENCES", description: "Create, award, revoke, and delete event badges" },
  { key: "club.home_layout", label: "Global Home Layout", group: "CLUB & EXPERIENCES", description: "Set the default home block order and visibility for everyone" },
  { key: "club.games", label: "Games Moderation", group: "CLUB & EXPERIENCES", description: "Reroll Daily Gud problems and cancel open duels or Mini Divs" },
  { key: "ratings.manage", label: "Arena Ratings", group: "CLUB & EXPERIENCES", description: "Configure Arena Rating settings, preview/publish contest & tournament ratings, and recompute history" },
  { key: "notifications.broadcast", label: "Notifications & Broadcasts", group: "CLUB & EXPERIENCES", description: "Configure channels, send broadcasts, and inspect delivery logs" },

  // Training & Community
  { key: "training.manage_all", label: "Training & Semesters", group: "TRAINING & COMMUNITY", description: "Manage semesters, tracks, trainers, and heads of training" },
  { key: "hiit.manage", label: "HIIT Campaigns", group: "TRAINING & COMMUNITY", description: "Create and edit HIIT editions, days, and editorials" },
  { key: "coaching.manage", label: "Coaching Manager", group: "TRAINING & COMMUNITY", description: "Approve coaches, pair trainees, and monitor red flags" },
  { key: "forms.manage", label: "Forms & Events", group: "TRAINING & COMMUNITY", description: "Build event/registration forms, export responses, and send connection nudges" },
  { key: "tournaments.manage", label: "Tournaments", group: "TRAINING & COMMUNITY", description: "Create, seed, and moderate chapter tournaments" },
  { key: "teams.manage", label: "Teams & Rosters", group: "TRAINING & COMMUNITY", description: "View all teams (including private/archived), student IDs, and export CSV rosters" },
  { key: "team_coaching.coach", label: "Team Coach", group: "TRAINING & COMMUNITY", description: "Coach assigned competition teams: manage practice sets, goals, notes, and join team PXL IDE rooms" },
  { key: "team_coaching.manage", label: "Team Coaching Manager", group: "TRAINING & COMMUNITY", description: "Assign and unassign team coaches, view all team coaching workspaces, and monitor team progress" },

  // ICPC Contests
  { key: "icpc.manage", label: "ICPC Contest Admin", group: "ICPC CONTESTS", description: "Create/edit ICPC contests, manage teams & form imports, generate credentials & packets, and toggle freeze" },
  { key: "icpc.problems.edit", label: "ICPC Problems & Rejudge", group: "ICPC CONTESTS", description: "Upload/replace problem packages, manage model solutions, tweak limits/tests/statements, and run shadow rejudges" },
  { key: "icpc.judge", label: "ICPC Judge Console", group: "ICPC CONTESTS", description: "Inspect submission code & verdicts, answer/broadcast clarifications, and trigger single-submission rejudges" },
  { key: "icpc.judge.delegate", label: "ICPC Judge Delegation", group: "ICPC CONTESTS", description: "Share judge invites/room codes, approve or revoke Lab PC judge passes, and assign/remove contest judges" },
  { key: "icpc.balloons.run", label: "ICPC Balloon Runner", group: "ICPC CONTESTS", description: "Open the mobile balloon queue to claim, release, and deliver balloons and special prizes" },
  { key: "icpc.balloons.manage", label: "ICPC Balloon Manager", group: "ICPC CONTESTS", description: "Edit balloon colors & team seats live, override/reassign statuses, edit prize fields, and issue manual deliveries" },
] as const satisfies readonly CapabilityDefinition[];

export type ArenaCapability = (typeof ARENA_CAPABILITIES)[number]["key"];
export const ARENA_CAPABILITY_KEYS: readonly ArenaCapability[] = ARENA_CAPABILITIES.map((c) => c.key);

/** Required capability for each consolidated /admin?section=<id>&tab=<tab>. */
export const ADMIN_TAB_CAPABILITY: Record<string, Record<string, ArenaCapability>> = {
  overview: {
    summary: "admin.overview",
    growth: "admin.overview",
    links: "admin.overview",
  },
  people: {
    members: "admin.members",
    access: "admin.access",
    kinds: "admin.kinds",
    tle: "admin.members",
  },
  club: {
    announce: "club.announcements",
    home: "club.home_layout",
    badges: "club.badges",
    contests: "club.games",
    games: "club.games",
    ratings: "ratings.manage",
  },
  comms: {
    notifications: "notifications.broadcast",
    discord: "admin.discord",
  },
  policy: {
    features: "policy.manage",
    roles: "policy.manage",
    inspector: "policy.manage",
  },
  system: {
    data: "admin.data",
    ide: "admin.ide",
    "test-accounts": "admin.test_accounts",
    log: "admin.log",
  },
};

/** Tabless canonical sections rendered in /admin's sidebar. */
export const TABLESS_ADMIN_SECTION_CAPABILITY: Record<string, ArenaCapability> = {
  feedback: "admin.feedback",
  training: "training.manage_all",
  wrapped: "club.wrapped",
};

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

export const ARENA_FEATURES = [
  { key: "daily", label: "Daily Gud", group: "PRACTICE", description: "4 daily problems shared by everyone", defaultMode: "enabled", supportsReadOnly: true },
  { key: "hiit", label: "HIIT", group: "PRACTICE", description: "Daily HIIT campaigns and streak board", defaultMode: "enabled", supportsReadOnly: true },
  { key: "gitgud", label: "Gitgud & Gimme", group: "PRACTICE", description: "Quests, Gimme picker, Upsolve list, and TLE sheet", defaultMode: "enabled", supportsReadOnly: true },
  { key: "shop", label: "GP Shop", group: "PRACTICE", description: "Spend GIT GUD points on profile cosmetics", defaultMode: "enabled", defaultAudience: { requiresHandle: true }, supportsReadOnly: true },
  { key: "gifts", label: "Gift Pile", group: "PRACTICE", description: "Seasonal December gift pile experience", defaultMode: "enabled", supportsReadOnly: true },
  { key: "ide_link", label: "PXL IDE Link", group: "PRACTICE", description: "Navigation link to the standalone PXL IDE", defaultMode: "enabled", supportsReadOnly: false },

  { key: "training", label: "Training Tracks", group: "LEARN", description: "Semester tracks, lectures, slides, and practice sets", defaultMode: "enabled", supportsReadOnly: true },
  { key: "coaching", label: "1:1 Coaching", group: "LEARN", description: "Coach/trainee pairing, plans, topics, and notes", defaultMode: "enabled", defaultAudience: { requiresAuth: true }, supportsReadOnly: true },

  { key: "duels", label: "1v1 Duels", group: "COMPETE", description: "Head-to-head problem races", defaultMode: "enabled", supportsReadOnly: true },
  { key: "minidiv", label: "Mini Divs", group: "COMPETE", description: "Member-hosted mini contests", defaultMode: "enabled", supportsReadOnly: true },
  { key: "tournaments", label: "Tournaments", group: "COMPETE", description: "Knockout and Swiss Arena brackets", defaultMode: "enabled", supportsReadOnly: true },
  { key: "teams", label: "Teams", group: "COMPETE", description: "Form competition teams, track rosters, and launch shared PXL IDE rooms", defaultMode: "enabled", supportsReadOnly: true },
  { key: "icpc", label: "ICPC Contests", group: "COMPETE", description: "Hosted ICPC-style team contests backed by DOMjudge with IDE cockpit, judging, and balloon queues", defaultMode: "disabled", supportsReadOnly: true, navVisible: false },
  { key: "icpc_submission_details", label: "ICPC Submission Details", group: "COMPETE", description: "Allow contestants to open their own ICPC submissions (code, verdict, time/memory, per-testcase status & sample I/O only). Judges & admins always have full access.", defaultMode: "enabled", supportsReadOnly: false, navVisible: false },
  { key: "arena_ratings", label: "Arena Ratings", group: "COMPETE", description: "PXL Arena Elo-MMR rating system across solo ICPC rounds and tournaments (All-Time & Semester)", defaultMode: "enabled", supportsReadOnly: true, navVisible: false },

  { key: "wrapped", label: "PXL Rewind (Wrapped)", group: "COMMUNITY", description: "Annual personal & club wrapped slideshows, PXL Champions, and trading cards", defaultMode: "enabled", supportsReadOnly: true },
  { key: "forms", label: "Forms & Events", group: "COMMUNITY", description: "Event registrations, memberships, and custom forms", defaultMode: "enabled", supportsReadOnly: true },
  { key: "form_nudges", label: "Form Connection Nudges", group: "COMMUNITY", description: "Smart & manual recommendation nudges to connect form respondents", defaultMode: "enabled", supportsReadOnly: true, navVisible: false },
  { key: "leaderboard", label: "Scoreboards & Stats", group: "COMMUNITY", description: "Scoreboards, weekly wrapups, round results, and player search", defaultMode: "enabled", supportsReadOnly: false },
  { key: "todo", label: "To-do list", group: "COMMUNITY", description: "Each member's private study to-do list, exam reminders and /todo on Discord", defaultMode: "enabled", defaultAudience: { requiresAuth: true }, supportsReadOnly: true },
  { key: "notifications", label: "Notifications", group: "COMMUNITY", description: "In-app inbox and home-page updates feed", defaultMode: "enabled", defaultAudience: { requiresAuth: true }, supportsReadOnly: true },
] as const satisfies readonly FeatureDefinition[];

export type ArenaFeatureKey = (typeof ARENA_FEATURES)[number]["key"];
export const ARENA_FEATURE_KEYS: readonly ArenaFeatureKey[] = ARENA_FEATURES.map((f) => f.key);

export const ROLE_COLOR_CHOICES = [
  { value: "bg-console text-paper", label: "Console (dark)" },
  { value: "bg-grape text-white", label: "Grape" },
  { value: "bg-crt text-phosphor", label: "CRT Terminal" },
  { value: "bg-acm text-white", label: "ACM Blue" },
  { value: "bg-signal text-white", label: "Signal Red" },
  { value: "bg-amber text-console", label: "Amber" },
  { value: "bg-phosphor text-console", label: "Phosphor" },
  { value: "bg-sky text-console", label: "Sky" },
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
      "teams.manage",
      "notifications.broadcast",
    ],
    priority: 60,
  },
  {
    slug: "moderator",
    name: "Moderator",
    description: "Moderates members, Daily Gud/duels/Mini Divs, and feedback reports without full system access.",
    color: "bg-sky text-console",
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
    capabilities: ["icpc.judge", "icpc.problems.edit"],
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
    description: "System tools, test accounts, IDE runner, sync, log, and feedback.",
    color: "bg-crt text-phosphor",
    isSystem: true,
    isSuper: false,
    capabilities: ["admin.overview", "admin.test_accounts", "admin.data", "admin.ide", "admin.log", "admin.feedback"],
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

export function isArenaCapability(value: string): value is ArenaCapability {
  return (ARENA_CAPABILITY_KEYS as readonly string[]).includes(value);
}

export function isArenaFeatureKey(value: string): value is ArenaFeatureKey {
  return (ARENA_FEATURE_KEYS as readonly string[]).includes(value);
}

type AdminPolicyLike = {
  can: (cap: ArenaCapability) => boolean;
  isSuper: boolean;
  roles: readonly { name: string }[];
};

/** Allowed tab IDs inside a consolidated /admin?section=<section>, or null for tabless sections. */
export function allowedAdminTabs(policy: AdminPolicyLike, section: string): string[] | null {
  const tabMap = Object.hasOwn(ADMIN_TAB_CAPABILITY, section) ? ADMIN_TAB_CAPABILITY[section] : undefined;
  if (!tabMap) return null;
  return Object.entries(tabMap)
    .filter(([, cap]) => policy.can(cap))
    .map(([tab]) => tab);
}

/** Map of consolidated /admin section -> allowed tab IDs (only includes sections with >=1 allowed tab). */
export function allowedAdminTabMap(policy: AdminPolicyLike): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const section of Object.keys(ADMIN_TAB_CAPABILITY)) {
    const tabs = allowedAdminTabs(policy, section);
    if (tabs && tabs.length > 0) out[section] = tabs;
  }
  return out;
}

/** Every canonical /admin?section=<id> (in ADMIN_GROUPS) this policy grants access to. */
export function allowedAdminSections(policy: AdminPolicyLike): string[] {
  const allowed = new Set<string>();
  for (const [section, tabs] of Object.entries(allowedAdminTabMap(policy))) {
    if (tabs.length > 0) allowed.add(section);
  }
  for (const [section, cap] of Object.entries(TABLESS_ADMIN_SECTION_CAPABILITY)) {
    if (policy.can(cap)) allowed.add(section);
  }
  return [...allowed];
}

/** Human-readable subtitle for the staff menu's Admin Panel link, or null if no admin sections. */
export function adminPanelLabel(policy: AdminPolicyLike): string | null {
  const sections = allowedAdminSections(policy);
  if (sections.length === 0) return null;
  if (policy.isSuper) return "committee tools";
  const top = policy.roles[0];
  return top ? `${top.name.toLowerCase()} tools` : "admin tools";
}
