import { asc, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { Badge, ButtonLink, Card } from "@pxl/ui";
import { admins, db, trainers } from "@/db";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Window } from "@/components/Window";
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
import { FEATURE_MODES, type FeatureMode } from "@pxl/policy";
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

const MODE_STYLE: Record<FeatureMode, { label: string; cls: string }> = {
  enabled: { label: "LIVE", cls: "bg-phosphor text-ink" },
  targeted: { label: "TARGETED", cls: "bg-sky text-title" },
  read_only: { label: "READ-ONLY", cls: "bg-amber text-ink" },
  disabled: { label: "OFF", cls: "bg-signal text-white" },
};

function toDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

function formatSyncTime(ms: number | null): string {
  if (!ms) return "never";
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export default async function PolicyPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; target?: string; simRole?: string }>;
}) {
  await requireCapability("policy.manage");
  const [sp, syncStatus] = await Promise.all([searchParams, getPolicySyncStatus()]);
  const tab = sp.tab === "features" || sp.tab === "inspector" ? sp.tab : "roles";
  const synced = syncStatus.active;

  const tabLink = (id: string, label: string) => (
    <Link
      href={`/admin/policy?tab=${id}`}
      className={`border-2 border-ink px-3 py-1.5 font-pixel text-[9px] ${tab === id ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky"}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-pixel text-base text-title">Policy Engine</h1>
          <p className="font-term text-lg text-ink/75">
            &gt; decouple admin roles from platform code and control Reviews experiences without touching student anonymity.
          </p>
        </div>
        <nav aria-label="Policy sections" className="flex flex-wrap gap-2">
          {tabLink("roles", "⚿ ROLES")}
          {tabLink("features", "◈ FEATURES")}
          {tabLink("inspector", "⌕ INSPECTOR")}
        </nav>
      </div>

      {syncStatus.configured && (
        <Card tone={syncStatus.degraded ? "warning" : "default"} className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={syncStatus.degraded ? "warning" : synced ? "success" : "neutral"}>
                {syncStatus.degraded
                  ? synced
                    ? `OFFLINE CACHE · v${syncStatus.version}`
                    : "ARENA UNREACHABLE · LOCAL FALLBACK"
                  : synced
                    ? `SYNCED WITH ARENA · v${syncStatus.version}`
                    : "WAITING FOR FIRST SYNC"}
              </Badge>
              <span className="font-mono text-xs text-ink/70">Last synced: {formatSyncTime(syncStatus.syncedAt)}</span>
            </div>
            <p className="text-xs text-ink/80">
              {syncStatus.degraded
                ? synced
                  ? "Arena is currently unreachable — Reviews is serving the last saved Arena policy snapshot with zero downtime."
                  : "Arena has not been reached yet — Reviews is using its local policy fallback until Arena comes online."
                : synced
                  ? "Roles, staff access, and feature toggles are managed centrally in PXL Arena. Student review intake (/r/[code]) remains strictly anonymous."
                  : "Central policy sync is configured; click Sync now or save a policy in Arena to pull the first snapshot."}
            </p>
            {syncStatus.degraded && syncStatus.lastError && (
              <p className="font-mono text-[11px] text-ink/70">Last sync note: {syncStatus.lastError}</p>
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

      {tab === "roles" && (synced ? <SyncedRolesTab arenaAdminUrl={syncStatus.arenaAdminUrl} /> : <RolesTab />)}
      {tab === "features" && (synced ? <SyncedFeaturesTab arenaAdminUrl={syncStatus.arenaAdminUrl} /> : <FeaturesTab />)}
      {tab === "inspector" && <InspectorTab target={sp.target ?? ""} simRole={sp.simRole ?? ""} />}
    </div>
  );
}

async function SyncedRolesTab({ arenaAdminUrl }: { arenaAdminUrl: string }) {
  const snapshot = await getPolicySnapshot();
  const principals = snapshot.principals ?? [];
  const capLabel = new Map<string, string>(REVIEWS_CAPABILITIES.map((c) => [c.key, c.label]));

  return (
    <div className="space-y-5">
      <Window title={`SYNCED_ROLES (${snapshot.roles.length})`}>
        {snapshot.roles.length === 0 ? (
          <p className="font-term text-lg text-ink/70">&gt; no Reviews roles synced yet.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/15">
            {snapshot.roles.map((r) => {
              const memberCount = principals.filter((p) => (r.isSuper && p.isSuper) || p.roles.includes(r.slug)).length;
              return (
                <li key={r.slug} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 font-pixel text-[8px] ${r.color}`}>{r.name.toUpperCase()}</span>
                    {r.isSuper && <Badge tone="danger">ALL ACCESS</Badge>}
                    <span className="font-term text-lg text-ink/75">
                      {memberCount} synced staff · {r.isSuper ? "all Reviews permissions" : `${r.capabilities.length} permission${r.capabilities.length === 1 ? "" : "s"}`}
                    </span>
                  </div>
                  {r.description && <p className="mt-1 text-xs text-ink/75">{r.description}</p>}
                  {!r.isSuper && r.capabilities.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {r.capabilities.map((c) => (
                        <Badge key={c} tone="neutral">
                          {capLabel.get(c) ?? c}
                        </Badge>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-4 text-xs text-ink/70">
          Edit roles and committee assignments in{" "}
          <a
            href={`${arenaAdminUrl.split("?")[0]}?section=policy&tab=roles`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            PXL Arena → Policy → Roles
          </a>
          .
        </p>
      </Window>
    </div>
  );
}

async function SyncedFeaturesTab({ arenaAdminUrl }: { arenaAdminUrl: string }) {
  const snapshot = await getPolicySnapshot();

  return (
    <div className="space-y-5">
      {FEATURE_GROUPS.map((group) => (
        <Window key={group} title={group}>
          <ul className="divide-y-2 divide-ink/15">
            {REVIEWS_FEATURES.filter((f) => f.group === group).map((def) => {
              const saved = Object.hasOwn(snapshot.features, def.key) ? snapshot.features[def.key] : undefined;
              const mode: FeatureMode = saved?.mode ?? def.defaultMode;
              const style = MODE_STYLE[mode];
              return (
                <li key={def.key} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${style.cls}`}>{style.label}</span>
                    <span className="font-semibold text-title">{def.label}</span>
                    {def.key === "reviews.submissions" && <Badge tone="info">ANONYMOUS ONLY</Badge>}
                    {Boolean(saved?.startsAt || saved?.endsAt) && <Badge tone="neutral">SCHEDULED</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-ink/75">
                    {def.description}
                    {saved?.message ? ` · “${saved.message}”` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </Window>
      ))}
      <p className="text-xs text-ink/70">
        Toggle modes, schedules, and messages in{" "}
        <a href={arenaAdminUrl} target="_blank" rel="noopener noreferrer" className="underline">
          PXL Arena → Policy → Features (Reviews)
        </a>
        .
      </p>
    </div>
  );
}

async function RolesTab() {
  const roleRows = await rolesWithUsage();

  return (
    <div className="space-y-6">
      <Window title="NEW_ROLE.EXE">
        <p className="mb-3 text-sm">
          Create custom committee roles with exact capabilities (e.g. a Moderator who only handles held comments, or a Coordinator who manages
          trainers and lectures). Assign roles under{" "}
          <Link href="/admin/admins" className="underline">
            Admins
          </Link>
          .
        </p>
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
                Badge color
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
          <button className="btn">✚ CREATE ROLE</button>
        </form>
      </Window>

      <Window title={`ROLES.DB (${roleRows.length})`}>
        <ul className="space-y-4">
          {roleRows.map((r) => (
            <li key={r.slug} className="border-2 border-ink bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 font-pixel text-[8px] ${r.color}`}>{r.name.toUpperCase()}</span>
                <code className="bg-sky/40 px-1.5 text-xs">{r.slug}</code>
                {r.isSystem && <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px]">SYSTEM</span>}
                {r.isSuper && <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">ALL CAPABILITIES (*)</span>}
                <span className="font-term text-lg text-ink/75">
                  {r.adminCount} admin{r.adminCount === 1 ? "" : "s"} · priority {r.priority}
                </span>
              </div>
              {r.description && <p className="mt-1 text-sm text-ink/80">{r.description}</p>}

              <details className="mt-3">
                <summary className="cursor-pointer font-pixel text-[9px] text-navy hover:underline">EDIT ROLE &amp; CAPABILITIES</summary>
                <form action={saveRoleAction} className="mt-3 space-y-4 border-t-2 border-ink/15 pt-3">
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
                        Badge color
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
                    <p className="border-2 border-ink bg-sky/30 p-2.5 text-sm">
                      Super Admin always holds every capability (<code>*</code>) to prevent lockout.
                    </p>
                  ) : (
                    <CapabilityMatrix selected={new Set(r.capabilities)} prefix={r.slug} />
                  )}
                  <button className="btn">SAVE ROLE</button>
                </form>
                {!r.isSystem && !r.isSuper && (
                  <form action={deleteRoleAction} className="mt-2">
                    <input type="hidden" name="slug" value={r.slug} />
                    <ConfirmSubmit
                      className="btn btn-danger !px-2 !py-1 !text-[8px]"
                      label="DELETE ROLE"
                      title="DELETE_ROLE.EXE"
                      message={<>Delete custom role <strong>{r.name}</strong>?</>}
                      confirmLabel="DELETE"
                    />
                  </form>
                )}
              </details>
            </li>
          ))}
        </ul>
      </Window>
    </div>
  );
}

function CapabilityMatrix({ selected, prefix }: { selected: Set<string>; prefix: string }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {CAP_GROUPS.map((group) => (
        <fieldset key={group} className="border-2 border-ink bg-surface p-3">
          <legend className="px-1.5 font-pixel text-[8px] text-navy">{group}</legend>
          <div className="mt-1 space-y-2">
            {REVIEWS_CAPABILITIES.filter((c) => c.group === group).map((cap) => (
              <label key={cap.key} htmlFor={`${prefix}-${cap.key}`} className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  id={`${prefix}-${cap.key}`}
                  type="checkbox"
                  name="capabilities"
                  value={cap.key}
                  defaultChecked={selected.has(cap.key)}
                  className="mt-1 h-4 w-4 accent-navy"
                />
                <span>
                  <span className="font-semibold">{cap.label}</span>{" "}
                  <code className="bg-sky/30 px-1 text-[11px]">{cap.key}</code>
                  <span className="block text-xs text-ink/70">{cap.description}</span>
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

  return (
    <div className="space-y-6">
      <Window title="ANONYMITY_GUARD.TXT">
        <p className="text-sm">
          <strong>Strict anonymity guarantee:</strong> Public review intake (<code>reviews.submissions</code>) only supports global mode and schedule
          windows—it never tracks or targets individual students.
        </p>
      </Window>

      {FEATURE_GROUPS.map((group) => (
        <Window key={group} title={`FEATURES · ${group}`}>
          <ul className="space-y-3">
            {REVIEWS_FEATURES.filter((f) => f.group === group).map((def) => {
              const saved = snapshot.features[def.key];
              const mode: FeatureMode = saved?.mode ?? def.defaultMode;
              const style = MODE_STYLE[mode];
              const isPublicOnly = def.key === "reviews.submissions";

              return (
                <li key={def.key} className="border-2 border-ink bg-surface p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 font-pixel text-[8px] ${style.cls}`}>{style.label}</span>
                    <span className="font-pixel text-[10px] text-navy">{def.label.toUpperCase()}</span>
                    <code className="bg-sky/30 px-1.5 text-xs">{def.key}</code>
                    {saved && <span className="ml-auto font-pixel text-[7px] text-acm-dark">CUSTOMIZED</span>}
                  </div>
                  <p className="mt-1 text-sm text-ink/80">{def.description}</p>
                  {saved?.message && <p className="mt-1 font-term text-lg text-ink/75">&gt; message: “{saved.message}”</p>}

                  <details className="mt-3">
                    <summary className="cursor-pointer font-pixel text-[9px] text-navy hover:underline">CONFIGURE</summary>
                    <form action={saveFeaturePolicyAction} className="mt-3 space-y-3 border-t-2 border-ink/15 pt-3">
                      <input type="hidden" name="key" value={def.key} />
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <label htmlFor={`fm-${def.key}`} className="label block">
                            Mode
                          </label>
                          <select id={`fm-${def.key}`} name="mode" defaultValue={mode} className="field mt-1">
                            {FEATURE_MODES.filter((m) => (isPublicOnly ? m === "enabled" || m === "disabled" : true)).map((m) => (
                              <option key={m} value={m}>
                                {MODE_STYLE[m].label} ({m})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor={`fs-${def.key}`} className="label block">
                            Opens at (UTC)
                          </label>
                          <input id={`fs-${def.key}`} name="startsAt" type="datetime-local" defaultValue={toDatetimeLocal(saved?.startsAt ?? null)} className="field mt-1" />
                        </div>
                        <div>
                          <label htmlFor={`fe-${def.key}`} className="label block">
                            Closes at (UTC)
                          </label>
                          <input id={`fe-${def.key}`} name="endsAt" type="datetime-local" defaultValue={toDatetimeLocal(saved?.endsAt ?? null)} className="field mt-1" />
                        </div>
                      </div>

                      {!isPublicOnly && (
                        <fieldset className="border-2 border-ink bg-surface p-2.5">
                          <legend className="px-1 font-pixel text-[8px]">TARGET ADMIN ROLES (OPTIONAL)</legend>
                          <div className="mt-1 flex flex-wrap gap-2 text-xs">
                            {snapshot.roles.map((r) => (
                              <label key={r.slug} className="flex cursor-pointer items-center gap-1.5 border border-ink/30 px-2 py-1">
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
                          Status message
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

                      <button className="btn">SAVE POLICY</button>
                    </form>
                    {saved && (
                      <form action={resetFeaturePolicyAction} className="mt-2">
                        <input type="hidden" name="key" value={def.key} />
                        <ConfirmSubmit
                          label="RESET TO DEFAULT"
                          title="RESET_POLICY.EXE"
                          message={`Reset the "${def.label}" feature policy back to its built-in default? Any custom mode, schedule, or status message will be cleared.`}
                          confirmLabel="RESET POLICY"
                          className="btn btn-ghost !px-3 !py-1 !text-[9px]"
                        />
                      </form>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        </Window>
      ))}

      <Window title={`ACTOR_OVERRIDES (${overrides.length})`}>
        <p className="mb-3 text-sm">Grant or restrict a specific admin or trainer on non-public features.</p>
        <form action={setActorOverrideAction} className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 sm:items-end">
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
            <label htmlFor="ov-type" className="label block">
              Actor type
            </label>
            <select id="ov-type" name="actorType" className="field mt-1">
              <option value="trainer">Trainer</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div>
            <label htmlFor="ov-id" className="label block">
              Person
            </label>
            <select id="ov-id" name="actorId" className="field mt-1">
              <optgroup label="Trainers">
                {trainerRows.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} (trainer)
                  </option>
                ))}
              </optgroup>
              <optgroup label="Admins">
                {adminRows.map((a) => (
                  <option key={a.id} value={a.id}>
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
              <option value="allow">ALLOW</option>
              <option value="deny">DENY</option>
            </select>
          </div>
          <button className="btn">SAVE</button>
        </form>

        {overrides.length === 0 ? (
          <p className="font-term text-lg text-ink/70">&gt; no overrides configured.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/15 text-sm">
            {overrides.map((o) => (
              <li key={`${o.actorType}:${o.actorId}:${o.featureKey}`} className="flex flex-wrap items-center gap-2 py-2">
                <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${o.effect === "allow" ? "bg-phosphor" : "bg-signal text-white"}`}>
                  {o.effect.toUpperCase()}
                </span>
                <code className="bg-sky/30 px-1.5 text-xs">{o.featureKey}</code>
                <span className="font-semibold">
                  {o.actorName} ({o.actorType})
                </span>
                <form action={removeActorOverrideAction} className="ml-auto">
                  <input type="hidden" name="actorType" value={o.actorType} />
                  <input type="hidden" name="actorId" value={o.actorId} />
                  <input type="hidden" name="featureKey" value={o.featureKey} />
                  <ConfirmSubmit
                    label="REMOVE"
                    title="REMOVE_OVERRIDE.EXE"
                    message={`Remove the ${o.effect.toUpperCase()} override on "${o.featureKey}" for ${o.actorName}? They will fall back to the default feature policy.`}
                    confirmLabel="REMOVE OVERRIDE"
                    className="btn btn-danger !px-2 !py-1 !text-[8px]"
                  />
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}

async function InspectorTab({ target, simRole }: { target: string; simRole: string }) {
  const [snapshot, adminRows, trainerRows] = await Promise.all([
    getPolicySnapshot(),
    db.select({ id: admins.id, name: admins.name, email: admins.email }).from(admins).orderBy(asc(admins.name)),
    db.select({ id: trainers.id, name: trainers.name }).from(trainers).where(isNull(trainers.deletedAt)).orderBy(asc(trainers.name)),
  ]);

  let label = "Anonymous student (public)";
  let policy = await publicPolicy();

  if (target.startsWith("admin:")) {
    const id = target.slice(6);
    const [found] = await db.select().from(admins).where(eq(admins.id, id));
    if (found) {
      label = `Admin · ${found.name} (${found.email})`;
      policy = await policyForAdmin(found);
    }
  } else if (target.startsWith("trainer:")) {
    const id = target.slice(8);
    const [found] = await db.select().from(trainers).where(eq(trainers.id, id));
    if (found) {
      label = `Trainer · ${found.name}`;
      policy = await policyForTrainer(found);
    }
  } else if (simRole) {
    label = `Simulated role · ${simRole}`;
    policy = await simulatePolicy({ signedIn: true, roles: [simRole] });
  }

  const report = policy.explainAll(REVIEWS_CAPABILITY_KEYS, REVIEWS_FEATURE_KEYS);

  return (
    <div className="space-y-6">
      <Window title="POLICY_INSPECTOR.EXE">
        <form method="get" action="/admin/policy" className="grid gap-3 sm:grid-cols-3 sm:items-end">
          <input type="hidden" name="tab" value="inspector" />
          <div>
            <label htmlFor="ins-target" className="label block">
              Inspect actor
            </label>
            <select id="ins-target" name="target" defaultValue={target} className="field mt-1">
              <option value="">Anonymous student (public)</option>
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
          <div>
            <label htmlFor="ins-role" className="label block">
              Or simulate role
            </label>
            <select id="ins-role" name="simRole" defaultValue={simRole} className="field mt-1">
              <option value="">(none)</option>
              {snapshot.roles.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <button className="btn">⌕ INSPECT</button>
        </form>
        <p className="mt-3 font-term text-xl text-navy">
          &gt; inspecting: <strong>{label}</strong>
        </p>
      </Window>

      <div className="grid gap-6 lg:grid-cols-2">
        <Window title="EFFECTIVE_FEATURES">
          <ul className="divide-y-2 divide-ink/15 text-sm">
            {REVIEWS_FEATURES.map((f) => {
              const d = report.features[f.key];
              const badge =
                d.access === "full"
                  ? "bg-phosphor text-ink"
                  : d.access === "read_only"
                    ? "bg-amber text-ink"
                    : "bg-signal text-white";
              return (
                <li key={f.key} className="flex flex-wrap items-center gap-2 py-2">
                  <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${badge}`}>{d.access.toUpperCase()}</span>
                  <span className="font-semibold">{f.label}</span>
                  <code className="ml-auto bg-sky/30 px-1.5 text-[11px]">{d.reason}</code>
                </li>
              );
            })}
          </ul>
        </Window>

        <Window title="EFFECTIVE_CAPABILITIES">
          <ul className="divide-y-2 divide-ink/15 text-sm">
            {REVIEWS_CAPABILITIES.map((c) => {
              const d = report.capabilities[c.key];
              return (
                <li key={c.key} className="flex flex-wrap items-center gap-2 py-2">
                  <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${d.allowed ? "bg-phosphor text-ink" : "bg-panel text-ink/60"}`}>
                    {d.allowed ? "ALLOW" : "DENY"}
                  </span>
                  <span className="font-semibold">{c.label}</span>
                  <code className="ml-auto bg-sky/30 px-1.5 text-[11px]">{d.reason}</code>
                </li>
              );
            })}
          </ul>
        </Window>
      </div>
    </div>
  );
}
