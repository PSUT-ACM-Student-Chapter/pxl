import { eq, or } from "drizzle-orm";
import Link from "next/link";
import { Window } from "@/components/Window";
import { db, users } from "@/db";
import { memberKindsWithUsage } from "@/lib/admin";
import {
  ARENA_CAPABILITIES,
  ARENA_CAPABILITY_KEYS,
  ARENA_FEATURES,
  ARENA_FEATURE_KEYS,
  featureOverridesWithUsers,
  getPolicySnapshot,
  policyForUser,
  rolesWithUsage,
  simulatePolicy,
} from "@/lib/policy";
import { ROLE_COLOR_CHOICES } from "@/lib/policy-catalog";
import { FEATURE_MODES, type FeatureMode } from "@/lib/policy-engine";
import { ConfirmButton } from "../forms";
import {
  deleteRoleAction,
  removeFeatureOverrideAction,
  resetFeaturePolicyAction,
  saveFeaturePolicyAction,
  saveRoleAction,
  setFeatureOverrideAction,
} from "../policy-actions";

const CAP_GROUPS = [...new Set(ARENA_CAPABILITIES.map((c) => c.group))];
const FEATURE_GROUPS = [...new Set(ARENA_FEATURES.map((f) => f.group))];

const MODE_STYLE: Record<FeatureMode, { label: string; cls: string }> = {
  enabled: { label: "LIVE", cls: "bg-phosphor text-ink" },
  targeted: { label: "TARGETED", cls: "bg-sky text-ink" },
  read_only: { label: "READ-ONLY", cls: "bg-amber text-ink" },
  disabled: { label: "OFF", cls: "bg-signal text-white" },
};

function toDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

// ---------------------------------------------------------------------------
// 1. ROLES STUDIO (/admin?section=roles)
// ---------------------------------------------------------------------------

export async function RolesSection() {
  const roleRows = await rolesWithUsage();

  return (
    <div className="space-y-6">
      <Window title="NEW_ROLE.EXE">
        <p className="mb-3 text-sm">
          Roles are reusable bundles of capabilities. Platform features never check role names directly—assign capabilities to a role and grant that
          role to members under{" "}
          <Link href="/admin?section=members" className="underline">
            Members
          </Link>
          .
        </p>
        <form action={saveRoleAction} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="new-role-slug" className="label block">
                Slug
              </label>
              <input id="new-role-slug" name="slug" required pattern="[a-z0-9][a-z0-9_-]{1,31}" placeholder="event-host" className="field mt-1" />
            </div>
            <div>
              <label htmlFor="new-role-name" className="label block">
                Name
              </label>
              <input id="new-role-name" name="name" required maxLength={48} placeholder="Event Host" className="field mt-1" />
            </div>
            <div>
              <label htmlFor="new-role-color" className="label block">
                Badge color
              </label>
              <select id="new-role-color" name="color" defaultValue="bg-sky text-ink" className="field mt-1">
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
              <input id="new-role-priority" name="priority" type="number" min={0} max={999} defaultValue={20} className="field mt-1" />
            </div>
          </div>
          <div>
            <label htmlFor="new-role-desc" className="label block">
              Description
            </label>
            <input id="new-role-desc" name="description" maxLength={200} placeholder="What this role is responsible for" className="field mt-1" />
          </div>

          <CapabilityMatrix selected={new Set()} prefix="new" />

          <button className="btn">✚ CREATE ROLE</button>
        </form>
      </Window>

      <Window title={`ROLES (${roleRows.length})`}>
        <ul className="space-y-4">
          {roleRows.map((r) => {
            const capSet = new Set(r.capabilities);
            return (
              <li key={r.slug} className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-0.5 font-pixel text-[8px] ${r.color}`}>{r.name.toUpperCase()}</span>
                  <code className="bg-beige/60 px-1.5 text-xs">{r.slug}</code>
                  {r.isSystem && <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px]">SYSTEM</span>}
                  {r.isSuper && <span className="bg-signal px-1.5 py-0.5 font-pixel text-[7px] text-white">ALL CAPABILITIES (*)</span>}
                  <span className="font-term text-lg text-ink/75">
                    {r.memberCount} member{r.memberCount === 1 ? "" : "s"} · priority {r.priority}
                  </span>
                  {!r.isSuper && (
                    <span className="font-term text-lg text-ink/75">
                      · {r.capabilities.length} capabilit{r.capabilities.length === 1 ? "y" : "ies"}
                    </span>
                  )}
                </div>
                {r.description && <p className="mt-1 text-sm text-ink/80">{r.description}</p>}

                <details className="mt-3">
                  <summary className="chip">EDIT ROLE &amp; CAPABILITIES</summary>
                  <form action={saveRoleAction} className="mt-3 space-y-4 border-t-2 border-ink/10 pt-3">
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
                      <p className="border-2 border-line bg-beige/60 p-2.5 text-sm">
                        This is a super-admin role and always holds every capability (<code>*</code>) to prevent accidental lockout.
                      </p>
                    ) : (
                      <CapabilityMatrix selected={capSet} prefix={r.slug} />
                    )}

                    <div className="flex flex-wrap items-center gap-3">
                      <button className="btn">SAVE ROLE</button>
                    </div>
                  </form>
                  {!r.isSystem && !r.isSuper && (
                    <form action={deleteRoleAction} className="mt-2">
                      <input type="hidden" name="slug" value={r.slug} />
                      <ConfirmButton message={`Delete custom role "${r.name}"? Assigned members will lose its capabilities.`} className="chip chip-danger">
                        DELETE ROLE
                      </ConfirmButton>
                    </form>
                  )}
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
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {CAP_GROUPS.map((group) => (
        <fieldset key={group} className="border-2 border-line bg-paper p-3">
          <legend className="px-1.5 font-pixel text-[8px] text-title">{group}</legend>
          <div className="mt-1 space-y-2">
            {ARENA_CAPABILITIES.filter((c) => c.group === group).map((cap) => (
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
                  <code className="bg-beige/60 px-1 text-[11px]">{cap.key}</code>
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

// ---------------------------------------------------------------------------
// 2. FEATURES & EXPERIENCES CONTROL CENTER (/admin?section=features)
// ---------------------------------------------------------------------------

export async function FeaturesSection() {
  const [snapshot, kinds, overrides] = await Promise.all([
    getPolicySnapshot(),
    memberKindsWithUsage(),
    featureOverridesWithUsers(),
  ]);

  return (
    <div className="space-y-6">
      <Window title="EXPERIENCE_CONTROL.CFG">
        <p className="text-sm">
          Control every Arena experience from one place: keep it <strong>LIVE</strong>, limit it to a <strong>TARGETED</strong> beta audience (roles,
          member types, or batches), freeze writes in <strong>READ-ONLY</strong> mode, or turn it <strong>OFF</strong> with a custom status message.
          Changes take effect immediately across navigation, search, pages, and server actions.
        </p>
      </Window>

      {FEATURE_GROUPS.map((group) => (
        <Window key={group} title={`EXPERIENCES · ${group}`}>
          <ul className="space-y-3">
            {ARENA_FEATURES.filter((f) => f.group === group).map((def) => {
              const saved = snapshot.features[def.key];
              const mode: FeatureMode = saved?.mode ?? def.defaultMode;
              const defaultAudience = "defaultAudience" in def ? def.defaultAudience : undefined;
              const defaultNavVisible = "navVisible" in def ? def.navVisible : undefined;
              const audience = saved?.audience ?? defaultAudience ?? {};
              const navVisible = saved?.navVisible ?? defaultNavVisible ?? true;
              const style = MODE_STYLE[mode];
              const featOverrides = overrides.filter((o) => o.featureKey === def.key);

              return (
                <li key={def.key} className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 font-pixel text-[8px] ${style.cls}`}>{style.label}</span>
                    <span className="font-pixel text-[10px] text-title">{def.label.toUpperCase()}</span>
                    <code className="bg-beige/60 px-1.5 text-xs">{def.key}</code>
                    {!navVisible && <span className="bg-beige px-1.5 py-0.5 font-pixel text-[7px]">NAV HIDDEN</span>}
                    {saved?.startsAt && <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px]">SCHEDULED</span>}
                    {featOverrides.length > 0 && (
                      <span className="bg-grape px-1.5 py-0.5 font-pixel text-[7px] text-white">
                        {featOverrides.length} OVERRIDE{featOverrides.length === 1 ? "" : "S"}
                      </span>
                    )}
                    {saved && <span className="ml-auto font-pixel text-[7px] text-acm-dark">CUSTOMIZED</span>}
                  </div>
                  <p className="mt-1 text-sm text-ink/80">{def.description}</p>
                  {saved?.message && <p className="mt-1 font-term text-lg text-ink/75">&gt; message: “{saved.message}”</p>}

                  <details className="mt-3">
                    <summary className="chip">CONFIGURE POLICY</summary>
                    <form action={saveFeaturePolicyAction} className="mt-3 space-y-4 border-t-2 border-ink/10 pt-3">
                      <input type="hidden" name="key" value={def.key} />

                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                          <label htmlFor={`fm-${def.key}`} className="label block">
                            Mode
                          </label>
                          <select id={`fm-${def.key}`} name="mode" defaultValue={mode} className="field mt-1">
                            {FEATURE_MODES.map((m) => (
                              <option key={m} value={m}>
                                {MODE_STYLE[m].label} ({m})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor={`fs-${def.key}`} className="label block">
                            Opens at (UTC, optional)
                          </label>
                          <input
                            id={`fs-${def.key}`}
                            name="startsAt"
                            type="datetime-local"
                            defaultValue={toDatetimeLocal(saved?.startsAt ?? null)}
                            className="field mt-1"
                          />
                        </div>
                        <div>
                          <label htmlFor={`fe-${def.key}`} className="label block">
                            Closes at (UTC, optional)
                          </label>
                          <input
                            id={`fe-${def.key}`}
                            name="endsAt"
                            type="datetime-local"
                            defaultValue={toDatetimeLocal(saved?.endsAt ?? null)}
                            className="field mt-1"
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 md:grid-cols-3">
                        <fieldset className="border-2 border-line bg-paper p-2.5">
                          <legend className="px-1 font-pixel text-[8px]">GATE REQUIREMENTS</legend>
                          <div className="mt-1 space-y-1.5 text-sm">
                            <label className="flex items-center gap-2">
                              <input type="checkbox" name="navVisible" defaultChecked={navVisible} className="h-4 w-4 accent-navy" />
                              Show in navigation &amp; search
                            </label>
                            <label className="flex items-center gap-2">
                              <input type="checkbox" name="requiresAuth" defaultChecked={Boolean(audience.requiresAuth)} className="h-4 w-4 accent-navy" />
                              Require signed-in account
                            </label>
                            <label className="flex items-center gap-2">
                              <input type="checkbox" name="requiresHandle" defaultChecked={Boolean(audience.requiresHandle)} className="h-4 w-4 accent-navy" />
                              Require verified CF handle
                            </label>
                          </div>
                        </fieldset>

                        <fieldset className="border-2 border-line bg-paper p-2.5">
                          <legend className="px-1 font-pixel text-[8px]">TARGET ROLES (OPTIONAL)</legend>
                          <div className="mt-1 flex flex-wrap gap-2 text-xs">
                            {snapshot.roles.map((r) => (
                              <label key={r.slug} className="flex cursor-pointer items-center gap-1.5 border border-ink/30 px-2 py-1">
                                <input
                                  type="checkbox"
                                  name="roles"
                                  value={r.slug}
                                  defaultChecked={Boolean(audience.roles?.includes(r.slug))}
                                  className="accent-navy"
                                />
                                {r.name}
                              </label>
                            ))}
                          </div>
                        </fieldset>

                        <fieldset className="border-2 border-line bg-paper p-2.5">
                          <legend className="px-1 font-pixel text-[8px]">TARGET TYPES &amp; BATCHES</legend>
                          <div className="mt-1 flex flex-wrap gap-2 text-xs">
                            {kinds.map((k) => (
                              <label key={k.slug} className="flex cursor-pointer items-center gap-1.5 border border-ink/30 px-2 py-1">
                                <input
                                  type="checkbox"
                                  name="memberKinds"
                                  value={k.slug}
                                  defaultChecked={Boolean(audience.memberKinds?.includes(k.slug))}
                                  className="accent-navy"
                                />
                                {k.label}
                              </label>
                            ))}
                          </div>
                          <input
                            name="batches"
                            defaultValue={audience.batches?.join(", ") ?? ""}
                            placeholder="Batches: 2023, 2024"
                            className="field mt-2 !py-1 text-xs"
                          />
                        </fieldset>
                      </div>

                      <div>
                        <label htmlFor={`fmsg-${def.key}`} className="label block">
                          Status / maintenance message (shown when paused or read-only)
                        </label>
                        <input
                          id={`fmsg-${def.key}`}
                          name="message"
                          maxLength={280}
                          defaultValue={saved?.message ?? ""}
                          placeholder="e.g. Paused during midterm week — back Sunday!"
                          className="field mt-1"
                        />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button className="btn">SAVE FEATURE POLICY</button>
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
                  </details>
                </li>
              );
            })}
          </ul>
        </Window>
      ))}

      <Window title={`USER_OVERRIDES (${overrides.length})`}>
        <p className="mb-3 text-sm">
          Grant a specific member early access to a <strong>TARGETED</strong> or <strong>OFF</strong> feature, or block a specific member from an
          experience. Overrides always take precedence over global audience rules.
        </p>
        <form action={setFeatureOverrideAction} className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_1fr_auto] sm:items-end">
          <div>
            <label htmlFor="ov-feat" className="label block">
              Feature
            </label>
            <select id="ov-feat" name="featureKey" className="field mt-1">
              {ARENA_FEATURES.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label} ({f.key})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ov-who" className="label block">
              Handle or email
            </label>
            <input id="ov-who" name="who" required placeholder="tourist or email@std.psut.edu.jo" className="field mt-1" />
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
          <div>
            <label htmlFor="ov-note" className="label block">
              Note
            </label>
            <input id="ov-note" name="note" maxLength={140} placeholder="Beta tester" className="field mt-1" />
          </div>
          <button className="btn">SAVE</button>
        </form>

        {overrides.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no per-user overrides set.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10 text-sm">
            {overrides.map((o) => (
              <li key={`${o.userId}:${o.featureKey}`} className="flex flex-wrap items-center gap-2 py-2">
                <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${o.effect === "allow" ? "bg-phosphor" : "bg-signal text-white"}`}>
                  {o.effect.toUpperCase()}
                </span>
                <code className="bg-beige/60 px-1.5 text-xs">{o.featureKey}</code>
                <span className="font-semibold">{o.handle ?? o.email}</span>
                {o.note && <span className="text-xs text-ink/75">· {o.note}</span>}
                <form action={removeFeatureOverrideAction} className="ml-auto">
                  <input type="hidden" name="userId" value={o.userId} />
                  <input type="hidden" name="featureKey" value={o.featureKey} />
                  <button className="chip chip-danger">REMOVE</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. POLICY INSPECTOR (/admin?section=inspector)
// ---------------------------------------------------------------------------

export async function InspectorSection({
  who,
  simRole,
  simKind,
  simAuth,
}: {
  who: string;
  simRole: string;
  simKind: string;
  simAuth: string;
}) {
  const [snapshot, kinds] = await Promise.all([getPolicySnapshot(), memberKindsWithUsage()]);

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
    ? await policyForUser(targetUser)
    : simRole || simKind || simAuth
      ? await simulatePolicy({
          signedIn: simAuth !== "anon",
          hasHandle: simAuth === "handle",
          roles: simRole ? [simRole] : [],
          kind: simKind || null,
        })
      : await policyForUser(null);

  if (!targetUser && (simRole || simKind || simAuth)) {
    const parts = [
      simAuth === "anon" ? "Anonymous" : simAuth === "handle" ? "Signed-in + Handle" : "Signed-in (no handle)",
      simRole ? `Role: ${simRole}` : "",
      simKind ? `Type: ${simKind}` : "",
    ].filter(Boolean);
    inspectedLabel = `Simulation · ${parts.join(" · ")}`;
  }

  const report = policy.explainAll(ARENA_CAPABILITY_KEYS, ARENA_FEATURE_KEYS);

  return (
    <div className="space-y-6">
      <Window title="POLICY_INSPECTOR.EXE">
        <p className="mb-3 text-sm">
          Inspect the exact resolved capabilities and feature access for any real member, or simulate a role/visitor combination to verify rules
          before rolling them out.
        </p>
        <form method="get" action="/admin" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 sm:items-end">
          <input type="hidden" name="section" value="inspector" />
          <div className="lg:col-span-2">
            <label htmlFor="ins-who" className="label block">
              Real member (handle or email)
            </label>
            <input id="ins-who" name="who" defaultValue={who} placeholder="Leave blank to simulate below" className="field mt-1" />
          </div>
          <div>
            <label htmlFor="ins-auth" className="label block">
              Simulate state
            </label>
            <select id="ins-auth" name="simAuth" defaultValue={simAuth || "handle"} className="field mt-1">
              <option value="anon">Anonymous visitor</option>
              <option value="signed_in">Signed-in (no handle)</option>
              <option value="handle">Signed-in + CF handle</option>
            </select>
          </div>
          <div>
            <label htmlFor="ins-role" className="label block">
              Simulate role
            </label>
            <select id="ins-role" name="simRole" defaultValue={simRole} className="field mt-1">
              <option value="">(no role)</option>
              {snapshot.roles.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ins-kind" className="label block">
              Simulate type
            </label>
            <select id="ins-kind" name="simKind" defaultValue={simKind} className="field mt-1">
              <option value="">(any type)</option>
              {kinds.map((k) => (
                <option key={k.slug} value={k.slug}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <button className="btn">⌕ INSPECT</button>
        </form>
        <p className="mt-3 font-term text-xl text-acm-dark">
          &gt; inspecting: <strong>{inspectedLabel}</strong>
          {policy.roles.length > 0 && ` · roles: ${policy.roles.map((r) => r.name).join(", ")}`}
        </p>
      </Window>

      <div className="grid gap-6 lg:grid-cols-2">
        <Window title="EFFECTIVE_FEATURES">
          <ul className="divide-y-2 divide-ink/10 text-sm">
            {ARENA_FEATURES.map((f) => {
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
                  <code className="ml-auto bg-beige/60 px-1.5 text-[11px]">{d.reason}</code>
                </li>
              );
            })}
          </ul>
        </Window>

        <Window title="EFFECTIVE_CAPABILITIES">
          <ul className="divide-y-2 divide-ink/10 text-sm">
            {ARENA_CAPABILITIES.map((c) => {
              const d = report.capabilities[c.key];
              return (
                <li key={c.key} className="flex flex-wrap items-center gap-2 py-2">
                  <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${d.allowed ? "bg-phosphor text-ink" : "bg-panel text-ink/60"}`}>
                    {d.allowed ? "ALLOW" : "DENY"}
                  </span>
                  <span className="font-semibold">{c.label}</span>
                  <code className="ml-auto bg-beige/60 px-1.5 text-[11px]">{d.reason}</code>
                </li>
              );
            })}
          </ul>
        </Window>
      </div>
    </div>
  );
}
