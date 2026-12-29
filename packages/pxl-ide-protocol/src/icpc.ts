// Shared HTTP wire contracts for the ICPC Contest Cockpit
// (`/api/icpc/[slug]/state`, `/clarifications`, `/scoreboard`).
// Zero runtime dependencies; keep future changes additive (optional fields).

import type { IdeContestRestrictions } from "./contest";

export type IcpcSample = {
  name: string;
  input: string;
  output: string;
};

export type IcpcProblemVerdict = "AC" | "PENDING" | "ATTEMPTED";

export type IcpcBalloonStatus = "unclaimed" | "claimed" | "delivered";

export type IcpcJudgingMode = "auto" | "auto_manual" | "manual";

export type IcpcProblemInfo = {
  id: string;
  letter: string;
  title: string;
  judgingMode?: IcpcJudgingMode;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  statementVersion: number;
  hasStatementPdf: boolean;
  /** Post-kickoff HMAC-signed CDN-cacheable PDF URL (omitted before kickoff). */
  statementPdfUrl?: string;
  hasStatementText?: boolean;
  samples: IcpcSample[];
  solvedCount?: number | null;
  attemptedCount?: number | null;
};

export type IcpcSubmissionInfo = {
  id: string;
  problemId: string;
  problemLetter: string;
  language: string;
  verdict: string;
  maxRunTimeMs: number | null;
  contestTime: string;
  time: string;
};

export type IcpcAnnouncementSeverity = "info" | "warning" | "urgent";

export type IcpcAnnouncementItem = {
  id: string;
  severity: IcpcAnnouncementSeverity;
  text: string;
  createdAt: string;
};

export type IcpcContestState = {
  ok: true;
  degraded?: boolean;
  solveStatsDegraded?: boolean;
  serverNowMs: number;
  contest: {
    id: string;
    slug: string;
    shortCode: string;
    title: string;
    status: string;
    isFrozen: boolean;
    contestLockdown?: boolean;
    /** Post-kickoff HMAC-signed CDN-cacheable merged Problemset PDF URL (omitted before kickoff). */
    problemsetPdfUrl?: string | null;
    idePolicy: "strict_ide" | "open_ide";
    ideRestrictions?: Partial<IdeContestRestrictions>;
    judgingMode?: IcpcJudgingMode;
    allowScoreboard?: boolean;
    allowClarifications?: boolean;
    upsolving?: {
      active: boolean;
      enabled: boolean;
      codeforcesUrl: string | null;
      note: string | null;
    };
    codeArchive?: {
      ownTeamCodeAvailable: boolean;
      publicAcceptedAvailable: boolean;
    };
    blockPostAcSubmissions?: boolean;
    showSubmissionDetails?: boolean;
    submissionCooldownSec?: number;
    announcements?: IcpcAnnouncementItem[];
    startsAt: string;
    endsAt: string;
  };
  actor: {
    teamId: string | null;
    teamName: string | null;
    lab: string | null;
    seat: string | null;
    isStaff: boolean;
    canViewSubmissionDetails?: boolean;
  };
  problems: IcpcProblemInfo[];
  problemVerdicts?: Record<string, IcpcProblemVerdict>;
  balloonStatuses?: Record<string, IcpcBalloonStatus>;
  submissions: IcpcSubmissionInfo[];
};

export type IcpcClarificationItem = {
  id: string;
  fromJudge: boolean;
  isBroadcast: boolean;
  problemLetter: string | null;
  text: string;
  time: string;
  contestTime: string;
  replyToId: string | null;
};

export type IcpcClarificationsResponse = {
  ok: true;
  degraded?: boolean;
  clarifications: IcpcClarificationItem[];
};

export type IcpcScoreboardProblem = {
  id: string;
  letter: string;
  balloonColor: string;
};

export type IcpcScoreboardProblemCell = {
  letter: string;
  solved: boolean;
  attempts: number;
  pending: number;
  time: number | null;
  firstToSolve: boolean;
};

export type IcpcScoreboardRow = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation: string | null;
  isMe: boolean;
  solved: number;
  penalty: number;
  category?: string;
  isDisqualified?: boolean;
  penaltyAdjustmentMin?: number;
  problems: IcpcScoreboardProblemCell[];
};

export type IcpcScoreboardData = {
  ok: true;
  degraded?: boolean;
  isFrozen: boolean;
  contestTime?: string;
  serverNowMs?: number;
  status?: string;
  startsAt?: string;
  endsAt?: string;
  freezeMinutesBeforeEnd?: number;
  freezeStartsAt?: string | null;
  requireUnfreezeApproval?: boolean;
  awaitingUnfreezeApproval?: boolean;
  scope?: string;
  standingsPolicy?: Record<string, unknown>;
  hasUnofficialTeams?: boolean;
  problems: IcpcScoreboardProblem[];
  rows: IcpcScoreboardRow[];
};
