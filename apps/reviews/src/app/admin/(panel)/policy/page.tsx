import { asc, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { Badge, ButtonLink, Card, LinkTabs } from "@pxl/ui";
import { admins, db, trainers } from "@/db";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import {
  actorOverridesList,
  getPolicySnapshot,
  policyForAdmin,
  policyForTrainer,
  publicPolicy,
  requireCapability,
  REVIEWS_CAPABILITIES,
  REVIEWS_CAPABILITY_KEYS,
  REVIEWS_FEATURES,
  REVIEWS_FEATURE_KEYS,
  rolesWithUsage,
  simulatePolicy,
} from "@/lib/policy";
import { ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import { getPolicySyncStatus } from "@/lib/policy-sync";
import {
  FEATURE_MODES,
  explainCapabilityReason,
  explainFeatureReason,
  formatAmmanShort,
  isoToAmmanDatetimeLocal,
  type FeatureMode,
} from "@pxl/policy";
import {
  deleteRoleAction,
  removeActorOverrideAction,
  resetFeaturePolicyAction,
  saveFeaturePolicyAction,
  saveRoleAction,
  setActorOverrideAction,
  syncPolicyNowAction,
} from "../../policy-actions";
import { SyncSubmitButton } from "./SyncSubmitButton";

const CAP_GROUPS = [...new Set(REVIEWS_CAPABILITIES.map((c) => c.group))];
const FEATURE_GROUPS = [...new Set(REVIEWS_FEATURES.map((f) => f.group))];

const MODE_LABELS: Record<FeatureMode, string> = {
  enabled: "Live",
  targeted: "Targeted",
  read_only: "Read-only",
  disabled: "Off",
};

function modeDotClass(mode: FeatureMode): string {
  if (mode === "enabled") return "bg-phosphor";
  if (mode === "targeted") return "bg-acm";
  if (mode === "read_only") return "bg-amber";
  return "bg-ink/35";
}

function roleDotClass(color: string): string {
  return color.split(" ").find((token) => token.startsWith("bg-")) ?? "bg-panel";
}

function formatSyncTime(ms: number | null): string {
  if (!ms) return "never";
  const formatted = formatAmmanShort(ms);
  return formatted ? `${formatted} Amman` : "never";
}

export default async function PolicyPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; target?: string; simRole?: string }>;
}) {
  await requireCapability("policy.manage");
  const [sp, syncStatus] = await Promise.all([searchParams, getPolicySyncStatus()]);
  const tab = sp.tab === "roles" || sp.tab === "inspector" ? sp.tab : "features";
  const synced = syncStatus.active;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-pixel text-base text-title">Policy</h1>
          <p className="mt-1 text-xs text-ink/70">
            Control Reviews features, staff roles, and access checks while keeping student reviews strictly anonymous.
          </p>
        </div>
        <LinkTabs
          label="Policy sections"
          tabs={[
            { href: "/admin/policy?tab=features", label: "Features", current: tab === "features" },
            { href: "/admin/policy?tab=roles", label: "Roles", current: tab === "roles" },
            { href: "/admin/policy?tab=inspector", label: "Check access", current: tab === "inspector" },
          ]}
        />
      </div>

      {syncStatus.configured && (
        <Card tone={syncStatus.degraded ? "warning" : "default"} className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={syncStatus.degraded ? "warning" : synced ? "success" : "neutral"}>
                {syncStatus.degraded
                  ? synced
                    ? `Offline cache · v${syncStatus.version}`
                    : "Arena unreachable · Local fallback"
                  : synced
                    ? `Synced with Arena · v${syncStatus.version}`
                    : "Waiting for first sync"}
              </Badge>
              <span className="font-mono text-xs text-ink/65">Updated {formatSyncTime(syncStatus.syncedAt)}</span>
            </div>
            <p className="text-xs text-ink/75">
              {syncStatus.degraded
                ? synced
                  ? "Arena is currently unreachable — serving the last cached policy snapshot with zero downtime."
                  : "Arena has not been reached yet — using local fallback until Arena comes online."
                : synced
                  ? "Managed centrally in PXL Arena. Student review intake (/r/[code]) remains 100% anonymous."
                  : "Click Sync now or save a policy in Arena to pull the first snapshot."}
            </p>
            {syncStatus.degraded && syncStatus.lastError && (
              <p className="font-mono text-[11px] text-ink/70">{syncStatus.lastError}</p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <form action={syncPolicyNowAction}>
              <SyncSubmitButton />
            </form>
            <ButtonLink href={syncStatus.arenaAdminUrl} target="_blank" rel="noopener noreferrer" variant="primary" size="sm">
              Manage in Arena →
            </ButtonLink>
          </div>
        </Card>
      )}

      {tab === "features" && (synced ? <SyncedFeaturesTab arenaAdminUrl={syncStatus.arenaAdminUrl} /> : <FeaturesTab />)}
      {tab === "roles" && (synced ? <SyncedRolesTab arenaAdminUrl={syncStatus.arenaAdminUrl} /> : <RolesTab />)}
      {tab === "inspector" && <InspectorTab target={sp.target ?? ""} simRole={sp.simRole ?? ""} />}
    </div>
  );
}

async function SyncedFeaturesTab({ arenaAdminUrl }: { arenaAdminUrl: string }) {
  const snapshot = await getPolicySnapshot();
  const arenaBase = arenaAdminUrl.split("?")[0];

  return (
    <div className="space-y-4">
      {FEATURE_GROUPS.map((group) => (
        <section key={group} className="space-y-1.5">
          <h2 className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink/65">
            {group}
          </h2>
          <ul className="divide-y divide-line-soft overflow-hidden rounded-[2px] border-2 border-line bg-surface">
            {REVIEWS_FEATURES.filter((f) => f.group === group).map((def) => {
              const saved = Object.hasOwn(snapshot.features, def.key) ? snapshot.features[def.key] : undefined;
              const mode: FeatureMode = saved?.mode ?? def.defaultMode;
              const notes = [
                mode !== "enabled" ? MODE_LABELS[mode] : null,
                def.key === "reviews.submissions" ? "Anonymous only" : null,
                saved?.startsAt || saved?.endsAt ? "Scheduled" : null,
                saved?.message ? `“${saved.message}”` : null,
              ].filter(Boolean);

              return (
                <li key={def.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${modeDotClass(mode)}`}
                      />
                      <span className="text-sm font-semibold text-title">{def.label}</span>
                    </div>
                    <p className="mt-0.5 pl-5 text-xs text-ink/70">
                      {notes.length > 0 ? notes.join(" · ") : def.description}
                    </p>
                  </div>
                  <a
                    href={`${arenaBase}?section=policy&tab=features&app=reviews&edit=${encodeURIComponent(def.key)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-xs font-medium text-acm-dark hover:underline"
                  >
                    Edit in Arena →
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

async function SyncedRolesTab({ arenaAdminUrl }: { arenaAdminUrl: string }) {
  const snapshot = await getPolicySnapshot();
  const principals = snapshot.principals ?? [];
  const capLabel = new Map<string, string>(REVIEWS_CAPABILITIES.map((c) => [c.key, c.label]));
  const arenaBase = arenaAdminUrl.split("?")[0];

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-[2px] border-2 border-line bg-surface">
        {snapshot.roles.length === 0 ? (
          <p className="p-6 text-sm text-ink/70">No Reviews roles synced yet.</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {snapshot.roles.map((r) => {
              const memberCount = principals.filter((p) => (r.isSuper && p.isSuper) || p.roles.includes(r.slug)).length;
              return (
                <li key={r.slug} className="space-y-1.5 px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`inline-block h-3 w-3 shrink-0 rounded-full border border-line/40 ${roleDotClass(r.color)}`}
                      />
                      <span className="text-sm font-semibold text-title">{r.name}</span>
                    </div>
                    <span className="font-mono text-xs text-ink/65">
                      {memberCount} staff · {r.isSuper ? "All permissions" : `${r.capabilities.length} permissions`}
                    </span>
                  </div>
                  {r.description && <p className="pl-5.5 text-xs text-ink/70">{r.description}</p>}
                  {!r.isSuper && r.capabilities.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-5.5 pt-1">
                      {r.capabilities.map((c) => (
                        <span
                          key={c}
                          className="rounded-[2px] border border-line-soft bg-panel px-2 py-0.5 text-[11px] text-ink/80"
                        >
                          {capLabel.get(c) ?? c}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="px-1 text-xs text-ink/70">
        Edit roles in{" "}
        <a
          href={`${arenaBase}?section=policy&tab=roles`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-acm-dark hover:underline"
        >
          PXL Arena → Policy → Roles
        </a>
        .
      </p>
    </div>
  );
}

async function RolesTab() {
  const roleRows = await rolesWithUsage();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink/75">
          Assign roles to committee admins under{" "}
          <Link href="/admin/admins" className="font-medium text-acm-dark underline">
            Admins
          </Link>
          .
        </p>
        <details className="w-full sm:w-auto">
          <summary className="btn inline-flex cursor-pointer text-xs">+ New role</summary>
          <div className="mt-3 rounded-[2px] border-2 border-line bg-surface p-4">
            <form action={saveRoleAction} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="r-slug" className="label block">
                    Slug
                  </label>
                  <input id="r-slug" name="slug" required pattern="[a-z0-9][a-z0-9_-]{1,31}" placeholder="semester-lead" className="field mt-1" />
                </div>
                <div>
                  <label htmlFor="r-name" className="label block">
                    Name
                  </label>
                  <input id="r-name" name="name" required maxLength={48} placeholder="Semester Lead" className="field mt-1" />
                </div>
                <div>
                  <label htmlFor="r-color" className="label block">
                    Color
                  </label>
                  <select id="r-color" name="color" defaultValue="bg-sky text-ink" className="field mt-1">
                    {ROLE_COLOR_CHOICES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="r-prio" className="label block">
                    Priority
                  </label>
                  <input id="r-prio" name="priority" type="number" min={0} max={999} defaultValue={20} className="field mt-1" />
                </div>
              </div>
              <div>
                <label htmlFor="r-desc" className="label block">
                  Description
                </label>
                <input id="r-desc" name="description" maxLength={200} placeholder="What this role can do" className="field mt-1" />
              </div>
              <CapabilityMatrix selected={new Set()} prefix="new" />
              <button className="btn">Create role</button>
            </form>
          </div>
        </details>
      </div>

      <ul className="divide-y divide-line-soft overflow-hidden rounded-[2px] border-2 border-line bg-surface">
        {roleRows.map((r) => (
          <li key={r.slug} className="px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`inline-block h-3 w-3 shrink-0 rounded-full border border-line/40 ${roleDotClass(r.color)}`}
                />
                <span className="text-sm font-semibold text-title">{r.name}</span>
              </div>
              <span className="font-mono text-xs text-ink/65">
                {r.adminCount} admin{r.adminCount === 1 ? "" : "s"} ·{" "}
                {r.isSuper ? "All permissions" : `${r.capabilities.length} permissions`}
              </span>
            </div>
            {r.description && <p className="mt-0.5 pl-5.5 text-xs text-ink/70">{r.description}</p>}

            <details className="mt-2.5 pl-5.5">
              <summary className="cursor-pointer text-xs font-medium text-acm-dark hover:underline">
                Edit role &amp; permissions
              </summary>
              <form action={saveRoleAction} className="mt-3 space-y-4 border-t border-line-soft pt-3">
                <input type="hidden" name="slug" value={r.slug} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor={`rn-${r.slug}`} className="label block">
                      Name
                    </label>
                    <input id={`rn-${r.slug}`} name="name" required maxLength={48} defaultValue={r.name} className="field mt-1" />
                  </div>
                  <div>
                    <label htmlFor={`rc-${r.slug}`} className="label block">
                      Color
                    </label>
                    <select id={`rc-${r.slug}`} name="color" defaultValue={r.color} className="field mt-1">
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
                    <input id={`rp-${r.slug}`} name="priority" type="number" min={0} max={999} defaultValue={r.priority} className="field mt-1" />
                  </div>
                </div>
                <div>
                  <label htmlFor={`rd-${r.slug}`} className="label block">
                    Description
                  </label>
                  <input id={`rd-${r.slug}`} name="description" maxLength={200} defaultValue={r.description ?? ""} className="field mt-1" />
                </div>
                {r.isSuper ? (
                  <p className="rounded-[2px] border border-line-soft bg-panel p-2.5 text-xs text-ink/80">
                    Super Admin always holds every capability to prevent lockout.
                  </p>
                ) : (
                  <CapabilityMatrix selected={new Set(r.capabilities)} prefix={r.slug} />
                )}
                <button className="btn">Save role</button>
              </form>
              {!r.isSystem && !r.isSuper && (
                <form action={deleteRoleAction} className="mt-2">
                  <input type="hidden" name="slug" value={r.slug} />
                  <ConfirmSubmit
                    className="btn btn-danger !px-2.5 !py-1 text-xs"
                    label="Delete role"
                    title="Delete custom role"
                    message={
                      <>
                        Delete custom role <strong>{r.name}</strong>?
                      </>
                    }
                    confirmLabel="Delete"
                  />
                </form>
              )}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CapabilityMatrix({ selected, prefix }: { selected: Set<string>; prefix: string }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {CAP_GROUPS.map((group) => (
        <fieldset key={group} className="rounded-[2px] border border-line-soft bg-panel/60 p-3">
          <legend className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-title">
            {group}
          </legend>
          <div className="mt-1 space-y-2">
            {REVIEWS_CAPABILITIES.filter((c) => c.group === group).map((cap) => (
              <label key={cap.key} htmlFor={`${prefix}-${cap.key}`} className="flex cursor-pointer items-start gap-2 text-xs">
                <input
                  id={`${prefix}-${cap.key}`}
                  type="checkbox"
                  name="capabilities"
                  value={cap.key}
                  defaultChecked={selected.has(cap.key)}
                  className="mt-0.5 h-4 w-4 accent-navy"
                />
                <span>
                  <span className="font-semibold text-title">{cap.label}</span>
                  <span className="block text-ink/65">{cap.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

async function FeaturesTab() {
  const [snapshot, overrides, adminRows, trainerRows] = await Promise.all([
    getPolicySnapshot(),
    actorOverridesList(),
    db.select({ id: admins.id, name: admins.name }).from(admins).orderBy(asc(admins.name)),
    db.select({ id: trainers.id, name: trainers.name }).from(trainers).where(isNull(trainers.deletedAt)).orderBy(asc(trainers.name)),
  ]);
  const featureLabels = new Map<string, string>(REVIEWS_FEATURES.map((f) => [f.key, f.label]));

  return (
    <div className="space-y-5">
      {FEATURE_GROUPS.map((group) => (
        <section key={group} className="space-y-1.5">
          <h2 className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink/65">
            {group}
          </h2>
          <ul className="divide-y divide-line-soft overflow-hidden rounded-[2px] border-2 border-line bg-surface">
            {REVIEWS_FEATURES.filter((f) => f.group === group).map((def) => {
              const saved = snapshot.features[def.key];
              const mode: FeatureMode = saved?.mode ?? def.defaultMode;
              const isPublicOnly = def.key === "reviews.submissions";
              const notes = [
                mode !== "enabled" ? MODE_LABELS[mode] : null,
                isPublicOnly ? "Anonymous only" : null,
                saved?.startsAt || saved?.endsAt ? "Scheduled" : null,
                saved?.message ? `“${saved.message}”` : null,
              ].filter(Boolean);

              return (
                <li key={def.key} className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${modeDotClass(mode)}`}
                    />
                    <span className="text-sm font-semibold text-title">{def.label}</span>
                  </div>
                  <p className="mt-0.5 pl-5 text-xs text-ink/70">
                    {notes.length > 0 ? notes.join(" · ") : def.description}
                  </p>

                  <details className="mt-2 pl-5">
                    <summary className="cursor-pointer text-xs font-medium text-acm-dark hover:underline">
                      Edit feature
                    </summary>
                    <form action={saveFeaturePolicyAction} className="mt-3 space-y-3 border-t border-line-soft pt-3">
                      <input type="hidden" name="key" value={def.key} />
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <label htmlFor={`fm-${def.key}`} className="label block">
                            Mode
                          </label>
                          <select id={`fm-${def.key}`} name="mode" defaultValue={mode} className="field mt-1">
                            {FEATURE_MODES.filter((m) => (isPublicOnly ? m === "enabled" || m === "disabled" : true)).map((m) => (
                              <option key={m} value={m}>
                                {MODE_LABELS[m]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor={`fs-${def.key}`} className="label block">
                            Opens at (Amman)
                          </label>
                          <input
                            id={`fs-${def.key}`}
                            name="startsAt"
                            type="datetime-local"
                            defaultValue={isoToAmmanDatetimeLocal(saved?.startsAt ?? null)}
                            className="field mt-1"
                          />
                        </div>
                        <div>
                          <label htmlFor={`fe-${def.key}`} className="label block">
                            Closes at (Amman)
                          </label>
                          <input
                            id={`fe-${def.key}`}
                            name="endsAt"
                            type="datetime-local"
                            defaultValue={isoToAmmanDatetimeLocal(saved?.endsAt ?? null)}
                            className="field mt-1"
                          />
                        </div>
                      </div>

                      {!isPublicOnly && (
                        <fieldset className="rounded-[2px] border border-line-soft bg-panel/60 p-2.5">
                          <legend className="px-1 font-mono text-[11px] font-semibold text-title">
                            Limit to admin roles (optional)
                          </legend>
                          <div className="mt-1 flex flex-wrap gap-2 text-xs">
                            {snapshot.roles.map((r) => (
                              <label key={r.slug} className="flex cursor-pointer items-center gap-1.5 rounded-[2px] border border-line-soft bg-surface px-2 py-1">
                                <input
                                  type="checkbox"
                                  name="roles"
                                  value={r.slug}
                                  defaultChecked={Boolean(saved?.audience?.roles?.includes(r.slug))}
                                  className="accent-navy"
                                />
                                {r.name}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                      )}

                      <div>
                        <label htmlFor={`fmsg-${def.key}`} className="label block">
                          Banner message
                        </label>
                        <input
                          id={`fmsg-${def.key}`}
                          name="message"
                          maxLength={280}
                          defaultValue={saved?.message ?? ""}
                          placeholder="Shown when paused or in read-only mode"
                          className="field mt-1"
                        />
                      </div>

                      <button className="btn">Save feature</button>
                    </form>
                    {saved && (
                      <form action={resetFeaturePolicyAction} className="mt-2">
                        <input type="hidden" name="key" value={def.key} />
                        <ConfirmSubmit
                          label="Reset to default"
                          title="Reset feature policy"
                          message={`Reset "${def.label}" back to its default policy?`}
                          confirmLabel="Reset"
                          className="btn btn-ghost !px-3 !py-1 text-xs"
                        />
                      </form>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <details open={overrides.length > 0} className="rounded-[2px] border-2 border-line bg-surface p-4">
        <summary className="cursor-pointer text-xs font-semibold text-title">
          Per-person exceptions ({overrides.length})
        </summary>
        <div className="mt-3 space-y-3">
          <form action={setActorOverrideAction} className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
            <div>
              <label htmlFor="ov-feat" className="label block">
                Feature
              </label>
              <select id="ov-feat" name="featureKey" className="field mt-1">
                {REVIEWS_FEATURES.filter((f) => f.key !== "reviews.submissions").map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ov-actor" className="label block">
                Person
              </label>
              <select id="ov-actor" name="actor" className="field mt-1">
                <optgroup label="Trainers">
                  {trainerRows.map((t) => (
                    <option key={t.id} value={`trainer:${t.id}`}>
                      {t.name} (trainer)
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Admins">
                  {adminRows.map((a) => (
                    <option key={a.id} value={`admin:${a.id}`}>
                      {a.name} (admin)
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
            <div>
              <label htmlFor="ov-eff" className="label block">
                Effect
              </label>
              <select id="ov-eff" name="effect" className="field mt-1">
                <option value="allow">Allow</option>
                <option value="deny">Deny</option>
              </select>
            </div>
            <button className="btn">Save</button>
          </form>

          {overrides.length > 0 && (
            <ul className="divide-y divide-line-soft border-t border-line-soft text-xs">
              {overrides.map((o) => {
                const featLabel = featureLabels.get(o.featureKey) ?? o.featureKey;
                return (
                  <li key={`${o.actorType}:${o.actorId}:${o.featureKey}`} className="flex flex-wrap items-center gap-2 py-2">
                    <Badge tone={o.effect === "allow" ? "success" : "danger"}>{o.effect.toUpperCase()}</Badge>
                    <span className="font-semibold text-title">{featLabel}</span>
                    <span className="text-ink/75">
                      → {o.actorName} ({o.actorType})
                    </span>
                    <form action={removeActorOverrideAction} className="ml-auto">
                      <input type="hidden" name="actorType" value={o.actorType} />
                      <input type="hidden" name="actorId" value={o.actorId} />
                      <input type="hidden" name="featureKey" value={o.featureKey} />
                      <ConfirmSubmit
                        label="Remove"
                        title="Remove exception"
                        message={`Remove the ${o.effect.toUpperCase()} exception on "${featLabel}" for ${o.actorName}?`}
                        confirmLabel="Remove"
                        className="text-xs font-medium text-signal hover:underline"
                      />
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </details>
    </div>
  );
}

async function InspectorTab({ target, simRole }: { target: string; simRole: string }) {
  const [snapshot, adminRows, trainerRows] = await Promise.all([
    getPolicySnapshot(),
    db.select({ id: admins.id, name: admins.name, email: admins.email }).from(admins).orderBy(asc(admins.name)),
    db.select({ id: trainers.id, name: trainers.name }).from(trainers).where(isNull(trainers.deletedAt)).orderBy(asc(trainers.name)),
  ]);

  const roleNames = new Map(snapshot.roles.map((r) => [r.slug, r.name]));
  const effectiveTarget = target || (simRole ? `role:${simRole}` : "");

  let label = "Anonymous student (public)";
  let policy = await publicPolicy();

  if (effectiveTarget.startsWith("admin:")) {
    const id = effectiveTarget.slice(6);
    const [found] = await db.select().from(admins).where(eq(admins.id, id));
    if (found) {
      label = `Admin · ${found.name} (${found.email})`;
      policy = await policyForAdmin(found);
    }
  } else if (effectiveTarget.startsWith("trainer:")) {
    const id = effectiveTarget.slice(8);
    const [found] = await db.select().from(trainers).where(eq(trainers.id, id));
    if (found) {
      label = `Trainer · ${found.name}`;
      policy = await policyForTrainer(found);
    }
  } else if (effectiveTarget.startsWith("role:")) {
    const roleSlug = effectiveTarget.slice(5);
    label = `Simulated role · ${roleNames.get(roleSlug) ?? roleSlug}`;
    policy = await simulatePolicy({ signedIn: true, roles: [roleSlug] });
  }

  const report = policy.explainAll(REVIEWS_CAPABILITY_KEYS, REVIEWS_FEATURE_KEYS);
  const restricted = REVIEWS_FEATURES.filter((f) => report.features[f.key].access !== "full");
  const live = REVIEWS_FEATURES.filter((f) => report.features[f.key].access === "full");
  const granted = REVIEWS_CAPABILITIES.filter((c) => report.capabilities[c.key].allowed);

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-[2px] border-2 border-line bg-surface p-4">
        <form method="get" action="/admin/policy" className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <input type="hidden" name="tab" value="inspector" />
          <div>
            <label htmlFor="ins-target" className="label block">
              Person or role to check
            </label>
            <select id="ins-target" name="target" defaultValue={effectiveTarget} className="field mt-1">
              <option value="">Anonymous student (public)</option>
              <optgroup label="Simulate role">
                {snapshot.roles.map((r) => (
                  <option key={r.slug} value={`role:${r.slug}`}>
                    Role: {r.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Admins">
                {adminRows.map((a) => (
                  <option key={a.id} value={`admin:${a.id}`}>
                    Admin: {a.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Trainers">
                {trainerRows.map((t) => (
                  <option key={t.id} value={`trainer:${t.id}`}>
                    Trainer: {t.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <button className="btn">Check</button>
        </form>
        <p className="border-t border-line-soft pt-2.5 text-xs text-ink/80">
          Viewing as <strong className="text-title">{label}</strong> ·{" "}
          <span className="font-mono">
            {live.length} live · {restricted.length} restricted · {granted.length}/{REVIEWS_CAPABILITIES.length} permissions
          </span>
        </p>
      </div>

      {/* Exception-first features */}
      <section className="space-y-2">
        <h2 className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink/65">
          Restricted or hidden features ({restricted.length})
        </h2>
        <ul className="divide-y divide-line-soft overflow-hidden rounded-[2px] border-2 border-line bg-surface text-xs">
          {restricted.length === 0 ? (
            <li className="px-4 py-3 text-ink/70">Nothing restricted — full access to all {live.length} features.</li>
          ) : (
            restricted.map((f) => {
              const d = report.features[f.key];
              return (
                <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-2.5 w-2.5 rounded-full ${d.access === "read_only" ? "bg-amber" : "bg-signal"}`}
                    />
                    <span className="font-semibold text-title">{f.label}</span>
                  </div>
                  <span className="text-ink/75">{explainFeatureReason(d.reason, roleNames)}</span>
                </li>
              );
            })
          )}
        </ul>
      </section>

      {/* Granted permissions */}
      <section className="space-y-2">
        <h2 className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink/65">
          Granted permissions ({granted.length}/{REVIEWS_CAPABILITIES.length})
        </h2>
        <div className="rounded-[2px] border-2 border-line bg-surface p-4">
          {granted.length === 0 ? (
            <p className="text-xs text-ink/70">No admin permissions granted.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {granted.map((c) => (
                <span
                  key={c.key}
                  className="inline-flex items-center gap-1.5 rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs"
                >
                  <strong className="text-title">{c.label}</strong>
                  <span className="text-[11px] text-ink/65">
                    · {explainCapabilityReason(report.capabilities[c.key].reason, roleNames)}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
