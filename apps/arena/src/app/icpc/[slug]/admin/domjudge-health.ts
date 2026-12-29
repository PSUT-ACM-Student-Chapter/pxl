import { DomjudgeApiError, getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { listRealJudgehosts } from "@/lib/icpc-health";

export type DomjudgeHealthSnapshot = {
  configured: boolean;
  ok: boolean;
  version: string | undefined;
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
  /** True when DOMjudge HTTP checks were intentionally skipped (e.g. pure Native contest SSR). */
  skipped?: boolean;
};

/**
 * Zero-HTTP placeholder snapshot returned for pure Native contests until an admin
 * explicitly expands the Backup Engine (DOMjudge) disclosure.
 */
export function createIdleDomjudgeHealth(
  configured: boolean,
  domjudgeContestId?: string | null,
): DomjudgeHealthSnapshot {
  const djContestId = domjudgeContestId?.trim() || null;
  return {
    configured,
    ok: false,
    version: undefined,
    activeJudgehosts: 0,
    totalJudgehosts: 0,
    pendingSubmissions: 0,
    oldestPendingSec: 0,
    queueTracked: false,
    telemetryError: false,
    pressure: "ok",
    contestLinkStatus: djContestId ? "ok" : "unlinked",
    judgehosts: [],
    contests: [],
    languages: [],
    state: null,
    skipped: true,
  };
}

/**
 * Shared server-side DOMjudge health & contest-link snapshot used by both
 * the ICPC Admin Studio (`/icpc/[slug]/admin`) and the dedicated Contest Flow page (`/icpc/[slug]/admin/flow`).
 */
export async function loadDomjudgeHealth(
  domjudgeContestId: string | null,
  contestStatus: "draft" | "scheduled" | "running" | "ended" | "archived",
  canGlobalManage: boolean,
): Promise<DomjudgeHealthSnapshot> {
  const dj = getDomjudgeClient();
  const djContestId = domjudgeContestId?.trim() || null;
  const base: DomjudgeHealthSnapshot = {
    configured: Boolean(dj),
    ok: false,
    version: undefined,
    activeJudgehosts: 0,
    totalJudgehosts: 0,
    pendingSubmissions: 0,
    oldestPendingSec: 0,
    queueTracked: false,
    telemetryError: false,
    pressure: "ok",
    contestLinkStatus: djContestId ? "error" : "unlinked",
    judgehosts: [],
    contests: [],
    languages: [],
    state: null,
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
    return {
      ...base,
      pressure: contestStatus === "running" || contestStatus === "scheduled" ? "critical" : "ok",
    };
  }

  const contestLinkStatus: DomjudgeHealthSnapshot["contestLinkStatus"] = !djContestId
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
  const pressure: DomjudgeHealthSnapshot["pressure"] =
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
