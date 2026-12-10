import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getContestStudioData, getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { dateTimeFmt } from "@/components/format";
import { AdminContestStudio } from "./AdminContestStudio";

export const metadata: Metadata = { title: "ICPC Contest Studio · PXL Arena" };

function extractFormFields(schema: unknown): Array<{ id: string; label: string }> {
  if (!schema || typeof schema !== "object") return [];
  const rawFields = (schema as { fields?: unknown }).fields;
  if (!Array.isArray(rawFields)) return [];
  return rawFields
    .filter((f): f is { id: string; label?: string; title?: string } => Boolean(f && typeof f === "object" && typeof (f as { id?: unknown }).id === "string"))
    .map((f) => ({ id: f.id, label: f.label || f.title || f.id }));
}

async function loadDomjudgeHealth(domjudgeContestId: string | null) {
  const dj = getDomjudgeClient();
  const base = {
    configured: Boolean(dj),
    ok: false,
    version: undefined as string | undefined,
    activeJudgehosts: 0,
    totalJudgehosts: 0,
    pendingSubmissions: 0,
    oldestPendingSec: 0,
    pressure: "ok" as "ok" | "tight" | "critical",
  };
  if (!dj) return base;
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3_000));
  const [pingRes, hostsRes, subsRes, judgRes] = await Promise.allSettled([
    Promise.race([dj.ping(), timeout]),
    Promise.race([dj.getJudgehosts(), timeout]),
    domjudgeContestId ? Promise.race([dj.listSubmissionsCached(domjudgeContestId, 4_000), timeout]) : Promise.resolve([]),
    domjudgeContestId ? Promise.race([dj.listJudgementsCached(domjudgeContestId, 4_000), timeout]) : Promise.resolve([]),
  ]);
  if (pingRes.status !== "fulfilled" || !pingRes.value.ok) {
    return { ...base, pressure: "critical" as const };
  }
  const hosts = hostsRes.status === "fulfilled" ? hostsRes.value : [];
  const visible = hosts.filter((h) => !h.hidden);
  const nowMs = Date.now();
  const nowSec = nowMs / 1000;
  const activeJudgehosts = visible.filter(
    (h) => Boolean(h.enabled ?? h.active) && h.polltime != null && nowSec - h.polltime < 120,
  ).length;

  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  if (subsRes.status === "fulfilled" && judgRes.status === "fulfilled") {
    const latest = latestJudgementsBySubmission(judgRes.value);
    for (const s of subsRes.value) {
      const j = latest.get(s.id);
      if (!j || j.verdict === "PENDING") {
        pendingSubmissions++;
        const subMs = Date.parse(s.time);
        if (Number.isFinite(subMs)) {
          const ageSec = Math.max(0, Math.round((nowMs - subMs) / 1000));
          if (ageSec > oldestPendingSec) oldestPendingSec = ageSec;
        }
      }
    }
  }

  const pressure: "ok" | "tight" | "critical" =
    activeJudgehosts === 0 || pendingSubmissions >= 20 || oldestPendingSec >= 60
      ? "critical"
      : pendingSubmissions >= 8 || oldestPendingSec >= 20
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
    pressure,
  };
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

  const [data, domjudge] = await Promise.all([
    getContestStudioData(contest.id),
    loadDomjudgeHealth(contest.domjudgeContestId),
  ]);

  return (
    <AdminContestStudio
      contest={{
        id: contest.id,
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        status: contest.status,
        isFrozen: contest.isFrozen,
        idePolicy: contest.idePolicy,
        domjudgeContestId: contest.domjudgeContestId,
        balloonRules: contest.balloonRules,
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
      teams={data.teams}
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
