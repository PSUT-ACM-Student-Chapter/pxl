import fs from "node:fs/promises";
import { count, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, icpcStorageRoot } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { evaluateDiskHealth, listRealJudgehosts } from "@/lib/icpc-health";
import { countPendingSubmissions } from "@/lib/icpc-ops-alerts";
import { isSameOriginPost } from "@/lib/icpc-persist";

export const dynamic = "force-dynamic";

export type CanaryStepStatus = "pass" | "warn" | "fail";

export type CanaryStep = {
  id: string;
  label: string;
  status: CanaryStepStatus;
  latencyMs: number;
  detail: string;
};

async function timed<T>(fn: () => Promise<T>): Promise<{ value?: T; error?: string; ms: number }> {
  const start = Date.now();
  try {
    const value = await fn();
    return { value, ms: Date.now() - start };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Unknown error",
      ms: Date.now() - start,
    };
  }
}

/**
 * POST /api/icpc/[slug]/health/canary
 * 1-click non-mutating contest-day readiness smoke test for admins (`icpc.manage`).
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }

  const user = await currentUser();
  if (!user) return Response.json({ ok: false, error: "Unauthorized." }, { status: 401 });

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return Response.json({ ok: false, error: "Contest not found." }, { status: 404 });

  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return Response.json({ ok: false, error: "Permission denied." }, { status: 403 });
  }

  const steps: CanaryStep[] = [];
  const storageRoot = icpcStorageRoot();
  const dj = getDomjudgeClient();
  const pistonUrl = process.env.IDE_RUNNER_URL?.trim() || process.env.PISTON_URL?.trim();

  const [dbCheck, diskCheck, djPingCheck, djHostsCheck, pistonCheck] = await Promise.all([
    timed(async () => {
      const [[pRow], [tRow]] = await Promise.all([
        db.select({ n: count() }).from(icpcProblems).where(eq(icpcProblems.contestId, contest.id)),
        db.select({ n: count() }).from(icpcTeams).where(eq(icpcTeams.contestId, contest.id)),
      ]);
      return { problems: Number(pRow?.n ?? 0), teams: Number(tRow?.n ?? 0) };
    }),
    timed(async () => {
      await fs.mkdir(storageRoot, { recursive: true });
      await fs.access(storageRoot, fs.constants.W_OK);
      const st = await fs.statfs(storageRoot).catch(() => null);
      if (!st) return evaluateDiskHealth(null, null);
      const bsize = Number(st.bsize);
      return evaluateDiskHealth(Number(st.bavail) * bsize, Number(st.blocks) * bsize);
    }),
    dj
      ? timed(() => dj.ping(3_000))
      : Promise.resolve({ value: undefined, error: "Not configured", ms: 0 }),
    dj
      ? timed(() => dj.getJudgehosts(3_000))
      : Promise.resolve({ value: undefined, error: "Not configured", ms: 0 }),
    pistonUrl
      ? timed(async () => {
          const res = await fetch(`${pistonUrl.replace(/\/+$/, "")}/api/v2/runtimes`, {
            signal: AbortSignal.timeout(3_000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const raw = (await res.json()) as unknown;
          const list = Array.isArray(raw) ? raw : [];
          const hasLang = (name: string) =>
            list.some((r) => {
              if (!r || typeof r !== "object") return false;
              const rec = r as { language?: unknown; aliases?: unknown };
              return (
                rec.language === name ||
                (Array.isArray(rec.aliases) && rec.aliases.includes(name))
              );
            });
          const missing = (["c++", "java", "python"] as const).filter((lang) => !hasLang(lang));
          return { total: list.length, missing };
        })
      : Promise.resolve(null),
  ]);

  // 1. Postgres DB
  if (dbCheck.value) {
    const { problems, teams } = dbCheck.value;
    steps.push({
      id: "db",
      label: "Postgres DB & Contest Roster",
      status: problems > 0 && teams > 0 ? "pass" : "warn",
      latencyMs: dbCheck.ms,
      detail: `${problems} problem(s), ${teams} team(s) registered in Arena.`,
    });
  } else {
    steps.push({
      id: "db",
      label: "Postgres DB & Contest Roster",
      status: "fail",
      latencyMs: dbCheck.ms,
      detail: `Database query failed: ${dbCheck.error ?? "unknown error"}`,
    });
  }

  // 2. Storage & Disk
  if (diskCheck.value) {
    const d = diskCheck.value;
    const status: CanaryStepStatus =
      d.status === "critical" ? "fail" : d.status === "low" ? "warn" : "pass";
    steps.push({
      id: "disk",
      label: "Storage & Disk Free Space",
      status,
      latencyMs: diskCheck.ms,
      detail:
        d.freeGb !== null
          ? `Storage writable · ${d.freeGb} GB free (${d.usedPct ?? "?"}% used).`
          : "Storage writable (disk stats unavailable).",
    });
  } else {
    steps.push({
      id: "disk",
      label: "Storage & Disk Free Space",
      status: "fail",
      latencyMs: diskCheck.ms,
      detail: `Storage unwritable: ${diskCheck.error ?? "unknown error"}`,
    });
  }

  // 3. DOMjudge API
  if (!dj) {
    steps.push({
      id: "domjudge",
      label: "DOMjudge CLICS API",
      status: "fail",
      latencyMs: 0,
      detail: "DOMJUDGE_API_URL / credentials are not configured.",
    });
  } else if (djPingCheck.value?.ok) {
    steps.push({
      id: "domjudge",
      label: "DOMjudge CLICS API",
      status: "pass",
      latencyMs: djPingCheck.ms,
      detail: `Reachable (DOMjudge ${djPingCheck.value.domjudgeVersion ?? "unknown version"}).`,
    });
  } else {
    steps.push({
      id: "domjudge",
      label: "DOMjudge CLICS API",
      status: "fail",
      latencyMs: djPingCheck.ms,
      detail: `Unreachable: ${djPingCheck.error ?? "ping failed"}`,
    });
  }

  // 4. Judgehosts
  if (dj && djHostsCheck.value) {
    const hosts = listRealJudgehosts(djHostsCheck.value);
    const active = hosts.filter((h) => h.online).length;
    const offlineNames = hosts.filter((h) => !h.online).map((h) => h.hostname);
    steps.push({
      id: "judgehosts",
      label: "DOMjudge Judgehosts",
      status: active === 0 ? "fail" : active < hosts.length ? "warn" : "pass",
      latencyMs: djHostsCheck.ms,
      detail:
        hosts.length === 0
          ? "0 judgehosts registered in DOMjudge."
          : offlineNames.length > 0
            ? `${active}/${hosts.length} online (offline: ${offlineNames.slice(0, 5).join(", ")}).`
            : `${active}/${hosts.length} judgehost(s) online & polling.`,
    });
  } else if (dj) {
    steps.push({
      id: "judgehosts",
      label: "DOMjudge Judgehosts",
      status: "fail",
      latencyMs: djHostsCheck.ms,
      detail: `Could not query judgehosts: ${djHostsCheck.error ?? "unknown error"}`,
    });
  }

  // 5. Contest Sync & Queue Check
  const djContestId = contest.domjudgeContestId?.trim();
  if (dj && djContestId && djPingCheck.value?.ok) {
    const syncCheck = await timed(async () => {
      const [djProblems, subs, judgs] = await Promise.all([
        dj.listProblems(djContestId),
        dj.listSubmissionsCached(djContestId, 1_000),
        dj.listJudgementsCached(djContestId, 1_000),
      ]);
      const latest = latestJudgementsBySubmission(judgs);
      const { pendingSubmissions, oldestPendingSec } = countPendingSubmissions(subs, latest, Date.now());
      return { djProblemCount: djProblems.length, pendingSubmissions, oldestPendingSec };
    });

    if (syncCheck.value) {
      const { djProblemCount, pendingSubmissions, oldestPendingSec } = syncCheck.value;
      const status: CanaryStepStatus =
        djProblemCount === 0 || oldestPendingSec >= 60
          ? "fail"
          : pendingSubmissions >= 8 || oldestPendingSec >= 20
            ? "warn"
            : "pass";
      steps.push({
        id: "contest_sync",
        label: "Contest Sync & Judge Queue",
        status,
        latencyMs: syncCheck.ms,
        detail: `${djProblemCount} problem(s) in DOMjudge · ${pendingSubmissions} pending${oldestPendingSec > 0 ? ` (oldest ${oldestPendingSec}s)` : ""}.`,
      });
    } else {
      steps.push({
        id: "contest_sync",
        label: "Contest Sync & Judge Queue",
        status: "fail",
        latencyMs: syncCheck.ms,
        detail: `Contest sync probe failed: ${syncCheck.error ?? "unknown error"}`,
      });
    }
  } else {
    steps.push({
      id: "contest_sync",
      label: "Contest Sync & Judge Queue",
      status: "warn",
      latencyMs: 0,
      detail: djContestId ? "Skipped (DOMjudge unreachable)." : "Contest is not linked to a DOMjudge contest yet.",
    });
  }

  // 6. Optional Piston / IDE Runner Check
  if (pistonCheck) {
    const pistonStatus: CanaryStepStatus =
      pistonCheck.value === undefined
        ? "warn"
        : pistonCheck.value.missing.length === 0
          ? "pass"
          : "warn";
    steps.push({
      id: "piston",
      label: "PXL IDE Runner (Piston)",
      status: pistonStatus,
      latencyMs: pistonCheck.ms,
      detail:
        pistonCheck.value === undefined
          ? `Unreachable: ${pistonCheck.error ?? "timeout"}`
          : pistonCheck.value.missing.length === 0
            ? `Reachable (${pistonCheck.value.total} runtimes · C++, Java, Python ready).`
            : `Reachable (${pistonCheck.value.total} runtimes) — missing: ${pistonCheck.value.missing.join(", ")} (run Prepare Runner in /admin → System → IDE).`,
    });
  } else {
    steps.push({
      id: "piston",
      label: "PXL IDE Runner (Piston)",
      status: "warn",
      latencyMs: 0,
      detail: "IDE_RUNNER_URL is not configured.",
    });
  }

  const hasFail = steps.some((s) => s.status === "fail");
  const hasWarn = steps.some((s) => s.status === "warn");

  return Response.json(
    {
      ok: !hasFail,
      overall: hasFail ? "fail" : hasWarn ? "warn" : "pass",
      checkedAt: new Date().toISOString(),
      steps,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
