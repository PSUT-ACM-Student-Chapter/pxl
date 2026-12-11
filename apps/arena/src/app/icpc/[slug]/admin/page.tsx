import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getContestStudioData, getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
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
  const [pingRes, hostsRes] = await Promise.allSettled([dj.ping(3_000), dj.getJudgehosts(3_000)]);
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
    loadDomjudgeHealth(),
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
