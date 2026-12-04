import type { CapabilityDefinition, FeatureDefinition, RoleRecord } from "./policy-engine";

// ---------------------------------------------------------------------------
// PXL Reviews Policy Catalog:
// Decouples admin roles from platform code and controls global/portal features
// while keeping student review submissions strictly anonymous.
// ---------------------------------------------------------------------------

export const REVIEWS_CAPABILITIES = [
  // Policy & System
  { key: "policy.manage", label: "Manage Policy Engine", group: "POLICY & SYSTEM", description: "Create/edit roles, toggle features, and inspect policies" },
  { key: "admins.manage", label: "Manage Admins", group: "POLICY & SYSTEM", description: "Invite, deactivate, reset, and assign roles to committee admins" },
  { key: "audit.view", label: "Activity Log", group: "POLICY & SYSTEM", description: "View the committee and trainer audit log" },
  { key: "test_accounts.manage", label: "Test Accounts", group: "POLICY & SYSTEM", description: "Create and switch into ephemeral sandbox accounts" },

  // Operations
  { key: "trainers.manage", label: "Manage Trainers", group: "OPERATIONS", description: "Add trainers, send portal invites, and manage access" },
  { key: "lectures.manage", label: "Manage Lectures", group: "OPERATIONS", description: "Create, open, close, edit attendance, and delete lectures" },
  { key: "semesters.manage", label: "Manage Semesters", group: "OPERATIONS", description: "Start new semesters and archive previous ones" },

  // Moderation & Data
  { key: "moderation.manage", label: "Comment Moderation", group: "MODERATION & DATA", description: "Approve or hide held student comments" },
  { key: "exports.download", label: "Export Data", group: "MODERATION & DATA", description: "Download anonymized lecture and trainer CSV reports" },
] as const satisfies readonly CapabilityDefinition[];

export type ReviewsCapability = (typeof REVIEWS_CAPABILITIES)[number]["key"];
export const REVIEWS_CAPABILITY_KEYS: readonly ReviewsCapability[] = REVIEWS_CAPABILITIES.map((c) => c.key);

export const REVIEWS_FEATURES = [
  {
    key: "reviews.submissions",
    label: "Review Submissions",
    group: "PUBLIC (ANONYMOUS)",
    description: "Public student lecture review intake (/r/[code]). Global & time-window only — never tracks students.",
    defaultMode: "enabled",
    supportsReadOnly: false,
  },
  {
    key: "trainer.portal",
    label: "Trainer Portal",
    group: "TRAINER PORTAL",
    description: "Trainer login and dashboard (/trainer)",
    defaultMode: "enabled",
    supportsReadOnly: true,
  },
  {
    key: "trainer.lectures",
    label: "Trainer Self-Manage Lectures",
    group: "TRAINER PORTAL",
    description: "Allow trainers to create, edit, open, and close their own lectures",
    defaultMode: "enabled",
    supportsReadOnly: false,
  },
  {
    key: "trainer.report_comments",
    label: "Trainer Comment Reporting",
    group: "TRAINER PORTAL",
    description: "Allow trainers to flag comments for committee review",
    defaultMode: "enabled",
    supportsReadOnly: false,
  },
  {
    key: "exports",
    label: "CSV Exports",
    group: "DATA & TOOLS",
    description: "Anonymized CSV exports for admins and trainers",
    defaultMode: "enabled",
    supportsReadOnly: false,
  },
  {
    key: "test_accounts",
    label: "Test Accounts Sandbox",
    group: "DATA & TOOLS",
    description: "Ephemeral test admin and trainer accounts",
    defaultMode: "enabled",
    supportsReadOnly: false,
  },
] as const satisfies readonly FeatureDefinition[];

export type ReviewsFeatureKey = (typeof REVIEWS_FEATURES)[number]["key"];
export const REVIEWS_FEATURE_KEYS: readonly ReviewsFeatureKey[] = REVIEWS_FEATURES.map((f) => f.key);

export const ROLE_COLOR_CHOICES = [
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

export function isReviewsCapability(value: string): value is ReviewsCapability {
  return (REVIEWS_CAPABILITY_KEYS as readonly string[]).includes(value);
}

export function isReviewsFeatureKey(value: string): value is ReviewsFeatureKey {
  return (REVIEWS_FEATURE_KEYS as readonly string[]).includes(value);
}
