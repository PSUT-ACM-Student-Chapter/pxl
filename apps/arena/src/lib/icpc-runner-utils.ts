// Pure helpers for Balloon Runner wait urgency, desk QR matching, batch claiming,
// and admin-configurable Runner QR sharing permissions.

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

/**
 * Admin-configurable permission level for regular Balloon Runners (`icpc.balloons.run`):
 * - `managers_only`: Only Admins & Balloon Managers can see, generate, rotate, or disable the QR.
 * - `runners_share`: Regular runners can display & copy the currently active QR (read-only) to onboard others.
 * - `runners_create`: Regular runners can also create/enable, rotate, or turn off the QR themselves.
 */
export type RunnerQrShareMode = "managers_only" | "runners_share" | "runners_create";

export type IcpcRunnerInviteConfig = {
  code: string;
  enabled: boolean;
  createdAt: string;
  createdBy: string | null;
  runnerAccess: RunnerQrShareMode;
  expiresAt: string | null;
};

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when a runner QR invite is enabled, has a valid code, and has not expired. */
export function isRunnerInviteActive(
  config: IcpcRunnerInviteConfig | null | undefined,
  nowMs: number,
): boolean {
  if (!config || !config.enabled || !config.code || config.code.trim().length < 12) return false;
  if (!config.expiresAt) return true;
  if (!Number.isFinite(nowMs)) return false;
  const expMs = Date.parse(config.expiresAt);
  if (!Number.isFinite(expMs)) return false;
  return expMs > nowMs;
}

/** Pure human-readable expiry countdown label safe for React 19 render. */
export function formatRunnerInviteExpiry(expiresAt: string | null | undefined, nowMs: number): string | null {
  if (!expiresAt || !Number.isFinite(nowMs)) return null;
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return null;
  const remainingMs = expMs - nowMs;
  if (remainingMs <= 0) return "Expired";
  if (remainingMs < 60_000) return "<1m left";
  const mins = Math.ceil(remainingMs / 60_000);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${hrs}h ${rem}m left` : `${hrs}h left`;
  }
  return `${mins}m left`;
}

/** Compute what QR actions the current viewer is permitted to perform. */
export function getRunnerQrCapabilities(
  config: IcpcRunnerInviteConfig | null | undefined,
  perms: { canManage: boolean; canRun: boolean },
  nowMs: number,
): {
  active: boolean;
  canViewCard: boolean;
  canCreateOrRotate: boolean;
  canDisable: boolean;
  canConfigurePolicy: boolean;
  isReadOnlyShare: boolean;
} {
  const active = isRunnerInviteActive(config, nowMs);
  if (perms.canManage) {
    return {
      active,
      canViewCard: true,
      canCreateOrRotate: true,
      canDisable: true,
      canConfigurePolicy: true,
      isReadOnlyShare: false,
    };
  }
  if (!perms.canRun || !config) {
    return {
      active: false,
      canViewCard: false,
      canCreateOrRotate: false,
      canDisable: false,
      canConfigurePolicy: false,
      isReadOnlyShare: false,
    };
  }
  if (config.runnerAccess === "runners_create") {
    return {
      active,
      canViewCard: true,
      canCreateOrRotate: true,
      canDisable: true,
      canConfigurePolicy: false,
      isReadOnlyShare: false,
    };
  }
  if (config.runnerAccess === "runners_share" && active) {
    return {
      active: true,
      canViewCard: true,
      canCreateOrRotate: false,
      canDisable: false,
      canConfigurePolicy: false,
      isReadOnlyShare: true,
    };
  }
  return {
    active: false,
    canViewCard: false,
    canCreateOrRotate: false,
    canDisable: false,
    canConfigurePolicy: false,
    isReadOnlyShare: false,
  };
}

/**
 * Strip secret invite codes before sending config to non-manager runners.
 * Managers always receive the full config; regular runners only receive `code`
 * when active and permitted by `runnerAccess`.
 */
export function sanitizeRunnerInviteForViewer(
  config: IcpcRunnerInviteConfig | null | undefined,
  perms: { canManage: boolean; canRun: boolean },
  nowMs: number,
): IcpcRunnerInviteConfig | null {
  if (!config) return null;
  if (perms.canManage) return config;
  if (!perms.canRun) return null;

  const active = isRunnerInviteActive(config, nowMs);
  if (config.runnerAccess === "runners_create") {
    return active
      ? config
      : {
          ...config,
          code: "",
          enabled: false,
        };
  }
  if (config.runnerAccess === "runners_share" && active) {
    return config;
  }
  return null;
}

export function buildRunnerJoinPath(
  slug: string,
  code: string,
  lab?: string | null,
  shareRefToken?: string | null,
): string {
  const params = new URLSearchParams();
  params.set("code", code);
  const cleanLab = lab?.trim();
  if (cleanLab && cleanLab !== "ALL") {
    params.set("lab", cleanLab);
  }
  const cleanRef = shareRefToken?.trim();
  if (cleanRef) {
    params.set("ref", cleanRef);
  }
  return `/icpc/${encodeURIComponent(slug)}/join-runner?${params.toString()}`;
}

export function buildRunnerJoinUrl(
  baseUrl: string,
  slug: string,
  code: string,
  lab?: string | null,
  shareRefToken?: string | null,
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}${buildRunnerJoinPath(slug, code, lab, shareRefToken)}`;
}
