import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getContestStudioData, getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { dateTimeFmt } from "@/components/format";
import { allQuestions, type FormSchema } from "@/lib/form-schema";
import { policyForUser } from "@/lib/policy";
import { AdminContestStudio } from "./AdminContestStudio";

export const metadata: Metadata = { title: "ICPC Contest Studio · PXL Arena" };

function extractFormFields(schema: unknown): Array<{ id: string; label: string }> {
  if (!schema || typeof schema !== "object") return [];
  const obj = schema as { sections?: unknown; fields?: unknown };
  if (Array.isArray(obj.sections)) {
    return allQuestions(schema as FormSchema).map((q) => ({
      id: q.id,
      label: q.label || q.id,
    }));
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
) {
  const dj = getDomjudgeClient();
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
  };
  if (!dj) return base;
  const trackQueue = Boolean(domjudgeContestId && contestStatus === "running");
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => reject(new Error("timeout")), 3_000);
  });

  let pingRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.ping>>>;
  let hostsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.getJudgehosts>>>;
  let subsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listSubmissionsCached>>>;
  let judgRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listJudgementsCached>>>;
  try {
    [pingRes, hostsRes, subsRes, judgRes] = await Promise.allSettled([
      dj.ping(3_000),
      dj.getJudgehosts(3_000),
      trackQueue ? Promise.race([dj.listSubmissionsCached(domjudgeContestId!, 4_000), timeout]) : Promise.resolve([]),
      trackQueue ? Promise.race([dj.listJudgementsCached(domjudgeContestId!, 4_000), timeout]) : Promise.resolve([]),
    ]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }

  if (pingRes.status !== "fulfilled" || !pingRes.value.ok) {
    return { ...base, pressure: contestStatus === "running" || contestStatus === "scheduled" ? ("critical" as const) : ("ok" as const) };
  }

  const hostsError = hostsRes.status !== "fulfilled";
  const hosts = hostsRes.status === "fulfilled" ? hostsRes.value : [];
  const visible = hosts.filter((h) => !h.hidden);
  const nowMs = Date.now();
  const nowSec = nowMs / 1000;
  const activeJudgehosts = visible.filter(
    (h) => Boolean(h.enabled ?? h.active) && h.polltime != null && nowSec - h.polltime < 120,
  ).length;

  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  const queueError = trackQueue && (subsRes.status !== "fulfilled" || judgRes.status !== "fulfilled");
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

  return {
    configured: true,
    ok: true,
    version: pingRes.value.domjudgeVersion,
    activeJudgehosts,
    totalJudgehosts: visible.length,
    pendingSubmissions,
    oldestPendingSec,
    queueTracked: trackQueue && !queueError,
    telemetryError,
    pressure,
  };
}

function currentServerMs() {
  return Date.now();
}

export default async function IcpcAdminStudioPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) notFound();

  const policy = await policyForUser(user);
  const [data, domjudge] = await Promise.all([
    getContestStudioData(contest.id, { includeForms: policy.can("forms.manage") }),
    loadDomjudgeHealth(contest.domjudgeContestId, contest.status),
  ]);
  const serverNowMs = currentServerMs();

  return (
    <AdminContestStudio
      contest={{
        id: contest.id,
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        description: contest.description ?? "",
        status: contest.status,
        isFrozen: contest.isFrozen,
        idePolicy: contest.idePolicy,
        submissionCooldownSec: contest.submissionCooldownSec,
        freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        announcements: contest.announcements ?? [],
        projectorKey: contest.projectorKey ?? null,
        domjudgeContestId: contest.domjudgeContestId,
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
        balloonColor: p.balloonColor,
        balloonLabel: p.balloonLabel,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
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
      availableForms={data.availableForms.map((f) => ({
        id: f.id,
        title: f.title,
        category: f.category,
        fields: extractFormFields(f.schema),
      }))}
      domjudge={domjudge}
    />
  );
}
