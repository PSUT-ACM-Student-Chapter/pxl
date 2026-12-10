import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getContestStudioData, getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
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

async function loadDomjudgeHealth() {
  const dj = getDomjudgeClient();
  const base = {
    configured: Boolean(dj),
    ok: false,
    version: undefined as string | undefined,
    activeJudgehosts: 0,
    totalJudgehosts: 0,
  };
  if (!dj) return base;
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3_000));
  const [pingRes, hostsRes] = await Promise.allSettled([
    Promise.race([dj.ping(), timeout]),
    Promise.race([dj.getJudgehosts(), timeout]),
  ]);
  if (pingRes.status !== "fulfilled" || !pingRes.value.ok) return base;
  const hosts = hostsRes.status === "fulfilled" ? hostsRes.value : [];
  const visible = hosts.filter((h) => !h.hidden);
  const nowSec = Date.now() / 1000;
  return {
    configured: true,
    ok: true,
    version: pingRes.value.domjudgeVersion,
    activeJudgehosts: visible.filter(
      (h) => Boolean(h.enabled ?? h.active) && h.polltime != null && nowSec - h.polltime < 120,
    ).length,
    totalJudgehosts: visible.length,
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

  const [data, domjudge] = await Promise.all([getContestStudioData(contest.id), loadDomjudgeHealth()]);
  const serverNowMs = currentServerMs();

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
        submissionCooldownSec: contest.submissionCooldownSec,
        announcements: contest.announcements ?? [],
        projectorKey: contest.projectorKey ?? null,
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
