"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { type PxlApp } from "@pxl/policy";
import {
  MemberSearchInput,
  POLICY_APP_LABELS as APP_LABELS,
  PolicySection,
  PolicySegmentedControl,
  PolicyStatusDot,
} from "./PolicyPrimitives";

export type InspectedFeatureRow = {
  key: string;
  app: PxlApp;
  label: string;
  access: "full" | "read_only" | "hidden";
  reasonText: string;
};

export type InspectedCapRow = {
  key: string;
  app: PxlApp;
  group: string;
  label: string;
  allowed: boolean;
  reasonText: string;
};

export type InspectedExperimentRow = {
  key: string;
  app: string;
  label: string;
  variant: string;
  enrolled: boolean;
  reasonText: string;
};

export function PolicyInspectorClient({
  initialMode,
  who,
  whoLookupKey,
  manageMemberQuery,
  inspectedLabel,
  assignedRoleNames,
  simAuth,
  simRoles,
  simKind,
  appFilter,
  allRoles,
  allKinds,
  features,
  capabilities,
  experiments,
}: {
  initialMode: "member" | "simulate";
  who: string;
  whoLookupKey: string;
  manageMemberQuery: string | null;
  inspectedLabel: string;
  assignedRoleNames: string[];
  simAuth: string;
  simRoles: string[];
  simKind: string;
  appFilter: PxlApp | "all";
  allRoles: Array<{ slug: string; name: string }>;
  allKinds: Array<{ slug: string; label: string }>;
  features: InspectedFeatureRow[];
  capabilities: InspectedCapRow[];
  experiments: InspectedExperimentRow[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"member" | "simulate">(initialMode);
  const [whoInput, setWhoInput] = useState(who);
  const [selectedWhoKey, setSelectedWhoKey] = useState<string | null>(whoLookupKey || null);
  const [draftAuth, setDraftAuth] = useState(simAuth || "anon");
  const [draftRoles, setDraftRoles] = useState<string[]>(simRoles);
  const [draftKind, setDraftKind] = useState(simKind);
  const [activeApp, setActiveApp] = useState<PxlApp | "all">(appFilter);
  const [search, setSearch] = useState("");
  const [showAllLive, setShowAllLive] = useState(false);
  const [showDeniedCaps, setShowDeniedCaps] = useState(false);

  function pushUrl(params: {
    who?: string;
    simAuth?: string;
    simRoles?: string[];
    simKind?: string;
    app?: PxlApp | "all";
  }) {
    const qs = new URLSearchParams();
    qs.set("section", "policy");
    qs.set("tab", "inspector");
    if (params.who) {
      qs.set("who", params.who);
    } else {
      if (params.simAuth && params.simAuth !== "anon") qs.set("simAuth", params.simAuth);
      else if (params.simAuth === "anon") qs.set("simAuth", "anon");
      if (params.simRoles?.length) qs.set("simRole", params.simRoles.join(","));
      if (params.simKind) qs.set("simKind", params.simKind);
    }
    const nextApp = params.app ?? activeApp;
    if (nextApp !== "all") qs.set("app", nextApp);
    router.push(`/admin?${qs.toString()}`);
  }

  function applySimulation(nextAuth: string, nextRoles: string[], nextKind: string) {
    setDraftAuth(nextAuth);
    setDraftRoles(nextRoles);
    setDraftKind(nextKind);
    pushUrl({ simAuth: nextAuth, simRoles: nextRoles, simKind: nextKind });
  }

  function toggleSimRole(slug: string) {
    const nextAuth = draftAuth === "anon" ? "handle" : draftAuth;
    const nextRoles = draftRoles.includes(slug)
      ? draftRoles.filter((s) => s !== slug)
      : [...draftRoles, slug];
    applySimulation(nextAuth, nextRoles, draftKind);
  }

  const q = search.trim().toLowerCase();

  const scopedFeatures = useMemo(
    () =>
      features.filter((f) => {
        if (activeApp !== "all" && f.app !== activeApp) return false;
        if (q && !(f.label.toLowerCase().includes(q) || f.reasonText.toLowerCase().includes(q))) {
          return false;
        }
        return true;
      }),
    [features, activeApp, q],
  );

  const restrictedFeatures = useMemo(
    () => scopedFeatures.filter((f) => f.access !== "full"),
    [scopedFeatures],
  );
  const liveFeatures = useMemo(
    () => scopedFeatures.filter((f) => f.access === "full"),
    [scopedFeatures],
  );

  const scopedCaps = useMemo(
    () =>
      capabilities.filter((c) => {
        if (activeApp !== "all" && c.app !== activeApp) return false;
        if (
          q &&
          !(
            c.label.toLowerCase().includes(q) ||
            c.group.toLowerCase().includes(q) ||
            c.reasonText.toLowerCase().includes(q)
          )
        ) {
          return false;
        }
        return true;
      }),
    [capabilities, activeApp, q],
  );

  const grantedCaps = useMemo(() => scopedCaps.filter((c) => c.allowed), [scopedCaps]);
  const visibleCaps = showDeniedCaps ? scopedCaps : grantedCaps;

  const scopedExperiments = useMemo(
    () =>
      experiments.filter((e) => {
        if (activeApp !== "all" && e.app !== activeApp) return false;
        if (q && !(e.label.toLowerCase().includes(q) || e.reasonText.toLowerCase().includes(q))) {
          return false;
        }
        return true;
      }),
    [experiments, activeApp, q],
  );

  const presetSlugs = useMemo(() => {
    const set = new Set(allRoles.map((r) => r.slug));
    return {
      hasCommittee: set.has("committee"),
      hasIcpcDirector: set.has("icpc-director"),
      hasIcpcJudge: set.has("icpc-judge"),
    };
  }, [allRoles]);

  return (
    <div className="space-y-5">
      {/* Unified Check Access Bar */}
      <div className="space-y-4 rounded-[2px] border-2 border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <PolicySegmentedControl
            ariaLabel="Inspection mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: "member", label: "Inspect member" },
              { value: "simulate", label: "Simulate persona" },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter results by app"
              value={activeApp}
              onChange={(e) => setActiveApp(e.target.value as PxlApp | "all")}
              className="field w-auto !py-1 text-xs"
            >
              <option value="all">All apps</option>
              <option value="arena">Arena</option>
              <option value="reviews">Reviews</option>
              <option value="ide">IDE</option>
            </select>
            <input
              type="search"
              aria-label="Filter access results"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter results..."
              className="field w-40 !py-1 text-xs"
            />
          </div>
        </div>

        {mode === "member" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              pushUrl({ who: (selectedWhoKey ?? whoInput).trim() });
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <MemberSearchInput
              value={whoInput}
              onChange={(next) => {
                setWhoInput(next);
                setSelectedWhoKey(null);
              }}
              onSelect={(m) => {
                setWhoInput(m.handle ?? m.name);
                setSelectedWhoKey(m.lookupKey);
                pushUrl({ who: m.lookupKey });
              }}
              placeholder="Search member by handle, name, or email..."
            />
            <Button type="submit" variant="primary" size="sm">
              Check
            </Button>
            {manageMemberQuery && (
              <Link
                href={`/admin?section=people&tab=members&q=${encodeURIComponent(manageMemberQuery)}`}
                className="ml-auto text-xs font-medium text-acm-dark hover:underline"
              >
                Manage member roles →
              </Link>
            )}
          </form>
        ) : (
          <div className="space-y-3">
            {/* Quick 1-click persona presets */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-ink/65">Presets:</span>
              <button
                type="button"
                onClick={() => applySimulation("anon", [], "")}
                className="cursor-pointer rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink hover:border-control"
              >
                Anonymous
              </button>
              <button
                type="button"
                onClick={() => applySimulation("signed_in", [], "")}
                className="cursor-pointer rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink hover:border-control"
              >
                Signed-in (no handle)
              </button>
              <button
                type="button"
                onClick={() => applySimulation("handle", [], "")}
                className="cursor-pointer rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink hover:border-control"
              >
                Verified student
              </button>
              {presetSlugs.hasCommittee && (
                <button
                  type="button"
                  onClick={() => applySimulation("handle", ["committee"], "")}
                  className="cursor-pointer rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink hover:border-control"
                >
                  Committee
                </button>
              )}
              {presetSlugs.hasIcpcDirector && (
                <button
                  type="button"
                  onClick={() => applySimulation("handle", ["icpc-director"], "")}
                  className="cursor-pointer rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink hover:border-control"
                >
                  ICPC Director
                </button>
              )}
              {presetSlugs.hasCommittee && presetSlugs.hasIcpcJudge && (
                <button
                  type="button"
                  onClick={() => applySimulation("handle", ["committee", "icpc-judge"], "")}
                  className="cursor-pointer rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink hover:border-control"
                >
                  Committee + Judge
                </button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ins-auth-select" className="block text-xs font-semibold text-title">
                  Sign-in state
                </label>
                <select
                  id="ins-auth-select"
                  value={draftAuth}
                  onChange={(e) => {
                    const nextAuth = e.target.value;
                    applySimulation(nextAuth, nextAuth === "anon" ? [] : draftRoles, draftKind);
                  }}
                  className="field mt-1 w-full !py-1.5 text-xs"
                >
                  <option value="anon">Anonymous visitor</option>
                  <option value="signed_in">Signed-in (no CF handle)</option>
                  <option value="handle">Signed-in + verified CF handle</option>
                </select>
              </div>
              <div>
                <label htmlFor="ins-kind-select" className="block text-xs font-semibold text-title">
                  Member type
                </label>
                <select
                  id="ins-kind-select"
                  value={draftKind}
                  onChange={(e) => applySimulation(draftAuth, draftRoles, e.target.value)}
                  className="field mt-1 w-full !py-1.5 text-xs"
                >
                  <option value="">Any type</option>
                  {allKinds.map((k) => (
                    <option key={k.slug} value={k.slug}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-title">
                Roles <span className="font-normal text-ink/65">(click to combine multiple roles)</span>
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {allRoles.map((r) => {
                  const active = draftRoles.includes(r.slug);
                  return (
                    <button
                      key={r.slug}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleSimRole(r.slug)}
                      className={`cursor-pointer rounded-[2px] border px-2.5 py-1 text-xs transition-colors ${
                        active
                          ? "border-acm bg-acm font-medium text-white"
                          : "border-line-soft bg-panel text-ink hover:border-control"
                      }`}
                    >
                      {r.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Calm 1-line summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3 text-xs">
          <div className="min-w-0 text-ink">
            Viewing as <strong className="text-title">{inspectedLabel}</strong>
            {assignedRoleNames.length > 0 && (
              <span className="text-ink/70"> · {assignedRoleNames.join(", ")}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink/75">
            <span>
              <strong className="text-title">{liveFeatures.length}</strong> live
            </span>
            <span>
              <strong className="text-title">{restrictedFeatures.length}</strong> restricted
            </span>
            <span>
              <strong className="text-title">{grantedCaps.length}</strong>/{scopedCaps.length} permissions
            </span>
          </div>
        </div>
      </div>

      {/* 1. Exception-first Features */}
      <PolicySection
        title={`Restricted or hidden features (${restrictedFeatures.length})`}
        action={
          liveFeatures.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowAllLive((v) => !v)}
              className="cursor-pointer text-xs font-medium text-acm-dark hover:underline"
            >
              {showAllLive ? "Hide live features" : `Show all ${liveFeatures.length} live features`}
            </button>
          ) : undefined
        }
      >
        <ul className="divide-y divide-line-soft">
          {restrictedFeatures.length === 0 ? (
            <li className="px-4 py-3.5 text-xs text-ink/70">
              Nothing restricted — full access to all {liveFeatures.length} features in view.
            </li>
          ) : (
            restrictedFeatures.map((f) => (
              <li
                key={f.key}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs hover:bg-panel/45"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PolicyStatusDot tone={f.access === "read_only" ? "warning" : "danger"} />
                  <span className="truncate font-semibold text-title">{f.label}</span>
                  {activeApp === "all" && (
                    <span className="font-mono text-[11px] text-ink/55">{APP_LABELS[f.app]}</span>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <span className="text-ink/75">{f.reasonText}</span>
                  <Link
                    href={`/admin?section=policy&tab=features&app=${f.app}&edit=${encodeURIComponent(f.key)}`}
                    className="font-medium text-acm-dark hover:underline"
                  >
                    Edit →
                  </Link>
                </div>
              </li>
            ))
          )}
        </ul>
      </PolicySection>

      {showAllLive && liveFeatures.length > 0 && (
        <PolicySection title={`Live features (${liveFeatures.length})`}>
          <ul className="divide-y divide-line-soft">
            {liveFeatures.map((f) => (
              <li
                key={f.key}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-panel/45"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PolicyStatusDot tone="live" size="sm" />
                  <span className="truncate font-medium text-ink">{f.label}</span>
                  {activeApp === "all" && (
                    <span className="font-mono text-[11px] text-ink/55">{APP_LABELS[f.app]}</span>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <span className="text-ink/65">{f.reasonText}</span>
                  <Link
                    href={`/admin?section=policy&tab=features&app=${f.app}&edit=${encodeURIComponent(f.key)}`}
                    className="text-acm-dark hover:underline"
                  >
                    Edit →
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </PolicySection>
      )}

      {/* 2. Admin Permissions */}
      <PolicySection
        title={`Admin permissions (${grantedCaps.length}/${scopedCaps.length})`}
        action={
          <button
            type="button"
            onClick={() => setShowDeniedCaps((v) => !v)}
            className="cursor-pointer text-xs font-medium text-acm-dark hover:underline"
          >
            {showDeniedCaps ? "Show granted only" : "Show denied too"}
          </button>
        }
      >
        {visibleCaps.length === 0 ? (
          <p className="px-4 py-3.5 text-xs text-ink/70">
            Standard member — no admin or staff permissions.
          </p>
        ) : !showDeniedCaps ? (
          <div className="flex flex-wrap gap-2 p-4">
            {visibleCaps.map((c) => (
              <span
                key={c.key}
                title={c.reasonText}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-line-soft bg-panel px-2.5 py-1 text-xs text-ink"
              >
                <span className="font-medium text-title">{c.label}</span>
                <span className="text-[11px] text-ink/60">· {c.reasonText}</span>
              </span>
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-line-soft">
            {visibleCaps.map((c) => (
              <li
                key={c.key}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-panel/45"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PolicyStatusDot tone={c.allowed ? "live" : "muted"} size="sm" />
                  <span className={c.allowed ? "font-semibold text-title" : "text-ink/65"}>
                    {c.label}
                  </span>
                  {activeApp === "all" && (
                    <span className="font-mono text-[11px] text-ink/50">{APP_LABELS[c.app]}</span>
                  )}
                </div>
                <span className="ml-auto text-ink/65">{c.reasonText}</span>
              </li>
            ))}
          </ul>
        )}
      </PolicySection>

      {/* 3. Experiments */}
      {scopedExperiments.length > 0 && (
        <PolicySection title={`Experiments (${scopedExperiments.length})`}>
          <ul className="divide-y divide-line-soft">
            {scopedExperiments.map((e) => (
              <li
                key={e.key}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs hover:bg-panel/45"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PolicyStatusDot tone={e.enrolled ? "live" : "muted"} />
                  <span className="truncate font-semibold text-title">{e.label}</span>
                  <code className="rounded-[2px] bg-panel px-1.5 py-0.5 font-mono text-[11px] text-title">
                    {e.variant}
                  </code>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <span className="text-ink/70">{e.reasonText}</span>
                  <Link
                    href={`/admin?section=policy&tab=experiments&edit=${encodeURIComponent(e.key)}`}
                    className="font-medium text-acm-dark hover:underline"
                  >
                    Edit →
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </PolicySection>
      )}
    </div>
  );
}
