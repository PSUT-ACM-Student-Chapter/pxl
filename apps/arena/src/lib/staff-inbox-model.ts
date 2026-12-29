export type StaffInboxUrgency = "urgent" | "action" | "info";

export type StaffInboxItem = {
  id: string;
  area: string;
  title: string;
  detail?: string;
  count?: number;
  urgency: StaffInboxUrgency;
  href: string | null;
  cta?: string;
};

export type StaffWorkspaceLink = {
  id: string;
  icon: string;
  label: string;
  hint: string;
  href: string;
  badge?: string;
  badgeTone?: "warn" | "info" | "neutral";
};

export type StaffInboxRawCounts = {
  // Admin-panel signals (already computed on Overview)
  prodDeployPaused?: { paused: boolean; reason?: string | null } | null;
  openFeedback: number;
  allowlistExpired: number;
  unlinkedMembers: number;
  bannedMembers: number;
  pendingHandleChecks: number;
  semesterName: string;
  semesterDays: number;
  hasTrainingHeads: boolean;
  untrainedTracks: string[];

  // Standalone staff workspace signals (0 when staff member lacks capability)
  pendingJudgeRequests: number;
  pendingJudgeContestSlug: string | null;
  runningIcpcContests: number;
  upcomingIcpcContests: number;
  nextIcpcContestSlug: string | null;
  nextIcpcContestTitle: string | null;
  pendingCoachApplications: number;
  coachPoolWaiting: number;
  activeIdeSessions: number;
  activeHiitEditions: number;
  draftHiitEditions: number;
  activeTeams: number;
  openForms: number;
};

export type StaffInboxCapabilities = {
  isSuper: boolean;
  allowedAdmin: (section: string, tab?: string | null) => boolean;
  canIcpcManage: boolean;
  /** True for icpc.manage or icpc.judge.delegate (can approve/deny pending judge onboarding requests). */
  canApproveIcpcJudges: boolean;
  /** True for any ICPC staff (manage, judge, problems, balloons) who should see the ICPC workspace shortcut. */
  canIcpcWorkspace: boolean;
  canCoachingManage: boolean;
  canContestMode: boolean;
  canHiitManage: boolean;
  canTeamsManage: boolean;
  canFormsManage: boolean;
  trainerTracks: { slug: string; name: string }[];
  isTrainingHead: boolean;
  canTrainingFeature: boolean;
};

const URGENCY_RANK: Record<StaffInboxUrgency, number> = {
  urgent: 0,
  action: 1,
  info: 2,
};

/**
 * Assemble the role-filtered Committee Inbox items and standalone Staff Workspace shortcuts.
 * Pure & deterministic so it can be unit-tested cleanly without Postgres.
 */
export function buildStaffInbox(
  counts: StaffInboxRawCounts,
  caps: StaffInboxCapabilities,
): {
  items: StaffInboxItem[];
  workspaces: StaffWorkspaceLink[];
  actionableCount: number;
} {
  const items: StaffInboxItem[] = [];

  // 1. System / Ops urgent signals
  if (caps.isSuper && counts.prodDeployPaused?.paused) {
    items.push({
      id: "prod-deploy-paused",
      area: "SYSTEM",
      title: "Production auto-deploys are PAUSED",
      detail: counts.prodDeployPaused.reason
        ? `${counts.prodDeployPaused.reason} — remember to resume after the contest.`
        : "Remember to resume auto-deploys once the contest finishes.",
      urgency: "urgent",
      href: caps.allowedAdmin("system") ? "/admin?section=system" : null,
      cta: "Manage",
    });
  }

  // 2. ICPC Contests & Judge Requests
  if (caps.canApproveIcpcJudges && counts.pendingJudgeRequests > 0) {
    const slugHref = counts.pendingJudgeContestSlug
      ? `/icpc/${encodeURIComponent(counts.pendingJudgeContestSlug)}/${caps.canIcpcManage ? "admin" : "judge"}`
      : "/icpc";
    items.push({
      id: "icpc-judge-requests",
      area: "ICPC",
      title: `${counts.pendingJudgeRequests} pending judge access request${counts.pendingJudgeRequests === 1 ? "" : "s"}`,
      detail: "Approve or deny waiting judges & lab passes.",
      count: counts.pendingJudgeRequests,
      urgency: "urgent",
      href: slugHref,
      cta: "Review",
    });
  }

  if (caps.canIcpcManage && counts.runningIcpcContests > 0) {
    const slugHref = counts.nextIcpcContestSlug
      ? `/icpc/${encodeURIComponent(counts.nextIcpcContestSlug)}/admin`
      : "/icpc";
    items.push({
      id: "icpc-running",
      area: "ICPC",
      title:
        counts.runningIcpcContests === 1 && counts.nextIcpcContestTitle
          ? `Live contest: ${counts.nextIcpcContestTitle}`
          : `${counts.runningIcpcContests} ICPC contest${counts.runningIcpcContests === 1 ? "" : "s"} running now`,
      detail: "Monitor submissions, clarifications, balloons & scoreboard freeze.",
      count: counts.runningIcpcContests,
      urgency: "urgent",
      href: slugHref,
      cta: "Open Console",
    });
  } else if (caps.canIcpcManage && counts.upcomingIcpcContests > 0) {
    const slugHref = counts.nextIcpcContestSlug
      ? `/icpc/${encodeURIComponent(counts.nextIcpcContestSlug)}/admin`
      : "/icpc";
    items.push({
      id: "icpc-upcoming",
      area: "ICPC",
      title:
        counts.upcomingIcpcContests === 1 && counts.nextIcpcContestTitle
          ? `Upcoming ICPC contest: ${counts.nextIcpcContestTitle}`
          : `${counts.upcomingIcpcContests} ICPC contests starting within 7 days`,
      detail: "Check preflight readiness, problems, and team seat maps.",
      count: counts.upcomingIcpcContests,
      urgency: "action",
      href: slugHref,
      cta: "Preflight",
    });
  }

  // 3. Active IDE Contest Mode sessions
  if (caps.canContestMode && counts.activeIdeSessions > 0) {
    items.push({
      id: "ide-contest-mode",
      area: "IDE",
      title: `${counts.activeIdeSessions} active IDE Contest Mode session${counts.activeIdeSessions === 1 ? "" : "s"}`,
      detail: "Live proctoring and audit logs.",
      count: counts.activeIdeSessions,
      urgency: "urgent",
      href: "/contest-mode",
      cta: "Proctor",
    });
  }

  // 4. Help & Feedback tickets
  if (caps.allowedAdmin("feedback") && counts.openFeedback > 0) {
    items.push({
      id: "feedback-new",
      area: "FEEDBACK",
      title: `${counts.openFeedback} new help ticket${counts.openFeedback === 1 ? "" : "s"}`,
      detail: "Student bug reports, ideas, and questions awaiting reply.",
      count: counts.openFeedback,
      urgency: "action",
      href: "/admin?section=feedback&status=new",
      cta: "Reply",
    });
  }

  // 5. Coaching approvals & waiting pool
  if (caps.canCoachingManage && counts.pendingCoachApplications > 0) {
    items.push({
      id: "coaching-approvals",
      area: "COACHING",
      title: `${counts.pendingCoachApplications} coach application${counts.pendingCoachApplications === 1 ? "" : "s"} waiting for approval`,
      detail: "Review volunteers in Coaching Manager.",
      count: counts.pendingCoachApplications,
      urgency: "action",
      href: "/coach/manage",
      cta: "Approve",
    });
  }

  if (caps.canCoachingManage && counts.coachPoolWaiting > 0) {
    items.push({
      id: "coaching-pool",
      area: "COACHING",
      title: `${counts.coachPoolWaiting} student${counts.coachPoolWaiting === 1 ? "" : "s"} waiting in coaching pool`,
      detail: "Pair unmatched students with available coaches.",
      count: counts.coachPoolWaiting,
      urgency: "action",
      href: "/coach/manage",
      cta: "Pair",
    });
  }

  // 6. Training semester handover checks
  if (caps.allowedAdmin("training")) {
    if (!counts.hasTrainingHeads) {
      items.push({
        id: "training-no-head",
        area: "TRAINING",
        title: `No head of training assigned for ${counts.semesterName}`,
        urgency: "action",
        href: "/admin?section=training",
        cta: "Assign",
      });
    }
    if (counts.untrainedTracks.length > 0) {
      items.push({
        id: "training-untrained-tracks",
        area: "TRAINING",
        title: `Missing trainers for ${counts.untrainedTracks.join(", ")}`,
        detail: counts.semesterName,
        count: counts.untrainedTracks.length,
        urgency: "action",
        href: "/admin?section=training",
        cta: "Assign",
      });
    }
    if (counts.semesterDays > 150) {
      items.push({
        id: "training-new-semester",
        area: "TRAINING",
        title: `${counts.semesterName} started ${counts.semesterDays} days ago`,
        detail: "Time to roll over to the next semester?",
        urgency: "info",
        href: "/admin?section=training",
        cta: "Review",
      });
    }
  }

  // 7. People & Access hygiene
  if (caps.allowedAdmin("people", "access") && counts.allowlistExpired > 0) {
    items.push({
      id: "allowlist-expired",
      area: "ACCESS",
      title: `${counts.allowlistExpired} expired allowlist entr${counts.allowlistExpired === 1 ? "y" : "ies"}`,
      count: counts.allowlistExpired,
      urgency: "action",
      href: "/admin?section=people&tab=access",
      cta: "Clean up",
    });
  }

  if (caps.allowedAdmin("people", "members")) {
    if (counts.unlinkedMembers > 0) {
      items.push({
        id: "members-unlinked",
        area: "PEOPLE",
        title: `${counts.unlinkedMembers} member${counts.unlinkedMembers === 1 ? " hasn't" : "s haven't"} linked a Codeforces handle`,
        count: counts.unlinkedMembers,
        urgency: "info",
        href: "/admin?section=people&tab=members&status=unlinked",
        cta: "View",
      });
    }
    if (counts.bannedMembers > 0) {
      items.push({
        id: "members-banned",
        area: "PEOPLE",
        title: `${counts.bannedMembers} banned account${counts.bannedMembers === 1 ? "" : "s"}`,
        count: counts.bannedMembers,
        urgency: "info",
        href: "/admin?section=people&tab=members&status=banned",
        cta: "View",
      });
    }
    if (counts.pendingHandleChecks > 0) {
      items.push({
        id: "handle-checks",
        area: "PEOPLE",
        title: `${counts.pendingHandleChecks} handle verification${counts.pendingHandleChecks === 1 ? "" : "s"} currently in progress`,
        count: counts.pendingHandleChecks,
        urgency: "info",
        href: null,
      });
    }
  }

  // Sort strictly by urgency (urgent -> action -> info), keeping stable order within each band.
  items.sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]);

  // Role-filtered standalone Staff Workspaces so officers never hunt between /admin and ⚙ manage.
  const workspaces: StaffWorkspaceLink[] = [];

  if (caps.canIcpcWorkspace) {
    const icpcUrgent = (caps.canApproveIcpcJudges ? counts.pendingJudgeRequests : 0) + (caps.canIcpcManage ? counts.runningIcpcContests : 0);
    const icpcSoon = caps.canIcpcManage ? counts.upcomingIcpcContests : 0;
    workspaces.push({
      id: "ws-icpc",
      icon: "🏆",
      label: "ICPC Contests",
      hint: "Contests, judges, balloons & seat maps",
      href: "/icpc",
      badge:
        icpcUrgent > 0
          ? `${icpcUrgent} active`
          : icpcSoon > 0
            ? `${icpcSoon} soon`
            : undefined,
      badgeTone: icpcUrgent > 0 ? "warn" : icpcSoon > 0 ? "info" : "neutral",
    });
  }

  if (caps.canCoachingManage) {
    const coachingPending = counts.pendingCoachApplications + counts.coachPoolWaiting;
    workspaces.push({
      id: "ws-coaching",
      icon: "🎯",
      label: "Coaching Manager",
      hint: "Approve coaches, pair trainees & red flags",
      href: "/coach/manage",
      badge: coachingPending > 0 ? `${coachingPending} waiting` : undefined,
      badgeTone: coachingPending > 0 ? "warn" : "neutral",
    });
  }

  if (caps.canContestMode) {
    workspaces.push({
      id: "ws-contest-mode",
      icon: "🔒",
      label: "IDE Contest Mode",
      hint: "Proctor sessions & integrity audits",
      href: "/contest-mode",
      badge: counts.activeIdeSessions > 0 ? `${counts.activeIdeSessions} live` : undefined,
      badgeTone: counts.activeIdeSessions > 0 ? "warn" : "neutral",
    });
  }

  if (caps.canHiitManage) {
    workspaces.push({
      id: "ws-hiit",
      icon: "🌙",
      label: "HIIT Manager",
      hint: "Editions, daily problems & editorials",
      href: "/hiit/manage",
      badge:
        counts.activeHiitEditions > 0
          ? `${counts.activeHiitEditions} live`
          : counts.draftHiitEditions > 0
            ? `${counts.draftHiitEditions} draft`
            : undefined,
      badgeTone: counts.activeHiitEditions > 0 ? "info" : "neutral",
    });
  }

  if (caps.canTeamsManage) {
    workspaces.push({
      id: "ws-teams",
      icon: "👥",
      label: "Teams Manager",
      hint: "ICPC rosters, student IDs & CSV exports",
      href: "/teams/manage",
      badge: counts.activeTeams > 0 ? `${counts.activeTeams} teams` : undefined,
      badgeTone: "neutral",
    });
  }

  if (caps.canFormsManage) {
    workspaces.push({
      id: "ws-forms",
      icon: "📝",
      label: "Forms & Events",
      hint: "Registrations, attendance & form builder",
      href: "/forms",
      badge: counts.openForms > 0 ? `${counts.openForms} open` : undefined,
      badgeTone: counts.openForms > 0 ? "info" : "neutral",
    });
  }

  if (caps.canTrainingFeature) {
    for (const track of caps.trainerTracks) {
      workspaces.push({
        id: `ws-track-${track.slug}`,
        icon: "✎",
        label: `Trainer: ${track.name}`,
        hint: "Lectures, problem sets & student matrix",
        href: `/training/${encodeURIComponent(track.slug)}/manage`,
      });
    }
    if (caps.isTrainingHead) {
      workspaces.push({
        id: "ws-announce",
        icon: "📣",
        label: "Site Announcement",
        hint: "Head of training sitewide banner",
        href: "/training/announce",
      });
    }
  }

  const actionableCount = items.filter((i) => i.urgency !== "info").length;
  return { items, workspaces, actionableCount };
}
