import type { IcpcAnnouncement, IcpcBalloonRules, IcpcProblemSample } from "@/db/schema";
import type { IcpcFreezeMode } from "@/lib/icpc-blind-hour";
import type { IcpcParticipantMode, IcpcRegistrationMode } from "@/lib/icpc-registration";
import type { IcpcJudgingMode } from "@/lib/icpc-rules";
import type { IdeContestRestrictions } from "@/lib/ide-contest-rules";

export const STATUS_BADGE_STYLE: Record<StudioContest["status"], string> = {
  draft: "border-line/50 bg-ink/10 text-ink/75",
  scheduled: "border-sky-500/70 bg-sky-500/15 text-sky-950 dark:text-sky-100",
  running: "border-line bg-phosphor text-console",
  ended: "border-amber-500 bg-amber-500/20 text-ink",
  archived: "border-line/60 bg-console text-paper/85",
};

export const STATUS_BTN_ACTIVE: Record<StudioContest["status"], string> = {
  draft: "border-line bg-ink/25 text-ink font-bold shadow-pixel-sm",
  scheduled: "border-sky-500 bg-sky-500/20 text-sky-950 dark:text-sky-100 font-bold shadow-pixel-sm",
  running: "border-line bg-phosphor text-console font-bold shadow-pixel-sm",
  ended: "border-line bg-amber-400 text-slate-950 font-bold shadow-pixel-sm",
  archived: "border-line bg-console text-paper font-bold shadow-pixel-sm",
};

export const STATUS_BTN_INACTIVE: Record<StudioContest["status"], string> = {
  draft: "border-line/40 bg-surface text-ink/75 hover:border-line hover:bg-ink/10",
  scheduled: "border-sky/60 bg-sky/10 text-ink hover:border-sky hover:bg-sky/20",
  running: "border-phosphor/70 bg-phosphor/10 text-ink hover:border-line hover:bg-phosphor/25",
  ended: "border-amber/70 bg-amber/10 text-ink hover:border-amber hover:bg-amber/25",
  archived: "border-line/40 bg-surface text-ink/70 hover:border-line hover:bg-console/10",
};

export type StudioContest = {
  id: string;
  slug: string;
  shortCode: string;
  title: string;
  description: string;
  status: "draft" | "scheduled" | "running" | "ended" | "archived";
  participantMode: IcpcParticipantMode;
  registrationMode: IcpcRegistrationMode;
  promoteInBanner: boolean;
  sourceFormId: string | null;
  isFrozen: boolean;
  isEffectivelyFrozen?: boolean;
  idePolicy: "strict_ide" | "open_ide";
  ideRestrictions: IdeContestRestrictions;
  judgeBackend: "native" | "domjudge" | "shadow";
  judgingMode: IcpcJudgingMode;
  blockPostAcSubmissions: boolean;
  showSubmissionDetails: boolean;
  contestModeSession: {
    id: string;
    status: "active" | "ended" | "archived";
    joinCode: string;
    strictMode: boolean;
  } | null;
  submissionCooldownSec: number;
  freezeMinutesBeforeEnd: number;
  freezeMode?: IcpcFreezeMode;
  scheduledFreezeAtIso?: string | null;
  freezeStartsAtIso?: string | null;
  announcements: IcpcAnnouncement[];
  projectorKey: string | null;
  domjudgeContestId: string | null;
  balloonRules: IcpcBalloonRules;
  startsAtIso: string;
  endsAtIso: string;
  startsAtLabel: string;
  endsAtLabel: string;
};

export type StudioProblem = {
  id: string;
  letter: string;
  title: string;
  domjudgeProblemId: string | null;
  casReady?: boolean;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  judgingMode: IcpcJudgingMode | null;
  statementVersion: number;
  hasStatementPdf: boolean;
  samples: IcpcProblemSample[];
  solutions: Array<{
    id: string;
    name: string;
    language: string;
    expectedVerdict: string;
    lastVerdict: string | null;
    lastMaxRuntimeMs: number | null;
  }>;
};

export type StudioTeam = {
  id: string;
  name: string;
  affiliation: string | null;
  category: string;
  lab: string | null;
  seat: string | null;
  loginUsername: string;
  passcode: string;
  domjudgeTeamId: string | null;
  penaltyAdjustmentMin: number;
  isDisqualified: boolean;
  lastSeenAt: string | null;
  members: Array<{ id: string; displayName: string; email: string | null; userId: string | null }>;
};

export type FormOption = {
  id: string;
  title: string;
  category: string;
  fields: Array<{ id: string; label: string }>;
  suggestedMapping?: {
    teamNameFieldId: string;
    affiliationFieldId: string;
    categoryFieldId: string;
    memberNameFieldIds: [string, string, string];
    memberStudentIdFieldIds: [string, string, string];
    memberEmailFieldIds: [string, string, string];
  };
};

export type DomjudgeStatus = {
  configured: boolean;
  ok: boolean;
  version?: string;
  activeJudgehosts: number;
  totalJudgehosts: number;
  pendingSubmissions: number;
  oldestPendingSec: number;
  queueTracked: boolean;
  telemetryError: boolean;
  pressure: "ok" | "tight" | "critical";
  contestLinkStatus: "unlinked" | "ok" | "not_found" | "error";
  judgehosts: Array<{
    hostname: string;
    enabled: boolean;
    polltime: number | null;
    online: boolean;
  }>;
  contests: Array<{ id: string; name: string }>;
  languages: Array<{ id: string; name: string }>;
  state: {
    started: string | null;
    ended: string | null;
    frozen: string | null;
    thawed: string | null;
  } | null;
  skipped?: boolean;
};

export type AuditLogEntry = {
  id: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
};

export type StudioFlash = {
  kind: "ok" | "err";
  text: string;
  goToSettings?: boolean;
  href?: string;
  hrefLabel?: string;
};

export type StudioActionResult = { ok: boolean; message?: string; error?: string };
