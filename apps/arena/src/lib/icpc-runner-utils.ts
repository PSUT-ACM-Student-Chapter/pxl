// Pure helpers for Balloon Runner wait urgency, desk QR matching, and batch claiming.

export type WaitUrgency = {
  minutes: number;
  label: string;
  level: "normal" | "warn" | "urgent";
};

/**
 * Compute how long a balloon has been waiting relative to serverNowMs
 * (pure function — safe to call during React 19 render without Date.now()).
 */
export function computeWaitUrgency(solvedAtIso: string, serverNowMs: number): WaitUrgency {
  const solvedMs = Date.parse(solvedAtIso);
  if (!Number.isFinite(solvedMs) || !Number.isFinite(serverNowMs)) {
    return { minutes: 0, label: "Just now", level: "normal" };
  }
  const diffSec = Math.max(0, Math.floor((serverNowMs - solvedMs) / 1000));
  const minutes = Math.floor(diffSec / 60);

  if (diffSec < 60) {
    return { minutes: 0, label: "<1m", level: "normal" };
  }
  if (minutes >= 60) {
    const hrs = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return {
      minutes,
      label: rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`,
      level: "urgent",
    };
  }
  return {
    minutes,
    label: `${minutes}m`,
    level: minutes >= 10 ? "urgent" : minutes >= 5 ? "warn" : "normal",
  };
}

export type DeskBalloonLike = {
  id: string;
  teamId: string;
  status: "unclaimed" | "claimed" | "delivered";
  claimedBy: string | null;
};

/**
 * Given a desk QR scan (`?desk=<teamId>`), partition that team's balloons into:
 * - `readyToDeliver`: claimed by current runner (or any claimed if manager)
 * - `unclaimed`: waiting in queue for this desk
 * - `claimedByOther`: claimed by someone else
 * - `deliveredCount`: already delivered balloons for this desk
 */
export function partitionDeskBalloons<T extends DeskBalloonLike>(
  balloons: readonly T[],
  deskTeamId: string,
  currentUserId: string,
  canManage: boolean,
): {
  readyToDeliver: T[];
  unclaimed: T[];
  claimedByOther: T[];
  deliveredCount: number;
  totalForDesk: number;
} {
  const forDesk = balloons.filter((b) => b.teamId === deskTeamId);
  const readyToDeliver: T[] = [];
  const unclaimed: T[] = [];
  const claimedByOther: T[] = [];
  let deliveredCount = 0;

  for (const b of forDesk) {
    if (b.status === "delivered") {
      deliveredCount++;
    } else if (b.status === "unclaimed") {
      unclaimed.push(b);
    } else if (b.claimedBy === currentUserId || canManage) {
      readyToDeliver.push(b);
    } else {
      claimedByOther.push(b);
    }
  }

  return {
    readyToDeliver,
    unclaimed,
    claimedByOther,
    deliveredCount,
    totalForDesk: forDesk.length,
  };
}

/** Pick up to `limit` unclaimed balloon IDs for a quick batch claim. */
export function selectBatchClaimIds(
  queueItems: ReadonlyArray<{ id: string; status: string }>,
  limit = 3,
): string[] {
  const cap = Math.max(1, Math.min(10, Math.floor(limit)));
  return queueItems
    .filter((b) => b.status === "unclaimed")
    .slice(0, cap)
    .map((b) => b.id);
}

/** Build the public Desk Sheet QR URL (zero secrets — only links runners to delivery confirmation). */
export function buildDeskQrUrl(baseUrl: string, slug: string, teamId: string, lab?: string | null): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const params = new URLSearchParams();
  params.set("desk", teamId);
  if (lab?.trim()) {
    params.set("lab", lab.trim());
  }
  return `${cleanBase}/icpc/${encodeURIComponent(slug)}/balloons?${params.toString()}`;
}

export type IcpcRunnerInviteConfig = {
  code: string;
  enabled: boolean;
  createdAt: string;
  createdBy: string | null;
};

export function buildRunnerJoinPath(slug: string, code: string, lab?: string | null): string {
  const params = new URLSearchParams();
  params.set("code", code);
  const cleanLab = lab?.trim();
  if (cleanLab && cleanLab !== "ALL") {
    params.set("lab", cleanLab);
  }
  return `/icpc/${encodeURIComponent(slug)}/join-runner?${params.toString()}`;
}

export function buildRunnerJoinUrl(baseUrl: string, slug: string, code: string, lab?: string | null): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}${buildRunnerJoinPath(slug, code, lab)}`;
}

