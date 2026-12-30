import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, count, eq, ilike } from "drizzle-orm";
import { Badge, ButtonLink, Card, PageHeader } from "@/components/ui";
import { db, icpcProblems, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { DEFAULT_CONTEST_DAY_MODE } from "@/lib/contest-day-mode-core";
import { getContestDayMode, getContestProtectionMode } from "@/lib/contest-lockdown";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getLoadTestTelemetry, mintLoadTestToken } from "@/lib/icpc-loadtest";
import {
  isLoadTestEnvironmentAllowed,
  LOADTEST_TEAM_USERNAME_PREFIX,
} from "@/lib/icpc-loadtest-core";
import { getIcpcScalingSettings } from "@/lib/icpc-scaling-settings";
import {
  DEFAULT_ICPC_SCALING_SETTINGS,
  detectScalingPreset,
} from "@/lib/icpc-scaling-settings-core";
import { LoadTestStudioClient } from "./LoadTestStudioClient";

export const metadata: Metadata = {
  title: "Staging Load-Test Studio · PXL Arena",
};

export const dynamic = "force-dynamic";

export default async function IcpcLoadTestStudioPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) notFound();

  const encodedSlug = encodeURIComponent(contest.slug);
  const origin = (await baseUrl()).replace(/\/+$/, "");

  if (!isLoadTestEnvironmentAllowed(process.env, [origin])) {
    return (
      <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        <PageHeader
          title="Staging Load-Test Studio"
          subtitle="Blocked on production deployments to protect live contests."
          badge={<Badge tone="danger">PROD GUARD</Badge>}
          breadcrumbs={[
            { label: "ICPC", href: "/icpc" },
            { label: contest.title, href: `/icpc/${encodedSlug}/admin` },
            { label: "Load-Test Studio" },
          ]}
          actions={
            <ButtonLink href={`/icpc/${encodedSlug}/admin`} variant="secondary" size="sm">
              ← Back to Studio
            </ButtonLink>
          }
        />
        <Card padding="md" className="space-y-3">
          <p className="font-mono text-sm font-bold text-title">
            Load testing is permanently disabled on production hosts.
          </p>
          <p className="text-sm text-ink/80">
            Run 300-team dress rehearsals on a local Docker stack, Slim LAN campus server (
            <code className="font-mono text-xs">ARENA_PROFILE=lan-contest</code>), or a staging
            environment (<code className="font-mono text-xs">dev-*</code> /{" "}
            <code className="font-mono text-xs">staging-*</code>).
          </p>
        </Card>
      </div>
    );
  }

  const [
    syntheticCountRows,
    totalTeamRows,
    problemCountRows,
    canGlobalManage,
    contestDayMode,
    protectionMode,
    scalingSettings,
  ] = await Promise.all([
    db
      .select({ n: count() })
      .from(icpcTeams)
      .where(
        and(
          eq(icpcTeams.contestId, contest.id),
          ilike(icpcTeams.loginUsername, `${LOADTEST_TEAM_USERNAME_PREFIX}%`),
        ),
      ),
    db
      .select({ n: count() })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
    db
      .select({ n: count() })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id)),
    hasIcpcPermission(user, "icpc.manage"),
    getContestDayMode().catch(() => ({ ...DEFAULT_CONTEST_DAY_MODE })),
    getContestProtectionMode().catch(() => false),
    getIcpcScalingSettings().catch(() => DEFAULT_ICPC_SCALING_SETTINGS),
  ]);

  const initialTelemetry = getLoadTestTelemetry(contest.id);
  const initialRunToken = mintLoadTestToken(contest.id, "telemetry");
  const reportUrl = `${origin}/api/icpc/${encodedSlug}/loadtest/telemetry`;

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6">
      <LoadTestStudioClient
        contest={{
          id: contest.id,
          slug: contest.slug,
          title: contest.title,
          status: contest.status,
          judgeBackend: contest.judgeBackend,
        }}
        origin={origin}
        reportUrl={reportUrl}
        initialRunToken={initialRunToken}
        initialSyntheticTeams={Number(syntheticCountRows[0]?.n ?? 0)}
        initialTotalTeams={Number(totalTeamRows[0]?.n ?? 0)}
        problemCount={Number(problemCountRows[0]?.n ?? 0)}
        canGlobalManage={canGlobalManage}
        initialContestDayMode={contestDayMode.enabled}
        initialProtectionMode={protectionMode}
        initialScalingPreset={detectScalingPreset(scalingSettings)}
        initialTelemetry={initialTelemetry.latest}
      />
    </div>
  );
}
