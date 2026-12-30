import { eq, or, sql } from "drizzle-orm";
import { db, users } from "@/db";
import { memberKindsWithUsage } from "@/lib/admin";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import { buildExperimentSubject, getExperimentsStore } from "@/lib/experiments";
import {
  CROSS_APP_CAPABILITIES,
  CROSS_APP_CAPABILITY_KEYS,
  CROSS_APP_FEATURES,
  CROSS_APP_FEATURE_KEYS,
  crossAppPolicyForUser,
  featureOverridesWithUsers,
  getPolicySnapshot,
  getPolicyVersion,
  rolesWithUsage,
  simulateCrossAppPolicy,
} from "@/lib/policy";
import { DEFAULT_ARENA_ROLES } from "@/lib/policy-catalog";
import { isReviewsPolicySyncConfigured } from "@/lib/policy-sync";
import { explainExperimentReason, parseRoleParam } from "@/lib/policy-ui";
import { activeExperiments, evaluateAllExperiments } from "@pxl/experiments";
import {
  explainCapabilityReason,
  explainFeatureReason,
  isPxlApp,
  isReviewsNamespacedCapability,
  type AudienceRule,
  type FeatureMode,
  type PxlApp,
} from "@pxl/policy";
import {
  PolicyFeaturesClient,
  type FeatureRowData,
  type OverrideRowData,
} from "./PolicyFeaturesClient";
import { PolicyInspectorClient } from "./PolicyInspectorClient";
import { PolicyRolesClient } from "./PolicyRolesClient";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// 1. FEATURES (/admin?section=policy&tab=features)
// ---------------------------------------------------------------------------

export async function FeaturesSection({
  appParam = "",
  editParam = "",
}: {
  appParam?: string;
  editParam?: string;
}) {
  const initialApp: PxlApp | "all" =
    appParam === "all" ? "all" : isPxlApp(appParam) ? appParam : "arena";

  const [snapshot, kinds, overrides, policyVersion] = await Promise.all([
    getPolicySnapshot(),
    memberKindsWithUsage(),
    featureOverridesWithUsers(),
    getPolicyVersion(),
  ]);

  const featureRows: FeatureRowData[] = CROSS_APP_FEATURES.map((def) => {
    const saved = Object.hasOwn(snapshot.features, def.key) ? snapshot.features[def.key] : undefined;
    const mode: FeatureMode = saved?.mode ?? def.defaultMode;
    const defaultAudience = "defaultAudience" in def ? def.defaultAudience : undefined;
    const defaultNavVisible = "navVisible" in def ? def.navVisible : undefined;
    const isAnonOnly = def.key === "reviews.submissions";
    const audience: AudienceRule = isAnonOnly
      ? {}
      : ((saved?.audience ?? defaultAudience ?? {}) as AudienceRule);
    const navVisible = saved?.navVisible ?? defaultNavVisible ?? true;
    const supportsReadOnly = "supportsReadOnly" in def ? def.supportsReadOnly !== false : true;

    return {
      key: def.key,
      app: (def.app ?? "arena") as PxlApp,
      group: def.group,
      label: def.label,
      description: def.description,
      mode,
      defaultMode: def.defaultMode,
      supportsReadOnly,
      isAnonOnly,
      navVisible,
      audience,
      startsAt: saved?.startsAt ?? null,
      endsAt: saved?.endsAt ?? null,
      message: saved?.message ?? null,
      customized: Boolean(saved),
    };
  });

  // Trim RSC props: never serialize raw emails when handle or display name suffices.
  const overrideRows: OverrideRowData[] = overrides.map((o) => ({
    userId: o.userId,
    featureKey: o.featureKey,
    effect: o.effect === "deny" ? "deny" : "allow",
    note: o.note ?? null,
    displayName: o.handle ?? o.name,
  }));

  const roleChoices = snapshot.roles.map((r) => ({
    slug: r.slug,
    name: r.name,
    isSuper: r.isSuper,
    hasReviewsAccess:
      r.isSuper ||
      r.capabilities.includes("*") ||
      r.capabilities.some((c) => isReviewsNamespacedCapability(c)),
  }));

  const { getRuntimeSettings } = await import("@/lib/runtime-settings");
  await getRuntimeSettings().catch(() => null);

  return (
    <PolicyFeaturesClient
      features={featureRows}
      overrides={overrideRows}
      roles={roleChoices}
      kinds={kinds.map((k) => ({ slug: k.slug, label: k.label }))}
      initialApp={initialApp}
      initialEditKey={editParam}
      policyVersion={policyVersion}
      reviewsSyncReady={isReviewsPolicySyncConfigured()}
    />
  );
}

// ---------------------------------------------------------------------------
// 2. ROLES (/admin?section=policy&tab=roles)
// ---------------------------------------------------------------------------

export async function RolesSection() {
  const roleRows = await rolesWithUsage();
  const existingSlugs = new Set(roleRows.map((r) => r.slug));
  const missingPresetNames = DEFAULT_ARENA_ROLES.filter((r) => !existingSlugs.has(r.slug)).map(
    (r) => r.name,
  );

  return (
    <PolicyRolesClient
      roles={roleRows.map((r) => ({
        slug: r.slug,
        name: r.name,
        description: r.description ?? null,
        color: r.color === "bg-sky text-console" ? "bg-sky text-title" : r.color,
        priority: r.priority,
        isSystem: r.isSystem,
        isSuper: r.isSuper,
        capabilities: r.capabilities ?? [],
        memberCount: r.memberCount,
        memberPreviews: r.memberPreviews,
      }))}
      missingPresetNames={missingPresetNames}
    />
  );
}

// ---------------------------------------------------------------------------
// 3. INSPECTOR (/admin?section=policy&tab=inspector)
// ---------------------------------------------------------------------------

export async function InspectorSection({
  who,
  simRole,
  simKind,
  simAuth,
  appFilter = "",
}: {
  who: string;
  simRole: string;
  simKind: string;
  simAuth: string;
  appFilter?: string;
}) {
  const [snapshot, kinds, experimentsStore] = await Promise.all([
    getPolicySnapshot(),
    memberKindsWithUsage(),
    getExperimentsStore(),
  ]);

  const activeApp: PxlApp | "all" = isPxlApp(appFilter) ? appFilter : "all";
  const parsedSimRoles = parseRoleParam(simRole);
  const roleNames = new Map(snapshot.roles.map((r) => [r.slug, r.name]));
  const kindLabels = new Map(kinds.map((k) => [k.slug, k.label]));

  let inspectedLabel = "Anonymous visitor";
  let targetUser: {
    id: string;
    email: string;
    name: string;
    cfHandle: string | null;
    kind: string;
    batch: number | null;
    isAdmin: boolean;
    isDeveloper: boolean;
    isCommittee: boolean;
  } | null = null;

  if (who) {
    const q = who.replace(/^@+/, "").trim().toLowerCase();
    const userCols = {
      id: users.id,
      email: users.email,
      name: users.name,
      cfHandle: users.cfHandle,
      kind: users.kind,
      batch: users.batch,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
    };
    const primaryCond = UUID_RE.test(q)
      ? eq(users.id, q)
      : or(eq(users.cfHandleLower, q), sql`lower(${users.email}) = ${q}`);
    let [found] = await db.select(userCols).from(users).where(primaryCond).limit(1);
    if (!found && !UUID_RE.test(q) && !q.includes("@")) {
      const aliased = await findMemberByHandleAlias(q);
      if (aliased) {
        found = {
          id: aliased.id,
          email: aliased.email,
          name: aliased.name,
          cfHandle: aliased.cfHandle,
          kind: aliased.kind,
          batch: aliased.batch,
          isAdmin: aliased.isAdmin,
          isDeveloper: aliased.isDeveloper,
          isCommittee: aliased.isCommittee,
        };
      }
    }
    if (!found && !UUID_RE.test(q)) {
      [found] = await db
        .select(userCols)
        .from(users)
        .where(sql`lower(trim(${users.name})) = ${q}`)
        .limit(1);
    }
    if (found) {
      targetUser = found;
      inspectedLabel = found.cfHandle ? `${found.cfHandle} (${found.name})` : found.name;
    } else {
      inspectedLabel = `No member matched “${who}” — showing anonymous visitor`;
    }
  }

  const isSimulation = !targetUser && Boolean(parsedSimRoles.length || simKind || simAuth);
  const resolvedSimAuth: "anon" | "signed_in" | "handle" =
    simAuth === "anon"
      ? "anon"
      : simAuth === "handle"
        ? "handle"
        : simAuth === "signed_in"
          ? "signed_in"
          : parsedSimRoles.length > 0 || Boolean(simKind)
            ? "signed_in"
            : "anon";
  const resolvedSimRoles = resolvedSimAuth === "anon" ? [] : parsedSimRoles;
  const resolvedSimKind = resolvedSimAuth === "anon" ? "" : simKind;

  const policy = targetUser
    ? await crossAppPolicyForUser(targetUser)
    : isSimulation
      ? await simulateCrossAppPolicy({
          signedIn: resolvedSimAuth !== "anon",
          hasHandle: resolvedSimAuth === "handle",
          roles: resolvedSimRoles,
          kind: resolvedSimKind || null,
        })
      : await crossAppPolicyForUser(null);

  if (isSimulation) {
    const parts = [
      resolvedSimAuth === "anon"
        ? "Anonymous"
        : resolvedSimAuth === "handle"
          ? "Verified student"
          : "Signed-in (no handle)",
      resolvedSimRoles.length
        ? resolvedSimRoles.map((slug) => roleNames.get(slug) ?? slug).join(" + ")
        : "",
      resolvedSimKind ? `Type: ${kindLabels.get(resolvedSimKind) ?? resolvedSimKind}` : "",
    ].filter(Boolean);
    inspectedLabel = `Simulated · ${parts.join(" · ")}`;
  }

  const report = policy.explainAll(CROSS_APP_CAPABILITY_KEYS, CROSS_APP_FEATURE_KEYS);

  const expSubject = buildExperimentSubject(targetUser, policy, {
    simAuth: targetUser ? undefined : isSimulation ? resolvedSimAuth : "anon",
    simKind: resolvedSimKind,
  });
  const activeExpCatalog = activeExperiments();
  const evaluated = evaluateAllExperiments(activeExpCatalog, experimentsStore.configs, expSubject);

  const stateKey = `${who}|${resolvedSimAuth}|${resolvedSimRoles.join(",")}|${resolvedSimKind}|${activeApp}`;

  return (
    <PolicyInspectorClient
      key={stateKey}
      initialMode={isSimulation ? "simulate" : "member"}
      who={targetUser ? (targetUser.cfHandle ?? targetUser.name) : who}
      whoLookupKey={targetUser ? (targetUser.cfHandle ?? targetUser.id) : who}
      manageMemberQuery={targetUser ? (targetUser.cfHandle ?? targetUser.name) : null}
      inspectedLabel={inspectedLabel}
      assignedRoleNames={policy.roles.map((r) => r.name)}
      simAuth={resolvedSimAuth}
      simRoles={resolvedSimRoles}
      simKind={resolvedSimKind}
      appFilter={activeApp}
      allRoles={snapshot.roles.map((r) => ({ slug: r.slug, name: r.name }))}
      allKinds={kinds.map((k) => ({ slug: k.slug, label: k.label }))}
      features={CROSS_APP_FEATURES.map((f) => {
        const d = report.features[f.key];
        return {
          key: f.key,
          app: (f.app ?? "arena") as PxlApp,
          label: f.label,
          access: d.access,
          reasonText: explainFeatureReason(d.reason, roleNames, kindLabels),
        };
      })}
      capabilities={CROSS_APP_CAPABILITIES.map((c) => {
        const d = report.capabilities[c.key];
        return {
          key: c.key,
          app: (c.app ?? "arena") as PxlApp,
          group: c.group,
          label: c.label,
          allowed: d.allowed,
          reasonText: explainCapabilityReason(d.reason, roleNames),
        };
      })}
      experiments={activeExpCatalog.map((def) => {
        const d = evaluated.decisions[def.key];
        return {
          key: def.key,
          app: def.app,
          label: def.label,
          variant: d?.variant ?? def.defaultVariant,
          enrolled: Boolean(d?.enrolled),
          reasonText: d ? explainExperimentReason(d) : "Draft",
        };
      })}
    />
  );
}
