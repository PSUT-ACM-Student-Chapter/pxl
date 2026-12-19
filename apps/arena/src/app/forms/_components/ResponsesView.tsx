"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pagination } from "@/components/Pagination";
import { formHasTeamStructure, isEligibleForTeamNudge, type NudgeCandidate } from "@/lib/form-nudge-engine";
import type { LockedTeamBadgeMeta } from "@/lib/form-teams-projection";
import { paginate } from "@/lib/pagination";
import {
  buildAnalyticsClipboardSummary,
  type FormRegistrationAnalytics,
} from "@/lib/form-analytics";
import {
  allQuestions,
  buildResponsesExport,
  formatAnswerValue,
  resolveTeamPolicy,
  summarizeQuestion,
  type FormAnswers,
  type FormCategory,
  type FormSchema,
  type TeamSeeker,
} from "@/lib/form-schema";
import { attendanceStatusBadge, type AttendanceStatus } from "@/lib/form-attendance";
import { adminBulkDeleteResponsesAction, deleteResponseAction } from "../actions";
import { AddResponsesModal } from "./AddResponsesModal";
import { AttendancePanel, type AttendanceWorkspaceData } from "./AttendancePanel";
import { BulkEditModal } from "./BulkEditModal";
import { ConnectNudgePanel, type SerializedFormNudge, type SerializedFormTeam } from "./ConnectNudgePanel";
import { ConfirmActionButton } from "./CopyShareButton";
import { hasParticipantInsights, ParticipantInsightsCard } from "./ParticipantInsightsCard";
import { EngagementPanel, type SerializedEngagement } from "./EngagementPanel";
import { ResponseEditPanel } from "./ResponseEditPanel";

export type SerializedResponse = {
  id: string;
  userId: string | null;
  submittedIso: string;
  submittedDay: string;
  submittedLabel: string;
  accountHandle: string | null;
  accountName: string | null;
  accountEmail: string | null;
  userRating: number | null;
  userCreatedAtIso?: string | null;
  userBatch?: number | null;
  userLastSolvedIso?: string | null;
  userDiscordLinked?: boolean | null;
  userKind?: string | null;
  answers: FormAnswers;
  attendanceStatus?: AttendanceStatus | null;
  attendanceDeclineScope?: "team" | "member" | null;
  attendanceNote?: string | null;
  lockedTeam?: LockedTeamBadgeMeta;
};

export type ResponseDashboardStats = {
  statusLabel: string;
  statusTone: "open" | "closed" | "draft" | "warn";
  maxResponses: number | null;
  maxUsers?: number | null;
  capacityCounts?: { responseCount: number; userCount: number };
  deadlineLabel: string | null;
  last24hCount: number;
  latestLabel: string | null;
};

export type NudgeWorkspaceData = {
  visible: boolean;
  writable: boolean;
  readOnlyMessage: string | null;
  canForceEmail?: boolean;
  respondents: NudgeCandidate[];
  directory: NudgeCandidate[];
  publicResponseCount: number;
  nudges: SerializedFormNudge[];
  formedTeams: SerializedFormTeam[];
  discordInviteUrl: string | null;
};

type PartyFilter = "all" | "conflicts" | `size:${number}`;

const BAR_COLORS = [
  "bg-acm",
  "bg-phosphor",
  "bg-grape",
  "bg-amber",
  "bg-signal",
  "bg-navy",
  "bg-acm-dark",
];

function sizeColorClass(size: number): string {
  if (size === 1) return "bg-amber";
  if (size === 2) return "bg-acm";
  if (size === 3) return "bg-phosphor";
  if (size === 4) return "bg-grape";
  return "bg-navy";
}

function sizeBadgeClass(size: number): string {
  if (size === 1) return "bg-amber text-ink";
  if (size === 2) return "bg-acm text-white";
  if (size === 3) return "bg-phosphor text-ink";
  if (size === 4) return "bg-grape text-white";
  return "bg-navy text-paper";
}

function conflictKindLabel(kind: "student_id" | "team_name" | "account"): string {
  if (kind === "student_id") return "DUPLICATE STUDENT ID";
  if (kind === "team_name") return "DUPLICATE TEAM NAME";
  return "MULTIPLE SUBMISSIONS";
}

function activeFilterLabel(filter: PartyFilter): string {
  if (filter === "conflicts") return "Flagged conflicts";
  if (filter.startsWith("size:")) {
    const n = Number(filter.slice(5));
    return n === 1 ? "Solo registrants" : `Teams of ${n}`;
  }
  return "All responses";
}

export function ResponsesView({
  formId,
  formTitle,
  formCategory,
  formStatus,
  slug,
  schema,
  responses: allResponses,
  analytics: activeAnalytics,
  allAnalytics,
  engagements = [],
  teamSeekers = [],
  attendanceData,
  stats,
  nudgeData,
}: {
  formId: string;
  formTitle: string;
  formCategory: FormCategory;
  formStatus?: "draft" | "open" | "closed";
  slug: string;
  schema: FormSchema;
  responses: SerializedResponse[];
  analytics: FormRegistrationAnalytics;
  allAnalytics?: FormRegistrationAnalytics;
  engagements?: SerializedEngagement[];
  teamSeekers?: TeamSeeker[];
  attendanceData?: AttendanceWorkspaceData;
  stats: ResponseDashboardStats;
  nudgeData: NudgeWorkspaceData;
}) {
  const [tab, setTab] = useState<"summary" | "table" | "individual" | "attendance" | "activity" | "nudge">("summary");
  const [attendanceInitScope, setAttendanceInitScope] = useState<"not_sent" | "pending" | "all" | "selected" | undefined>(undefined);
  const [nudgeFocusUserId, setNudgeFocusUserId] = useState<string | null>(null);
  const [includeDeclined, setIncludeDeclined] = useState(false);
  const [query, setQuery] = useState("");
  const [partyFilter, setPartyFilter] = useState<PartyFilter>("all");
  const [indIdx, setIndIdx] = useState(0);
  const [tablePage, setTablePage] = useState(1);
  const [tablePageSize, setTablePageSize] = useState(25);
  const [sheetsCopied, setSheetsCopied] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);

  const declinedCount = useMemo(
    () => allResponses.filter((r) => r.attendanceStatus === "declined").length,
    [allResponses],
  );
  const responses = useMemo(
    () =>
      includeDeclined || declinedCount === 0
        ? allResponses
        : allResponses.filter((r) => r.attendanceStatus !== "declined"),
    [allResponses, includeDeclined, declinedCount],
  );
  const analytics = includeDeclined && allAnalytics ? allAnalytics : activeAnalytics;
  const [velocityMetric, setVelocityMetric] = useState<"users" | "responses">(
    analytics.hasTeamStructure ? "users" : "responses",
  );
  const router = useRouter();
  const [bulkPending, startBulkTransition] = useTransition();
  const [editingResponseId, setEditingResponseId] = useState<string | null>(null);
  const [savedResponseId, setSavedResponseId] = useState<string | null>(null);
  const [addModalMode, setAddModalMode] = useState<"single" | "bulk" | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!bulkDeleteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !bulkPending) setBulkDeleteOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bulkDeleteOpen, bulkPending]);

  const openedTotal = engagements.length;
  const startedUnfinished = engagements.filter((e) => e.stage === "started").length;
  const openedOnly = engagements.filter((e) => e.stage === "opened").length;
  const editedCount = engagements.filter((e) => e.stage === "edited").length;
  const deletedCount = engagements.filter((e) => e.stage === "deleted").length;
  const activityCount = startedUnfinished + openedOnly + editedCount + deletedCount;
  const submittedTracked = engagements.filter((e) => e.stage === "submitted" || e.stage === "edited").length;
  const completionPct = openedTotal > 0 ? Math.round((submittedTracked / openedTotal) * 100) : null;

  const questions = useMemo(() => allQuestions(schema), [schema]);

  // Precompute all question summaries once instead of recalculating on every render/keystroke.
  const questionSummaries = useMemo(() => {
    const answerMaps = responses.map((r) => r.answers);
    return questions.map((q) => ({
      question: q,
      summary: summarizeQuestion(q, answerMaps),
    }));
  }, [questions, responses]);

  const conflictIdSet = useMemo(
    () => new Set(analytics.conflictResponseIds),
    [analytics.conflictResponseIds],
  );

  const attendanceTabLabel = useMemo(() => {
    if (!attendanceData) return "✓ ATTENDANCE";
    let confirmed = 0;
    let tracked = false;
    for (const r of attendanceData.rows) {
      if (r.attendanceStatus === "confirmed") confirmed++;
      if (r.attendanceStatus !== null) tracked = true;
    }
    return tracked ? `✓ ATTENDANCE (${confirmed}/${attendanceData.rows.length})` : "✓ ATTENDANCE";
  }, [attendanceData]);

  const eligibleNudgeUserIds = useMemo(() => {
    const hasTeamForm = formHasTeamStructure(schema) || analytics.hasTeamStructure;
    const teamCap = hasTeamForm ? resolveTeamPolicy(schema.teamFinder).maxTeamSize : undefined;
    const ids = new Set<string>();
    for (const r of nudgeData.respondents) {
      if (isEligibleForTeamNudge(r, teamCap)) ids.add(r.userId);
    }
    return ids;
  }, [schema, analytics.hasTeamStructure, nudgeData.respondents]);

  // Pre-index searchable text once per response so search stays instant on every keystroke.
  const searchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of responses) {
      const enrich = analytics.byResponseId[r.id];
      const hay = [
        r.accountHandle,
        r.accountName,
        r.accountEmail,
        enrich?.teamName,
        ...Object.values(r.answers).map((v) => formatAnswerValue(v)),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      map.set(r.id, hay);
    }
    return map;
  }, [responses, analytics.byResponseId]);

  const qLower = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return responses.filter((r) => {
      if (partyFilter === "conflicts" && !conflictIdSet.has(r.id)) return false;
      if (partyFilter.startsWith("size:")) {
        const targetSize = Number(partyFilter.slice(5));
        const size = analytics.byResponseId[r.id]?.partySize ?? 1;
        if (size !== targetSize) return false;
      }
      if (qLower) {
        const hay = searchIndex.get(r.id) ?? "";
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [responses, partyFilter, conflictIdSet, analytics.byResponseId, qLower, searchIndex]);

  const filteredSelectableIdSet = useMemo(
    () => new Set(filtered.filter((r) => !r.lockedTeam).map((r) => r.id)),
    [filtered],
  );
  const activeSelectedIds = useMemo(
    () => [...selectedIds].filter((id) => filteredSelectableIdSet.has(id)),
    [selectedIds, filteredSelectableIdSet],
  );
  const activeSelectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds]);

  const safeIndIdx = Math.min(indIdx, Math.max(0, filtered.length - 1));
  const currentInd = filtered[safeIndIdx];

  const capCountsDeclined = Boolean(!schema.reopenOnDecline && declinedCount > 0 && !includeDeclined);
  const capResponseCount = stats.capacityCounts?.responseCount ?? responses.length;
  const capUserCount = stats.capacityCounts?.userCount ?? analytics.totalUsers;

  const capacityPct =
    stats.maxResponses != null && stats.maxResponses > 0
      ? Math.min(100, Math.round((capResponseCount / stats.maxResponses) * 100))
      : null;
  const userCapacityPct =
    stats.maxUsers != null && stats.maxUsers > 0
      ? Math.min(100, Math.round((capUserCount / stats.maxUsers) * 100))
      : null;

  function toggleIncludeDeclined(next: boolean) {
    setIncludeDeclined(next);
    setTablePage(1);
    setIndIdx(0);
    if (!next) {
      const declinedIds = new Set(allResponses.filter((r) => r.attendanceStatus === "declined").map((r) => r.id));
      if (declinedIds.size > 0) {
        setSelectedIds((prev) => {
          let changed = false;
          const kept = new Set<string>();
          for (const id of prev) {
            if (declinedIds.has(id)) changed = true;
            else kept.add(id);
          }
          return changed ? kept : prev;
        });
      }
    }
  }

  const maxVelocityVal = Math.max(
    1,
    ...analytics.dailyVelocity.map((t) => (velocityMetric === "users" ? t.users : t.responses)),
  );

  // Human-readable team size summary for the KPI card (e.g. "3 of 3 · 2 of 2")
  const teamMixLine = useMemo(() => {
    const teamBuckets = analytics.sizeBuckets
      .filter((b) => b.size >= 2 && b.responses > 0)
      .sort((a, b) => b.size - a.size);
    if (teamBuckets.length === 0) return "No teams registered yet";
    return teamBuckets
      .map((b) => `${b.responses} team${b.responses === 1 ? "" : "s"} of ${b.size}`)
      .join(" · ");
  }, [analytics.sizeBuckets]);

  function jumpToFilteredTable(nextFilter: PartyFilter) {
    setPartyFilter(nextFilter);
    setIndIdx(0);
    setTablePage(1);
    if (tab !== "table" && tab !== "individual") setTab("table");
  }

  function openIndividualAt(filteredIndex: number, editResponseId?: string) {
    setIndIdx(filteredIndex);
    setEditingResponseId(editResponseId ?? null);
    setSavedResponseId(null);
    setTab("individual");
  }

  function toggleRowSelected(id: string) {
    setBulkFeedback(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exportSelectedCsv() {
    const chosen = responses.filter((r) => activeSelectedSet.has(r.id));
    if (chosen.length === 0) return;
    const csv =
      "\uFEFF" +
      buildResponsesExport(
        questions,
        chosen.map((r) => ({
          submittedAt: r.submittedIso,
          accountHandle: r.accountHandle,
          accountName: r.accountName,
          accountEmail: r.accountEmail,
          answers: r.answers,
          attendanceStatus: r.attendanceStatus ?? null,
          attendanceDeclineScope: r.attendanceDeclineScope ?? null,
          attendanceNote: r.attendanceNote ?? null,
        })),
        ",",
      );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}-selected-${chosen.length}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleConfirmBulkDelete() {
    if (activeSelectedIds.length === 0) return;
    const idsToDelete = [...activeSelectedIds];
    setBulkFeedback(null);
    startBulkTransition(async () => {
      const res = await adminBulkDeleteResponsesAction({
        formId,
        responseIds: idsToDelete,
      });
      setBulkDeleteOpen(false);
      if (!res.ok) {
        setBulkFeedback({ kind: "error", text: res.error });
        return;
      }
      setSelectedIds(new Set());
      setBulkFeedback({
        kind: "ok",
        text: `Deleted ${res.deleted} entr${res.deleted === 1 ? "y" : "ies"}.`,
      });
      router.refresh();
    });
  }

  async function copyForSheets() {
    const tsv = buildResponsesExport(
      questions,
      responses.map((r) => ({
        submittedAt: r.submittedIso,
        accountHandle: r.accountHandle,
        accountName: r.accountName,
        accountEmail: r.accountEmail,
        answers: r.answers,
        attendanceStatus: r.attendanceStatus ?? null,
        attendanceDeclineScope: r.attendanceDeclineScope ?? null,
        attendanceNote: r.attendanceNote ?? null,
      })),
      "\t",
    );
    try {
      await navigator.clipboard.writeText(tsv);
      setSheetsCopied(true);
      setTimeout(() => setSheetsCopied(false), 4000);
    } catch {
      window.location.href = `/forms/${slug}/export?format=tsv${includeDeclined ? "&includeDeclined=1" : ""}`;
    }
  }

  async function copySummary() {
    const text = buildAnalyticsClipboardSummary(formTitle, analytics);
    try {
      await navigator.clipboard.writeText(text);
      setSummaryCopied(true);
      setTimeout(() => setSummaryCopied(false), 3500);
    } catch {
      // Clipboard blocked in non-secure context; no-op.
    }
  }

  const statusPill =
    stats.statusTone === "open"
      ? "bg-phosphor text-ink"
      : stats.statusTone === "warn"
        ? "bg-amber text-ink"
        : stats.statusTone === "draft"
          ? "bg-beige text-ink"
          : "bg-console text-paper";

  const showFilterBar = analytics.hasTeamStructure || analytics.conflicts.length > 0;
  const hasActiveFilter = partyFilter !== "all" || qLower.length > 0;

  return (
    <div className="space-y-5">
      {/* KPI Status Dashboard Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: Registered Users (true headcount) */}
        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">REGISTERED USERS</p>
          <p className="mt-2 font-pixel text-2xl text-title">
            {analytics.totalUsers}
            {stats.maxUsers != null ? (
              <span className="text-xs text-ink/60"> / {stats.maxUsers}</span>
            ) : (
              !analytics.hasTeamStructure && stats.maxResponses != null && (
                <span className="text-xs text-ink/60"> / {stats.maxResponses}</span>
              )
            )}
          </p>
          {analytics.hasTeamStructure ? (
            <div className="mt-1.5 space-y-1.5">
              <p className="text-xs text-ink/75">
                across <strong>{analytics.totalResponses}</strong> submission
                {analytics.totalResponses === 1 ? "" : "s"}
                {stats.maxResponses != null ? ` (cap ${stats.maxResponses})` : ""}
              </p>
              {userCapacityPct != null && (
                <div className="space-y-0.5">
                  <div className="h-2 w-full border border-line bg-panel" title={`${userCapacityPct}% of participant cap`}>
                    <div
                      className={`h-full ${userCapacityPct >= 100 ? "bg-signal" : "bg-acm"}`}
                      style={{ width: `${userCapacityPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-ink/65">
                    {userCapacityPct}% of participant cap{capCountsDeclined ? " · cap counts declined" : ""}
                  </p>
                </div>
              )}
              {capacityPct != null && (
                <div className="h-2 w-full border border-line bg-panel" title={`${capacityPct}% of submission cap`}>
                  <div
                    className={`h-full ${capacityPct >= 100 ? "bg-signal" : "bg-grape"}`}
                    style={{ width: `${capacityPct}%` }}
                  />
                </div>
              )}
            </div>
          ) : (userCapacityPct ?? capacityPct) != null ? (
            <div className="mt-2 space-y-1">
              <div className="h-2.5 w-full border border-line bg-panel">
                <div
                  className={`h-full ${(userCapacityPct ?? capacityPct)! >= 100 ? "bg-signal" : "bg-acm"}`}
                  style={{ width: `${(userCapacityPct ?? capacityPct)!}%` }}
                />
              </div>
              <p className="text-xs text-ink/70">
                {userCapacityPct != null ? `${userCapacityPct}% of participant cap` : `${capacityPct}% of capacity`}
                {capCountsDeclined ? " · cap counts declined" : ""}
              </p>
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-ink/75">
              {analytics.signedInCount} signed-in · {analytics.publicCount} public
            </p>
          )}
          {declinedCount > 0 && (
            <p className="mt-1.5 text-[11px] text-ink/80">
              {includeDeclined ? (
                <span>
                  Including <strong>{declinedCount}</strong> declined ·{" "}
                  <button
                    type="button"
                    onClick={() => toggleIncludeDeclined(false)}
                    className="font-semibold text-acm-dark underline decoration-1 underline-offset-2 hover:opacity-80"
                  >
                    exclude
                  </button>
                </span>
              ) : (
                <span>
                  <strong>{declinedCount}</strong> declined excluded ·{" "}
                  <button
                    type="button"
                    onClick={() => toggleIncludeDeclined(true)}
                    className="font-semibold text-acm-dark underline decoration-1 underline-offset-2 hover:opacity-80"
                  >
                    include
                  </button>
                </span>
              )}
            </p>
          )}
        </div>

        {/* Card 2: Teams Formed (for team forms) OR Total Submissions */}
        {analytics.hasTeamStructure ? (
          <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <p className="font-pixel text-[8px] text-ink/70">TEAMS FORMED</p>
            <p className="mt-2 font-pixel text-2xl text-acm-dark">{analytics.teamCount}</p>
            <p className="mt-1.5 text-xs text-ink/75">{teamMixLine}</p>
          </div>
        ) : (
          <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <p className="font-pixel text-[8px] text-ink/70">RESPONDENTS</p>
            <p className="mt-2 text-sm font-semibold text-title">
              {analytics.signedInCount} signed-in · {analytics.publicCount} public
            </p>
            <p className="mt-1.5 text-xs text-ink/75">
              {questions.length} question{questions.length === 1 ? "" : "s"} in {schema.sections.length} section
              {schema.sections.length === 1 ? "" : "s"}
            </p>
          </div>
        )}

        {/* Card 3: Solo Registrants (for team forms) OR Recent Activity */}
        {analytics.hasTeamStructure ? (
          <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <p className="font-pixel text-[8px] text-ink/70">SOLO REGISTRANTS</p>
            <p className="mt-2 font-pixel text-2xl text-title">{analytics.soloCount}</p>
            <p className="mt-1.5 text-xs text-ink/75">
              {analytics.soloPairing ? (
                <>
                  Makes{" "}
                  <strong>
                    {analytics.soloPairing.fullTeams} team{analytics.soloPairing.fullTeams === 1 ? "" : "s"} of{" "}
                    {analytics.soloPairing.targetSize}
                  </strong>
                  {analytics.soloPairing.remainder > 0 ? ` + ${analytics.soloPairing.remainder} extra` : ""}
                </>
              ) : (
                "No solo sign-ups yet"
              )}
            </p>
          </div>
        ) : (
          <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <p className="font-pixel text-[8px] text-ink/70">RECENT ACTIVITY</p>
            <p className="mt-2 font-pixel text-2xl text-acm-dark">+{stats.last24hCount}</p>
            <p className="mt-1.5 text-xs text-ink/75">
              in the last 24h{stats.latestLabel ? ` · last ${stats.latestLabel}` : ""}
            </p>
          </div>
        )}

        {/* Card 4: Form Status & Data Health */}
        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">STATUS &amp; HEALTH</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className={`inline-block px-2 py-1 font-pixel text-[8px] uppercase ${statusPill}`}>
              {stats.statusLabel}
            </span>
          </div>
          <div className="mt-2 space-y-0.5 text-xs text-ink/75">
            {analytics.conflicts.length > 0 ? (
              <p>
                <button
                  type="button"
                  onClick={() => jumpToFilteredTable("conflicts")}
                  className="font-semibold text-signal underline decoration-2 underline-offset-2 hover:opacity-80"
                >
                  ⚠ {analytics.conflicts.length} duplicate conflict
                  {analytics.conflicts.length === 1 ? "" : "s"}
                </button>
              </p>
            ) : analytics.totalResponses > 0 ? (
              <p className="font-medium text-ink/80">✔ No duplicate entries</p>
            ) : null}
            <p>
              {stats.last24hCount > 0 && analytics.hasTeamStructure
                ? `+${analytics.last24hUsers} user${analytics.last24hUsers === 1 ? "" : "s"} in last 24h`
                : stats.deadlineLabel
                  ? `Closes ${stats.deadlineLabel}`
                  : "No closing deadline"}
            </p>
          </div>
        </div>
      </div>

      {/* Team Size & Registration Breakdown Panel */}
      {analytics.hasTeamStructure && (
        <div className="border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/20 bg-panel px-4 py-3 sm:px-5">
            <div>
              <h2 className="font-pixel text-[9px] text-title">SOLOS &amp; TEAMS BREAKDOWN</h2>
              <p className="mt-0.5 text-xs text-ink/70">
                {analytics.totalUsers} registered user{analytics.totalUsers === 1 ? "" : "s"} across{" "}
                {analytics.totalResponses} submission{analytics.totalResponses === 1 ? "" : "s"} — click any card to filter.
              </p>
            </div>
            {analytics.soloPairing && (
              <span className="bg-navy px-2.5 py-1 font-pixel text-[8px] text-paper">
                EST. {analytics.soloPairing.projectedTotalTeams} TOTAL TEAMS
              </span>
            )}
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            {/* Stacked proportional bar by registered users */}
            {analytics.totalUsers > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-ink/70">
                  <span>Share of registered users</span>
                  <span>{analytics.totalUsers} total</span>
                </div>
                <div className="flex h-4 w-full overflow-hidden border-2 border-line bg-panel">
                  {analytics.sizeBuckets.map((b) => {
                    if (b.users <= 0) return null;
                    const share = (b.users / analytics.totalUsers) * 100;
                    return (
                      <div
                        key={b.size}
                        className={`h-full ${sizeColorClass(b.size)} border-r border-line/40 last:border-r-0 transition-all`}
                        style={{ width: `${share}%` }}
                        title={`${b.label}: ${b.responses} ${b.size === 1 ? "solo" : "team"}(s) · ${b.users} user(s) (${b.pctOfUsers}%)`}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {/* Interactive Bucket Cards (Solo, Teams of 2, Teams of 3, 4+...) */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {analytics.sizeBuckets.map((b) => {
                const filterKey: PartyFilter = `size:${b.size}`;
                const active = partyFilter === filterKey;
                const unit = b.size === 1 ? (b.responses === 1 ? "solo" : "solos") : b.responses === 1 ? "team" : "teams";
                return (
                  <button
                    key={b.size}
                    type="button"
                    onClick={() => jumpToFilteredTable(active ? "all" : filterKey)}
                    aria-pressed={active}
                    className={`group flex flex-col justify-between border-2 p-3.5 text-left transition-all ${
                      active
                        ? "border-acm bg-sky/35 shadow-[2px_2px_0_0_var(--color-acm)]"
                        : "border-line bg-panel/45 hover:bg-sky/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-pixel text-[8px] uppercase text-title">
                        <span
                          className={`inline-block h-3 w-3 shrink-0 border border-line ${sizeColorClass(b.size)}`}
                        />
                        {b.label}
                      </span>
                      <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${sizeBadgeClass(b.size)}`}>
                        {b.pctOfUsers}% users
                      </span>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-pixel text-xl text-title">{b.responses}</span>
                        <span className="text-xs font-medium text-ink/70">{unit}</span>
                      </div>
                      <span className="text-xs font-semibold text-ink/85">
                        {b.users} user{b.users === 1 ? "" : "s"}
                      </span>
                    </div>

                    <div className="mt-2 h-2 w-full border border-line/50 bg-surface">
                      <div
                        className={`h-full ${sizeColorClass(b.size)} transition-all`}
                        style={{ width: `${b.pctOfUsers}%` }}
                      />
                    </div>

                    <span className="mt-2 text-[11px] font-medium text-acm-dark opacity-80 group-hover:opacity-100">
                      {active ? "✔ Filtered in table (click to clear)" : "Filter in table →"}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Contest Planning Logistics Strip */}
            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t-2 border-ink/10 pt-3 text-xs text-ink/80">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  <strong className="text-title">{analytics.totalUsers}</strong> seats needed
                </span>
                <span>
                  <strong className="text-title">{analytics.teamCount}</strong> formed team
                  {analytics.teamCount === 1 ? "" : "s"} ({analytics.usersInTeams} users)
                </span>
                <span>
                  <strong className="text-title">{analytics.soloCount}</strong> solo
                  {analytics.soloCount === 1 ? "" : "s"} to pair
                </span>
              </div>

              {analytics.soloPairing && (
                <div className="border border-ink/15 bg-panel px-2.5 py-1 text-xs">
                  <strong className="text-title">Pairing solos into {analytics.soloPairing.targetSize}s:</strong>{" "}
                  {analytics.soloPairing.fullTeams} full team
                  {analytics.soloPairing.fullTeams === 1 ? "" : "s"}
                  {analytics.soloPairing.remainder > 0
                    ? ` + ${analytics.soloPairing.remainder} extra`
                    : ""}{" "}
                  → <strong className="text-acm-dark">{analytics.soloPairing.projectedTotalTeams} teams total</strong>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Data Quality & Conflicts Alert Banner */}
      {analytics.conflicts.length > 0 && (
        <div className="border-2 border-signal bg-signal/10 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="font-pixel text-[9px] text-signal">
                ⚠ DUPLICATE CONFLICTS DETECTED ({analytics.conflicts.length})
              </p>
              <p className="text-xs text-ink/85">
                Check these before finalizing rooms — found across{" "}
                <strong>{analytics.conflictResponseIds.length}</strong> submission
                {analytics.conflictResponseIds.length === 1 ? "" : "s"}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => jumpToFilteredTable("conflicts")}
              className="chip text-xs"
            >
              REVIEW IN TABLE →
            </button>
          </div>
          <ul className="mt-3 flex flex-wrap gap-2 text-xs">
            {analytics.conflicts.slice(0, 12).map((c, idx) => (
              <li
                key={`${c.kind}-${c.value}-${idx}`}
                className="border border-signal/50 bg-surface px-2.5 py-1 text-ink"
              >
                <span className="font-pixel text-[7px] text-signal">{conflictKindLabel(c.kind)}:</span>{" "}
                <strong className="font-semibold">{c.value}</strong>{" "}
                <span className="text-ink/70">({c.count}×)</span>
              </li>
            ))}
            {analytics.conflicts.length > 12 && (
              <li className="px-2 py-1 text-ink/70">+{analytics.conflicts.length - 12} more…</li>
            )}
          </ul>
        </div>
      )}

      {/* Engagement Funnel Strip */}
      {openedTotal > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
            <span className="font-pixel text-[8px] text-title">FUNNEL</span>
            <span>
              👁 Opened: <strong className="text-title">{openedTotal}</strong>
            </span>
            <span>
              ✎ Started (unfinished): <strong className="text-amber-900 dark:text-amber">{startedUnfinished}</strong>
            </span>
            <span>
              👀 Opened only: <strong className="text-title">{openedOnly}</strong>
            </span>
            <span>
              ✔ Submitted: <strong className="text-acm-dark">{submittedTracked}</strong>
              {completionPct != null ? ` (${completionPct}%)` : ""}
            </span>
            {editedCount > 0 && (
              <span>
                ✎ Edited: <strong className="text-acm-dark">{editedCount}</strong>
              </span>
            )}
            {deletedCount > 0 && (
              <span>
                🗑 Deleted: <strong className="text-signal">{deletedCount}</strong>
              </span>
            )}
          </div>
          {activityCount > 0 && responses.length > 0 && tab !== "activity" && (
            <button type="button" onClick={() => setTab("activity")} className="chip text-xs">
              VIEW ACTIVITY ({activityCount}) →
            </button>
          )}
        </div>
      )}

      {/* Manage, Import & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-ink/80">
          <span>
            <strong className="font-pixel text-[8px] text-title">MANAGE &amp; EXPORT:</strong> Add entries, bulk import CSV/Sheets, or export results.
          </span>
          {declinedCount > 0 && (
            <label
              className={`inline-flex cursor-pointer select-none items-center gap-2 border-2 px-2.5 py-1 text-xs font-medium transition-colors ${
                includeDeclined
                  ? "border-acm bg-acm/15 text-title"
                  : "border-line/40 bg-surface text-ink hover:border-acm"
              }`}
              title="By default, entries that declined attendance are excluded from counts, analytics, and exports."
            >
              <input
                type="checkbox"
                checked={includeDeclined}
                onChange={(e) => toggleIncludeDeclined(e.target.checked)}
                className="h-3.5 w-3.5 cursor-pointer accent-[var(--color-acm)]"
              />
              <span>Include declined ({declinedCount})</span>
            </label>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAddModalMode("single")}
            className="btn !px-3 !py-1.5 !text-[9px]"
          >
            + ADD ENTRY
          </button>
          <button
            type="button"
            onClick={() => setAddModalMode("bulk")}
            className="chip text-xs"
          >
            ↑ BULK IMPORT (CSV / SHEETS)
          </button>
          <button
            type="button"
            onClick={copySummary}
            disabled={responses.length === 0}
            className="chip text-xs"
          >
            {summaryCopied ? "✔ SUMMARY COPIED" : "📊 COPY SUMMARY"}
          </button>
          {responses.length === 0 ? (
            <>
              <button type="button" disabled className="chip text-xs">
                ↓ CSV
              </button>
              <button type="button" disabled className="chip text-xs">
                ↓ TSV
              </button>
            </>
          ) : (
            <>
              <a
                href={`/forms/${slug}/export?format=csv${includeDeclined ? "&includeDeclined=1" : ""}`}
                className="chip text-xs"
              >
                ↓ CSV
              </a>
              <a
                href={`/forms/${slug}/export?format=tsv${includeDeclined ? "&includeDeclined=1" : ""}`}
                className="chip text-xs"
              >
                ↓ TSV
              </a>
            </>
          )}
          <button
            type="button"
            onClick={copyForSheets}
            disabled={responses.length === 0}
            className="chip text-xs"
          >
            {sheetsCopied ? "✔ COPIED — PASTE IN SHEETS" : "📋 COPY FOR SHEETS"}
          </button>
          {sheetsCopied && (
            <a
              href="https://sheets.new"
              target="_blank"
              rel="noreferrer"
              className="chip text-xs"
            >
              OPEN SHEETS.NEW ↗
            </a>
          )}
        </div>
      </div>

      {bulkFeedback && (
        <div
          role={bulkFeedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 border-2 px-3 py-2 text-xs ${
            bulkFeedback.kind === "ok"
              ? "border-acm bg-panel text-title"
              : "border-signal bg-surface text-signal"
          }`}
        >
          <span>{bulkFeedback.text}</span>
          <button
            type="button"
            onClick={() => setBulkFeedback(null)}
            className="shrink-0 font-mono text-[11px] opacity-70 hover:opacity-100"
            aria-label="Dismiss notice"
          >
            ✕
          </button>
        </div>
      )}

      {allResponses.length === 0 ? (
        <div className="space-y-5">
          {nudgeData.visible && (
            <div className="flex flex-wrap border-2 border-line bg-surface w-fit">
              <button
                type="button"
                onClick={() => setTab("summary")}
                className={`px-3.5 py-2 font-pixel text-[9px] ${
                  tab !== "nudge" ? "bg-navy text-paper" : "text-ink hover:bg-sky/40"
                }`}
              >
                ▤ RESPONSES (0)
              </button>
              <button
                type="button"
                onClick={() => setTab("nudge")}
                className={`px-3.5 py-2 font-pixel text-[9px] ${
                  tab === "nudge" ? "bg-navy text-paper" : "text-ink hover:bg-sky/40"
                }`}
              >
                ⚡ CONNECT &amp; NUDGE{nudgeData.nudges.length > 0 ? ` (${nudgeData.nudges.length})` : ""}
              </button>
            </div>
          )}
          {nudgeData.visible && tab === "nudge" ? (
            <ConnectNudgePanel
              formId={formId}
              formTitle={formTitle}
              schema={schema}
              respondents={nudgeData.respondents}
              directory={nudgeData.directory}
              publicResponseCount={nudgeData.publicResponseCount}
              nudges={nudgeData.nudges}
              formedTeams={nudgeData.formedTeams}
              teamSeekers={teamSeekers}
              hasTeamStructure={analytics.hasTeamStructure}
              discordInviteUrl={nudgeData.discordInviteUrl}
              canForceEmail={Boolean(nudgeData.canForceEmail)}
              readOnly={!nudgeData.writable}
              readOnlyMessage={nudgeData.readOnlyMessage}
              initialFocusUserId={nudgeFocusUserId}
            />
          ) : (
            <>
              <div className="window">
                <div className="window-bar">
                  <span aria-hidden>▤</span>
                  <span>RESPONSES</span>
                </div>
                <div className="p-8 text-center">
                  <p className="font-term text-2xl text-ink/75">&gt; no responses yet.</p>
                  <p className="mt-1 text-xs text-ink/65">
                    Share the form link with students, or add entries manually / import from a spreadsheet.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAddModalMode("single")}
                      className="btn !px-3.5 !py-1.5 !text-[9px]"
                    >
                      + ADD ENTRY
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddModalMode("bulk")}
                      className="chip text-xs"
                    >
                      ↑ BULK IMPORT (CSV / SHEETS)
                    </button>
                  </div>
                </div>
              </div>
              {activityCount > 0 && (
                <EngagementPanel
                  formId={formId}
                  formTitle={formTitle}
                  formCategory={formCategory}
                  engagements={engagements}
                />
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {/* Analytics Charts Row: Daily Velocity + Interactive Participant Insights Slider */}
          <div
            className={`grid gap-4 ${
              hasParticipantInsights(analytics) ? "lg:grid-cols-2" : "grid-cols-1"
            }`}
          >
            {/* Submissions & Users Over Time Chart */}
            {analytics.dailyVelocity.length > 0 && (
              <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-pixel text-[9px] text-title">
                      {velocityMetric === "users" ? "USERS REGISTERED BY DAY" : "SUBMISSIONS BY DAY"} (AMMAN)
                    </h2>
                    <p className="mt-0.5 text-xs text-ink/65">
                      Last {analytics.dailyVelocity.length} active day
                      {analytics.dailyVelocity.length === 1 ? "" : "s"}
                      {analytics.peakDay
                        ? ` · peak ${
                            velocityMetric === "users"
                              ? `${analytics.peakDay.users} users`
                              : `${analytics.peakDay.responses} entries`
                          } on ${analytics.peakDay.day.slice(5)}`
                        : ""}
                    </p>
                  </div>
                  {analytics.hasTeamStructure && (
                    <div className="flex border-2 border-line bg-panel text-[8px] font-pixel">
                      <button
                        type="button"
                        onClick={() => setVelocityMetric("users")}
                        aria-pressed={velocityMetric === "users"}
                        className={`px-2 py-1 ${
                          velocityMetric === "users" ? "bg-navy text-paper" : "text-ink hover:bg-sky/40"
                        }`}
                      >
                        USERS
                      </button>
                      <button
                        type="button"
                        onClick={() => setVelocityMetric("responses")}
                        aria-pressed={velocityMetric === "responses"}
                        className={`px-2 py-1 ${
                          velocityMetric === "responses" ? "bg-navy text-paper" : "text-ink hover:bg-sky/40"
                        }`}
                      >
                        ENTRIES
                      </button>
                    </div>
                  )}
                </div>
                <div className="mt-4 flex h-32 items-end gap-2 overflow-x-auto pb-1">
                  {analytics.dailyVelocity.map((t) => {
                    const val = velocityMetric === "users" ? t.users : t.responses;
                    const pct = Math.max(8, Math.round((val / maxVelocityVal) * 100));
                    return (
                      <div key={t.day} className="flex min-w-12 flex-1 flex-col items-center gap-1">
                        <span className="text-xs font-semibold text-title">{val}</span>
                        <div className="flex h-20 w-full items-end">
                          <div
                            className={`w-full border-2 border-line transition-all ${
                              velocityMetric === "users" ? "bg-phosphor" : "bg-acm"
                            }`}
                            style={{ height: `${pct}%` }}
                            title={`${t.day}: ${t.users} user(s) across ${t.responses} submission(s)`}
                          />
                        </div>
                        <span className="text-[11px] text-ink/70">{t.day.slice(5)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Interactive Participant Insights Slider (Arena Age, CF Rating, Batch, Activity) */}
            <ParticipantInsightsCard analytics={analytics} />
          </div>

          {/* View Tabs + Filters + Search */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["summary", "▤ SUMMARY"],
                    ["table", `⊞ TABLE (${filtered.length})`],
                    ["individual", `≡ INDIVIDUAL (${filtered.length})`],
                    ...(attendanceData
                      ? ([["attendance", attendanceTabLabel]] as const)
                      : []),
                    ...(nudgeData.visible
                      ? ([
                          [
                            "nudge",
                            analytics.hasTeamStructure || schema.teamFinder?.enabled
                              ? `🤝 CONNECT & TEAMS${teamSeekers.length > 0 ? ` (${teamSeekers.length})` : nudgeData.nudges.length > 0 ? ` (${nudgeData.nudges.length})` : ""}`
                              : `⚡ CONNECT & NUDGE${nudgeData.nudges.length > 0 ? ` (${nudgeData.nudges.length})` : ""}`,
                          ],
                        ] as const)
                      : []),
                    ...(activityCount > 0
                      ? ([["activity", `⚡ ACTIVITY (${activityCount})`]] as const)
                      : []),
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      if (id !== "attendance") setAttendanceInitScope(undefined);
                      setTab(id);
                    }}
                    aria-pressed={tab === id}
                    className={`cursor-pointer border-2 border-line px-3.5 py-2 font-pixel text-[9px] transition-all ${
                      tab === id
                        ? "bg-navy text-paper shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "bg-panel text-ink shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-sky/35"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {(tab === "table" || tab === "individual") && (
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setIndIdx(0);
                    setTablePage(1);
                  }}
                  placeholder="Search by name, team, handle, or answer..."
                  className="field min-w-48 flex-1 sm:max-w-xs !py-1.5 text-xs"
                />
              )}
            </div>

            {(tab === "table" || tab === "individual") && showFilterBar && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setPartyFilter("all");
                      setIndIdx(0);
                      setTablePage(1);
                    }}
                    aria-pressed={partyFilter === "all"}
                    className={`border-2 border-line px-2.5 py-1 font-pixel text-[8px] ${
                      partyFilter === "all" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
                    }`}
                  >
                    ALL ({responses.length})
                  </button>
                  {analytics.hasTeamStructure &&
                    analytics.sizeBuckets.map((b) => {
                      const key: PartyFilter = `size:${b.size}`;
                      const active = partyFilter === key;
                      return (
                        <button
                          key={b.size}
                          type="button"
                          onClick={() => {
                            setPartyFilter(key);
                            setIndIdx(0);
                            setTablePage(1);
                          }}
                          aria-pressed={active}
                          className={`border-2 border-line px-2.5 py-1 font-pixel text-[8px] uppercase ${
                            active ? sizeBadgeClass(b.size) : "bg-surface text-ink hover:bg-sky/30"
                          }`}
                        >
                          {b.shortLabel} ({b.responses})
                        </button>
                      );
                    })}
                  {analytics.conflicts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPartyFilter("conflicts");
                        setIndIdx(0);
                        setTablePage(1);
                      }}
                      aria-pressed={partyFilter === "conflicts"}
                      className={`border-2 border-signal px-2.5 py-1 font-pixel text-[8px] ${
                        partyFilter === "conflicts"
                          ? "bg-signal text-white"
                          : "bg-surface text-signal hover:bg-signal/10"
                      }`}
                    >
                      ⚠ CONFLICTS ({analytics.conflictResponseIds.length})
                    </button>
                  )}
                </div>

                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setPartyFilter("all");
                      setQuery("");
                      setIndIdx(0);
                      setTablePage(1);
                    }}
                    className="text-xs font-semibold text-acm-dark underline underline-offset-2 hover:opacity-80"
                  >
                    Showing {activeFilterLabel(partyFilter)} ({filtered.length}/{responses.length}) · Clear
                  </button>
                )}
              </div>
            )}
          </div>

          {tab === "activity" && (
            <EngagementPanel
              formId={formId}
              formTitle={formTitle}
              formCategory={formCategory}
              engagements={engagements}
            />
          )}

          {/* SUMMARY VIEW */}
          {tab === "summary" && (
            <div className="space-y-4">
              {responses.length === 0 && declinedCount > 0 && !includeDeclined && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-dashed border-line/40 bg-panel px-4 py-3 text-xs text-ink">
                  <span>
                    All <strong>{declinedCount}</strong> response{declinedCount === 1 ? "" : "s"} declined attendance and{" "}
                    {declinedCount === 1 ? "is" : "are"} hidden from active summaries and exports.
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleIncludeDeclined(true)}
                    className="chip text-xs"
                  >
                    INCLUDE DECLINED ({declinedCount})
                  </button>
                </div>
              )}
              {questionSummaries.map(({ question: q, summary }) => {
                const answerRate =
                  responses.length > 0 ? Math.round((summary.total / responses.length) * 100) : 0;
                return (
                  <div
                    key={q.id}
                    className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-title">{q.label}</h3>
                      <span className="text-xs text-ink/65">
                        {summary.total} response{summary.total === 1 ? "" : "s"} ({answerRate}%)
                      </span>
                    </div>

                    {summary.kind === "choices" && (
                      <div className="mt-3 space-y-3">
                        {/* Segmented visual breakdown bar for single choice / dropdown */}
                        {q.type !== "multiple_choice" && summary.total > 0 && (
                          <div className="flex h-4 w-full overflow-hidden border-2 border-line bg-panel">
                            {summary.counts.map((c, idx) =>
                              c.count > 0 ? (
                                <div
                                  key={c.label}
                                  className={`h-full ${BAR_COLORS[idx % BAR_COLORS.length]} border-r border-line/40 last:border-r-0`}
                                  style={{ width: `${(c.count / summary.total) * 100}%` }}
                                  title={`${c.label}: ${c.count} (${c.pct}%)`}
                                />
                              ) : null,
                            )}
                          </div>
                        )}

                        <div className="space-y-2">
                          {summary.counts.map((c, idx) => (
                            <div key={c.label} className="space-y-1 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-2 font-medium text-ink">
                                  <span
                                    className={`inline-block h-2.5 w-2.5 shrink-0 border border-line ${BAR_COLORS[idx % BAR_COLORS.length]}`}
                                  />
                                  {c.label}
                                </span>
                                <span className="shrink-0 font-semibold text-ink/80">
                                  {c.count} ({c.pct}%)
                                </span>
                              </div>
                              <div className="h-2.5 w-full border border-line/60 bg-panel">
                                <div
                                  className={`h-full ${BAR_COLORS[idx % BAR_COLORS.length]} transition-all`}
                                  style={{ width: `${c.pct}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {summary.kind === "scale" && (
                      <div className="mt-3 space-y-3">
                        {summary.average != null && (
                          <p className="text-xs text-ink/80">
                            Average: <strong className="font-pixel text-xs text-acm-dark">{summary.average}</strong> / {summary.max}
                          </p>
                        )}
                        <div className="space-y-2">
                          {summary.counts.map((c) => (
                            <div key={c.label} className="flex items-center gap-3 text-xs">
                              <span className="w-6 text-right font-pixel text-[9px]">{c.label}</span>
                              <div className="h-3 flex-1 border border-line bg-panel">
                                <div className="h-full bg-phosphor" style={{ width: `${c.pct}%` }} />
                              </div>
                              <span className="w-16 text-right font-semibold text-ink/80">
                                {c.count} ({c.pct}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {summary.kind === "number" && (
                      <div className="mt-3 space-y-3">
                        {summary.total === 0 ? (
                          <p className="text-xs text-ink/60">No numeric answers yet.</p>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                              {[
                                ["AVERAGE", summary.average],
                                ["MEDIAN", summary.median],
                                ["MIN", summary.min],
                                ["MAX", summary.max],
                              ].map(([label, val]) => (
                                <div key={String(label)} className="border border-ink/20 bg-panel/60 p-2.5 text-center">
                                  <p className="font-pixel text-[7px] text-ink/65">{label}</p>
                                  <p className="mt-1 font-pixel text-xs text-title">{val}</p>
                                </div>
                              ))}
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-xs">
                              {summary.values.slice(0, 40).map((n, i) => (
                                <span key={i} className="border border-ink/20 bg-panel/40 px-2 py-0.5">
                                  {n}
                                </span>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {summary.kind === "text" && (
                      <div className="mt-3">
                        {summary.values.length === 0 ? (
                          <p className="text-xs text-ink/60">No answers yet.</p>
                        ) : (
                          <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs">
                            {summary.values.map((val, i) => (
                              <li key={i} className="whitespace-pre-line border border-ink/15 bg-panel/60 px-3 py-1.5">
                                {val}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TABLE VIEW (Spreadsheet Preview) */}
          {tab === "table" && (() => {
            const pagedTable = paginate(filtered, tablePage, tablePageSize);
            const pageSelectableIds = pagedTable.items.filter((r) => !r.lockedTeam).map((r) => r.id);
            const filteredSelectableIds = filtered.filter((r) => !r.lockedTeam).map((r) => r.id);
            const allPageSelected =
              pageSelectableIds.length > 0 && pageSelectableIds.every((id) => activeSelectedSet.has(id));
            const somePageSelected = pageSelectableIds.some((id) => activeSelectedSet.has(id));
            const allFilteredSelected =
              filteredSelectableIds.length > 0 && filteredSelectableIds.every((id) => activeSelectedSet.has(id));

            function togglePageSelectAll() {
              setBulkFeedback(null);
              setSelectedIds((prev) => {
                const next = new Set(prev);
                if (allPageSelected) {
                  for (const id of pageSelectableIds) next.delete(id);
                } else {
                  for (const id of pageSelectableIds) next.add(id);
                }
                return next;
              });
            }

            const showAttendanceCol = responses.some((row) => row.attendanceStatus != null);
            return (
              <div className="space-y-2.5">
                {activeSelectedIds.length > 0 && (
                  <div className="space-y-2 border-2 border-acm bg-panel px-4 py-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="border-2 border-line bg-acm px-2 py-0.5 font-pixel text-[8px] text-white">
                          {activeSelectedIds.length} SELECTED
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedIds(new Set())}
                          className="text-xs font-medium text-ink/75 underline hover:text-ink"
                        >
                          Clear selection
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {questions.length > 0 && (
                          <button
                            type="button"
                            disabled={bulkPending}
                            onClick={() => setBulkEditOpen(true)}
                            className="chip !min-h-7 text-xs"
                          >
                            ✎ BULK EDIT
                          </button>
                        )}
                        {attendanceData && (
                          <button
                            type="button"
                            disabled={bulkPending}
                            onClick={() => {
                              setAttendanceInitScope("selected");
                              setTab("attendance");
                            }}
                            className="chip !min-h-7 text-xs"
                          >
                            ✉ SEND ATTENDANCE
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={bulkPending}
                          onClick={exportSelectedCsv}
                          className="chip !min-h-7 text-xs"
                        >
                          ↓ EXPORT SELECTED (CSV)
                        </button>
                        <button
                          type="button"
                          disabled={bulkPending}
                          onClick={() => setBulkDeleteOpen(true)}
                          className="border-2 border-signal bg-surface px-2.5 py-1 font-pixel text-[8px] text-signal hover:bg-signal hover:text-white disabled:opacity-50"
                        >
                          ✕ DELETE SELECTED
                        </button>
                      </div>
                    </div>

                    {allPageSelected && !allFilteredSelected && filteredSelectableIds.length > pageSelectableIds.length && (
                      <p className="border-t border-line/20 pt-2 text-xs text-ink/80">
                        All {pageSelectableIds.length} editable entries on this page are selected.{" "}
                        <button
                          type="button"
                          onClick={() => setSelectedIds(new Set(filteredSelectableIds))}
                          className="font-semibold text-acm-dark underline hover:opacity-80"
                        >
                          Select all {filteredSelectableIds.length} matching entries
                        </button>
                      </p>
                    )}
                  </div>
                )}

                <div className="overflow-x-auto border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
                  {filtered.length === 0 ? (
                    responses.length === 0 && declinedCount > 0 && !includeDeclined ? (
                      <div className="flex flex-col items-center gap-3 p-6 text-center text-sm text-ink/80">
                        <p>
                          All <strong>{declinedCount}</strong> response{declinedCount === 1 ? "" : "s"} declined attendance.
                        </p>
                        <button
                          type="button"
                          onClick={() => toggleIncludeDeclined(true)}
                          className="chip text-xs"
                        >
                          INCLUDE DECLINED ({declinedCount})
                        </button>
                      </div>
                    ) : (
                      <p className="p-6 text-center text-sm text-ink/70">
                        No responses match the current filter{query ? ` ("${query}")` : ""}.
                      </p>
                    )
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b-2 border-line bg-navy text-paper">
                          <th className="w-10 px-1 py-1.5 text-center">
                            <label className="inline-flex cursor-pointer items-center justify-center p-1.5">
                              <input
                                type="checkbox"
                                aria-label="Select all entries on this page"
                                checked={allPageSelected}
                                ref={(el) => {
                                  if (el) el.indeterminate = !allPageSelected && somePageSelected;
                                }}
                                disabled={pageSelectableIds.length === 0}
                                onChange={togglePageSelectAll}
                                className="h-3.5 w-3.5 cursor-pointer accent-[var(--color-phosphor)] disabled:opacity-40"
                              />
                            </label>
                          </th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">VIEW</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">SUBMITTED</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">ACCOUNT</th>
                          {analytics.hasTeamStructure && (
                            <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">SIZE</th>
                          )}
                          {showAttendanceCol && (
                            <th className="whitespace-nowrap px-3 py-2.5 font-pixel text-[8px]">ATTENDANCE</th>
                          )}
                          {questions.map((q) => (
                            <th key={q.id} className="min-w-36 px-3 py-2.5 font-pixel text-[8px]">
                              {q.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ink/15">
                        {pagedTable.items.map((r, rowIdx) => {
                          const enrich = analytics.byResponseId[r.id];
                          const hasConflict = (enrich?.conflictReasons.length ?? 0) > 0;
                          const size = enrich?.partySize ?? 1;
                          const globalIdx = pagedTable.start - 1 + rowIdx;
                          const isSelected = activeSelectedSet.has(r.id);
                          return (
                            <tr
                              key={r.id}
                              className={
                                isSelected
                                  ? "bg-acm/12 hover:bg-acm/18"
                                  : r.attendanceStatus === "declined"
                                    ? "bg-signal/5 opacity-75 hover:bg-signal/10"
                                    : hasConflict
                                      ? "bg-signal/10 hover:bg-signal/15"
                                      : "hover:bg-sky/20"
                              }
                            >
                              <td className="px-1 py-1 text-center">
                                {r.lockedTeam ? (
                                  <span
                                    title="Official locked team — manage in Connect & Teams"
                                    className="inline-block p-1.5 text-[11px] text-ink/50"
                                    aria-label="Locked team"
                                  >
                                    🔒
                                  </span>
                                ) : (
                                  <label className="inline-flex cursor-pointer items-center justify-center p-1.5">
                                    <input
                                      type="checkbox"
                                      aria-label={`Select entry from ${r.accountName ?? "Public respondent"}`}
                                      checked={isSelected}
                                      onChange={() => toggleRowSelected(r.id)}
                                      className="h-3.5 w-3.5 cursor-pointer accent-[var(--color-acm)]"
                                    />
                                  </label>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openIndividualAt(globalIdx)}
                                    className="border border-line bg-panel px-2 py-0.5 font-pixel text-[7px] text-ink hover:bg-sky/40"
                                  >
                                    OPEN
                                  </button>
                                  {!r.lockedTeam && (
                                    <button
                                      type="button"
                                      onClick={() => openIndividualAt(globalIdx, r.id)}
                                      className="border border-line bg-surface px-2 py-0.5 font-pixel text-[7px] text-title hover:bg-amber/40"
                                      title="Edit this form entry"
                                    >
                                      ✎ EDIT
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-ink/75">{r.submittedLabel}</td>
                              <td className="whitespace-nowrap px-3 py-2 font-medium">
                                <div className="flex items-center gap-1.5">
                                  <span>{r.accountHandle ? `@${r.accountHandle}` : r.accountName ?? "Public"}</span>
                                  {r.lockedTeam && (
                                    <span
                                      className="bg-navy px-1.5 py-0.5 font-pixel text-[7px] text-paper"
                                      title={`Official locked team "${r.lockedTeam.name}" (${r.lockedTeam.memberCount} members)`}
                                    >
                                      🔒 LOCKED TEAM
                                    </span>
                                  )}
                                  {hasConflict && (
                                    <span
                                      className="bg-signal px-1 py-0.5 font-pixel text-[7px] text-white"
                                      title={enrich?.conflictReasons.join(" · ")}
                                    >
                                      ⚠
                                    </span>
                                  )}
                                </div>
                              </td>
                              {analytics.hasTeamStructure && (
                                <td className="whitespace-nowrap px-3 py-2">
                                  <div className="flex items-center gap-1">
                                    <span
                                      className={`inline-block px-1.5 py-0.5 font-pixel text-[7px] uppercase ${sizeBadgeClass(size)}`}
                                      title={
                                        enrich?.memberOut
                                          ? `1 member out — dropped from ${enrich.registeredPartySize} to ${size}`
                                          : undefined
                                      }
                                    >
                                      {size === 1 ? "SOLO" : `TEAM ×${size}`}
                                    </span>
                                    {enrich?.memberOut && (
                                      <span
                                        className="text-[10px] text-ink/60"
                                        title={`Registered with ${enrich.registeredPartySize} members (1 member out)`}
                                      >
                                        /{enrich.registeredPartySize}
                                      </span>
                                    )}
                                  </div>
                                </td>
                              )}
                              {showAttendanceCol && (
                                <td className="whitespace-nowrap px-3 py-2">
                                  {(() => {
                                    const badge = attendanceStatusBadge(r.attendanceStatus);
                                    return (
                                      <div className="flex flex-wrap items-center gap-1">
                                        <span className={`inline-block px-1.5 py-0.5 font-pixel text-[7px] uppercase ${badge.cls}`}>
                                          {r.attendanceStatus ? badge.label : "—"}
                                        </span>
                                        {r.attendanceDeclineScope === "member" && (
                                          <span className="inline-block bg-amber px-1.5 py-0.5 font-pixel text-[7px] uppercase text-console">
                                            ⚠ 1 MEMBER OUT
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </td>
                              )}
                              {questions.map((q) => (
                                <td key={q.id} className="max-w-xs whitespace-pre-line px-3 py-2 text-ink">
                                  {formatAnswerValue(r.answers[q.id]) || <span className="text-ink/35">—</span>}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
                <Pagination
                  page={pagedTable.page}
                  total={pagedTable.total}
                  pageSize={tablePageSize}
                  onPageChange={setTablePage}
                  onPageSizeChange={(sz) => {
                    setTablePageSize(sz);
                    setTablePage(1);
                  }}
                  pageSizeOptions={[25, 50, 100]}
                  itemLabel="responses"
                />
              </div>
            );
          })()}

          {/* INDIVIDUAL VIEW (Google Forms Stepper) */}
          {tab === "individual" && (
            <div className="space-y-3">
              {filtered.length === 0 || !currentInd ? (
                responses.length === 0 && declinedCount > 0 && !includeDeclined ? (
                  <div className="flex flex-col items-center gap-3 border-2 border-dashed border-ink/30 bg-surface p-6 text-center text-sm text-ink/80">
                    <p>
                      All <strong>{declinedCount}</strong> response{declinedCount === 1 ? "" : "s"} declined attendance.
                    </p>
                    <button
                      type="button"
                      onClick={() => toggleIncludeDeclined(true)}
                      className="chip text-xs"
                    >
                      INCLUDE DECLINED ({declinedCount})
                    </button>
                  </div>
                ) : (
                  <p className="border-2 border-dashed border-ink/30 bg-surface p-6 text-center text-sm text-ink/70">
                    No responses match the current filter{query ? ` ("${query}")` : ""}.
                  </p>
                )
              ) : (
                (() => {
                  const enrich = analytics.byResponseId[currentInd.id];
                  const size = enrich?.partySize ?? 1;
                  const conflicts = enrich?.conflictReasons ?? [];
                  const attBadge = currentInd.attendanceStatus ? attendanceStatusBadge(currentInd.attendanceStatus) : null;
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-panel px-4 py-2.5 text-xs">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingResponseId(null);
                              setSavedResponseId(null);
                              setIndIdx((i) => Math.max(0, i - 1));
                            }}
                            disabled={safeIndIdx === 0}
                            className="chip !min-h-7 text-xs"
                          >
                            ← PREV
                          </button>
                          <span className="font-pixel text-[9px] text-title">
                            {safeIndIdx + 1} OF {filtered.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingResponseId(null);
                              setSavedResponseId(null);
                              setIndIdx((i) => Math.min(filtered.length - 1, i + 1));
                            }}
                            disabled={safeIndIdx >= filtered.length - 1}
                            className="chip !min-h-7 text-xs"
                          >
                            NEXT →
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {nudgeData.visible && currentInd.userId && eligibleNudgeUserIds.has(currentInd.userId) && (
                            <button
                              type="button"
                              onClick={() => {
                                setNudgeFocusUserId(currentInd.userId);
                                setTab("nudge");
                              }}
                              className="chip !min-h-7 text-xs"
                            >
                              ⚡ FIND MATCHES / NUDGE
                            </button>
                          )}
                          {currentInd.lockedTeam ? (
                            nudgeData.visible && (
                              <button
                                type="button"
                                onClick={() => setTab("nudge")}
                                className="chip !min-h-7 text-xs"
                              >
                                🔒 MANAGE IN CONNECT &amp; TEAMS
                              </button>
                            )
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setSavedResponseId(null);
                                  setEditingResponseId((cur) => (cur === currentInd.id ? null : currentInd.id));
                                }}
                                className="chip !min-h-7 text-xs"
                              >
                                {editingResponseId === currentInd.id ? "✕ CLOSE EDITOR" : "✎ EDIT ENTRY"}
                              </button>
                              <ConfirmActionButton
                                action={deleteResponseAction}
                                fields={{ responseId: currentInd.id, slug }}
                                label="DELETE RESPONSE"
                                confirmText="Delete this response permanently?"
                                danger
                              />
                            </>
                          )}
                        </div>
                      </div>

                      <div className="border-2 border-line bg-surface p-5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-ink/10 pb-3 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            {analytics.hasTeamStructure && (
                              <span
                                className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${sizeBadgeClass(size)}`}
                                title={
                                  enrich?.memberOut
                                    ? `1 member out — dropped from ${enrich.registeredPartySize} to ${size}`
                                    : undefined
                                }
                              >
                                {size === 1 ? "SOLO" : `TEAM OF ${size}`}
                                {enrich?.memberOut ? ` /${enrich.registeredPartySize}` : ""}
                              </span>
                            )}
                            {currentInd.lockedTeam && (
                              <span className="bg-navy px-2 py-0.5 font-pixel text-[8px] text-paper">
                                🔒 OFFICIAL LOCKED TEAM
                              </span>
                            )}
                            {attBadge && (
                              <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${attBadge.cls}`}>
                                {attBadge.label}
                              </span>
                            )}
                            {currentInd.attendanceDeclineScope === "member" && (
                              <span className="bg-amber px-2 py-0.5 font-pixel text-[8px] uppercase text-console">
                                ⚠ 1 MEMBER OUT
                              </span>
                            )}
                            <span className="text-sm font-semibold text-title">
                              {enrich?.teamName ? `${enrich.teamName} — ` : ""}
                              {currentInd.accountName ?? "Public respondent"}
                              {currentInd.accountHandle ? ` (@${currentInd.accountHandle})` : ""}
                            </span>
                            {currentInd.userRating != null && (
                              <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                                CF {currentInd.userRating}
                              </span>
                            )}
                            {currentInd.accountEmail && (
                              <span className="text-ink/70">{currentInd.accountEmail}</span>
                            )}
                          </div>
                          <span className="text-ink/70">{currentInd.submittedLabel}</span>
                        </div>

                        {savedResponseId === currentInd.id && editingResponseId !== currentInd.id && (
                          <p role="status" className="mt-3 border-2 border-acm bg-panel px-3 py-1.5 text-xs text-title">
                            Response entry updated.
                          </p>
                        )}

                        {conflicts.length > 0 && (
                          <div className="mt-3 border border-signal bg-signal/10 px-3 py-2 text-xs text-signal">
                            <strong>⚠ Flagged:</strong> {conflicts.join(" · ")}
                          </div>
                        )}

                        {analytics.hasTeamStructure && enrich && enrich.members.length > 1 && (
                          <div className="mt-3 flex flex-wrap gap-2 text-xs">
                            {enrich.members.map((m) => (
                              <span
                                key={m.slot}
                                className="border border-line/40 bg-panel/60 px-2.5 py-1 text-ink"
                              >
                                <strong className="text-title">#{m.slot}</strong> {m.name ?? "Unnamed"}
                                {m.studentId ? ` (${m.studentId})` : ""}
                              </span>
                            ))}
                          </div>
                        )}

                        {editingResponseId === currentInd.id && !currentInd.lockedTeam ? (
                          <ResponseEditPanel
                            key={currentInd.id}
                            responseId={currentInd.id}
                            questions={questions}
                            initialAnswers={currentInd.answers}
                            isLinkedAccount={Boolean(currentInd.userId)}
                            initialRespondentName={currentInd.accountName}
                            initialRespondentEmail={currentInd.accountEmail}
                            onCancel={() => setEditingResponseId(null)}
                            onSaved={() => {
                              setEditingResponseId(null);
                              setSavedResponseId(currentInd.id);
                            }}
                          />
                        ) : (
                          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                            {questions.map((q) => {
                              const val = formatAnswerValue(currentInd.answers[q.id]);
                              if (!val) return null;
                              return (
                                <div key={q.id} className="border border-ink/15 bg-panel/35 p-3 text-xs">
                                  <dt className="font-semibold text-ink/70">{q.label}</dt>
                                  <dd className="mt-1 whitespace-pre-line text-sm text-ink">{val}</dd>
                                </div>
                              );
                            })}
                          </dl>
                        )}
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          )}

          {/* ATTENDANCE CONFIRMATION VIEW */}
          {attendanceData && tab === "attendance" && (
            <AttendancePanel
              formId={formId}
              hasTeamStructure={analytics.hasTeamStructure}
              data={attendanceData}
              selectedResponseIds={activeSelectedIds}
              initialScope={attendanceInitScope}
            />
          )}

          {/* CONNECT & TEAMS / NUDGE VIEW */}
          {nudgeData.visible && tab === "nudge" && (
            <ConnectNudgePanel
              formId={formId}
              formTitle={formTitle}
              schema={schema}
              respondents={nudgeData.respondents}
              directory={nudgeData.directory}
              publicResponseCount={nudgeData.publicResponseCount}
              nudges={nudgeData.nudges}
              formedTeams={nudgeData.formedTeams}
              teamSeekers={teamSeekers}
              hasTeamStructure={analytics.hasTeamStructure}
              discordInviteUrl={nudgeData.discordInviteUrl}
              canForceEmail={Boolean(nudgeData.canForceEmail)}
              readOnly={!nudgeData.writable}
              readOnlyMessage={nudgeData.readOnlyMessage}
              initialFocusUserId={nudgeFocusUserId}
            />
          )}
        </>
      )}

      {addModalMode !== null && (
        <AddResponsesModal
          initialMode={addModalMode}
          formId={formId}
          formStatus={formStatus}
          slug={slug}
          schema={schema}
          questions={questions}
          onClose={() => setAddModalMode(null)}
          onCompleted={(msg) => {
            setAddModalMode(null);
            setBulkFeedback({ kind: "ok", text: msg });
          }}
        />
      )}

      {bulkEditOpen && activeSelectedIds.length > 0 && (
        <BulkEditModal
          formId={formId}
          selectedIds={activeSelectedIds}
          questions={questions}
          onClose={() => setBulkEditOpen(false)}
          onCompleted={(msg) => {
            setBulkEditOpen(false);
            setSelectedIds(new Set());
            setBulkFeedback({ kind: "ok", text: msg });
          }}
        />
      )}

      {bulkDeleteOpen && activeSelectedIds.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-delete-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !bulkPending) setBulkDeleteOpen(false);
          }}
        >
          <div className="w-full max-w-md border-[3px] border-line bg-surface shadow-[6px_6px_0_0_var(--color-shadow)]">
            <div className="border-b-2 border-line bg-panel px-4 py-3">
              <h2 id="bulk-delete-title" className="font-pixel text-xs uppercase text-signal">
                DELETE {activeSelectedIds.length} SELECTED ENTR{activeSelectedIds.length === 1 ? "Y" : "IES"}?
              </h2>
            </div>
            <div className="space-y-4 p-4 text-xs text-ink">
              <p>
                This will permanently delete <strong>{activeSelectedIds.length}</strong> selected form{" "}
                {activeSelectedIds.length === 1 ? "response" : "responses"} (and any linked draft/scheduled ICPC
                contest teams imported from them). This cannot be undone.
              </p>
              <div className="flex items-center justify-end gap-2 border-t border-line/20 pt-3">
                <button
                  type="button"
                  disabled={bulkPending}
                  onClick={() => setBulkDeleteOpen(false)}
                  className="chip text-xs"
                >
                  CANCEL
                </button>
                <button
                  type="button"
                  disabled={bulkPending}
                  onClick={handleConfirmBulkDelete}
                  className="border-2 border-line bg-signal px-3.5 py-1.5 font-pixel text-[9px] text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
                >
                  {bulkPending ? "DELETING…" : "DELETE PERMANENTLY"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
