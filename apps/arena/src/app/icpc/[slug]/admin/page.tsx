import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, count, desc, eq, inArray, ne } from "drizzle-orm";
import { db, icpcContests, icpcStaff, pushSubscriptions, userRoles } from "@/db";
import { isTestUser, requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getContestStudioData, getIcpcContestBySlug, getIcpcRolePolicy, hasIcpcPermission } from "@/lib/icpc";
import { getIcpcExportPolicy } from "@/lib/icpc-export-access";
import { DomjudgeApiError, getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { listRealJudgehosts } from "@/lib/icpc-health";
import { dateTimeFmt } from "@/components/format";
import { allQuestions, type FormSchema } from "@/lib/form-schema";
import { findSessionForTarget } from "@/lib/ide-contest";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { resolveDomjudgeUrl } from "@/lib/judge-auth";
import { getEffectiveContestState, listContestAuditLog } from "@/lib/icpc-control-plane";
import { ceremonyConfigKvKey, parseCeremonyConfig } from "@/lib/icpc-ceremony";
import {
  judgeInviteKvKey,
  listContestJudgeRequests,
  parseJudgeInviteConfig,
  toJudgeInviteAdminView,
} from "@/lib/icpc-judge-invite";
import {
  parseRunnerInviteConfig,
  prepareRunnerInviteForViewer,
  runnerInviteKvKey,
} from "@/lib/icpc-runner-invite";
import type { StudioTab } from "@/lib/icpc-studio-flow";
import { getKv } from "@/lib/kv";
import { getContestLockdown } from "@/lib/contest-lockdown";
import { getPolicySnapshot, policyForUser } from "@/lib/policy";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { vapidPublicKey } from "@/lib/web-push";
import { suggestFormImportMapping, type FormImportFieldHint } from "@/lib/icpc-rules";
import { AdminContestStudio } from "./AdminContestStudio";

export const metadata: Metadata = { title: "ICPC Contest Studio · PXL Arena" };

function extractFormFields(schema: unknown): FormImportFieldHint[] {
  if (!schema || typeof schema !== "object") return [];
  const obj = schema as { sections?: unknown; fields?: unknown };
  if (Array.isArray(obj.sections)) {
    const typed = schema as FormSchema;
    const blockTitles = new Map<string, string>();
    for (const sec of typed.sections) {
      for (const blk of sec.blocks ?? []) {
        if (blk.title?.trim()) blockTitles.set(blk.id, blk.title.trim());
      }
    }
    return allQuestions(typed).map((q) => {
      const baseLabel = q.label || q.id;
      const blockTitle = q.blockId ? blockTitles.get(q.blockId) : undefined;
      return {
        id: q.id,
        label: blockTitle ? `${blockTitle} · ${baseLabel}` : baseLabel,
        type: q.type,
        prefill: q.prefill,
      };
    });
  }
  if (Array.isArray(obj.fields)) {
    return obj.fields
      .filter((f): f is { id: string; label?: string; title?: string } =>
        Boolean(f && typeof f === "object" && typeof (f as { id?: unknown }).id === "string"),
      )
      .map((f) => ({ id: f.id, label: f.label || f.title || f.id }));
  }
  return [];
}

async function loadDomjudgeHealth(
  domjudgeContestId: string | null,
  contestStatus: "draft" | "scheduled" | "running" | "ended" | "archived",
  canGlobalManage: boolean,
) {
  const dj = getDomjudgeClient();
  const djContestId = domjudgeContestId?.trim() || null;
  const base = {
    configured: Boolean(dj),
    ok: false,
    version: undefined as string | undefined,
    activeJudgehosts: 0,
    totalJudgehosts: 0,
    pendingSubmissions: 0,
    oldestPendingSec: 0,
    queueTracked: false,
    telemetryError: false,
    pressure: "ok" as "ok" | "tight" | "critical",
    contestLinkStatus: (djContestId ? "error" : "unlinked") as "unlinked" | "ok" | "not_found" | "error",
    judgehosts: [] as Array<{
      hostname: string;
      enabled: boolean;
      polltime: number | null;
      online: boolean;
    }>,
    contests: [] as Array<{ id: string; name: string }>,
    languages: [] as Array<{ id: string; name: string }>,
    state: null as {
      started: string | null;
      ended: string | null;
      frozen: string | null;
      thawed: string | null;
    } | null,
  };
  if (!dj) return base;
  const trackQueue = Boolean(djContestId && contestStatus === "running");
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => reject(new Error("timeout")), 3_000);
  });
  timeout.catch(() => {});

  let pingRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.ping>>>;
  let hostsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.getJudgehosts>>>;
  let contestRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.getContestCached>> | null>;
  let subsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listSubmissionsCached>>>;
  let judgRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listJudgementsCached>>>;
  let contestsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listContests>>>;
  let langsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listLanguages>>>;
  let stateRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.getContestState>>>;
  try {
    [pingRes, hostsRes, contestRes, subsRes, judgRes, contestsRes, langsRes, stateRes] = await Promise.allSettled([
      dj.ping(3_000),
      dj.getJudgehosts(3_000),
      djContestId ? dj.getContestCached(djContestId, 10_000, 3_000) : Promise.resolve(null),
      trackQueue ? Promise.race([dj.listSubmissionsCached(djContestId!, 4_000), timeout]) : Promise.resolve([]),
      trackQueue ? Promise.race([dj.listJudgementsCached(djContestId!, 4_000), timeout]) : Promise.resolve([]),
      canGlobalManage && !djContestId ? dj.listContests(3_000) : Promise.resolve([]),
      djContestId ? dj.listLanguages(djContestId, 3_000) : Promise.resolve([]),
      djContestId ? dj.getContestState(djContestId, 3_000) : Promise.resolve({}),
    ]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }

  if (pingRes.status !== "fulfilled" || !pingRes.value.ok) {
    return { ...base, pressure: contestStatus === "running" || contestStatus === "scheduled" ? ("critical" as const) : ("ok" as const) };
  }

  const contestLinkStatus: "unlinked" | "ok" | "not_found" | "error" = !djContestId
    ? "unlinked"
    : contestRes.status === "fulfilled"
      ? "ok"
      : contestRes.reason instanceof RangeError ||
          (contestRes.reason instanceof DomjudgeApiError && contestRes.reason.status === 404)
        ? "not_found"
        : "error";

  const hostsError = hostsRes.status !== "fulfilled";
  const hosts = hostsRes.status === "fulfilled" ? hostsRes.value : [];
  const nowMs = Date.now();
  const judgehosts = listRealJudgehosts(hosts, nowMs / 1000);
  const activeJudgehosts = judgehosts.filter((h) => h.online).length;
  const totalJudgehosts = judgehosts.length;

  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  const queueError =
    trackQueue &&
    contestLinkStatus === "ok" &&
    (subsRes.status !== "fulfilled" || judgRes.status !== "fulfilled");
  if (trackQueue && subsRes.status === "fulfilled" && judgRes.status === "fulfilled") {
    const latest = latestJudgementsBySubmission(judgRes.value);
    for (const s of subsRes.value) {
      const j = latest.get(s.id);
      if (!j || j.verdict === "PENDING") {
        pendingSubmissions++;
        const subMs = Date.parse(s.time);
        const refMs = j && j.startMs > 0 ? Math.max(Number.isFinite(subMs) ? subMs : 0, j.startMs) : subMs;
        if (Number.isFinite(refMs) && refMs > 0) {
          const ageSec = Math.max(0, Math.round((nowMs - refMs) / 1000));
          if (ageSec > oldestPendingSec) oldestPendingSec = ageSec;
        }
      }
    }
  }

  const telemetryError = hostsError || queueError;
  const enforceActiveHosts = contestStatus === "running" || contestStatus === "scheduled";
  const pressure: "ok" | "tight" | "critical" =
    (!hostsError && enforceActiveHosts && activeJudgehosts === 0) ||
    pendingSubmissions >= 20 ||
    oldestPendingSec >= 60
      ? "critical"
      : telemetryError || pendingSubmissions >= 8 || oldestPendingSec >= 20
        ? "tight"
        : "ok";

  const contests =
    contestsRes.status === "fulfilled"
      ? contestsRes.value.map((c) => ({ id: c.id, name: c.name || c.formal_name || c.id }))
      : [];
  const languages =
    langsRes.status === "fulfilled"
      ? langsRes.value.map((l) => ({ id: l.id, name: l.name }))
      : [];
  const state =
    djContestId && stateRes.status === "fulfilled"
      ? {
          started: stateRes.value.started ?? null,
          ended: stateRes.value.ended ?? null,
          frozen: stateRes.value.frozen ?? null,
          thawed: stateRes.value.thawed ?? null,
        }
      : null;

  return {
    configured: true,
    ok: true,
    version: pingRes.value.domjudgeVersion,
    activeJudgehosts,
    totalJudgehosts,
    pendingSubmissions,
    oldestPendingSec,
    queueTracked: trackQueue && !queueError,
    telemetryError,
    pressure,
    contestLinkStatus,
    judgehosts,
    contests,
    languages,
    state,
  };
}

const VALID_STUDIO_TABS = new Set<StudioTab>([
  "overview",
  "problems",
  "teams",
  "roles",
  "ceremony",
  "settings",
]);

export default async function IcpcAdminStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const explicitTab: StudioTab | null =
    query.tab && VALID_STUDIO_TABS.has(query.tab as StudioTab)
      ? (query.tab as StudioTab)
      : null;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) notFound();

  const [policy, canGlobalManage, policySnapshot] = await Promise.all([
    policyForUser(user),
    hasIcpcPermission(user, "icpc.manage"),
    getPolicySnapshot(),
  ]);
  const icpcPolicyRoles = policySnapshot.roles.filter(
    (r) => r.isSuper || r.capabilities.some((c) => c === "*" || c.startsWith("icpc.")),
  );
  const [
    data,
    domjudge,
    exportPolicy,
    rolePolicy,
    linkedContestMode,
    rawCeremony,
    rawRunnerInvite,
    rawJudgeInvite,
    judgeRequests,
    pastJudgeContestRows,
    auditLog,
    contestLockdown,
    prodDeployPause,
    effective,
    roleCountsRows,
  ] =
    await Promise.all([
      getContestStudioData(contest.id, { includeForms: policy.can("forms.manage") }),
      loadDomjudgeHealth(contest.domjudgeContestId, contest.status, canGlobalManage),
      getIcpcExportPolicy(contest.id),
      getIcpcRolePolicy(contest.id),
      findSessionForTarget({ icpcContestId: contest.id }),
      getKv(ceremonyConfigKvKey(contest.id)),
      getKv(runnerInviteKvKey(contest.id)),
      getKv(judgeInviteKvKey(contest.id)),
      listContestJudgeRequests(contest.id),
      canGlobalManage
        ? db
            .select({
              id: icpcContests.id,
              title: icpcContests.title,
              judgeCount: count(),
            })
            .from(icpcStaff)
            .innerJoin(icpcContests, eq(icpcStaff.contestId, icpcContests.id))
            .where(and(eq(icpcStaff.role, "judge"), ne(icpcStaff.contestId, contest.id)))
            .groupBy(icpcContests.id, icpcContests.title, icpcContests.startsAt)
            .orderBy(desc(icpcContests.startsAt))
            .limit(12)
        : (async () => {
            const managed = await db
              .select({ contestId: icpcStaff.contestId })
              .from(icpcStaff)
              .where(and(eq(icpcStaff.userId, user.id), eq(icpcStaff.role, "admin"), ne(icpcStaff.contestId, contest.id)));
            const managedIds = managed.map((m) => m.contestId);
            if (managedIds.length === 0) return [];
            return db
              .select({
                id: icpcContests.id,
                title: icpcContests.title,
                judgeCount: count(),
              })
              .from(icpcStaff)
              .innerJoin(icpcContests, eq(icpcStaff.contestId, icpcContests.id))
              .where(and(eq(icpcStaff.role, "judge"), inArray(icpcStaff.contestId, managedIds)))
              .groupBy(icpcContests.id, icpcContests.title, icpcContests.startsAt)
              .orderBy(desc(icpcContests.startsAt))
              .limit(12);
          })(),
      listContestAuditLog(contest.id, 50).catch(() => []),
      getContestLockdown().catch(() => false),
      user.isAdmin ? getProdDeployPauseState().catch(() => null) : Promise.resolve(null),
      getEffectiveContestState(contest),
      icpcPolicyRoles.length > 0
        ? db
            .select({ roleSlug: userRoles.roleSlug, n: count() })
            .from(userRoles)
            .where(inArray(userRoles.roleSlug, icpcPolicyRoles.map((r) => r.slug)))
            .groupBy(userRoles.roleSlug)
        : Promise.resolve([]),
    ]);
  const roleCountMap = new Map(roleCountsRows.map((r) => [r.roleSlug, Number(r.n)]));
  const staffUserIds = Array.from(new Set(data.staff.map((s) => s.userId)));
  const staffPushRows =
    staffUserIds.length > 0
      ? await db
          .select({ userId: pushSubscriptions.userId, n: count() })
          .from(pushSubscriptions)
          .where(inArray(pushSubscriptions.userId, staffUserIds))
          .groupBy(pushSubscriptions.userId)
      : [];
  const staffPushMap = new Map(staffPushRows.map((r) => [r.userId, Number(r.n)]));
  const staffWithPush = data.staff.map((s) => ({
    ...s,
    pushDeviceCount: staffPushMap.get(s.userId) ?? 0,
  }));
  const globalPolicyRoles = icpcPolicyRoles.map((r) => ({
    slug: r.slug,
    name: r.name,
    color: r.color,
    isSuper: r.isSuper,
    capabilities: r.capabilities.filter((c) => c === "*" || c.startsWith("icpc.")),
    memberCount: roleCountMap.get(r.slug) ?? 0,
  }));
  const upsolvingPolicy = effective.upsolvingPolicy;
  const ceremonyConfig = parseCeremonyConfig(rawCeremony);
  const serverNowMs = effective.nowMs;
  const effectiveStatus = effective.status;
  const isEffectivelyFrozen =
    effective.isEffectivelyFrozen ||
    Boolean(domjudge.state?.frozen && !domjudge.state?.thawed);

  const initialTab: StudioTab =
    explicitTab ??
    (effectiveStatus === "ended"
      ? "ceremony"
      : effectiveStatus === "draft" && data.problems.length === 0
        ? "problems"
        : effectiveStatus === "draft" && data.teams.length === 0
          ? "teams"
          : "overview");

  const origin = (await baseUrl()).replace(/\/+$/, "");
  const canGrantDomjudge = !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));
  const { runnerInvite: initialRunnerInvite, runnerShareRef: initialRunnerShareRef } =
    prepareRunnerInviteForViewer(
      contest.id,
      parseRunnerInviteConfig(rawRunnerInvite),
      user.id,
      { canManage: true, canRun: false },
      serverNowMs,
    );

  return (
    <AdminContestStudio
      initialTab={initialTab}
      hasExplicitTab={explicitTab !== null}
      initialContestLockdown={contestLockdown}
      ceremonyConfig={ceremonyConfig}
      upsolvingPolicy={upsolvingPolicy}
      standingsPolicy={effective.standingsPolicy}
      auditLog={auditLog.map(({ id, actorName, action, targetType, targetId, summary, createdAt }) => ({
        id,
        actorName,
        action,
        targetType,
        targetId,
        summary,
        createdAt,
      }))}
      contest={{
        id: contest.id,
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        description: contest.description ?? "",
        status: effectiveStatus,
        isFrozen: contest.isFrozen,
        isEffectivelyFrozen,
        idePolicy: contest.idePolicy,
        ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
        judgingMode: contest.judgingMode,
        blockPostAcSubmissions: contest.blockPostAcSubmissions,
        showSubmissionDetails: contest.showSubmissionDetails,
        contestModeSession: linkedContestMode
          ? {
              id: linkedContestMode.id,
              status:
                effectiveStatus === "ended" || effectiveStatus === "archived"
                  ? ("ended" as const)
                  : linkedContestMode.status,
              joinCode: linkedContestMode.joinCode,
              strictMode: linkedContestMode.strictMode,
            }
          : null,
        submissionCooldownSec: contest.submissionCooldownSec,
        freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        announcements: contest.announcements ?? [],
        projectorKey: contest.projectorKey ?? null,
        domjudgeContestId: contest.domjudgeContestId?.trim() || null,
        balloonRules: contest.balloonRules,
        startsAtIso: contest.startsAt.toISOString(),
        endsAtIso: contest.endsAt.toISOString(),
        startsAtLabel: dateTimeFmt.format(contest.startsAt),
        endsAtLabel: dateTimeFmt.format(contest.endsAt),
      }}
      problems={data.problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        domjudgeProblemId: p.domjudgeProblemId ?? null,
        balloonColor: p.balloonColor,
        balloonLabel: p.balloonLabel,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
        judgingMode: p.judgingMode ?? null,
        statementVersion: p.statementVersion,
        hasStatementPdf: Boolean(p.statementPath),
        samples: p.samples,
        solutions: p.solutions.map((s) => ({
          id: s.id,
          name: s.name,
          language: s.language,
          expectedVerdict: s.expectedVerdict,
          lastVerdict: s.lastVerdict,
          lastMaxRuntimeMs: s.lastMaxRuntimeMs,
        })),
      }))}
      teams={data.teams.map((t) => ({
        ...t,
        lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
      }))}
      serverNowMs={serverNowMs}
      balloonSummary={data.balloonSummary}
      availableForms={data.availableForms.map((f) => {
        const fields = extractFormFields(f.schema);
        return {
          id: f.id,
          title: f.title,
          category: f.category,
          fields: fields.map(({ id, label }) => ({ id, label })),
          suggestedMapping: suggestFormImportMapping(fields),
        };
      })}
      domjudge={domjudge}
      initialExportPolicy={exportPolicy}
      initialStaff={staffWithPush}
      initialRolePolicy={rolePolicy}
      initialRunnerInvite={initialRunnerInvite}
      initialRunnerShareRef={initialRunnerShareRef}
      initialJudgeInvite={toJudgeInviteAdminView(parseJudgeInviteConfig(rawJudgeInvite))}
      initialJudgeRequests={judgeRequests}
      pastJudgeContests={pastJudgeContestRows.map((c) => ({
        id: c.id,
        title: c.title,
        judgeCount: Number(c.judgeCount),
      }))}
      canGrantDomjudge={canGrantDomjudge}
      baseUrl={origin}
      globalPolicyRoles={globalPolicyRoles}
      canGlobalManage={canGlobalManage}
      canOpenDomjudge={!isTestUser(user) && policy.can("judge.access") && Boolean(resolveDomjudgeUrl())}
      canManageJudgePolicy={policy.can("policy.manage")}
      pushPublicKey={vapidPublicKey()}
      initialProdDeployPaused={Boolean(prodDeployPause?.paused)}
      canPauseProdDeploys={Boolean(user.isAdmin && !isTestUser(user))}
    />
  );
}
