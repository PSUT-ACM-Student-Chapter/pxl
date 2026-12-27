import "server-only";
import { eq, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import {
  EXPERIMENT_CATALOG,
  defaultExperimentConfig,
  evaluateAllExperiments,
  experimentsForApp,
  getExperimentDefinition,
  normalizeExperimentConfig,
  type EvaluatedExperiments,
  type ExperimentApp,
  type ExperimentConfig,
  type ExperimentConfigMap,
} from "@pxl/experiments";
import {
  EXP_OVERRIDE_COOKIE,
  EXP_VISITOR_COOKIE,
  experimentsSnapshotEtag,
  isValidVisitorId,
  parseOverrideMap,
  signExperimentsSnapshot,
  type ExperimentsSnapshotPayload,
} from "@pxl/experiments/server";
import { db, kv, users } from "@/db";
import {
  buildExperimentSubject,
  canUseExperimentOverrides,
  nextExperimentSalt,
  type ArenaExperimentViewer,
  type ArenaPolicyLike,
} from "./experiments-helpers";
import {
  isPublicStaticNavHref,
  NAV_GROUP_KEYS,
  PUBLIC_STATIC_NAV_HREFS,
  shortNavLabel,
  type NavGroupKey,
} from "./nav-quick-access";
import { evaluatePostHogFlagsLocally } from "./posthog-server";
import { reviewsPolicySecret } from "./policy-sync";

export {
  buildExperimentSubject,
  canUseExperimentOverrides,
  nextExperimentSalt,
  type ArenaExperimentViewer,
  type ArenaPolicyLike,
};

const STORE_KV_KEY = "experiments:config:v1";
const CACHE_TTL_MS = 15_000;
const ERROR_BACKOFF_MS = 4_000;

type StoredBlob = {
  version?: number;
  experiments?: Record<string, unknown>;
};

type ExperimentsCacheEntry = {
  configs: ExperimentConfigMap;
  version: number;
  loadedAt: number;
  epoch: number;
};

type PublicSnapshotCacheEntry = {
  version: number;
  payload: ExperimentsSnapshotPayload;
  etag: string;
  token: string | null;
};

const globalForExperiments = globalThis as unknown as {
  pxlExperimentsCache?: ExperimentsCacheEntry;
  pxlExperimentsInflight?: { epoch: number; promise: Promise<ExperimentsCacheEntry> };
  pxlExperimentsEpoch?: number;
  pxlExperimentsLastErrorAt?: number;
  pxlExperimentsSnapshotCache?: Map<ExperimentApp, PublicSnapshotCacheEntry>;
};

function currentEpoch(): number {
  return globalForExperiments.pxlExperimentsEpoch ?? 0;
}

function bumpEpoch(): number {
  const next = currentEpoch() + 1;
  globalForExperiments.pxlExperimentsEpoch = next;
  return next;
}

export function invalidateExperimentsCache(): void {
  bumpEpoch();
  globalForExperiments.pxlExperimentsCache = undefined;
  globalForExperiments.pxlExperimentsInflight = undefined;
  globalForExperiments.pxlExperimentsSnapshotCache?.clear();
}

function buildNormalizedMap(raw: Record<string, unknown> | null): ExperimentConfigMap {
  const out: ExperimentConfigMap = {};
  for (const def of EXPERIMENT_CATALOG) {
    const saved = raw && Object.hasOwn(raw, def.key) ? raw[def.key] : undefined;
    out[def.key] = normalizeExperimentConfig(def, saved);
  }
  return out;
}

function parseStoredValue(rawJson: string | null): { configs: ExperimentConfigMap; version: number } {
  if (!rawJson) {
    return { configs: buildNormalizedMap(null), version: 1 };
  }
  try {
    const parsed = JSON.parse(rawJson) as StoredBlob | Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (
        "experiments" in parsed &&
        parsed.experiments &&
        typeof parsed.experiments === "object" &&
        !Array.isArray(parsed.experiments)
      ) {
        const versionNum = typeof parsed.version === "number" ? parsed.version : 1;
        const version = Number.isInteger(versionNum) && versionNum >= 1 ? versionNum : 1;
        return {
          configs: buildNormalizedMap(parsed.experiments as Record<string, unknown>),
          version,
        };
      }
      return { configs: buildNormalizedMap(parsed as Record<string, unknown>), version: 1 };
    }
  } catch {
    // Corrupted JSON falls back cleanly to normalized catalog defaults.
  }
  return { configs: buildNormalizedMap(null), version: 1 };
}

async function loadFromDb(epoch: number): Promise<ExperimentsCacheEntry> {
  const [row] = await db.select({ value: kv.value }).from(kv).where(eq(kv.key, STORE_KV_KEY));
  const { configs, version } = parseStoredValue(row?.value ?? null);
  return {
    configs,
    version,
    loadedAt: Date.now(),
    epoch,
  };
}

/**
 * Load normalized configs for all catalog experiments (15s RAM cache, 0 extra DB queries per pageview).
 * On transient DB errors, backs off for 4s and serves stale cached data (or uncached defaults) without poisoning cache.
 */
export async function getExperimentsStore(): Promise<{ configs: ExperimentConfigMap; version: number }> {
  const now = Date.now();
  const cached = globalForExperiments.pxlExperimentsCache;
  if (cached && now - cached.loadedAt < CACHE_TTL_MS) {
    return { configs: cached.configs, version: cached.version };
  }

  const lastErr = globalForExperiments.pxlExperimentsLastErrorAt ?? 0;
  if (lastErr > 0 && now - lastErr < ERROR_BACKOFF_MS) {
    if (cached) return { configs: cached.configs, version: cached.version };
    return { configs: buildNormalizedMap(null), version: 1 };
  }

  const epoch = currentEpoch();
  if (!globalForExperiments.pxlExperimentsInflight || globalForExperiments.pxlExperimentsInflight.epoch !== epoch) {
    const promise = loadFromDb(epoch)
      .then((entry) => {
        globalForExperiments.pxlExperimentsLastErrorAt = 0;
        const prev = globalForExperiments.pxlExperimentsCache;
        if (currentEpoch() === entry.epoch && (!prev || entry.version >= prev.version)) {
          globalForExperiments.pxlExperimentsCache = entry;
        }
        return entry;
      })
      .finally(() => {
        if (globalForExperiments.pxlExperimentsInflight?.promise === promise) {
          globalForExperiments.pxlExperimentsInflight = undefined;
        }
      });
    globalForExperiments.pxlExperimentsInflight = { epoch, promise };
  }

  try {
    const entry = await globalForExperiments.pxlExperimentsInflight.promise;
    return { configs: entry.configs, version: entry.version };
  } catch {
    globalForExperiments.pxlExperimentsLastErrorAt = Date.now();
    if (cached) {
      return { configs: cached.configs, version: cached.version };
    }
    return { configs: buildNormalizedMap(null), version: 1 };
  }
}

/**
 * Atomically read, update, and persist a single experiment's config in one Postgres transaction
 * with guaranteed row existence + `FOR UPDATE` locking so concurrent admin edits never clobber each other.
 */
export async function saveExperimentConfig(
  key: string,
  updater: (current: ExperimentConfig) => ExperimentConfig,
): Promise<{ config: ExperimentConfig; version: number } | null> {
  const def = getExperimentDefinition(key);
  if (!def) return null;

  const result = await db.transaction(async (tx) => {
    // Ensure the row always exists so `SELECT ... FOR UPDATE` locks even on a fresh database.
    await tx
      .insert(kv)
      .values({ key: STORE_KV_KEY, value: "{}" })
      .onConflictDoNothing({ target: kv.key });

    const [row] = await tx
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, STORE_KV_KEY))
      .for("update");

    const fresh = parseStoredValue(row?.value ?? null);
    const current = fresh.configs[key] ?? defaultExperimentConfig(def);
    const next = normalizeExperimentConfig(def, {
      ...updater(current),
      updatedAt: new Date().toISOString(),
    });
    const nextMap: ExperimentConfigMap = { ...fresh.configs, [key]: next };
    const nextVersion = fresh.version + 1;
    const serialized = JSON.stringify({ version: nextVersion, experiments: nextMap });

    await tx
      .update(kv)
      .set({ value: serialized, updatedAt: new Date() })
      .where(eq(kv.key, STORE_KV_KEY));

    return { config: next, configs: nextMap, version: nextVersion };
  });

  const epoch = bumpEpoch();
  globalForExperiments.pxlExperimentsInflight = undefined;
  globalForExperiments.pxlExperimentsLastErrorAt = 0;
  const prev = globalForExperiments.pxlExperimentsCache;
  if (!prev || result.version >= prev.version) {
    globalForExperiments.pxlExperimentsCache = {
      configs: result.configs,
      version: result.version,
      loadedAt: Date.now(),
      epoch,
    };
    globalForExperiments.pxlExperimentsSnapshotCache?.clear();
  }
  return { config: result.config, version: result.version };
}

/** Reset an experiment back to its catalog defaults. */
export async function resetExperimentConfig(
  key: string,
): Promise<{ config: ExperimentConfig; version: number } | null> {
  const def = getExperimentDefinition(key);
  if (!def) return null;
  return saveExperimentConfig(key, () => defaultExperimentConfig(def));
}

/** Read validated staff preview overrides from the request cookie (empty when unauthorized). */
export async function readStaffExperimentOverrides(allowed: boolean): Promise<Record<string, string>> {
  if (!allowed) return {};
  const cookieStore = await cookies();
  const raw = cookieStore.get(EXP_OVERRIDE_COOKIE)?.value;
  return parseOverrideMap(raw, EXPERIMENT_CATALOG);
}

/**
 * Resolve all Arena experiments on the server for `RootLayout` (zero flicker, zero extra DB queries).
 */
export async function resolveArenaExperiments(
  user: ArenaExperimentViewer | null,
  policy: ArenaPolicyLike,
): Promise<EvaluatedExperiments & { overrides: Record<string, string> }> {
  const [store, cookieStore, reqHeaders] = await Promise.all([
    getExperimentsStore(),
    cookies(),
    headers(),
  ]);

  const headerVisitorId = reqHeaders.get("x-pxl-exp-id")?.trim();
  const cookieVisitorId = cookieStore.get(EXP_VISITOR_COOKIE)?.value?.trim();
  const anonId = isValidVisitorId(headerVisitorId)
    ? headerVisitorId
    : isValidVisitorId(cookieVisitorId)
      ? cookieVisitorId
      : null;

  const subject = buildExperimentSubject(user, policy, { anonId });

  const allowOverrides = canUseExperimentOverrides(user, policy);
  const overrides = allowOverrides
    ? parseOverrideMap(cookieStore.get(EXP_OVERRIDE_COOKIE)?.value, EXPERIMENT_CATALOG)
    : {};

  const arenaCatalog = experimentsForApp("arena");

  // Only invoke PostHog local flag evaluation if any running Arena experiment delegates to PostHog.
  const posthogFlagKeys = arenaCatalog
    .filter((def) => {
      const cfg = store.configs[def.key];
      return cfg?.status === "running" && cfg.controlSource === "posthog";
    })
    .map((def) => store.configs[def.key]?.posthogFlagKey ?? def.posthogFlagKey ?? def.key);

  const posthogFlags =
    subject.subjectId && posthogFlagKeys.length > 0 && !user?.testExpiresAt
      ? await evaluatePostHogFlagsLocally(
          subject.subjectId,
          {
            kind: user?.kind ?? "anonymous",
            is_verified: String(subject.verified),
            is_staff: String(subject.isStaff),
            ...(user?.batch != null ? { batch: String(user.batch) } : {}),
          },
          posthogFlagKeys,
        )
      : {};

  const evaluated = evaluateAllExperiments(arenaCatalog, store.configs, subject, {
    overrides,
    posthogFlags,
  });

  return { ...evaluated, overrides };
}

/**
 * Build a zero-PII, version-cached ETag-ed snapshot of experiments for a specific PXL app.
 * Strips admin-only fields (`posthogDashboardUrl`) and caches per `(app, version)` so 304 polls do zero HMAC work.
 */
export async function buildPublicExperimentsSnapshot(app: ExperimentApp): Promise<{
  payload: ExperimentsSnapshotPayload;
  etag: string;
  token: string | null;
}> {
  const { configs, version } = await getExperimentsStore();
  if (!globalForExperiments.pxlExperimentsSnapshotCache) {
    globalForExperiments.pxlExperimentsSnapshotCache = new Map();
  }
  const cached = globalForExperiments.pxlExperimentsSnapshotCache.get(app);
  if (cached && cached.version === version) {
    return { payload: cached.payload, etag: cached.etag, token: cached.token };
  }

  const appDefs = experimentsForApp(app);
  const experiments: Record<string, ExperimentConfig> = {};
  for (const def of appDefs) {
    const cfg = configs[def.key] ?? defaultExperimentConfig(def);
    experiments[def.key] = { ...cfg, posthogDashboardUrl: null };
  }
  const payload: ExperimentsSnapshotPayload = {
    v: 1,
    aud: app,
    version,
    issuedAt: Date.now(),
    experiments,
  };
  const etag = experimentsSnapshotEtag(payload);
  const token = signExperimentsSnapshot(payload, reviewsPolicySecret());
  globalForExperiments.pxlExperimentsSnapshotCache.set(app, { version, payload, etag, token });
  return { payload, etag, token };
}

export type NavMenuUsageSummary = {
  totalMembersWithPrefs: number;
  totalMembersWithOpenGroups: number;
  collapsedCount: number;
  groups: Array<{ key: NavGroupKey; openCount: number; openPct: number }>;
  topFavorites: Array<{ href: string; label: string; count: number }>;
};

/**
 * Aggregate persisted `users.nav_prefs` in a single Postgres scan so admins can see
 * which menu tabs members usually keep open and which static Arena pages they pin most.
 */
export async function getNavMenuUsageSummary(): Promise<NavMenuUsageSummary> {
  const rows = await db.execute<{
    total_prefs_users: number;
    total_open_group_users: number;
    collapsed_users: number;
    open_practice: number;
    open_learn: number;
    open_compete: number;
    open_community: number;
    open_manage: number;
    top_pins: Array<{ href: string; cnt: number }> | null;
  }>(sql`
    with active_users as (
      select ${users.id} as id, ${users.navPrefs} as nav_prefs
      from ${users}
      where ${users.navPrefs} is not null
        and ${users.banned} = false
        and ${users.testExpiresAt} is null
    ),
    summary as (
      select
        count(*)::int as total_prefs_users,
        count(*) filter (where (nav_prefs->>'hasCustomOpenGroups') = 'true')::int as total_open_group_users,
        count(*) filter (where (nav_prefs->>'collapsed') = 'true')::int as collapsed_users,
        count(*) filter (
          where (nav_prefs->>'hasCustomOpenGroups') = 'true'
            and jsonb_typeof(nav_prefs->'openGroups') = 'array'
            and (nav_prefs->'openGroups') @> '["practice"]'::jsonb
        )::int as open_practice,
        count(*) filter (
          where (nav_prefs->>'hasCustomOpenGroups') = 'true'
            and jsonb_typeof(nav_prefs->'openGroups') = 'array'
            and (nav_prefs->'openGroups') @> '["learn"]'::jsonb
        )::int as open_learn,
        count(*) filter (
          where (nav_prefs->>'hasCustomOpenGroups') = 'true'
            and jsonb_typeof(nav_prefs->'openGroups') = 'array'
            and (nav_prefs->'openGroups') @> '["compete"]'::jsonb
        )::int as open_compete,
        count(*) filter (
          where (nav_prefs->>'hasCustomOpenGroups') = 'true'
            and jsonb_typeof(nav_prefs->'openGroups') = 'array'
            and (nav_prefs->'openGroups') @> '["community"]'::jsonb
        )::int as open_community,
        count(*) filter (
          where (nav_prefs->>'hasCustomOpenGroups') = 'true'
            and jsonb_typeof(nav_prefs->'openGroups') = 'array'
            and (nav_prefs->'openGroups') @> '["manage"]'::jsonb
        )::int as open_manage
      from active_users
    ),
    pin_counts as (
      select pin.href as href, count(distinct active_users.id)::int as cnt
      from active_users
      cross join lateral jsonb_array_elements_text(
        case
          when jsonb_typeof(active_users.nav_prefs->'pins') = 'array' then active_users.nav_prefs->'pins'
          else '[]'::jsonb
        end
      ) as pin(href)
      where pin.href in (${sql.join(
        PUBLIC_STATIC_NAV_HREFS.map((href) => sql`${href}`),
        sql`, `,
      )})
      group by pin.href
      order by cnt desc, pin.href asc
      limit 5
    )
    select
      summary.*,
      coalesce(
        (select jsonb_agg(jsonb_build_object('href', pin_counts.href, 'cnt', pin_counts.cnt)) from pin_counts),
        '[]'::jsonb
      ) as top_pins
    from summary
  `);

  const row = rows[0];
  const totalPrefs = row?.total_prefs_users ?? 0;
  const totalOpen = row?.total_open_group_users ?? 0;
  const countMap: Record<NavGroupKey, number> = {
    practice: row?.open_practice ?? 0,
    learn: row?.open_learn ?? 0,
    compete: row?.open_compete ?? 0,
    community: row?.open_community ?? 0,
    manage: row?.open_manage ?? 0,
  };

  const groups = NAV_GROUP_KEYS.map((key) => {
    const openCount = countMap[key];
    return {
      key,
      openCount,
      openPct: totalOpen > 0 ? Math.round((openCount / totalOpen) * 100) : 0,
    };
  }).sort((a, b) => b.openCount - a.openCount);

  const rawPins = Array.isArray(row?.top_pins) ? row.top_pins : [];
  const topFavorites = rawPins
    .filter((r): r is { href: string; cnt: number } => typeof r?.href === "string" && isPublicStaticNavHref(r.href))
    .slice(0, 5)
    .map((r) => ({
      href: r.href,
      label: shortNavLabel({ href: r.href, label: r.href }),
      count: Number(r.cnt) || 0,
    }));

  return {
    totalMembersWithPrefs: totalPrefs,
    totalMembersWithOpenGroups: totalOpen,
    collapsedCount: row?.collapsed_users ?? 0,
    groups,
    topFavorites,
  };
}
