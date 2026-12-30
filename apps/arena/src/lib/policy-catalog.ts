import {
  ARENA_CAPABILITIES,
  ARENA_CAPABILITY_KEYS,
  ARENA_FEATURES,
  ARENA_FEATURE_KEYS,
  ARENA_ROLE_COLOR_CHOICES as ROLE_COLOR_CHOICES,
  DEFAULT_ARENA_ROLES,
  isArenaCapability,
  isArenaFeatureKey,
  validateRoleChange,
  type ArenaCapability,
  type ArenaFeatureKey,
} from "@pxl/policy";

// ---------------------------------------------------------------------------
// PXL Arena Policy Catalog:
// Re-exports Arena's typed capability/feature/role definitions from `@pxl/policy`
// and adds Arena-specific /admin section/tab mappings.
// ---------------------------------------------------------------------------

export {
  ARENA_CAPABILITIES,
  ARENA_CAPABILITY_KEYS,
  ARENA_FEATURES,
  ARENA_FEATURE_KEYS,
  DEFAULT_ARENA_ROLES,
  ROLE_COLOR_CHOICES,
  isArenaCapability,
  isArenaFeatureKey,
  validateRoleChange,
  type ArenaCapability,
  type ArenaFeatureKey,
};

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
    experiments: "policy.manage",
    roles: "policy.manage",
    inspector: "policy.manage",
  },
  system: {
    setup: "admin.data",
    handover: "admin.data",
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
