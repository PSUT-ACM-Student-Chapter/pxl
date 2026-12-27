import type { ExperimentSubject } from "@pxl/experiments";

const PROD_ALLOWED_SNAPSHOT_HOSTS = new Set([
  "psutacm.com",
  "www.psutacm.com",
  "reviews.psutacm.com",
  "arena.psutacm.com",
  "dev-arena.psutacm.com",
  "ide.psutacm.com",
]);

export type ArenaExperimentViewer = {
  id: string;
  cfHandle: string | null;
  kind: string;
  batch: number | null;
  isAdmin: boolean;
  isDeveloper: boolean;
  isCommittee: boolean;
  testExpiresAt: Date | null;
};

export type ArenaPolicyLike = {
  isSuper: boolean;
  can: (cap: "policy.manage") => boolean;
  roles: readonly { slug: string }[];
};

/** Generate a fresh bucketing salt (e.g. `v2`, `v3`, ...) to re-randomize users for a new round. */
export function nextExperimentSalt(currentSalt: string): string {
  const match = /^v(\d+)$/.exec(currentSalt.trim());
  if (match) {
    return `v${Number.parseInt(match[1], 10) + 1}`;
  }
  return `v${Math.floor(Date.now() / 1000) % 1_000_000}`;
}

/** True when this viewer may use staff QA preview overrides (`pxl_exp_ovr` cookie). */
export function canUseExperimentOverrides(
  user: ArenaExperimentViewer | null,
  policy: ArenaPolicyLike,
): boolean {
  if (!user) return false;
  return Boolean(policy.isSuper || policy.can("policy.manage"));
}

/** Build a canonical ExperimentSubject shared by RootLayout and Policy Inspector. */
export function buildExperimentSubject(
  user: Pick<ArenaExperimentViewer, "id" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"> | null,
  policy: ArenaPolicyLike,
  opts: {
    anonId?: string | null;
    simAuth?: string;
    simKind?: string;
  } = {},
): ExperimentSubject {
  const roleSlugs = policy.roles.map((r) => r.slug);
  if (user) {
    const isStaff = Boolean(
      policy.isSuper || user.isAdmin || user.isDeveloper || user.isCommittee || policy.can("policy.manage"),
    );
    return {
      subjectId: user.id,
      signedIn: true,
      verified: Boolean(user.cfHandle),
      isStaff,
      roles: roleSlugs,
      batch: user.batch ?? null,
      memberKind: user.kind ?? null,
    };
  }

  if (opts.simAuth !== undefined) {
    const signedIn = opts.simAuth !== "anon";
    const isStaff = Boolean(
      policy.isSuper ||
        policy.can("policy.manage") ||
        roleSlugs.some((slug) => slug === "admin" || slug === "committee" || slug === "developer"),
    );
    return {
      subjectId: opts.anonId ?? "inspector-sim-subject",
      signedIn,
      verified: opts.simAuth === "handle",
      isStaff,
      roles: roleSlugs,
      batch: null,
      memberKind: opts.simKind || null,
    };
  }

  return {
    subjectId: opts.anonId ?? null,
    signedIn: false,
    verified: false,
    isStaff: false,
    roles: [],
    batch: null,
    memberKind: null,
  };
}

/** Return the normalized origin if allowed for cross-app experiment snapshot requests, else null. */
export function resolveAllowedCrossAppOrigin(
  origin: string,
  env: { nodeEnv?: string; ideAllowed?: boolean } = {},
): string | null {
  try {
    const u = new URL(origin);
    if (env.ideAllowed) return u.origin;
    const host = u.hostname.toLowerCase();
    if (u.protocol === "https:" && PROD_ALLOWED_SNAPSHOT_HOSTS.has(host)) {
      return u.origin;
    }
    const nodeEnv = env.nodeEnv ?? process.env.NODE_ENV;
    if (
      nodeEnv !== "production" &&
      (u.protocol === "http:" || u.protocol === "https:") &&
      (host === "localhost" || host === "127.0.0.1")
    ) {
      return u.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((part) => part.trim())
    .some((tag) => tag === etag || tag === `W/${etag}`);
}
