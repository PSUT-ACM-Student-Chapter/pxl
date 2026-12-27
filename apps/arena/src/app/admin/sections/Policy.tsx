import { eq, or } from "drizzle-orm";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { Badge, buttonClasses, Card, Inset, LinkTabs } from "@/components/ui";
import { db, users } from "@/db";
import { memberKindsWithUsage } from "@/lib/admin";
import {
  ARENA_CAPABILITIES,
  ARENA_FEATURES,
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
import { DEFAULT_ARENA_ROLES, ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import { isReviewsPolicySyncConfigured } from "@/lib/policy-sync";
import {
  FEATURE_MODES,
  IDE_CAPABILITIES,
  IDE_FEATURES,
  REVIEWS_FEATURES,
  REVIEWS_NAMESPACED_CAPABILITIES,
  isIdeCapability,
  isPxlApp,
  isReviewsNamespacedCapability,
  type AudienceRule,
  type FeatureMode,
  type PxlApp,
} from "@pxl/policy";
import {
  EXPERIMENT_CATALOG,
  evaluateAllExperiments,
} from "@pxl/experiments";
import { buildExperimentSubject, getExperimentsStore } from "@/lib/experiments";
import { ConfirmButton } from "../forms";
import {
  deleteRoleAction,
  installPresetRolesAction,
  pushReviewsPolicyAction,
  quickSetFeatureModeAction,
  removeFeatureOverrideAction,
  resetFeaturePolicyAction,
  saveFeaturePolicyAction,
  saveRoleAction,
  setFeatureOverrideAction,
} from "../policy-actions";

const ARENA_CAP_GROUPS = [...new Set(ARENA_CAPABILITIES.map((c) => c.group))];

const APP_META: Record<PxlApp, { label: string; short: string; tone: "neutral" | "info" | "accent" }> = {
  arena: { label: "PXL Arena", short: "ARENA", tone: "neutral" },
  reviews: { label: "PXL Reviews", short: "REVIEWS", tone: "info" },
  ide: { label: "PXL IDE", short: "IDE", tone: "accent" },
};

const MODE_STYLE: Record<FeatureMode, { label: string; cls: string }> = {
  enabled: { label: "LIVE", cls: "bg-phosphor text-console" },
  targeted: { label: "TARGETED", cls: "bg-sky text-title" },
  read_only: { label: "READ-ONLY", cls: "bg-amber text-console" },
  disabled: { label: "OFF", cls: "bg-signal text-white" },
};

function toDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

function appForFeature(key: string): PxlApp {
  return CROSS_APP_FEATURES.find((f) => f.key === key)?.app ?? "arena";
}

// ---------------------------------------------------------------------------
// 1. FEATURES (/admin?section=policy&tab=features&app=arena|reviews|ide)
// ---------------------------------------------------------------------------

export async function FeaturesSection({ appParam = "" }: { appParam?: string }) {
  const activeApp: PxlApp = isPxlApp(appParam) ? appParam : "arena";
  const [snapshot, kinds, overrides, policyVersion] = await Promise.all([
    getPolicySnapshot(),
    memberKindsWithUsage(),
    featureOverridesWithUsers(),
    getPolicyVersion(),
  ]);

  const reviewsSyncReady = isReviewsPolicySyncConfigured();
  const visibleFeatures =
    activeApp === "reviews" ? REVIEWS_FEATURES : activeApp === "ide" ? IDE_FEATURES : ARENA_FEATURES;
  const featureGroups = [...new Set(visibleFeatures.map((f) => f.group))];

  const counts = { live: 0, limited: 0, off: 0 };
  for (const f of visibleFeatures) {
    const saved = Object.hasOwn(snapshot.features, f.key) ? snapshot.features[f.key] : undefined;
    const mode = saved?.mode ?? f.defaultMode;
    if (mode === "enabled") counts.live++;
    else if (mode === "disabled") counts.off++;
    else counts.limited++;
  }

  const overrideEligibleFeatures = CROSS_APP_FEATURES.filter((f) => f.key !== "reviews.submissions");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <LinkTabs
            label="Policy target app"
            tabs={[
              { href: "/admin?section=policy&tab=features&app=arena", label: "Arena", count: ARENA_FEATURES.length, current: activeApp === "arena" },
              { href: "/admin?section=policy&tab=features&app=reviews", label: "Reviews", count: REVIEWS_FEATURES.length, current: activeApp === "reviews" },
              { href: "/admin?section=policy&tab=features&app=ide", label: "IDE", count: IDE_FEATURES.length, current: activeApp === "ide" },
            ]}
          />
        </div>
        <span className="shrink-0 font-mono text-xs text-ink/70">Policy v{policyVersion}</span>
      </div>

      {activeApp === "reviews" && (
        <Inset className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5 text-xs text-ink/85">
            <p className="font-semibold text-title">
              Central control for reviews.psutacm.com{" "}
              <Badge tone={reviewsSyncReady ? "success" : "warning"}>
                {reviewsSyncReady ? "Auto-sync active" : "Sync URL/secret unset"}
              </Badge>
            </p>
            <p className="text-ink/75">
              Changes push automatically to Reviews (and self-heal on 60s cached pulls). Student review submissions stay strictly anonymous — audience targeting is always disabled for <code className="font-mono">reviews.submissions</code>.
            </p>
          </div>
          {reviewsSyncReady && (
            <form action={pushReviewsPolicyAction} className="shrink-0">
              <SubmitButton pendingText="Syncing…" className={buttonClasses({ variant: "secondary", size: "sm" })}>
                Push to Reviews
              </SubmitButton>
            </form>
          )}
        </Inset>
      )}

      {activeApp === "ide" && (
        <Inset className="text-xs text-ink/80">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-title">PXL IDE feature flags (ide.psutacm.com)</p>
            <Badge tone="success">Auto-sync (~30s)</Badge>
          </div>
          <p className="mt-1 text-ink/75">
            Changes apply immediately on Arena&apos;s IDE APIs and sync to ide.psutacm.com within ~30 seconds (with offline fallback if Arena is unreachable).
          </p>
        </Inset>
      )}

      <div className="grid grid-cols-3 gap-2.5">
        <div className="border-2 border-line bg-surface p-2.5">
          <span className="block font-pixel text-[7px] tracking-widest text-ink/70">LIVE</span>
          <span className="mt-1 block font-pixel text-lg text-title">{counts.live}</span>
        </div>
        <div className="border-2 border-line bg-surface p-2.5">
          <span className="block font-pixel text-[7px] tracking-widest text-ink/70">READ-ONLY / TARGETED</span>
          <span className="mt-1 block font-pixel text-lg text-title">{counts.limited}</span>
        </div>
        <div className="border-2 border-line bg-surface p-2.5">
          <span className="block font-pixel text-[7px] tracking-widest text-ink/70">TURNED OFF</span>
          <span className="mt-1 block font-pixel text-lg text-title">{counts.off}</span>
        </div>
      </div>

      {featureGroups.map((group) => (
        <Window key={group} title={group}>
          <ul className="divide-y-2 divide-ink/15">
            {visibleFeatures
              .filter((f) => f.group === group)
              .map((def) => {
                const saved = Object.hasOwn(snapshot.features, def.key) ? snapshot.features[def.key] : undefined;
                const mode: FeatureMode = saved?.mode ?? def.defaultMode;
                const defaultAudience = "defaultAudience" in def ? def.defaultAudience : undefined;
                const defaultNavVisible = "navVisible" in def ? def.navVisible : undefined;
                const isAnonOnly = def.key === "reviews.submissions";
                const audience: AudienceRule = isAnonOnly ? {} : ((saved?.audience ?? defaultAudience ?? {}) as AudienceRule);
                const navVisible = saved?.navVisible ?? defaultNavVisible ?? true;
                const style = MODE_STYLE[mode];
                const featOverrides = overrides.filter((o) => o.featureKey === def.key);
                const supportsReadOnly = "supportsReadOnly" in def ? def.supportsReadOnly !== false : true;
                const showArenaAudience = activeApp === "arena";
                const formResetKey = `${def.key}:${mode}:${navVisible}:${saved?.message ?? ""}:${saved?.startsAt ?? ""}:${saved?.endsAt ?? ""}`;

                return (
                  <li key={def.key} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${style.cls}`}>{style.label}</span>
                          <span className="font-semibold text-title">{def.label}</span>
                          {!navVisible && <Badge tone="neutral">NAV HIDDEN</Badge>}
                          {Boolean(saved?.startsAt || saved?.endsAt) && <Badge tone="neutral">SCHEDULED</Badge>}
                          {isAnonOnly && <Badge tone="info">ANONYMOUS ONLY</Badge>}
                          {featOverrides.length > 0 && (
                            <Badge tone="accent">
                              {featOverrides.length} OVERRIDE{featOverrides.length === 1 ? "" : "S"}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-ink/75">
                          {def.description}
                          {saved?.message ? ` · “${saved.message}”` : ""}
                        </p>
                      </div>

                      {/* One-click quick toggles for the 90% case */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <QuickModeButton featureKey={def.key} mode="enabled" active={mode === "enabled"} label="LIVE" />
                        {supportsReadOnly && (
                          <QuickModeButton featureKey={def.key} mode="read_only" active={mode === "read_only"} label="READ-ONLY" />
                        )}
                        <QuickModeButton featureKey={def.key} mode="disabled" active={mode === "disabled"} label="OFF" danger />
                      </div>
                    </div>

                    <details className="mt-2">
                      <summary className="chip cursor-pointer text-xs">OPTIONS ▾</summary>
                      <div className="mt-2.5 border-2 border-line bg-panel p-3.5 text-ink">
                        <form key={formResetKey} action={saveFeaturePolicyAction} className="space-y-4">
                          <input type="hidden" name="key" value={def.key} />

                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label htmlFor={`fm-${def.key}`} className="label block">
                                Mode
                              </label>
                              <select id={`fm-${def.key}`} name="mode" defaultValue={mode} className="field mt-1 !py-1.5 text-sm">
                                {FEATURE_MODES.filter((m) => (!isAnonOnly || m !== "targeted") && (supportsReadOnly || m !== "read_only")).map((m) => (
                                  <option key={m} value={m}>
                                    {MODE_STYLE[m].label} ({m})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label htmlFor={`fmsg-${def.key}`} className="label block">
                                Message when paused / read-only
                              </label>
                              <input
                                id={`fmsg-${def.key}`}
                                name="message"
                                maxLength={280}
                                defaultValue={saved?.message ?? ""}
                                placeholder="Optional note shown to members"
                                className="field mt-1 !py-1.5 text-sm"
                              />
                            </div>
                          </div>

                          {!isAnonOnly && (
                            <>
                              <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line/20 pt-3 text-sm">
                                <label className="flex cursor-pointer items-center gap-2">
                                  <input type="checkbox" name="navVisible" defaultChecked={navVisible} className="h-4 w-4 accent-acm" />
                                  Show in menu &amp; search
                                </label>
                                <label className="flex cursor-pointer items-center gap-2">
                                  <input type="checkbox" name="requiresAuth" defaultChecked={Boolean(audience.requiresAuth)} className="h-4 w-4 accent-acm" />
                                  Signed-in only
                                </label>
                                {showArenaAudience && (
                                  <label className="flex cursor-pointer items-center gap-2">
                                    <input type="checkbox" name="requiresHandle" defaultChecked={Boolean(audience.requiresHandle)} className="h-4 w-4 accent-acm" />
                                    Verified CF handle only
                                  </label>
                                )}
                              </div>

                              <div className={`grid gap-3 border-t border-line/20 pt-3 ${showArenaAudience ? "md:grid-cols-2" : ""}`}>
                                <div className="space-y-2 rounded-none border-2 border-line/40 bg-surface p-3">
                                  <p className="font-pixel text-[7px] tracking-widest text-ink/70">TARGET ROLES (OPTIONAL)</p>
                                  <div className="flex flex-wrap gap-1.5 text-xs">
                                    {(activeApp === "reviews"
                                      ? snapshot.roles.filter(
                                          (r) => r.isSuper || r.capabilities.includes("*") || r.capabilities.some((c) => isReviewsNamespacedCapability(c)),
                                        )
                                      : snapshot.roles
                                    ).map((r) => (
                                      <label key={r.slug} className="flex cursor-pointer items-center gap-1.5 border border-line/50 bg-panel px-2 py-1 text-ink">
                                        <input
                                          type="checkbox"
                                          name="roles"
                                          value={r.slug}
                                          defaultChecked={Boolean(audience.roles?.includes(r.slug))}
                                          className="accent-acm"
                                        />
                                        {r.name}
                                      </label>
                                    ))}
                                  </div>
                                </div>

                                {showArenaAudience && (
                                  <div className="space-y-2 border-2 border-line/40 bg-surface p-3">
                                    <p className="font-pixel text-[7px] tracking-widest text-ink/70">TARGET TYPES &amp; BATCHES (OPTIONAL)</p>
                                    <div className="flex flex-wrap gap-1.5 text-xs">
                                      {kinds.map((k) => (
                                        <label key={k.slug} className="flex cursor-pointer items-center gap-1.5 border border-line/50 bg-panel px-2 py-1 text-ink">
                                          <input
                                            type="checkbox"
                                            name="memberKinds"
                                            value={k.slug}
                                            defaultChecked={Boolean(audience.memberKinds?.includes(k.slug))}
                                            className="accent-acm"
                                          />
                                          {k.label}
                                        </label>
                                      ))}
                                    </div>
                                    <input
                                      name="batches"
                                      defaultValue={audience.batches?.join(", ") ?? ""}
                                      placeholder="Batches: 2023, 2024"
                                      className="field !py-1 text-xs"
                                    />
                                  </div>
                                )}
                              </div>
                            </>
                          )}

                          {isAnonOnly && <input type="hidden" name="navVisible" value="on" />}

                          <div className="grid gap-3 border-t border-line/20 pt-3 sm:grid-cols-2">
                            <div>
                              <label htmlFor={`fs-${def.key}`} className="label block">
                                Schedule opens (UTC, optional)
                              </label>
                              <input
                                id={`fs-${def.key}`}
                                name="startsAt"
                                type="datetime-local"
                                defaultValue={toDatetimeLocal(saved?.startsAt ?? null)}
                                className="field mt-1 !py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label htmlFor={`fe-${def.key}`} className="label block">
                                Schedule closes (UTC, optional)
                              </label>
                              <input
                                id={`fe-${def.key}`}
                                name="endsAt"
                                type="datetime-local"
                                defaultValue={toDatetimeLocal(saved?.endsAt ?? null)}
                                className="field mt-1 !py-1.5 text-xs"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button className="btn">SAVE</button>
                          </div>
                        </form>
                        {saved && (
                          <form action={resetFeaturePolicyAction} className="mt-2">
                            <input type="hidden" name="key" value={def.key} />
                            <ConfirmButton message={`Reset ${def.label} back to its default policy?`} className="chip">
                              RESET TO DEFAULT
                            </ConfirmButton>
                          </form>
                        )}
                      </div>
                    </details>
                  </li>
                );
              })}
          </ul>
        </Window>
      ))}

      <details open={overrides.length > 0}>
        <summary className="chip cursor-pointer">PER-USER OVERRIDES ({overrides.length}) ▾</summary>
        <div className="mt-3">
          <Window title={`USER_OVERRIDES (${overrides.length})`}>
            <p className="mb-3 text-xs text-ink/80">
              Give one member early access to a targeted/off feature, or block them from a specific feature across Arena, Reviews, or IDE.
            </p>
            <form action={setFeatureOverrideAction} className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_1fr_auto] sm:items-end">
              <div>
                <label htmlFor="ov-feat" className="label block">
                  Feature
                </label>
                <select id="ov-feat" name="featureKey" className="field mt-1 !py-1.5 text-sm">
                  <optgroup label="PXL Arena">
                    {overrideEligibleFeatures
                      .filter((f) => f.app === "arena")
                      .map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="PXL Reviews">
                    {overrideEligibleFeatures
                      .filter((f) => f.app === "reviews")
                      .map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="PXL IDE">
                    {overrideEligibleFeatures
                      .filter((f) => f.app === "ide")
                      .map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                  </optgroup>
                </select>
              </div>
              <div>
                <label htmlFor="ov-who" className="label block">
                  Handle or email
                </label>
                <input id="ov-who" name="who" required placeholder="handle or email" className="field mt-1 !py-1.5 text-sm" />
              </div>
              <div>
                <label htmlFor="ov-eff" className="label block">
                  Access
                </label>
                <select id="ov-eff" name="effect" className="field mt-1 !py-1.5 text-sm">
                  <option value="allow">ALLOW</option>
                  <option value="deny">DENY</option>
                </select>
              </div>
              <div>
                <label htmlFor="ov-note" className="label block">
                  Note
                </label>
                <input id="ov-note" name="note" maxLength={140} placeholder="Optional" className="field mt-1 !py-1.5 text-sm" />
              </div>
              <button className="btn">SAVE</button>
            </form>

            {overrides.length === 0 ? (
              <p className="font-term text-lg text-ink/70">&gt; no per-user overrides set.</p>
            ) : (
              <ul className="divide-y-2 divide-ink/15 text-sm">
                {overrides.map((o) => {
                  const featApp = appForFeature(o.featureKey);
                  const featLabel = CROSS_APP_FEATURES.find((f) => f.key === o.featureKey)?.label ?? o.featureKey;
                  return (
                    <li key={`${o.userId}:${o.featureKey}`} className="flex flex-wrap items-center gap-2 py-2">
                      <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${o.effect === "allow" ? "bg-phosphor text-console" : "bg-signal text-white"}`}>
                        {o.effect.toUpperCase()}
                      </span>
                      <Badge tone={APP_META[featApp].tone}>{APP_META[featApp].short}</Badge>
                      <span className="font-semibold">{featLabel}</span>
                      <span className="text-ink/80">→ {o.handle ?? o.email}</span>
                      {o.note && <span className="text-xs text-ink/65">({o.note})</span>}
                      <form action={removeFeatureOverrideAction} className="ml-auto">
                        <input type="hidden" name="userId" value={o.userId} />
                        <input type="hidden" name="featureKey" value={o.featureKey} />
                        <ConfirmButton
                          title="REMOVE FEATURE OVERRIDE"
                          message={`Remove the ${o.effect.toUpperCase()} override on "${featLabel}" for ${o.handle ?? o.email}?`}
                          confirmLabel="REMOVE OVERRIDE"
                          className="chip chip-danger"
                        >
                          REMOVE
                        </ConfirmButton>
                      </form>
                    </li>
                  );
                })}
              </ul>
            )}
          </Window>
        </div>
      </details>
    </div>
  );
}

function QuickModeButton({
  featureKey,
  mode,
  active,
  label,
  danger = false,
}: {
  featureKey: string;
  mode: FeatureMode;
  active: boolean;
  label: string;
  danger?: boolean;
}) {
  return (
    <form action={quickSetFeatureModeAction}>
      <input type="hidden" name="key" value={featureKey} />
      <input type="hidden" name="mode" value={mode} />
      <button
        disabled={active}
        aria-pressed={active}
        className={`chip !py-1 text-[10px] ${
          active
            ? "!border-acm !bg-sky/75 !text-title opacity-100"
            : danger
              ? "chip-danger opacity-80 hover:opacity-100"
              : "opacity-80 hover:opacity-100"
        }`}
      >
        {label}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// 2. ROLES (/admin?section=policy&tab=roles)
// ---------------------------------------------------------------------------

export async function RolesSection() {
  const roleRows = await rolesWithUsage();
  const existingSlugs = new Set(roleRows.map((r) => r.slug));
  const missingPresets = DEFAULT_ARENA_ROLES.filter((r) => !existingSlugs.has(r.slug));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink/80">
          Roles grant permissions across Arena, Reviews, and IDE. Assign roles to members under{" "}
          <Link href="/admin?section=people&tab=members" className="underline">
            People → Members
          </Link>
          .
        </p>
      </div>

      {missingPresets.length > 0 && (
        <Card tone="highlight" className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-semibold text-title">
              {missingPresets.length} built-in chapter role preset{missingPresets.length === 1 ? "" : "s"} available
            </p>
            <p className="text-xs text-ink/75">
              Missing: {missingPresets.map((r) => r.name).join(", ")}. Installing adds only missing presets and never modifies existing roles.
            </p>
          </div>
          <form action={installPresetRolesAction} className="shrink-0">
            <SubmitButton pendingText="Installing…" className={buttonClasses({ variant: "secondary", size: "sm" })}>
              Install presets
            </SubmitButton>
          </form>
        </Card>
      )}

      <details>
        <summary className="btn inline-flex cursor-pointer">✚ NEW CUSTOM ROLE</summary>
        <div className="mt-3">
          <Window title="NEW ROLE">
            <form action={saveRoleAction} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="new-role-slug" className="label block">
                    Slug
                  </label>
                  <input id="new-role-slug" name="slug" required pattern="[a-z0-9][a-z0-9_-]{1,31}" placeholder="event-host" className="field mt-1 !py-1.5 text-sm" />
                </div>
                <div>
                  <label htmlFor="new-role-name" className="label block">
                    Name
                  </label>
                  <input id="new-role-name" name="name" required maxLength={48} placeholder="Event Host" className="field mt-1 !py-1.5 text-sm" />
                </div>
                <div>
                  <label htmlFor="new-role-color" className="label block">
                    Color
                  </label>
                  <select id="new-role-color" name="color" defaultValue="bg-sky text-console" className="field mt-1 !py-1.5 text-sm">
                    {ROLE_COLOR_CHOICES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="new-role-priority" className="label block">
                    Priority
                  </label>
                  <input id="new-role-priority" name="priority" type="number" min={0} max={999} defaultValue={20} className="field mt-1 !py-1.5 text-sm" />
                </div>
              </div>
              <div>
                <label htmlFor="new-role-desc" className="label block">
                  Description
                </label>
                <input id="new-role-desc" name="description" maxLength={200} placeholder="What this role can manage" className="field mt-1 !py-1.5 text-sm" />
              </div>

              <CapabilityMatrix selected={new Set()} prefix="new" />

              <button className="btn">CREATE ROLE</button>
            </form>
          </Window>
        </div>
      </details>

      <Window title={`ROLES (${roleRows.length})`}>
        <ul className="divide-y-2 divide-ink/15">
          {roleRows.map((r) => {
            const capSet = new Set(r.capabilities);
            const reviewsCount = r.isSuper ? 0 : r.capabilities.filter((c) => isReviewsNamespacedCapability(c)).length;
            const ideCount = r.isSuper ? 0 : r.capabilities.filter((c) => isIdeCapability(c)).length;
            return (
              <li key={r.slug} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-0.5 font-pixel text-[8px] ${r.color}`}>{r.name.toUpperCase()}</span>
                  {r.isSuper && <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">ALL ACCESS</span>}
                  {r.isSystem && !r.isSuper && <Badge tone="neutral">BUILT-IN</Badge>}
                  {reviewsCount > 0 && <Badge tone="info">REVIEWS · {reviewsCount}</Badge>}
                  {ideCount > 0 && <Badge tone="accent">IDE · {ideCount}</Badge>}
                  <span className="font-term text-lg text-ink/75">
                    {r.memberCount} member{r.memberCount === 1 ? "" : "s"}
                    {!r.isSuper && ` · ${r.capabilities.length} permission${r.capabilities.length === 1 ? "" : "s"}`}
                  </span>
                </div>
                {r.description && <p className="mt-1 text-xs text-ink/75">{r.description}</p>}

                <details className="mt-2">
                  <summary className="chip cursor-pointer text-xs">EDIT ▾</summary>
                  <div className="mt-2.5 border-2 border-line bg-panel p-3.5 text-ink">
                    <form action={saveRoleAction} className="space-y-4">
                      <input type="hidden" name="slug" value={r.slug} />
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <label htmlFor={`rn-${r.slug}`} className="label block">
                            Name
                          </label>
                          <input id={`rn-${r.slug}`} name="name" required maxLength={48} defaultValue={r.name} className="field mt-1 !py-1.5 text-sm" />
                        </div>
                        <div>
                          <label htmlFor={`rc-${r.slug}`} className="label block">
                            Color
                          </label>
                          <select id={`rc-${r.slug}`} name="color" defaultValue={r.color} className="field mt-1 !py-1.5 text-sm">
                            {ROLE_COLOR_CHOICES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor={`rp-${r.slug}`} className="label block">
                            Priority
                          </label>
                          <input id={`rp-${r.slug}`} name="priority" type="number" min={0} max={999} defaultValue={r.priority} className="field mt-1 !py-1.5 text-sm" />
                        </div>
                      </div>
                      <div>
                        <label htmlFor={`rd-${r.slug}`} className="label block">
                          Description
                        </label>
                        <input id={`rd-${r.slug}`} name="description" maxLength={200} defaultValue={r.description ?? ""} className="field mt-1 !py-1.5 text-sm" />
                      </div>

                      {r.isSuper ? (
                        <p className="border-2 border-line/40 bg-surface p-2.5 text-xs text-ink/80">
                          Super-admin roles always hold every permission across Arena, Reviews, and IDE to prevent accidental lockout.
                        </p>
                      ) : (
                        <CapabilityMatrix selected={capSet} prefix={r.slug} />
                      )}

                      <button className="btn">SAVE ROLE</button>
                    </form>
                    {!r.isSystem && !r.isSuper && (
                      <form action={deleteRoleAction} className="mt-2">
                        <input type="hidden" name="slug" value={r.slug} />
                        <ConfirmButton message={`Delete custom role "${r.name}"?`} className="chip chip-danger">
                          DELETE ROLE
                        </ConfirmButton>
                      </form>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      </Window>
    </div>
  );
}

function CapabilityMatrix({ selected, prefix }: { selected: Set<string>; prefix: string }) {
  const selectedReviews = REVIEWS_NAMESPACED_CAPABILITIES.filter((c) => selected.has(c.key)).length;
  const selectedIde = IDE_CAPABILITIES.filter((c) => selected.has(c.key)).length;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        {ARENA_CAP_GROUPS.map((group) => (
          <div key={group} className="border-2 border-line/40 bg-surface p-3 text-ink">
            <p className="mb-2 font-pixel text-[8px] text-title">{group}</p>
            <div className="space-y-2">
              {ARENA_CAPABILITIES.filter((c) => c.group === group).map((cap) => (
                <label key={cap.key} htmlFor={`${prefix}-${cap.key}`} className="flex cursor-pointer items-start gap-2 text-xs">
                  <input
                    id={`${prefix}-${cap.key}`}
                    type="checkbox"
                    name="capabilities"
                    value={cap.key}
                    defaultChecked={selected.has(cap.key)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
                  />
                  <span>
                    <span className="font-semibold text-ink">{cap.label}</span>
                    <span className="block text-ink/70">{cap.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>

      <details open={selectedReviews > 0} className="group border-2 border-line/40 bg-surface p-3 text-ink">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 font-pixel text-[8px] text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber">
          <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
            ▸
          </span>
          <span>PXL REVIEWS PERMISSIONS</span>
          <Badge tone={selectedReviews > 0 ? "info" : "neutral"}>{selectedReviews} selected</Badge>
          <span className="font-sans text-[11px] font-normal text-ink/65">Synced automatically to reviews.psutacm.com</span>
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {REVIEWS_NAMESPACED_CAPABILITIES.map((cap) => (
            <label key={cap.key} htmlFor={`${prefix}-${cap.key}`} className="flex cursor-pointer items-start gap-2 text-xs">
              <input
                id={`${prefix}-${cap.key}`}
                type="checkbox"
                name="capabilities"
                value={cap.key}
                defaultChecked={selected.has(cap.key)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
              />
              <span>
                <span className="font-semibold text-ink">{cap.label}</span>
                <span className="block text-ink/70">{cap.description}</span>
              </span>
            </label>
          ))}
        </div>
      </details>

      <details open={selectedIde > 0} className="group border-2 border-line/40 bg-surface p-3 text-ink">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 font-pixel text-[8px] text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber">
          <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
            ▸
          </span>
          <span>PXL IDE PERMISSIONS</span>
          <Badge tone={selectedIde > 0 ? "accent" : "neutral"}>{selectedIde} selected</Badge>
          <span className="font-sans text-[11px] font-normal text-ink/65">Applies to ide.psutacm.com sessions &amp; runner caps</span>
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {IDE_CAPABILITIES.map((cap) => (
            <label key={cap.key} htmlFor={`${prefix}-${cap.key}`} className="flex cursor-pointer items-start gap-2 text-xs">
              <input
                id={`${prefix}-${cap.key}`}
                type="checkbox"
                name="capabilities"
                value={cap.key}
                defaultChecked={selected.has(cap.key)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-acm"
              />
              <span>
                <span className="font-semibold text-ink">{cap.label}</span>
                <span className="block text-ink/70">{cap.description}</span>
              </span>
            </label>
          ))}
        </div>
      </details>
    </div>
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

  let inspectedLabel = "Anonymous visitor";
  let targetUser = null;

  if (who) {
    const q = who.toLowerCase();
    const [found] = await db
      .select()
      .from(users)
      .where(or(eq(users.email, q), eq(users.cfHandleLower, q)));
    if (found) {
      targetUser = found;
      inspectedLabel = `${found.cfHandle ?? found.email} (${found.name})`;
    } else {
      inspectedLabel = `No member matched "${who}" — showing anonymous visitor`;
    }
  }

  const policy = targetUser
    ? await crossAppPolicyForUser(targetUser)
    : simRole || simKind || simAuth
      ? await simulateCrossAppPolicy({
          signedIn: simAuth !== "anon",
          hasHandle: simAuth === "handle",
          roles: simRole ? [simRole] : [],
          kind: simKind || null,
        })
      : await crossAppPolicyForUser(null);

  if (!targetUser && (simRole || simKind || simAuth)) {
    const parts = [
      simAuth === "anon" ? "Anonymous" : simAuth === "handle" ? "Signed-in + Handle" : "Signed-in (no handle)",
      simRole ? `Role: ${simRole}` : "",
      simKind ? `Type: ${simKind}` : "",
    ].filter(Boolean);
    inspectedLabel = `Simulation · ${parts.join(" · ")}`;
  }

  const report = policy.explainAll(CROSS_APP_CAPABILITY_KEYS, CROSS_APP_FEATURE_KEYS);
  const filteredFeatures =
    activeApp === "all" ? CROSS_APP_FEATURES : CROSS_APP_FEATURES.filter((f) => (f.app ?? "arena") === activeApp);
  const filteredCaps =
    activeApp === "all" ? CROSS_APP_CAPABILITIES : CROSS_APP_CAPABILITIES.filter((c) => (c.app ?? "arena") === activeApp);
  const grantedCaps = filteredCaps.filter((c) => report.capabilities[c.key].allowed);

  return (
    <div className="space-y-5">
      <Window title="CHECK_ACCESS">
        <form method="get" action="/admin" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto] sm:items-end">
          <input type="hidden" name="section" value="policy" />
          <input type="hidden" name="tab" value="inspector" />
          <div>
            <label htmlFor="ins-who" className="label block">
              Member (handle or email)
            </label>
            <input id="ins-who" name="who" defaultValue={who} placeholder="Leave blank to simulate" className="field mt-1 !py-1.5 text-sm" />
          </div>
          <div>
            <label htmlFor="ins-app" className="label block">
              App
            </label>
            <select id="ins-app" name="app" defaultValue={activeApp} className="field mt-1 !py-1.5 text-sm">
              <option value="all">All apps</option>
              <option value="arena">Arena</option>
              <option value="reviews">Reviews</option>
              <option value="ide">IDE</option>
            </select>
          </div>
          <div>
            <label htmlFor="ins-auth" className="label block">
              State
            </label>
            <select id="ins-auth" name="simAuth" defaultValue={simAuth || "anon"} className="field mt-1 !py-1.5 text-sm">
              <option value="anon">Anonymous</option>
              <option value="signed_in">Signed-in</option>
              <option value="handle">Verified handle</option>
            </select>
          </div>
          <div>
            <label htmlFor="ins-role" className="label block">
              Role
            </label>
            <select id="ins-role" name="simRole" defaultValue={simRole} className="field mt-1 !py-1.5 text-sm">
              <option value="">(none)</option>
              {snapshot.roles.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ins-kind" className="label block">
              Type
            </label>
            <select id="ins-kind" name="simKind" defaultValue={simKind} className="field mt-1 !py-1.5 text-sm">
              <option value="">(any)</option>
              {kinds.map((k) => (
                <option key={k.slug} value={k.slug}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <button className="btn">CHECK</button>
        </form>
        <p className="mt-3 font-term text-lg text-acm-dark">
          &gt; <strong>{inspectedLabel}</strong>
          {policy.roles.length > 0 && ` · ${policy.roles.map((r) => r.name).join(", ")}`}
        </p>
      </Window>

      <div className="grid gap-5 lg:grid-cols-2">
        <Window title={`FEATURES (${filteredFeatures.length})`}>
          <ul className="divide-y divide-ink/15 text-sm">
            {filteredFeatures.map((f) => {
              const d = report.features[f.key];
              const app = f.app ?? "arena";
              const badge =
                d.access === "full"
                  ? "bg-phosphor text-console"
                  : d.access === "read_only"
                    ? "bg-amber text-console"
                    : "bg-signal text-white";
              return (
                <li key={f.key} className="flex flex-wrap items-center gap-2 py-2">
                  <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${badge}`}>{d.access.toUpperCase()}</span>
                  {activeApp === "all" && <Badge tone={APP_META[app].tone}>{APP_META[app].short}</Badge>}
                  <span className="font-medium">{f.label}</span>
                  <span className="ml-auto font-mono text-xs text-ink/65">{d.reason}</span>
                </li>
              );
            })}
          </ul>
        </Window>

        <Window title={`GRANTED PERMISSIONS (${grantedCaps.length}/${filteredCaps.length})`}>
          {grantedCaps.length === 0 ? (
            <p className="font-term text-lg text-ink/70">&gt; standard member (no admin/manager permissions).</p>
          ) : (
            <ul className="divide-y divide-ink/15 text-sm">
              {grantedCaps.map((c) => {
                const app = c.app ?? "arena";
                return (
                  <li key={c.key} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="bg-phosphor px-1.5 py-0.5 font-pixel text-[7px] text-console">ALLOW</span>
                    {activeApp === "all" && <Badge tone={APP_META[app].tone}>{APP_META[app].short}</Badge>}
                    <span className="font-medium">{c.label}</span>
                    <span className="ml-auto font-mono text-xs text-ink/65">{report.capabilities[c.key].reason}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Window>
      </div>

      {(() => {
        const expSubject = buildExperimentSubject(targetUser, policy, {
          simAuth: targetUser ? undefined : simRole || simKind || simAuth ? simAuth : "anon",
          simKind,
        });
        const evaluated = evaluateAllExperiments(EXPERIMENT_CATALOG, experimentsStore.configs, expSubject);
        const filteredDefs =
          activeApp === "all" ? EXPERIMENT_CATALOG : EXPERIMENT_CATALOG.filter((e) => e.app === activeApp);

        return (
          <Window title={`EXPERIMENTS (${filteredDefs.length})`}>
            {filteredDefs.length === 0 ? (
              <p className="text-sm text-ink/75">No experiments registered for this app.</p>
            ) : (
              <ul className="divide-y divide-ink/15 text-sm">
                {filteredDefs.map((def) => {
                  const d = evaluated.decisions[def.key];
                  if (!d) return null;
                  const tone = d.enrolled ? "success" : d.status === "concluded" ? "info" : "neutral";
                  const appMeta = def.app !== "site" ? APP_META[def.app] : { short: "SITE", tone: "success" as const };
                  return (
                    <li key={def.key} className="flex flex-wrap items-center gap-2 py-2">
                      <Badge tone={tone}>{d.variant}</Badge>
                      {activeApp === "all" && <Badge tone={appMeta.tone}>{appMeta.short}</Badge>}
                      <span className="font-medium">{def.label}</span>
                      <code className="font-mono text-xs text-ink/65">{def.key}</code>
                      <span className="ml-auto font-mono text-xs text-ink/65">
                        {d.status} · {d.source} ({d.reason})
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Window>
        );
      })()}
    </div>
  );
}
