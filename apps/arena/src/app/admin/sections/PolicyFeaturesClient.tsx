"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ConfirmModal } from "@/components/ConfirmButton";
import { confirmFeaturePolicyToggle } from "@/lib/state-confirm";
import {
  describeEffectiveAudience,
  summarizeFeatureRule,
} from "@/lib/policy-ui";
import {
  isoToAmmanDatetimeLocal,
  type AudienceRule,
  type FeatureMode,
  type PxlApp,
} from "@pxl/policy";
import {
  pushReviewsPolicyAction,
  quickSetFeatureModeAction,
  removeFeatureOverrideAction,
  resetFeaturePolicyAction,
  saveFeaturePolicyAction,
  setFeatureOverrideAction,
  type PolicyActionResult,
} from "../policy-actions";
import {
  MemberSearchInput,
  POLICY_APP_LABELS as APP_LABELS,
  PolicyDrawer,
  PolicyNotice,
  PolicySection,
  PolicyStatusDot,
  PolicySwitch,
  PolicyToolbar,
  type PolicyDotTone,
} from "./PolicyPrimitives";

export type FeatureRowData = {
  key: string;
  app: PxlApp;
  group: string;
  label: string;
  description: string;
  mode: FeatureMode;
  defaultMode: FeatureMode;
  supportsReadOnly: boolean;
  isAnonOnly: boolean;
  navVisible: boolean;
  audience: AudienceRule;
  startsAt: string | null;
  endsAt: string | null;
  message: string | null;
  customized: boolean;
};

export type OverrideRowData = {
  userId: string;
  featureKey: string;
  effect: "allow" | "deny";
  note: string | null;
  displayName: string;
};

export type RoleChoice = {
  slug: string;
  name: string;
  isSuper: boolean;
  hasReviewsAccess: boolean;
};

export type KindChoice = {
  slug: string;
  label: string;
};

function modeDotTone(mode: FeatureMode): PolicyDotTone {
  if (mode === "enabled") return "live";
  if (mode === "targeted") return "accent";
  if (mode === "read_only") return "warning";
  return "muted";
}

type AudienceScope = "everyone" | "signed_in" | "handle" | "specific";

function inferScope(mode: FeatureMode, audience: AudienceRule): AudienceScope {
  if (
    mode === "targeted" ||
    audience.roles?.length ||
    audience.memberKinds?.length ||
    audience.batches?.length
  ) {
    return "specific";
  }
  if (audience.requiresHandle) return "handle";
  if (audience.requiresAuth) return "signed_in";
  return "everyone";
}

export function PolicyFeaturesClient({
  features,
  overrides,
  roles,
  kinds,
  initialApp,
  initialEditKey,
  policyVersion,
  reviewsSyncReady,
}: {
  features: FeatureRowData[];
  overrides: OverrideRowData[];
  roles: RoleChoice[];
  kinds: KindChoice[];
  initialApp: PxlApp | "all";
  initialEditKey: string;
  policyVersion: number;
  reviewsSyncReady: boolean;
}) {
  const router = useRouter();
  const [appFilter, setAppFilter] = useState<PxlApp | "all">(initialApp);
  const [prevInitialApp, setPrevInitialApp] = useState<PxlApp | "all">(initialApp);
  const [query, setQuery] = useState("");
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(() =>
    initialEditKey && features.some((f) => f.key === initialEditKey) ? initialEditKey : null,
  );
  const [prevInitialEditKey, setPrevInitialEditKey] = useState(initialEditKey);
  if (initialApp !== prevInitialApp) {
    setPrevInitialApp(initialApp);
    setAppFilter(initialApp);
  }
  if (initialEditKey !== prevInitialEditKey) {
    setPrevInitialEditKey(initialEditKey);
    setEditingKey(initialEditKey && features.some((f) => f.key === initialEditKey) ? initialEditKey : null);
  }
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const roleNames = useMemo(() => new Map(roles.map((r) => [r.slug, r.name])), [roles]);
  const kindLabels = useMemo(() => new Map(kinds.map((k) => [k.slug, k.label])), [kinds]);

  const overridesByFeature = useMemo(() => {
    const map = new Map<string, OverrideRowData[]>();
    for (const o of overrides) {
      const list = map.get(o.featureKey) ?? [];
      list.push(o);
      map.set(o.featureKey, list);
    }
    return map;
  }, [overrides]);

  const appCounts = useMemo(
    () => ({
      arena: features.filter((f) => f.app === "arena").length,
      reviews: features.filter((f) => f.app === "reviews").length,
      ide: features.filter((f) => f.app === "ide").length,
      all: features.length,
    }),
    [features],
  );

  const visibleFeatures = useMemo(() => {
    const q = query.trim().toLowerCase();
    return features.filter((f) => {
      if (appFilter !== "all" && f.app !== appFilter) return false;
      if (onlyExceptions) {
        const hasOv = (overridesByFeature.get(f.key)?.length ?? 0) > 0;
        if (!f.customized && !hasOv && f.mode === "enabled") return false;
      }
      if (!q) return true;
      const summary = summarizeFeatureRule({
        description: f.description,
        mode: f.mode,
        audience: f.audience,
        navVisible: f.navVisible,
        message: f.message,
        startsAt: f.startsAt,
        endsAt: f.endsAt,
        overrideCount: overridesByFeature.get(f.key)?.length ?? 0,
        isAnonOnly: f.isAnonOnly,
        roleNames,
        kindLabels,
      });
      return (
        f.label.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        f.key.toLowerCase().includes(q) ||
        summary.toLowerCase().includes(q)
      );
    });
  }, [features, appFilter, onlyExceptions, query, overridesByFeature, roleNames, kindLabels]);

  const groups = useMemo(() => {
    const out: Array<{ title: string; items: FeatureRowData[] }> = [];
    const index = new Map<string, FeatureRowData[]>();
    for (const f of visibleFeatures) {
      const title = appFilter === "all" ? `${APP_LABELS[f.app]} · ${f.group}` : f.group;
      let list = index.get(title);
      if (!list) {
        list = [];
        index.set(title, list);
        out.push({ title, items: list });
      }
      list.push(f);
    }
    return out;
  }, [visibleFeatures, appFilter]);

  const editingFeature = useMemo(
    () => (editingKey ? features.find((f) => f.key === editingKey) ?? null : null),
    [editingKey, features],
  );

  function report(res: PolicyActionResult) {
    setNotice(res.ok ? { ok: true, text: res.message } : { ok: false, text: res.error });
  }

  const [pendingToggle, setPendingToggle] = useState<{ feature: FeatureRowData; nextOn: boolean } | null>(null);

  function executeQuickToggle(feature: FeatureRowData, nextOn: boolean) {
    if (isPending || busyKey !== null) return;
    setBusyKey(feature.key);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", feature.key);
      fd.set("mode", nextOn ? "enabled" : "disabled");
      const res = await quickSetFeatureModeAction(fd);
      setBusyKey((cur) => (cur === feature.key ? null : cur));
      report(res);
      router.refresh();
    });
  }

  function handleQuickToggle(feature: FeatureRowData, nextOn: boolean) {
    if (isPending || busyKey !== null) return;
    setPendingToggle({ feature, nextOn });
  }

  function handlePushReviews() {
    setBusyKey("__sync__");
    startTransition(async () => {
      const res = await pushReviewsPolicyAction();
      setBusyKey((cur) => (cur === "__sync__" ? null : cur));
      report(res);
      router.refresh();
    });
  }

  const changedCount = useMemo(
    () =>
      features.filter(
        (f) =>
          (appFilter === "all" || f.app === appFilter) &&
          (f.customized || f.mode !== "enabled" || (overridesByFeature.get(f.key)?.length ?? 0) > 0),
      ).length,
    [features, appFilter, overridesByFeature],
  );

  return (
    <div className="space-y-4">
      <PolicyNotice notice={notice} onDismiss={() => setNotice(null)} />

      {/* One calm unified toolbar */}
      <PolicyToolbar>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search features..."
          aria-label="Search features"
          className="field min-w-48 flex-1 !py-1.5 text-sm"
        />
        <select
          aria-label="Filter by app"
          value={appFilter}
          onChange={(e) => setAppFilter(e.target.value as PxlApp | "all")}
          className="field w-auto !py-1.5 text-sm"
        >
          <option value="arena">Arena ({appCounts.arena})</option>
          <option value="reviews">Reviews ({appCounts.reviews})</option>
          <option value="ide">IDE ({appCounts.ide})</option>
          <option value="all">All apps ({appCounts.all})</option>
        </select>
        {changedCount > 0 && (
          <button
            type="button"
            aria-pressed={onlyExceptions}
            onClick={() => setOnlyExceptions((v) => !v)}
            className={`inline-flex min-h-9 cursor-pointer items-center rounded-[2px] border-2 px-2.5 text-xs font-medium transition-colors ${
              onlyExceptions
                ? "border-acm bg-sky/75 text-title"
                : "border-line-soft bg-surface text-ink/80 hover:border-control"
            }`}
          >
            Customized ({changedCount})
          </button>
        )}
        <div className="ml-auto flex items-center gap-2 text-xs text-ink/70">
          <span className="font-mono">v{policyVersion}</span>
          {reviewsSyncReady && (
            <button
              type="button"
              disabled={isPending && busyKey === "__sync__"}
              onClick={handlePushReviews}
              className="cursor-pointer font-medium text-acm-dark hover:underline disabled:opacity-60"
              title="Push latest policy snapshot to reviews.psutacm.com"
            >
              {busyKey === "__sync__" ? "Syncing…" : "Sync Reviews"}
            </button>
          )}
        </div>
      </PolicyToolbar>

      {/* Single calm grouped list */}
      {groups.length === 0 ? (
        <div className="rounded-[2px] border-2 border-line-soft bg-surface p-8 text-center text-sm text-ink/70">
          No features match this filter.
          {(query || onlyExceptions) && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setOnlyExceptions(false);
              }}
              className="ml-2 cursor-pointer font-medium text-acm-dark underline"
            >
              Reset filter
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <PolicySection key={group.title} title={`${group.title} (${group.items.length})`}>
              <ul className="divide-y divide-line-soft">
                {group.items.map((feature) => {
                  const isOn = feature.mode !== "disabled";
                  const ovCount = overridesByFeature.get(feature.key)?.length ?? 0;
                  const subtitle = summarizeFeatureRule({
                    description: feature.description,
                    mode: feature.mode,
                    audience: feature.audience,
                    navVisible: feature.navVisible,
                    message: feature.message,
                    startsAt: feature.startsAt,
                    endsAt: feature.endsAt,
                    overrideCount: ovCount,
                    isAnonOnly: feature.isAnonOnly,
                    roleNames,
                    kindLabels,
                  });
                  const isRestricted =
                    feature.mode !== "enabled" ||
                    ovCount > 0 ||
                    !feature.navVisible ||
                    Boolean(feature.startsAt || feature.endsAt);

                  return (
                    <li
                      key={feature.key}
                      className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-panel/55"
                    >
                      <button
                        type="button"
                        onClick={() => setEditingKey(feature.key)}
                        className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                      >
                        <div className="flex items-center gap-2.5">
                          <PolicyStatusDot tone={modeDotTone(feature.mode)} />
                          <span className="truncate text-sm font-semibold text-title">
                            {feature.label}
                          </span>
                        </div>
                        <p
                          className={`mt-0.5 truncate pl-5 text-xs ${
                            isRestricted ? "text-ink/85" : "text-ink/65"
                          }`}
                        >
                          {subtitle}
                        </p>
                      </button>

                      <PolicySwitch
                        checked={isOn}
                        disabled={isPending && busyKey === feature.key}
                        label={`Toggle ${feature.label}`}
                        onChange={(nextOn) => handleQuickToggle(feature, nextOn)}
                      />
                    </li>
                  );
                })}
              </ul>
            </PolicySection>
          ))}
        </div>
      )}

      {/* Focused Slide-Over Feature Editor Drawer */}
      {editingFeature && (
        <FeatureEditorDrawer
          key={`${editingFeature.key}:${editingFeature.mode}:${editingFeature.navVisible}:${editingFeature.message ?? ""}:${editingFeature.startsAt ?? ""}:${editingFeature.endsAt ?? ""}`}
          feature={editingFeature}
          featureOverrides={overridesByFeature.get(editingFeature.key) ?? []}
          roles={roles}
          kinds={kinds}
          roleNames={roleNames}
          kindLabels={kindLabels}
          onClose={() => setEditingKey(null)}
          onDone={(res) => {
            report(res);
            router.refresh();
          }}
        />
      )}
      {pendingToggle && (() => {
        const copy = confirmFeaturePolicyToggle({
          featureLabel: pendingToggle.feature.label,
          featureKey: pendingToggle.feature.key,
          nextOn: pendingToggle.nextOn,
        });
        return (
          <ConfirmModal
            open
            title={copy.title}
            message={copy.message}
            confirmLabel={copy.confirmLabel}
            danger={copy.danger}
            confirmDisabled={isPending || busyKey !== null}
            onCancel={() => setPendingToggle(null)}
            onConfirm={() => {
              if (isPending || busyKey !== null) return;
              const target = pendingToggle;
              setPendingToggle(null);
              executeQuickToggle(target.feature, target.nextOn);
            }}
          />
        );
      })()}
    </div>
  );
}

function FeatureEditorDrawer({
  feature,
  featureOverrides,
  roles,
  kinds,
  roleNames,
  kindLabels,
  onClose,
  onDone,
}: {
  feature: FeatureRowData;
  featureOverrides: OverrideRowData[];
  roles: RoleChoice[];
  kinds: KindChoice[];
  roleNames: ReadonlyMap<string, string>;
  kindLabels: ReadonlyMap<string, string>;
  onClose: () => void;
  onDone: (res: PolicyActionResult) => void;
}) {
  const [mode, setMode] = useState<FeatureMode>(feature.mode);
  const [scope, setScope] = useState<AudienceScope>(() => inferScope(feature.mode, feature.audience));
  const [navVisible, setNavVisible] = useState(feature.navVisible);
  const [requiresAuth, setRequiresAuth] = useState(Boolean(feature.audience.requiresAuth));
  const [requiresHandle, setRequiresHandle] = useState(Boolean(feature.audience.requiresHandle));
  const [selectedRoles, setSelectedRoles] = useState<string[]>(feature.audience.roles ?? []);
  const [selectedKinds, setSelectedKinds] = useState<string[]>(feature.audience.memberKinds ?? []);
  const [batchesText, setBatchesText] = useState((feature.audience.batches ?? []).join(", "));
  const [startsAt, setStartsAt] = useState(() => isoToAmmanDatetimeLocal(feature.startsAt));
  const [endsAt, setEndsAt] = useState(() => isoToAmmanDatetimeLocal(feature.endsAt));
  const [message, setMessage] = useState(feature.message ?? "");

  const [showMore, setShowMore] = useState(
    Boolean(feature.message || feature.startsAt || feature.endsAt || featureOverrides.length > 0),
  );
  const [ovWho, setOvWho] = useState("");
  const [ovLookupKey, setOvLookupKey] = useState<string | null>(null);
  const [ovEffect, setOvEffect] = useState<"allow" | "deny">("allow");
  const [ovNote, setOvNote] = useState("");
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [isPending, startTransition] = useTransition();

  const eligibleRoles = useMemo(
    () => (feature.app === "reviews" ? roles.filter((r) => r.isSuper || r.hasReviewsAccess) : roles),
    [feature.app, roles],
  );

  const effectiveAudience = useMemo<AudienceRule>(() => {
    if (feature.isAnonOnly) return {};
    if (scope === "everyone") return {};
    if (scope === "signed_in") return { requiresAuth: true };
    if (scope === "handle") return { requiresHandle: true };
    const batches = batchesText
      .split(/[,\s]+/)
      .map((s) => Number.parseInt(s, 10))
      .filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100);
    return {
      ...(requiresAuth ? { requiresAuth: true } : {}),
      ...(requiresHandle ? { requiresHandle: true } : {}),
      ...(selectedRoles.length ? { roles: selectedRoles } : {}),
      ...(selectedKinds.length ? { memberKinds: selectedKinds } : {}),
      ...(batches.length ? { batches } : {}),
    };
  }, [feature.isAnonOnly, scope, requiresAuth, requiresHandle, selectedRoles, selectedKinds, batchesText]);

  const resolvedMode: FeatureMode = useMemo(() => {
    if (feature.isAnonOnly) return mode === "disabled" ? "disabled" : "enabled";
    if (mode === "disabled" || mode === "read_only") return mode;
    return scope === "specific" ? "targeted" : "enabled";
  }, [feature.isAnonOnly, mode, scope]);

  const rulePreview = useMemo(
    () =>
      describeEffectiveAudience({
        mode: resolvedMode,
        audience: effectiveAudience,
        isAnonOnly: feature.isAnonOnly,
        roleNames,
        kindLabels,
      }),
    [resolvedMode, effectiveAudience, feature.isAnonOnly, roleNames, kindLabels],
  );

  function toggleItem(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  function handleSave() {
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", feature.key);
      fd.set("mode", resolvedMode);
      fd.set("message", message);
      fd.set("startsAt", startsAt);
      fd.set("endsAt", endsAt);
      if (feature.isAnonOnly || navVisible) fd.set("navVisible", "on");
      if (!feature.isAnonOnly) {
        if (effectiveAudience.requiresAuth) fd.set("requiresAuth", "on");
        if (effectiveAudience.requiresHandle) fd.set("requiresHandle", "on");
        for (const r of effectiveAudience.roles ?? []) fd.append("roles", r);
        for (const k of effectiveAudience.memberKinds ?? []) fd.append("memberKinds", k);
        if (effectiveAudience.batches?.length) {
          fd.set("batches", effectiveAudience.batches.join(", "));
        }
      }
      const res = await saveFeaturePolicyAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      onDone(res);
      onClose();
    });
  }

  function handleReset() {
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("key", feature.key);
      const res = await resetFeaturePolicyAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      onDone(res);
      onClose();
    });
  }

  function handleAddOverride() {
    const targetWho = (ovLookupKey ?? ovWho).trim();
    if (!targetWho) {
      setDrawerError("Enter a member handle or email.");
      return;
    }
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("featureKey", feature.key);
      fd.set("who", targetWho);
      fd.set("effect", ovEffect);
      fd.set("note", ovNote.trim());
      const res = await setFeatureOverrideAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      setOvWho("");
      setOvLookupKey(null);
      setOvNote("");
      onDone(res);
    });
  }

  function handleRemoveOverride(userId: string) {
    setDrawerError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("featureKey", feature.key);
      fd.set("userId", userId);
      const res = await removeFeatureOverrideAction(fd);
      if (!res.ok) {
        setDrawerError(res.error);
        return;
      }
      onDone(res);
    });
  }

  const statusChoices: Array<{ id: FeatureMode; label: string }> = [
    { id: "enabled", label: "Live" },
    ...(feature.supportsReadOnly ? [{ id: "read_only" as const, label: "Read-only" }] : []),
    { id: "disabled", label: "Off" },
  ];

  const activeStatusChoice: FeatureMode = mode === "targeted" ? "enabled" : mode;

  return (
    <PolicyDrawer
      open
      onClose={onClose}
      title={feature.label}
      subtitle={`${APP_LABELS[feature.app]} · ${feature.description}`}
      footer={
        <>
          <div>
            {feature.customized &&
              (confirmReset ? (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={handleReset}
                    className="cursor-pointer font-semibold text-signal hover:underline dark:text-rose-400"
                  >
                    Confirm reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="cursor-pointer text-ink/70 hover:text-ink"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="cursor-pointer text-xs text-ink/70 hover:text-ink hover:underline"
                >
                  Reset to default
                </button>
              ))}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={isPending}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleSave} disabled={isPending}>
              {isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-5">
        {drawerError && (
          <p role="alert" className="rounded-[2px] border border-signal bg-signal/10 px-3 py-2 text-xs text-ink">
            {drawerError}
          </p>
        )}

        {/* Live plain-English rule preview */}
        <p className="rounded-[2px] border border-line-soft bg-panel px-3 py-2.5 text-xs text-ink/85">
          {rulePreview}
        </p>

        {/* 1. Status */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-title">Status</span>
          <div className={`grid gap-2 ${statusChoices.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
            {statusChoices.map((choice) => {
              const active = activeStatusChoice === choice.id;
              return (
                <button
                  key={choice.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMode(choice.id)}
                  className={`cursor-pointer rounded-[2px] border-2 px-3 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? choice.id === "disabled"
                        ? "border-signal bg-signal text-white"
                        : "border-acm bg-acm text-white"
                      : "border-line-soft bg-panel text-ink hover:border-control"
                  }`}
                >
                  {choice.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Who can access this */}
        {feature.isAnonOnly ? (
          <p className="text-xs text-ink/70">
            Student review submissions stay strictly anonymous — audience targeting and user exceptions are disabled.
          </p>
        ) : (
          <div className={`space-y-3 ${activeStatusChoice === "disabled" ? "opacity-55" : ""}`}>
            <div>
              <label htmlFor="feat-scope" className="block text-xs font-semibold text-title">
                Who can access this
                {activeStatusChoice === "disabled" && (
                  <span className="ml-1.5 font-normal text-ink/65">(applies when turned on)</span>
                )}
              </label>
              <select
                id="feat-scope"
                disabled={activeStatusChoice === "disabled"}
                value={scope}
                onChange={(e) => {
                  const next = e.target.value as AudienceScope;
                  setScope(next);
                  if (next === "signed_in") {
                    setRequiresAuth(true);
                    setRequiresHandle(false);
                  } else if (next === "handle") {
                    setRequiresAuth(false);
                    setRequiresHandle(true);
                  } else if (next === "everyone") {
                    setRequiresAuth(false);
                    setRequiresHandle(false);
                  }
                }}
                className="field mt-1.5 w-full !py-1.5 text-sm disabled:cursor-not-allowed"
              >
                <option value="everyone">Everyone</option>
                <option value="signed_in">Signed-in members</option>
                {feature.app === "arena" && <option value="handle">Verified CF handle only</option>}
                <option value="specific">Specific roles, types, or batches</option>
              </select>
            </div>

            {scope === "specific" && activeStatusChoice !== "disabled" && (
              <div className="space-y-3 rounded-[2px] border border-line-soft bg-panel/60 p-3">
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={requiresAuth}
                      onChange={(e) => setRequiresAuth(e.target.checked)}
                      className="h-4 w-4 accent-acm"
                    />
                    Signed-in required
                  </label>
                  {feature.app === "arena" && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={requiresHandle}
                        onChange={(e) => setRequiresHandle(e.target.checked)}
                        className="h-4 w-4 accent-acm"
                      />
                      Verified CF handle
                    </label>
                  )}
                </div>

                <div>
                  <span className="block text-[11px] font-semibold text-ink/75">Allowed roles</span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {eligibleRoles.map((r) => {
                      const on = selectedRoles.includes(r.slug);
                      return (
                        <button
                          key={r.slug}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setSelectedRoles((prev) => toggleItem(prev, r.slug))}
                          className={`cursor-pointer rounded-[2px] border px-2 py-1 text-xs transition-colors ${
                            on
                              ? "border-acm bg-acm font-medium text-white"
                              : "border-line-soft bg-surface text-ink hover:border-control"
                          }`}
                        >
                          {r.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {feature.app === "arena" && (
                  <>
                    <div>
                      <span className="block text-[11px] font-semibold text-ink/75">Member types (optional)</span>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {kinds.map((k) => {
                          const on = selectedKinds.includes(k.slug);
                          return (
                            <button
                              key={k.slug}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setSelectedKinds((prev) => toggleItem(prev, k.slug))}
                              className={`cursor-pointer rounded-[2px] border px-2 py-1 text-xs transition-colors ${
                                on
                                  ? "border-acm bg-acm font-medium text-white"
                                  : "border-line-soft bg-surface text-ink hover:border-control"
                              }`}
                            >
                              {k.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="feat-batches" className="block text-[11px] font-semibold text-ink/75">
                        Batches (optional, comma-separated)
                      </label>
                      <input
                        id="feat-batches"
                        type="text"
                        value={batchesText}
                        onChange={(e) => setBatchesText(e.target.value)}
                        placeholder="e.g. 2023, 2024, 2025"
                        className="field mt-1 w-full !py-1.5 text-xs"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-sm text-ink">Show in navigation menu &amp; search</span>
              <PolicySwitch
                checked={navVisible}
                disabled={activeStatusChoice === "disabled"}
                label="Show in navigation menu and search"
                onChange={setNavVisible}
              />
            </div>
          </div>
        )}

        {/* 3. Progressive disclosure: message, Amman schedule, per-user exceptions */}
        <div className="border-t border-line-soft pt-4">
          <button
            type="button"
            aria-expanded={showMore}
            onClick={() => setShowMore((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-xs font-semibold text-title hover:text-acm-dark"
          >
            <span>
              Message, schedule &amp; user exceptions
              {featureOverrides.length > 0 ? ` (${featureOverrides.length})` : ""}
            </span>
            <span className="font-mono text-ink/65">{showMore ? "Hide ▴" : "Show ▾"}</span>
          </button>

          {showMore && (
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="feat-msg" className="block text-xs font-semibold text-title">
                  Banner message (optional)
                </label>
                <input
                  id="feat-msg"
                  type="text"
                  maxLength={280}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Shown to members when read-only or off"
                  className="field mt-1 w-full !py-1.5 text-sm"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="feat-start" className="block text-xs font-semibold text-title">
                    Opens (Amman time)
                  </label>
                  <input
                    id="feat-start"
                    type="datetime-local"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    className="field mt-1 w-full !py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="feat-end" className="block text-xs font-semibold text-title">
                    Closes (Amman time)
                  </label>
                  <input
                    id="feat-end"
                    type="datetime-local"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                    className="field mt-1 w-full !py-1.5 text-xs"
                  />
                </div>
              </div>

              {!feature.isAnonOnly && (
                <div className="space-y-2.5 border-t border-line-soft pt-3">
                  <div>
                    <span className="block text-xs font-semibold text-title">Per-user exceptions</span>
                    <p className="text-[11px] text-ink/65">
                      Give one member early access or block them — always overrides global rules.
                    </p>
                  </div>

                  <div className="space-y-2 rounded-[2px] border border-line-soft bg-panel/60 p-2.5">
                    <div className="flex flex-wrap gap-2">
                      <MemberSearchInput
                        value={ovWho}
                        onChange={(next) => {
                          setOvWho(next);
                          setOvLookupKey(null);
                        }}
                        onSelect={(m) => {
                          setOvWho(m.handle ?? m.name);
                          setOvLookupKey(m.lookupKey);
                        }}
                        placeholder="Handle, name, or email..."
                        disabled={isPending}
                      />
                      <select
                        aria-label="Override effect"
                        value={ovEffect}
                        onChange={(e) => setOvEffect(e.target.value as "allow" | "deny")}
                        className="field w-auto !py-1.5 text-xs"
                      >
                        <option value="allow">Allow</option>
                        <option value="deny">Deny</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={140}
                        value={ovNote}
                        onChange={(e) => setOvNote(e.target.value)}
                        placeholder="Optional note (e.g. beta testing)"
                        className="field min-w-0 flex-1 !py-1 text-xs"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isPending || !ovWho.trim()}
                        onClick={handleAddOverride}
                      >
                        Add
                      </Button>
                    </div>
                  </div>

                  {featureOverrides.length > 0 && (
                    <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface text-xs">
                      {featureOverrides.map((o) => (
                        <li key={`${o.userId}:${o.featureKey}`} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <span
                              className={`mr-2 inline-block font-mono text-[11px] font-bold uppercase ${
                                o.effect === "allow"
                                  ? "text-crt dark:text-phosphor"
                                  : "text-signal dark:text-rose-400"
                              }`}
                            >
                              {o.effect}
                            </span>
                            <span className="font-semibold text-title">{o.displayName}</span>
                            {o.note && <span className="ml-1.5 text-ink/65">· {o.note}</span>}
                          </div>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleRemoveOverride(o.userId)}
                            className="shrink-0 cursor-pointer text-xs text-signal hover:underline dark:text-rose-400 disabled:opacity-50"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </PolicyDrawer>
  );
}
