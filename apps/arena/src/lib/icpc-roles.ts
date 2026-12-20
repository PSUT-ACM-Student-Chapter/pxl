// Pure domain rules for ICPC contest roles, Policy Engine capability mapping,
// contestant access controls, and per-event notification routing.

import type { ArenaCapability } from "./policy-catalog";

export type IcpcStaffRole = "admin" | "judge" | "balloon_runner";
export type IcpcRoleId = IcpcStaffRole | "contestant";

export type IcpcPolicyCapability = Extract<
  ArenaCapability,
  | "icpc.manage"
  | "icpc.problems.edit"
  | "icpc.judge"
  | "icpc.judge.delegate"
  | "icpc.balloons.run"
  | "icpc.balloons.manage"
>;

export const ICPC_POLICY_CAPABILITIES: readonly {
  key: IcpcPolicyCapability;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    key: "icpc.manage",
    label: "Contest Studio & Admin",
    shortLabel: "Studio Admin",
    description: "Manage contest clock, teams, roles, freeze/ceremony, and settings",
  },
  {
    key: "icpc.problems.edit",
    label: "Problems & Rejudge",
    shortLabel: "Problems",
    description: "Upload/edit problem packages, statements, limits, and run shadow rejudges",
  },
  {
    key: "icpc.judge",
    label: "Judge Console",
    shortLabel: "Judge Console",
    description: "Inspect submissions, issue manual verdicts, and answer/broadcast clarifications",
  },
  {
    key: "icpc.judge.delegate",
    label: "Delegate & Share Judges",
    shortLabel: "Delegate Judges",
    description: "Share judge invites/room codes, approve/revoke judge passes, and add/remove contest judges",
  },
  {
    key: "icpc.balloons.run",
    label: "Balloon & Print Queue",
    shortLabel: "Balloon Runner",
    description: "Claim and deliver balloons and lab print jobs to team desks",
  },
  {
    key: "icpc.balloons.manage",
    label: "Balloon Manager",
    shortLabel: "Balloon Mgr",
    description: "Override balloon statuses, edit balloon colors/seats, and add manual deliveries",
  },
] as const;

const VALID_CAP_SET = new Set<string>(ICPC_POLICY_CAPABILITIES.map((c) => c.key));
const ALL_ICPC_CAPS: readonly IcpcPolicyCapability[] = ICPC_POLICY_CAPABILITIES.map((c) => c.key);

export type IcpcNotificationEvent =
  | "balloons"
  | "clarifications"
  | "submission_reviews"
  | "print_jobs"
  | "domjudge_alerts"
  | "contest_announcements";

export const ICPC_NOTIFICATION_EVENTS: readonly {
  key: IcpcNotificationEvent;
  icon: string;
  label: string;
  description: string;
  applicableRoles: readonly IcpcRoleId[];
}[] = [
  {
    key: "balloons",
    icon: "🎈",
    label: "New Balloons Ready",
    description: "Triggered when a team gets Accepted and an unclaimed balloon enters the queue.",
    applicableRoles: ["admin", "judge", "balloon_runner"],
  },
  {
    key: "submission_reviews",
    icon: "⚖️",
    label: "Manual Judge Reviews",
    description: "Triggered when a submission awaits manual judge review (hybrid judging mode).",
    applicableRoles: ["admin", "judge", "balloon_runner"],
  },
  {
    key: "clarifications",
    icon: "❓",
    label: "Team Clarifications",
    description: "Triggered when a team submits a new question to the judges.",
    applicableRoles: ["admin", "judge", "balloon_runner"],
  },
  {
    key: "print_jobs",
    icon: "🖨️",
    label: "Lab Print Requests",
    description: "Triggered when a team sends source code to the lab printing queue.",
    applicableRoles: ["admin", "judge", "balloon_runner"],
  },
  {
    key: "domjudge_alerts",
    icon: "🚨",
    label: "DOMjudge & Judgehost Alerts",
    description: "Critical ops alerts when DOMjudge is unreachable, judgehosts go offline, or queues stall.",
    applicableRoles: ["admin", "judge"],
  },
  {
    key: "contest_announcements",
    icon: "📢",
    label: "Announcements & Verdict Alerts",
    description: "Contestant browser/sound alerts when judges post an announcement, reply, or judge a submission.",
    applicableRoles: ["contestant"],
  },
] as const;

export const ICPC_ROLE_META: Record<
  IcpcRoleId,
  {
    id: IcpcRoleId;
    label: string;
    shortLabel: string;
    icon: string;
    badgeClass: string;
    description: string;
  }
> = {
  admin: {
    id: "admin",
    label: "Contest Admin",
    shortLabel: "Admin",
    icon: "🛡️",
    badgeClass: "border-console bg-console text-paper",
    description: "Full contest control: lifecycle, problems, teams, roles, freeze & ceremony.",
  },
  judge: {
    id: "judge",
    label: "Judge",
    shortLabel: "Judge",
    icon: "⚖️",
    badgeClass: "border-acm bg-acm/15 text-acm",
    description: "Reviews submissions, answers clarifications, and monitors problem health.",
  },
  balloon_runner: {
    id: "balloon_runner",
    label: "Balloon Runner",
    shortLabel: "Runner",
    icon: "🎈",
    badgeClass: "border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300",
    description: "Mobile queue volunteer who claims and delivers balloons and printouts to desks.",
  },
  contestant: {
    id: "contestant",
    label: "Contestant",
    shortLabel: "Contestant",
    icon: "🏆",
    badgeClass: "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
    description: "Competing teams signed in via Arena account or lab desk code (/c/CODE).",
  },
};

export type IcpcContestantAccess = {
  allowClarifications: boolean;
  allowPrintQueue: boolean;
  allowScoreboard: boolean;
};

export type IcpcContestRolePolicy = {
  /** Per-contest capability overrides for staff roles (admin always holds all ICPC capabilities). */
  roleCapabilities: {
    judge: IcpcPolicyCapability[];
    balloon_runner: IcpcPolicyCapability[];
  };
  /** Contestant feature access controls for this contest. */
  contestantAccess: IcpcContestantAccess;
  /** Which roles receive live notifications for each contest event. */
  notifications: Record<IcpcNotificationEvent, IcpcRoleId[]>;
  /** Whether global site admins (`users.isAdmin`) also receive events enabled for `admin`. */
  includeGlobalAdminsInNotifications: boolean;
};

export const DEFAULT_ICPC_ROLE_POLICY: IcpcContestRolePolicy = {
  roleCapabilities: {
    judge: ["icpc.judge", "icpc.problems.edit", "icpc.balloons.run"],
    balloon_runner: ["icpc.balloons.run"],
  },
  contestantAccess: {
    allowClarifications: true,
    allowPrintQueue: true,
    allowScoreboard: true,
  },
  notifications: {
    balloons: ["admin", "balloon_runner"],
    submission_reviews: ["admin", "judge"],
    clarifications: ["admin", "judge"],
    print_jobs: ["admin", "balloon_runner"],
    domjudge_alerts: ["admin", "judge"],
    contest_announcements: ["contestant"],
  },
  includeGlobalAdminsInNotifications: true,
};

export function icpcRolePolicyKvKey(contestId: string): string {
  return `icpc:role-policy:${contestId}`;
}

function sanitizeCapabilities(raw: unknown, fallback: readonly IcpcPolicyCapability[]): IcpcPolicyCapability[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<IcpcPolicyCapability>();
  for (const item of raw) {
    if (typeof item === "string" && VALID_CAP_SET.has(item)) {
      seen.add(item as IcpcPolicyCapability);
    }
  }
  return [...seen];
}

function sanitizeEventRoles(
  raw: unknown,
  applicable: readonly IcpcRoleId[],
  fallback: readonly IcpcRoleId[],
): IcpcRoleId[] {
  if (!Array.isArray(raw)) return [...fallback];
  const allowed = new Set<string>(applicable);
  const seen = new Set<IcpcRoleId>();
  for (const item of raw) {
    if (typeof item === "string" && allowed.has(item)) {
      seen.add(item as IcpcRoleId);
    }
  }
  return [...seen];
}

/** Parse and sanitize stored KV JSON into a complete `IcpcContestRolePolicy`. */
export function parseIcpcRolePolicy(raw: string | null | undefined): IcpcContestRolePolicy {
  if (!raw) {
    return {
      roleCapabilities: {
        judge: [...DEFAULT_ICPC_ROLE_POLICY.roleCapabilities.judge],
        balloon_runner: [...DEFAULT_ICPC_ROLE_POLICY.roleCapabilities.balloon_runner],
      },
      contestantAccess: { ...DEFAULT_ICPC_ROLE_POLICY.contestantAccess },
      notifications: {
        balloons: [...DEFAULT_ICPC_ROLE_POLICY.notifications.balloons],
        submission_reviews: [...DEFAULT_ICPC_ROLE_POLICY.notifications.submission_reviews],
        clarifications: [...DEFAULT_ICPC_ROLE_POLICY.notifications.clarifications],
        print_jobs: [...DEFAULT_ICPC_ROLE_POLICY.notifications.print_jobs],
        domjudge_alerts: [...DEFAULT_ICPC_ROLE_POLICY.notifications.domjudge_alerts],
        contest_announcements: [...DEFAULT_ICPC_ROLE_POLICY.notifications.contest_announcements],
      },
      includeGlobalAdminsInNotifications: DEFAULT_ICPC_ROLE_POLICY.includeGlobalAdminsInNotifications,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return parseIcpcRolePolicy(null);
  }
  if (!parsed || typeof parsed !== "object") return parseIcpcRolePolicy(null);
  const obj = parsed as Record<string, unknown>;

  const rawCaps = (obj.roleCapabilities && typeof obj.roleCapabilities === "object"
    ? obj.roleCapabilities
    : {}) as Record<string, unknown>;

  const rawAccess = (obj.contestantAccess && typeof obj.contestantAccess === "object"
    ? obj.contestantAccess
    : {}) as Record<string, unknown>;

  const rawNotifs = (obj.notifications && typeof obj.notifications === "object"
    ? obj.notifications
    : {}) as Record<string, unknown>;

  const notifications = {} as Record<IcpcNotificationEvent, IcpcRoleId[]>;
  for (const evt of ICPC_NOTIFICATION_EVENTS) {
    notifications[evt.key] = sanitizeEventRoles(
      rawNotifs[evt.key],
      evt.applicableRoles,
      DEFAULT_ICPC_ROLE_POLICY.notifications[evt.key],
    );
  }

  return {
    roleCapabilities: {
      judge: sanitizeCapabilities(rawCaps.judge, DEFAULT_ICPC_ROLE_POLICY.roleCapabilities.judge),
      balloon_runner: sanitizeCapabilities(
        rawCaps.balloon_runner,
        DEFAULT_ICPC_ROLE_POLICY.roleCapabilities.balloon_runner,
      ),
    },
    contestantAccess: {
      allowClarifications:
        typeof rawAccess.allowClarifications === "boolean"
          ? rawAccess.allowClarifications
          : DEFAULT_ICPC_ROLE_POLICY.contestantAccess.allowClarifications,
      allowPrintQueue:
        typeof rawAccess.allowPrintQueue === "boolean"
          ? rawAccess.allowPrintQueue
          : DEFAULT_ICPC_ROLE_POLICY.contestantAccess.allowPrintQueue,
      allowScoreboard:
        typeof rawAccess.allowScoreboard === "boolean"
          ? rawAccess.allowScoreboard
          : DEFAULT_ICPC_ROLE_POLICY.contestantAccess.allowScoreboard,
    },
    notifications,
    includeGlobalAdminsInNotifications:
      typeof obj.includeGlobalAdminsInNotifications === "boolean"
        ? obj.includeGlobalAdminsInNotifications
        : DEFAULT_ICPC_ROLE_POLICY.includeGlobalAdminsInNotifications,
  };
}

/** Resolve all ICPC Policy Engine capabilities granted by a user's per-contest `icpc_staff` roles. */
export function resolveStaffCapabilities(
  staffRoles: Iterable<IcpcStaffRole>,
  policy: IcpcContestRolePolicy = DEFAULT_ICPC_ROLE_POLICY,
): Set<IcpcPolicyCapability> {
  const granted = new Set<IcpcPolicyCapability>();
  for (const role of staffRoles) {
    if (role === "admin") {
      for (const cap of ALL_ICPC_CAPS) granted.add(cap);
    } else if (role === "judge") {
      for (const cap of policy.roleCapabilities.judge) granted.add(cap);
    } else if (role === "balloon_runner") {
      for (const cap of policy.roleCapabilities.balloon_runner) granted.add(cap);
    }
  }
  return granted;
}

/** Return the staff roles configured to receive live notifications for `event`. */
export function resolveEventStaffRoles(
  event: IcpcNotificationEvent,
  policy: IcpcContestRolePolicy = DEFAULT_ICPC_ROLE_POLICY,
): IcpcStaffRole[] {
  const configured = policy.notifications[event] ?? [];
  return configured.filter((r): r is IcpcStaffRole => r === "admin" || r === "judge" || r === "balloon_runner");
}

/** Return the global Policy Engine capabilities that correspond to a set of ICPC staff roles. */
export function globalCapabilitiesForStaffRoles(roles: readonly IcpcStaffRole[]): IcpcPolicyCapability[] {
  const caps = new Set<IcpcPolicyCapability>();
  for (const r of roles) {
    if (r === "admin") caps.add("icpc.manage");
    if (r === "judge") caps.add("icpc.judge");
    if (r === "balloon_runner") {
      caps.add("icpc.balloons.run");
      caps.add("icpc.balloons.manage");
    }
  }
  return [...caps];
}
