import "server-only";
import { sql } from "drizzle-orm";
import { coaches, coachPool, db, forms, hiitEditions, icpcContests, icpcJudgeRequests, ideContestSessions, teams } from "@/db";
import type { User } from "./auth";
import { canManageGlobalIdeContest } from "./ide-contest";
import type { currentPolicy } from "./policy";
import {
  buildStaffInbox,
  type StaffInboxCapabilities,
  type StaffInboxItem,
  type StaffInboxRawCounts,
  type StaffWorkspaceLink,
} from "./staff-inbox-model";

export type ArenaPolicy = Awaited<ReturnType<typeof currentPolicy>>;

export type { StaffInboxItem, StaffWorkspaceLink };

export type CommitteeInboxResult = {
  items: StaffInboxItem[];
  workspaces: StaffWorkspaceLink[];
  actionableCount: number;
};

export type StandaloneInboxSnapshot = {
  caps: Omit<StaffInboxCapabilities, "allowedAdmin">;
  counts: Pick<
    StaffInboxRawCounts,
    | "pendingJudgeRequests"
    | "pendingJudgeContestSlug"
    | "runningIcpcContests"
    | "upcomingIcpcContests"
    | "nextIcpcContestSlug"
    | "nextIcpcContestTitle"
    | "pendingCoachApplications"
    | "coachPoolWaiting"
    | "activeIdeSessions"
    | "activeHiitEditions"
    | "draftHiitEditions"
    | "activeTeams"
    | "openForms"
  >;
};

export type StaffTrainingRoles = {
  isTrainingHead: boolean;
  trainerTracks: { slug: string; name: string }[];
};

/**
 * Fetch live pending staff counts across standalone management routes in ONE
 * conditional SQL round-trip, strictly gated by the viewer's @pxl/policy capabilities
 * and real route permissions. Reuses Overview's already-loaded training roles to avoid
 * duplicate DB queries on the shared VPS.
 */
export async function fetchStandaloneStaffSignals(
  user: Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee">,
  policy: ArenaPolicy,
  trainingPromise: Promise<StaffTrainingRoles> | StaffTrainingRoles,
): Promise<StandaloneInboxSnapshot> {
  const training = await Promise.resolve(trainingPromise).catch((err) => {
    console.error("[staff-inbox] failed to resolve training roles", err);
    return { isTrainingHead: false, trainerTracks: [] as { slug: string; name: string }[] };
  });
  const trainerTracks = training.trainerTracks;
  const trainerSlugs = trainerTracks.map((t) => t.slug);
  const isTrainerOrHead = Boolean(training.isTrainingHead || trainerTracks.length > 0);

  const fastGlobalIde = Boolean(
    policy.isSuper || user.isAdmin || user.isDeveloper || user.isCommittee || training.isTrainingHead,
  );
  const canGlobalIde = fastGlobalIde
    ? true
    : await canManageGlobalIdeContest(user).catch((err) => {
        console.error("[staff-inbox] failed to evaluate IDE contest host capability", err);
        return false;
      });

  const canIcpcManage = Boolean(policy.isSuper || policy.can("icpc.manage"));
  const canApproveIcpcJudges = Boolean(canIcpcManage || policy.can("icpc.judge.delegate"));
  const canIcpcWorkspace = Boolean(
    canApproveIcpcJudges ||
      policy.can("icpc.judge") ||
      policy.can("icpc.problems.edit") ||
      policy.can("icpc.balloons.run") ||
      policy.can("icpc.balloons.manage"),
  );
  const canContestMode = Boolean(canGlobalIde || trainerSlugs.length > 0);

  const caps: Omit<StaffInboxCapabilities, "allowedAdmin"> = {
    isSuper: policy.isSuper,
    canIcpcManage,
    canApproveIcpcJudges,
    canIcpcWorkspace,
    canCoachingManage: Boolean(policy.can("coaching.manage") && policy.canNavFeature("coaching")),
    canContestMode,
    canHiitManage: Boolean((policy.can("hiit.manage") || isTrainerOrHead) && policy.canNavFeature("hiit")),
    canTeamsManage: Boolean(policy.can("teams.manage") && policy.canNavFeature("teams")),
    canFormsManage: Boolean(policy.can("forms.manage") && policy.canNavFeature("forms")),
    trainerTracks,
    isTrainingHead: training.isTrainingHead,
    canTrainingFeature: policy.canNavFeature("training"),
  };

  const needsQuery =
    caps.canIcpcManage ||
    caps.canApproveIcpcJudges ||
    caps.canCoachingManage ||
    caps.canContestMode ||
    caps.canHiitManage ||
    caps.canTeamsManage ||
    caps.canFormsManage;

  type Row = {
    pending_judge_requests: number;
    pending_judge_contest_slug: string | null;
    running_icpc_contests: number;
    upcoming_icpc_contests: number;
    next_icpc_slug: string | null;
    next_icpc_title: string | null;
    pending_coach_apps: number;
    coach_pool_waiting: number;
    active_ide_sessions: number;
    active_hiit_editions: number;
    draft_hiit_editions: number;
    active_teams: number;
    open_forms: number;
  };

  let row: Row | undefined;
  if (needsQuery) {
    const ideScopeFilter = canGlobalIde
      ? sql`TRUE`
      : trainerSlugs.length > 0
        ? sql`(s.created_by_id = ${user.id} OR (s.scope = 'track' AND s.target_track_slug IN (${sql.join(
            trainerSlugs.map((slug) => sql`${slug}`),
            sql`, `,
          )})))`
        : sql`s.created_by_id = ${user.id}`;

    [row] = await db.execute<Row>(sql`
      SELECT
        coalesce(jr.pending_count, 0)::int AS pending_judge_requests,
        jr.single_slug AS pending_judge_contest_slug,
        coalesce(ic.running_count, 0)::int AS running_icpc_contests,
        coalesce(ic.upcoming_count, 0)::int AS upcoming_icpc_contests,
        ni.slug AS next_icpc_slug,
        ni.title AS next_icpc_title,
        ${
          caps.canCoachingManage
            ? sql`(
                SELECT count(*)::int FROM ${coaches} c
                WHERE c.approved_at IS NULL AND c.left_at IS NULL
              )`
            : sql`0::int`
        } AS pending_coach_apps,
        ${
          caps.canCoachingManage
            ? sql`(SELECT count(*)::int FROM ${coachPool})`
            : sql`0::int`
        } AS coach_pool_waiting,
        ${
          caps.canContestMode
            ? sql`(
                SELECT count(*)::int FROM ${ideContestSessions} s
                WHERE s.status = 'active' AND s.ends_at > now() AND ${ideScopeFilter}
              )`
            : sql`0::int`
        } AS active_ide_sessions,
        coalesce(hi.active_count, 0)::int AS active_hiit_editions,
        coalesce(hi.draft_count, 0)::int AS draft_hiit_editions,
        ${
          caps.canTeamsManage
            ? sql`(
                SELECT count(*)::int FROM ${teams} t
                WHERE t.archived_at IS NULL
              )`
            : sql`0::int`
        } AS active_teams,
        ${
          caps.canFormsManage
            ? sql`(
                SELECT count(*)::int FROM ${forms} f
                WHERE f.deleted_at IS NULL AND f.status = 'open'
              )`
            : sql`0::int`
        } AS open_forms
      FROM (SELECT 1) AS _one
      LEFT JOIN LATERAL (
        ${
          caps.canApproveIcpcJudges
            ? sql`
                SELECT
                  count(*)::int AS pending_count,
                  CASE WHEN count(DISTINCT c.slug) = 1 THEN min(c.slug) ELSE NULL END AS single_slug
                FROM ${icpcJudgeRequests} r
                INNER JOIN ${icpcContests} c ON c.id = r.contest_id
                WHERE r.status = 'pending'
                  AND r.expires_at > now()
                  AND c.status <> 'archived'
              `
            : sql`SELECT 0::int AS pending_count, NULL::text AS single_slug`
        }
      ) jr ON TRUE
      LEFT JOIN LATERAL (
        ${
          caps.canIcpcManage
            ? sql`
                SELECT
                  count(*) FILTER (
                    WHERE c.status = 'running' OR (c.status = 'scheduled' AND c.starts_at <= now() AND c.ends_at > now())
                  )::int AS running_count,
                  count(*) FILTER (
                    WHERE c.status = 'scheduled' AND c.starts_at > now() AND c.starts_at <= now() + interval '7 days'
                  )::int AS upcoming_count
                FROM ${icpcContests} c
                WHERE c.status IN ('running', 'scheduled')
              `
            : sql`SELECT 0::int AS running_count, 0::int AS upcoming_count`
        }
      ) ic ON TRUE
      LEFT JOIN LATERAL (
        ${
          caps.canIcpcManage
            ? sql`
                SELECT c.slug, c.title
                FROM ${icpcContests} c
                WHERE c.status = 'running'
                   OR (c.status = 'scheduled' AND c.ends_at > now() AND c.starts_at <= now() + interval '7 days')
                ORDER BY (c.status = 'running' OR c.starts_at <= now()) DESC, c.starts_at ASC, c.id ASC
                LIMIT 1
              `
            : sql`SELECT NULL::text AS slug, NULL::text AS title`
        }
      ) ni ON TRUE
      LEFT JOIN LATERAL (
        ${
          caps.canHiitManage
            ? sql`
                SELECT
                  count(*) FILTER (WHERE h.status = 'active')::int AS active_count,
                  count(*) FILTER (WHERE h.status = 'draft')::int AS draft_count
                FROM ${hiitEditions} h
                WHERE h.deleted_at IS NULL AND h.status IN ('active', 'draft')
              `
            : sql`SELECT 0::int AS active_count, 0::int AS draft_count`
        }
      ) hi ON TRUE
    `);
  }

  return {
    caps,
    counts: {
      pendingJudgeRequests: row?.pending_judge_requests ?? 0,
      pendingJudgeContestSlug: row?.pending_judge_contest_slug ?? null,
      runningIcpcContests: row?.running_icpc_contests ?? 0,
      upcomingIcpcContests: row?.upcoming_icpc_contests ?? 0,
      nextIcpcContestSlug: row?.next_icpc_slug ?? null,
      nextIcpcContestTitle: row?.next_icpc_title ?? null,
      pendingCoachApplications: row?.pending_coach_apps ?? 0,
      coachPoolWaiting: row?.coach_pool_waiting ?? 0,
      activeIdeSessions: row?.active_ide_sessions ?? 0,
      activeHiitEditions: row?.active_hiit_editions ?? 0,
      draftHiitEditions: row?.draft_hiit_editions ?? 0,
      activeTeams: row?.active_teams ?? 0,
      openForms: row?.open_forms ?? 0,
    },
  };
}

/** Combine standalone snapshot with already-loaded admin Overview signals into the final Committee Inbox. */
export function assembleCommitteeInbox(input: {
  standalone: StandaloneInboxSnapshot;
  allowedAdmin: (section: string, tab?: string | null) => boolean;
  adminSignals: {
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
  };
}): CommitteeInboxResult {
  return buildStaffInbox(
    { ...input.adminSignals, ...input.standalone.counts },
    { ...input.standalone.caps, allowedAdmin: input.allowedAdmin },
  );
}
