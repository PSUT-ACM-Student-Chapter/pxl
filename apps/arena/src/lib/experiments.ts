import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import {
  EXPERIMENT_CATALOG,
  activeExperiments,
  activeExperimentsForApp,
  defaultExperimentConfig,
  evaluateAllExperiments,
  findOrphanedExperimentKeys,
  getExperimentDefinition,
  isExperimentArchived,
  isVariantOfExperiment,
  normalizeExperimentConfig,
  pruneOrphanedExperimentConfigs,
  summarizeExperimentPopulation,
  type EvaluatedExperiments,
  type ExperimentApp,
  type ExperimentConfig,
  type ExperimentConfigMap,
  type ExperimentPopulationSummary,
  type ExperimentSubject,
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
import { type PolicySnapshot } from "@pxl/policy";
import { db, kv, userRoles, users } from "@/db";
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
  persistedKeys: string[];
  orphanedKeys: string[];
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

type PopulationCacheEntry = {
  cacheKey: string;
  loadedAt: number;
  data: Record<string, ExperimentPopulationSummary>;
};

const POPULATION_CACHE_TTL_MS = 30_000;
const NAV_MENU_CACHE_TTL_MS = 120_000;

const globalForExperiments = globalThis as unknown as {
  pxlExperimentsCache?: ExperimentsCacheEntry;
  pxlExperimentsInflight?: { epoch: number; promise: Promise<ExperimentsCacheEntry> };
  pxlExperimentsEpoch?: number;
  pxlExperimentsLastErrorAt?: number;
  pxlExperimentsSnapshotCache?: Map<ExperimentApp, PublicSnapshotCacheEntry>;
  pxlExperimentsPopulationCache?: PopulationCacheEntry;
  pxlExperimentsPopulationInflight?: {
    cacheKey: string;
    promise: Promise<Record<string, ExperimentPopulationSummary>>;
  };
  pxlNavMenuSummaryCache?: { loadedAt: number; data: NavMenuUsageSummary };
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
  globalForExperiments.pxlExperimentsPopulationCache = undefined;
  globalForExperiments.pxlExperimentsPopulationInflight = undefined;
}

function buildNormalizedMap(raw: Record<string, unknown> | null): ExperimentConfigMap {
  const out: ExperimentConfigMap = {};
  for (const def of EXPERIMENT_CATALOG) {
    const saved = raw && Object.hasOwn(raw, def.key) ? raw[def.key] : undefined;
    out[def.key] = normalizeExperimentConfig(def, saved);
  }
  return out;
}

function extractRawExperimentsMap(rawJson: string | null): {
  rawMap: Record<string, unknown>;
  version: number;
} {
  if (!rawJson) return { rawMap: {}, version: 1 };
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
          rawMap: parsed.experiments as Record<string, unknown>,
          version,
        };
      }
      return { rawMap: parsed as Record<string, unknown>, version: 1 };
    }
  } catch {
    // Corrupted JSON falls back cleanly to empty map / defaults.
  }
  return { rawMap: {}, version: 1 };
}

function parseStoredValue(rawJson: string | null): {
  configs: ExperimentConfigMap;
  rawMap: Record<string, unknown>;
  persistedKeys: string[];
  orphanedKeys: string[];
  version: number;
} {
  const { rawMap, version } = extractRawExperimentsMap(rawJson);
  const orphanedKeys = findOrphanedExperimentKeys(rawMap, EXPERIMENT_CATALOG);
  const persistedKeys = EXPERIMENT_CATALOG.filter((def) => Object.hasOwn(rawMap, def.key)).map(
    (def) => def.key,
  );
  return {
    configs: buildNormalizedMap(rawMap),
    rawMap,
    persistedKeys,
    orphanedKeys,
    version,
  };
}

async function loadFromDb(epoch: number): Promise<ExperimentsCacheEntry> {
  const [row] = await db.select({ value: kv.value }).from(kv).where(eq(kv.key, STORE_KV_KEY));
  const { configs, persistedKeys, orphanedKeys, version } = parseStoredValue(row?.value ?? null);
  return {
    configs,
    persistedKeys,
    orphanedKeys,
    version,
    loadedAt: Date.now(),
    epoch,
  };
}

function commitExperimentsCache(entry: {
  configs: ExperimentConfigMap;
  persistedKeys: string[];
  orphanedKeys: string[];
  version: number;
}) {
  const epoch = bumpEpoch();
  globalForExperiments.pxlExperimentsInflight = undefined;
  globalForExperiments.pxlExperimentsLastErrorAt = 0;
  const prev = globalForExperiments.pxlExperimentsCache;
  if (!prev || entry.version >= prev.version) {
    globalForExperiments.pxlExperimentsCache = {
      configs: entry.configs,
      persistedKeys: entry.persistedKeys,
      orphanedKeys: entry.orphanedKeys,
      version: entry.version,
      loadedAt: Date.now(),
      epoch,
    };
    globalForExperiments.pxlExperimentsSnapshotCache?.clear();
    globalForExperiments.pxlExperimentsPopulationCache = undefined;
  }
}

/**
 * Load normalized configs for all catalog experiments (15s RAM cache, 0 extra DB queries per pageview).
 * On transient DB errors, backs off for 4s and serves stale cached data (or uncached defaults) without poisoning cache.
 */
export async function getExperimentsStore(): Promise<{
  configs: ExperimentConfigMap;
  persistedKeys: string[];
  orphanedKeys: string[];
  version: number;
}> {
  const now = Date.now();
  const cached = globalForExperiments.pxlExperimentsCache;
  if (cached && now - cached.loadedAt < CACHE_TTL_MS) {
    return {
      configs: cached.configs,
      persistedKeys: cached.persistedKeys,
      orphanedKeys: cached.orphanedKeys,
      version: cached.version,
    };
  }

  const lastErr = globalForExperiments.pxlExperimentsLastErrorAt ?? 0;
  if (lastErr > 0 && now - lastErr < ERROR_BACKOFF_MS) {
    if (cached) {
      return {
        configs: cached.configs,
        persistedKeys: cached.persistedKeys,
        orphanedKeys: cached.orphanedKeys,
        version: cached.version,
      };
    }
    return { configs: buildNormalizedMap(null), persistedKeys: [], orphanedKeys: [], version: 1 };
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
    return {
      configs: entry.configs,
      persistedKeys: entry.persistedKeys,
      orphanedKeys: entry.orphanedKeys,
      version: entry.version,
    };
  } catch {
    globalForExperiments.pxlExperimentsLastErrorAt = Date.now();
    if (cached) {
      return {
        configs: cached.configs,
        persistedKeys: cached.persistedKeys,
        orphanedKeys: cached.orphanedKeys,
        version: cached.version,
      };
    }
    return { configs: buildNormalizedMap(null), persistedKeys: [], orphanedKeys: [], version: 1 };
  }
}

/**
 * Shared atomic KV transaction shell (`INSERT ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE` +
 * version bump + cache commit) for all experiment config mutations.
 */
async function mutateExperimentsStore<TMeta>(
  mutator: (
    fresh: ReturnType<typeof parseStoredValue>,
  ) => { changed: false; meta: TMeta } | { changed: true; nextRawMap: Record<string, unknown>; meta: TMeta },
): Promise<{ changed: boolean; version: number; meta: TMeta }> {
  const result = await db.transaction(async (tx) => {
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
    const outcome = mutator(fresh);
    if (!outcome.changed) {
      return {
        changed: false as const,
        version: fresh.version,
        meta: outcome.meta,
        cacheEntry: null,
      };
    }

    const nextVersion = fresh.version + 1;
    const serialized = JSON.stringify({ version: nextVersion, experiments: outcome.nextRawMap });
    await tx
      .update(kv)
      .set({ value: serialized, updatedAt: new Date() })
      .where(eq(kv.key, STORE_KV_KEY));

    return {
      changed: true as const,
      version: nextVersion,
      meta: outcome.meta,
      cacheEntry: {
        configs: buildNormalizedMap(outcome.nextRawMap),
        persistedKeys: EXPERIMENT_CATALOG.filter((d) => Object.hasOwn(outcome.nextRawMap, d.key)).map(
          (d) => d.key,
        ),
        orphanedKeys: findOrphanedExperimentKeys(outcome.nextRawMap, EXPERIMENT_CATALOG),
        version: nextVersion,
      },
    };
  });

  if (result.changed && result.cacheEntry) {
    commitExperimentsCache(result.cacheEntry);
  }
  return { changed: result.changed, version: result.version, meta: result.meta };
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

  const { version, meta } = await mutateExperimentsStore((fresh) => {
    const current = fresh.configs[key] ?? defaultExperimentConfig(def);
    const next = normalizeExperimentConfig(def, {
      ...updater(current),
      updatedAt: new Date().toISOString(),
    });
    return {
      changed: true,
      nextRawMap: { ...fresh.rawMap, [key]: next },
      meta: next,
    };
  });

  return { config: meta, version };
}

/** Reset an experiment back to its catalog defaults. */
export async function resetExperimentConfig(
  key: string,
): Promise<{ config: ExperimentConfig; version: number } | null> {
  const def = getExperimentDefinition(key);
  if (!def) return null;
  return saveExperimentConfig(key, () => defaultExperimentConfig(def));
}

/** Archive an active/concluded experiment (stops enrollment, PostHog sync, and preview overrides). */
export async function archiveExperimentConfig(
  key: string,
  winnerVariant?: string | null,
): Promise<{ config: ExperimentConfig; version: number } | null> {
  const def = getExperimentDefinition(key);
  if (!def) return null;
  return saveExperimentConfig(key, (current) => ({
    ...current,
    status: "archived",
    winnerVariant:
      winnerVariant && isVariantOfExperiment(def, winnerVariant)
        ? winnerVariant
        : current.winnerVariant ?? def.defaultVariant,
  }));
}

/** Restore a non-retired archived experiment back to `paused` so it never auto-launches live traffic. */
export async function restoreExperimentConfig(
  key: string,
): Promise<{ config: ExperimentConfig; version: number } | null> {
  const def = getExperimentDefinition(key);
  if (!def || def.retired) return null;
  return saveExperimentConfig(key, (current) => ({
    ...current,
    status: "paused",
  }));
}

/**
 * Remove a persisted config key from `experiments:config:v1` inside a `FOR UPDATE` transaction.
 * Strictly limited to retired catalog experiments or orphaned keys (absent from `EXPERIMENT_CATALOG`)
 * so active/non-retired archived experiments can never be silently reverted to `draft`.
 */
const FORBIDDEN_EXP_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export async function deleteStoredExperimentConfig(
  key: string,
): Promise<{ removed: boolean; rejectedReason?: string; version: number }> {
  const trimmed = key.trim();
  if (!trimmed || FORBIDDEN_EXP_KEYS.has(trimmed.toLowerCase())) {
    return { removed: false, rejectedReason: "Invalid experiment key.", version: 0 };
  }
  const def = getExperimentDefinition(trimmed);
  if (def && !def.retired) {
    return {
      removed: false,
      rejectedReason: "Only retired or stale experiment configs can be cleaned up.",
      version: 0,
    };
  }

  const { changed, version } = await mutateExperimentsStore((fresh) => {
    if (!Object.hasOwn(fresh.rawMap, trimmed)) {
      return { changed: false, meta: null };
    }
    const nextRawMap: Record<string, unknown> = { ...fresh.rawMap };
    delete nextRawMap[trimmed];
    return { changed: true, nextRawMap, meta: null };
  });

  return { removed: changed, version };
}

/** Strip all orphaned experiment keys (absent from `EXPERIMENT_CATALOG`) from `experiments:config:v1`. */
export async function pruneOrphanedStoredExperiments(): Promise<{
  removedKeys: string[];
  version: number;
}> {
  const { version, meta } = await mutateExperimentsStore((fresh) => {
    const { kept, removedKeys } = pruneOrphanedExperimentConfigs(fresh.rawMap, EXPERIMENT_CATALOG);
    if (removedKeys.length === 0) {
      return { changed: false, meta: [] as string[] };
    }
    return { changed: true, nextRawMap: kept, meta: removedKeys };
  });

  return { removedKeys: meta, version };
}

/** Read validated staff preview overrides from the request cookie (empty when unauthorized). */
export async function readStaffExperimentOverrides(allowed: boolean): Promise<Record<string, string>> {
  if (!allowed) return {};
  const cookieStore = await cookies();
  const raw = cookieStore.get(EXP_OVERRIDE_COOKIE)?.value;
  return parseOverrideMap(raw, activeExperiments());
}

/**
 * Resolve all active Arena experiments on the server for `RootLayout` (zero flicker, zero extra DB queries).
 */
export async function resolveArenaExperiments(
  user: ArenaExperimentViewer | null,
  policy: ArenaPolicyLike,
): Promise<EvaluatedExperiments & { overrides: Record<string, string> }> {
  const arenaCatalog = activeExperimentsForApp("arena");
  if (arenaCatalog.length === 0) {
    return {
      decisions: {},
      variants: {},
      posthogFlags: {},
      posthogSuperProperties: {},
      exposures: [],
      hasOverrides: false,
      overrides: {},
    };
  }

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
  const rawOverrides = allowOverrides
    ? parseOverrideMap(cookieStore.get(EXP_OVERRIDE_COOKIE)?.value, arenaCatalog)
    : {};

  // Only invoke PostHog local flag evaluation if any running, non-archived Arena experiment delegates to PostHog.
  const posthogFlagKeys = arenaCatalog
    .filter((def) => {
      const cfg = store.configs[def.key];
      return cfg?.status === "running" && cfg.controlSource === "posthog" && !isExperimentArchived(def, cfg);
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
    overrides: rawOverrides,
    posthogFlags,
  });

  // Only surface overrides that were actually applied (archived/retired overrides are ignored at Tier 0).
  const appliedOverrides: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawOverrides)) {
    if (evaluated.decisions[k]?.isOverride) {
      appliedOverrides[k] = v;
    }
  }

  return { ...evaluated, overrides: appliedOverrides };
}

/**
 * Build a zero-PII, version-cached ETag-ed snapshot of active experiments for a specific PXL app.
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

  const appDefs = activeExperimentsForApp(app);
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
  sidebarUsers: number;
  totalMembersWithOpenGroups: number;
  collapsedCount: number;
  groups: Array<{ key: NavGroupKey; openCount: number; openPct: number }>;
  topFavorites: Array<{ href: string; label: string; count: number }>;
};

/**
 * Aggregate persisted `users.nav_prefs` in a single Postgres scan so admins can see
 * how many members opted into the left sidebar, which menu tabs they keep open, and top favorites.
 */
export async function getNavMenuUsageSummary(): Promise<NavMenuUsageSummary> {
  const now = Date.now();
  const cached = globalForExperiments.pxlNavMenuSummaryCache;
  if (cached && now - cached.loadedAt < NAV_MENU_CACHE_TTL_MS) {
    return cached.data;
  }

  const rows = await db.execute<{
    total_prefs_users: number;
    sidebar_users: number;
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
        count(*) filter (where (nav_prefs->>'layout') = 'sidebar')::int as sidebar_users,
        count(*) filter (where (nav_prefs->>'hasCustomOpenGroups') = 'true')::int as total_open_group_users,
        count(*) filter (
          where (nav_prefs->>'layout') = 'sidebar'
            and (nav_prefs->>'collapsed') = 'true'
        )::int as collapsed_users,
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

  const data: NavMenuUsageSummary = {
    totalMembersWithPrefs: totalPrefs,
    sidebarUsers: row?.sidebar_users ?? 0,
    totalMembersWithOpenGroups: totalOpen,
    collapsedCount: row?.collapsed_users ?? 0,
    groups,
    topFavorites,
  };
  globalForExperiments.pxlNavMenuSummaryCache = { loadedAt: now, data };
  return data;
}

/**
 * Compute exact real-member population counts (total, eligible, enrolled, holdout, and per-variant)
 * across all non-banned, non-test Arena accounts for active (non-archived, non-retired) experiments.
 * Cached per `(experimentsVersion, policyVersion)` for 30s and omits PII (`users.email`).
 */
export async function getExperimentPopulationSummaries(
  configs: ExperimentConfigMap,
  policySnapshot: PolicySnapshot,
  versions?: { experimentsVersion: number; policyVersion: number },
): Promise<Record<string, ExperimentPopulationSummary>> {
  const activeDefs = EXPERIMENT_CATALOG.filter((def) => !isExperimentArchived(def, configs[def.key]));
  if (activeDefs.length === 0) return {};

  const now = Date.now();
  const cacheKey = versions ? `${versions.experimentsVersion}:${versions.policyVersion}` : null;
  const cached = globalForExperiments.pxlExperimentsPopulationCache;
  if (cacheKey && cached && cached.cacheKey === cacheKey && now - cached.loadedAt < POPULATION_CACHE_TTL_MS) {
    return cached.data;
  }
  if (cacheKey && globalForExperiments.pxlExperimentsPopulationInflight?.cacheKey === cacheKey) {
    return globalForExperiments.pxlExperimentsPopulationInflight.promise;
  }

  const compute = async (): Promise<Record<string, ExperimentPopulationSummary>> => {
    const bootstrapAdmins = (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);

    const isBootstrapSql =
      bootstrapAdmins.length > 0
        ? sql<boolean>`(lower(trim(${users.email})) in (${sql.join(
            bootstrapAdmins.map((e) => sql`${e}`),
            sql`, `,
          )}))`
        : sql<boolean>`false`;

    const activeUserCond = and(eq(users.banned, false), isNull(users.testExpiresAt));

    const [memberRows, roleRows] = await Promise.all([
      db
        .select({
          id: users.id,
          hasHandle: sql<boolean>`(${users.cfHandle} is not null)`,
          kind: users.kind,
          batch: users.batch,
          isAdmin: users.isAdmin,
          isDeveloper: users.isDeveloper,
          isCommittee: users.isCommittee,
          isBootstrapAdmin: isBootstrapSql,
        })
        .from(users)
        .where(activeUserCond),
      db
        .select({ userId: userRoles.userId, roleSlug: userRoles.roleSlug })
        .from(userRoles)
        .innerJoin(users, eq(userRoles.userId, users.id))
        .where(activeUserCond),
    ]);

    const rolesByUser = new Map<string, string[]>();
    for (const r of roleRows) {
      const list = rolesByUser.get(r.userId);
      if (list) list.push(r.roleSlug);
      else rolesByUser.set(r.userId, [r.roleSlug]);
    }

    const staffRoleSlugs = new Set(
      policySnapshot.roles
        .filter(
          (r) =>
            r.isSuper ||
            r.capabilities.includes("*") ||
            r.capabilities.includes("policy.manage"),
        )
        .map((r) => r.slug),
    );

    const subjects: ExperimentSubject[] = memberRows.map((m) => {
      const slugSet = new Set(rolesByUser.get(m.id) ?? []);
      if (m.isAdmin) slugSet.add("admin");
      if (m.isDeveloper) slugSet.add("developer");
      if (m.isCommittee) slugSet.add("committee");
      const roleSlugs = [...slugSet];
      const isStaff = Boolean(
        m.isAdmin ||
          m.isDeveloper ||
          m.isCommittee ||
          m.isBootstrapAdmin ||
          roleSlugs.some((slug) => staffRoleSlugs.has(slug)),
      );
      return {
        subjectId: m.id,
        signedIn: true,
        verified: Boolean(m.hasHandle),
        isStaff,
        roles: roleSlugs,
        batch: m.batch ?? null,
        memberKind: m.kind ?? null,
      };
    });

    const data = summarizeExperimentPopulation(activeDefs, configs, subjects);
    if (cacheKey) {
      globalForExperiments.pxlExperimentsPopulationCache = { cacheKey, loadedAt: Date.now(), data };
    }
    return data;
  };

  if (!cacheKey) return compute();

  const promise = compute().finally(() => {
    if (globalForExperiments.pxlExperimentsPopulationInflight?.promise === promise) {
      globalForExperiments.pxlExperimentsPopulationInflight = undefined;
    }
  });
  globalForExperiments.pxlExperimentsPopulationInflight = { cacheKey, promise };
  return promise;
}
