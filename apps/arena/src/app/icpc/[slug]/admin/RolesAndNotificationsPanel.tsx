"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { JudgeInviteCard } from "@/components/JudgeInviteCard";
import { RunnerInviteQrCard } from "@/components/RunnerInviteQrCard";
import { Badge, Button } from "@/components/ui";
import { SubTabs } from "@/components/ui/SubTabs";
import { Switch } from "@/components/ui/Switch";
import {
  DEFAULT_ICPC_ROLE_POLICY,
  ICPC_NOTIFICATION_EVENTS,
  ICPC_POLICY_CAPABILITIES,
  ICPC_ROLE_META,
  type IcpcContestRolePolicy,
  type IcpcNotificationEvent,
  type IcpcPolicyCapability,
  type IcpcRoleId,
  type IcpcStaffRole,
} from "@/lib/icpc-roles";
import type { IcpcJudgeInviteAdminView, JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
import type { IcpcRunnerInviteConfig } from "@/lib/icpc-runner-utils";
import type { RolesSubTab } from "@/lib/icpc-studio-flow";
import {
  assignIcpcStaffRoleAction,
  copyJudgesFromContestAction,
  copyStaffFromContestAction,
  removeIcpcStaffRoleAction,
  saveIcpcRolePolicyAction,
  searchUsersForIcpcStaffAction,
  sendIcpcTestNotificationAction,
  type StaffSearchCandidate,
} from "./role-actions";

export type ContestStaffEntry = {
  userId: string;
  role: IcpcStaffRole;
  name: string;
  email: string;
  pushDeviceCount?: number;
};

export type GlobalIcpcPolicyRoleSummary = {
  slug: string;
  name: string;
  color: string;
  isSuper: boolean;
  capabilities: string[];
  memberCount: number;
};

export type PastJudgeContestOption = {
  id: string;
  title: string;
  staffCount?: number;
  judgeCount: number;
};

const STAFF_ROLES: readonly IcpcStaffRole[] = ["admin", "judge", "balloon_runner"];
const ALL_ROLES: readonly IcpcRoleId[] = ["admin", "judge", "balloon_runner", "contestant"];

export function RolesAndNotificationsPanel({
  contestSlug,
  contestTitle,
  contestShortCode,
  baseUrl,
  serverNowMs,
  labs = [],
  initialRunnerInvite = null,
  runnerShareRef = null,
  onRunnerInviteChange,
  isFrozen = false,
  initialJudgeInvite = null,
  onJudgeInviteChange,
  initialJudgeRequests = { pending: [], activeLabPasses: [], activeDomjudgeGrants: [] },
  livePendingJudgeRequests,
  onJudgeRequestDecided,
  onJudgePassRevoked,
  onAllLabPassesRevoked,
  onJudgeStaffRemoved,
  pastJudgeContests = [],
  canGrantDomjudge = false,
  teamCount,
  contestantMemberCount,
  showSubmissionDetails,
  initialStaff,
  onStaffChange,
  initialRolePolicy,
  globalPolicyRoles,
  canManagePolicy,
  rolesLoading = false,
  rolesLoaded = true,
  rolesError = null,
  onRetryRoles,
  onOpenTeamsTab,
}: {
  contestSlug: string;
  contestTitle: string;
  contestShortCode: string;
  baseUrl: string;
  serverNowMs: number;
  labs?: string[];
  initialRunnerInvite?: IcpcRunnerInviteConfig | null;
  runnerShareRef?: string | null;
  onRunnerInviteChange?: (
    next: IcpcRunnerInviteConfig | null,
    nextServerNowMs?: number,
    nextShareRefToken?: string | null,
  ) => void;
  isFrozen?: boolean;
  initialJudgeInvite?: IcpcJudgeInviteAdminView | null;
  onJudgeInviteChange?: (next: IcpcJudgeInviteAdminView) => void;
  initialJudgeRequests?: {
    pending: JudgeRequestItem[];
    activeLabPasses: JudgeRequestItem[];
    activeDomjudgeGrants: JudgeRequestItem[];
  };
  livePendingJudgeRequests?: JudgeRequestItem[];
  onJudgeRequestDecided?: (req: JudgeRequestItem, decision: "approve" | "deny", updated?: JudgeRequestItem) => void;
  onJudgePassRevoked?: (requestId: string) => void;
  onAllLabPassesRevoked?: () => void;
  onJudgeStaffRemoved?: (userId: string) => void;
  pastJudgeContests?: PastJudgeContestOption[];
  canGrantDomjudge?: boolean;
  teamCount: number;
  contestantMemberCount: number;
  showSubmissionDetails: boolean;
  initialStaff: ContestStaffEntry[];
  onStaffChange?: (updater: (prev: ContestStaffEntry[]) => ContestStaffEntry[]) => void;
  initialRolePolicy: IcpcContestRolePolicy;
  globalPolicyRoles: GlobalIcpcPolicyRoleSummary[];
  canManagePolicy: boolean;
  rolesLoading?: boolean;
  rolesLoaded?: boolean;
  rolesError?: string | null;
  onRetryRoles?: () => void;
  onOpenTeamsTab: () => void;
}) {
  const [subTab, setSubTab] = useState<RolesSubTab>("staff");
  const [staff, setStaff] = useState<ContestStaffEntry[]>(initialStaff);
  const [policy, setPolicy] = useState<IcpcContestRolePolicy>(initialRolePolicy);
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify(initialRolePolicy));
  const [roleFilter, setRoleFilter] = useState<"all" | IcpcStaffRole>("all");
  const [copySourceId, setCopySourceId] = useState<string>(pastJudgeContests[0]?.id ?? "");
  const effectiveCopySourceId =
    pastJudgeContests.some((c) => c.id === copySourceId)
      ? copySourceId
      : (pastJudgeContests[0]?.id ?? "");
  const [copyingMode, setCopyingMode] = useState<"all" | "judges" | null>(null);

  // Sync staff when parent updates it (e.g. judge approved in AdminLiveBar while Roles tab is open).
  useEffect(() => {
    const t = setTimeout(() => {
      setStaff(initialStaff);
    }, 0);
    return () => clearTimeout(t);
  }, [initialStaff]);

  function updateStaff(updater: (prev: ContestStaffEntry[]) => ContestStaffEntry[]) {
    setStaff(updater);
    onStaffChange?.(updater);
  }

  // Member search + assignment state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<StaffSearchCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<StaffSearchCandidate | null>(null);
  const [assignRole, setAssignRole] = useState<IcpcStaffRole>("balloon_runner");

  // Feedback & transitions
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!confirmRemoveKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmRemoveKey(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmRemoveKey]);
  const [testingEvent, setTestingEvent] = useState<IcpcNotificationEvent | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isDirty = useMemo(() => JSON.stringify(policy) !== savedSnapshot, [policy, savedSnapshot]);

  // Debounced user search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2 || (selectedCandidate && q === selectedCandidate.email)) {
      const t = setTimeout(() => {
        setSearchResults([]);
        setSearching(false);
      }, 0);
      return () => clearTimeout(t);
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchUsersForIcpcStaffAction(contestSlug, q);
        if (!cancelled && res.ok && res.data) {
          setSearchResults(res.data);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [contestSlug, searchQuery, selectedCandidate]);

  // Group staff entries by person for clean display
  const groupedStaff = useMemo(() => {
    const map = new Map<
      string,
      { userId: string; name: string; email: string; roles: IcpcStaffRole[]; pushDeviceCount: number }
    >();
    for (const entry of staff) {
      const existing = map.get(entry.userId);
      if (existing) {
        if (!existing.roles.includes(entry.role)) existing.roles.push(entry.role);
        existing.pushDeviceCount = Math.max(existing.pushDeviceCount, entry.pushDeviceCount ?? 0);
      } else {
        map.set(entry.userId, {
          userId: entry.userId,
          name: entry.name,
          email: entry.email,
          roles: [entry.role],
          pushDeviceCount: entry.pushDeviceCount ?? 0,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [staff]);

  const pushReadyCount = useMemo(
    () => groupedStaff.filter((p) => p.pushDeviceCount > 0).length,
    [groupedStaff],
  );

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setFlash({ ok: false, text: "Could not copy to clipboard." });
    }
  }

  function buildFullUrl(path: string): string {
    if (typeof window === "undefined") return path;
    return `${window.location.origin}${path}`;
  }

  const roleCounts = useMemo(() => {
    const counts: Record<IcpcStaffRole, number> = { admin: 0, judge: 0, balloon_runner: 0 };
    for (const s of staff) counts[s.role]++;
    return counts;
  }, [staff]);

  const filteredStaff = useMemo(
    () =>
      roleFilter === "all"
        ? groupedStaff
        : groupedStaff.filter((person) => person.roles.includes(roleFilter)),
    [groupedStaff, roleFilter],
  );

  function handleAssignStaff(e: React.FormEvent) {
    e.preventDefault();
    const target = selectedCandidate?.id ?? searchQuery.trim();
    if (!target) {
      setFlash({ ok: false, text: "Search for a member or enter their email first." });
      return;
    }
    setFlash(null);
    startTransition(async () => {
      const res = await assignIcpcStaffRoleAction(contestSlug, {
        userIdOrEmail: target,
        role: assignRole,
      });
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      if (res.data) {
        const added = res.data;
        updateStaff((prev) =>
          prev.some((s) => s.userId === added.userId && s.role === added.role)
            ? prev
            : [...prev, added],
        );
      }
      setSearchQuery("");
      setSelectedCandidate(null);
      setSearchResults([]);
      setFlash({ ok: true, text: res.message ?? "Staff role assigned." });
    });
  }

  function handleRemoveRole(userId: string, role: IcpcStaffRole) {
    setFlash(null);
    startTransition(async () => {
      const res = await removeIcpcStaffRoleAction(contestSlug, { userId, role });
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      updateStaff((prev) => prev.filter((s) => !(s.userId === userId && s.role === role)));
      if (role === "judge") onJudgeStaffRemoved?.(userId);
      setFlash({ ok: true, text: res.message ?? "Staff role removed." });
    });
  }

  function toggleRoleCapability(role: "judge" | "balloon_runner", cap: IcpcPolicyCapability) {
    setPolicy((prev) => {
      const current = prev.roleCapabilities[role];
      const next = current.includes(cap) ? current.filter((c) => c !== cap) : [...current, cap];
      return {
        ...prev,
        roleCapabilities: {
          ...prev.roleCapabilities,
          [role]: next,
        },
      };
    });
  }

  function toggleNotificationRole(event: IcpcNotificationEvent, role: IcpcRoleId) {
    setPolicy((prev) => {
      const current = prev.notifications[event] ?? [];
      const next = current.includes(role)
        ? current.filter((r) => r !== role)
        : [...current, role];
      return {
        ...prev,
        notifications: {
          ...prev.notifications,
          [event]: next,
        },
      };
    });
  }

  function handleSavePolicy() {
    setFlash(null);
    startTransition(async () => {
      const res = await saveIcpcRolePolicyAction(contestSlug, policy);
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      const next = res.data ?? policy;
      setPolicy(next);
      setSavedSnapshot(JSON.stringify(next));
      setFlash({ ok: true, text: res.message ?? "Policy saved." });
    });
  }

  function handleResetDefaults() {
    setPolicy({
      roleCapabilities: {
        judge: [...DEFAULT_ICPC_ROLE_POLICY.roleCapabilities.judge],
        balloon_runner: [...DEFAULT_ICPC_ROLE_POLICY.roleCapabilities.balloon_runner],
      },
      contestantAccess: { ...DEFAULT_ICPC_ROLE_POLICY.contestantAccess },
      notifications: {
        balloons: [...DEFAULT_ICPC_ROLE_POLICY.notifications.balloons],
        submission_reviews: [...DEFAULT_ICPC_ROLE_POLICY.notifications.submission_reviews],
        clarifications: [...DEFAULT_ICPC_ROLE_POLICY.notifications.clarifications],
        print_jobs: [...DEFAULT_ICPC_ROLE_POLICY.notifications.print_jobs],
        domjudge_alerts: [...DEFAULT_ICPC_ROLE_POLICY.notifications.domjudge_alerts],
        contest_announcements: [...DEFAULT_ICPC_ROLE_POLICY.notifications.contest_announcements],
      },
      includeGlobalAdminsInNotifications: DEFAULT_ICPC_ROLE_POLICY.includeGlobalAdminsInNotifications,
    });
  }

  async function handleTestNotification(event: IcpcNotificationEvent, scope: "self" | "recipients") {
    setTestingEvent(event);
    setFlash(null);
    try {
      const res = await sendIcpcTestNotificationAction(contestSlug, { event, scope });
      setFlash({
        ok: res.ok,
        text: res.ok ? (res.message ?? "Test alert sent.") : res.error,
      });
    } finally {
      setTestingEvent(null);
    }
  }

  async function handleCopyStaff(mode: "all" | "judges") {
    if (!effectiveCopySourceId || copyingMode !== null) return;
    setCopyingMode(mode);
    setFlash(null);
    try {
      const res =
        mode === "all"
          ? await copyStaffFromContestAction(contestSlug, effectiveCopySourceId)
          : await copyJudgesFromContestAction(contestSlug, effectiveCopySourceId);
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      const added = res.data?.added ?? [];
      if (added.length > 0) {
        updateStaff((prev) => {
          const existing = new Set(prev.map((s) => `${s.userId}:${s.role}`));
          const next = [...prev];
          for (const item of added) {
            if (!existing.has(`${item.userId}:${item.role}`)) {
              next.push(item);
            }
          }
          return next;
        });
      }
      setFlash({ ok: true, text: res.message ?? "Copied staff." });
    } catch {
      setFlash({ ok: false, text: "Network error — could not copy staff." });
    } finally {
      setCopyingMode(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Feedback banner (sticky so saves at the bottom of the panel remain immediately visible) */}
      {flash && (
        <div
          role={flash.ok ? "status" : "alert"}
          aria-live={flash.ok ? "polite" : "assertive"}
          className={`sticky top-3 z-30 flex flex-wrap items-center justify-between gap-2 border-2 px-4 py-2.5 font-mono text-xs shadow-pixel ${
            flash.ok
              ? "border-emerald-800 bg-emerald-700 text-white"
              : "border-signal bg-signal text-white"
          }`}
        >
          <span className="font-bold">{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      <SubTabs
        label="Roles & Staff sections"
        activeId={subTab}
        onChange={setSubTab}
        tabIdPrefix="roles-tab"
        panelIdPrefix="roles-panel"
        tabs={[
          { id: "staff", icon: "👥", label: "Staff & Invites", count: staff.length },
          {
            id: "permissions",
            icon: "🛡",
            label: "Permissions Matrix",
            badge: isDirty ? <Badge tone="warning">Unsaved</Badge> : undefined,
          },
          {
            id: "notifications",
            icon: "🔔",
            label: "Notification Routing",
            badge: isDirty ? <Badge tone="warning">Unsaved</Badge> : undefined,
          },
        ]}
      />

      {subTab === "staff" && (
      <div id="roles-panel-staff" role="tabpanel" aria-labelledby="roles-tab-staff" className="space-y-5">
      {/* 1. Role Overview Cards */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-2 border-line bg-panel p-4 space-y-2 shadow-[2px_2px_0_0_var(--color-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-ink/70">🛡️ Contest Admins</span>
            <span className="border border-console bg-console px-2 py-0.5 font-mono text-xs font-bold text-paper">
              {roleCounts.admin}
            </span>
          </div>
          <p className="font-term text-sm text-ink/75">{ICPC_ROLE_META.admin.description}</p>
          <p className="font-mono text-[11px] text-ink/60">
            + Global Policy Engine <code className="text-ink">icpc.manage</code>
          </p>
        </div>

        <div className="border-2 border-line bg-panel p-4 space-y-2 shadow-[2px_2px_0_0_var(--color-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-ink/70">⚖️ Judges</span>
            <span className="border border-acm bg-acm/15 px-2 py-0.5 font-mono text-xs font-bold text-acm-dark">
              {roleCounts.judge}
            </span>
          </div>
          <p className="font-term text-sm text-ink/75">{ICPC_ROLE_META.judge.description}</p>
          <Link
            href={`/icpc/${encodeURIComponent(contestSlug)}/judge`}
            className="inline-block font-mono text-[11px] font-bold text-acm-dark hover:underline"
          >
            Open Judge Console →
          </Link>
        </div>

        <div className="border-2 border-line bg-panel p-4 space-y-2 shadow-[2px_2px_0_0_var(--color-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-ink/70">🎈 Balloon Runners</span>
            <span className="border border-amber-500 bg-amber-500/15 px-2 py-0.5 font-mono text-xs font-bold text-amber-800 dark:text-amber-300">
              {roleCounts.balloon_runner}
            </span>
          </div>
          <p className="font-term text-sm text-ink/75">{ICPC_ROLE_META.balloon_runner.description}</p>
          <div className="flex flex-wrap gap-3 font-mono text-[11px] font-bold">
            <Link
              href={`/icpc/${encodeURIComponent(contestSlug)}/balloons`}
              className="text-acm-dark hover:underline"
            >
              Balloon Queue →
            </Link>
            <Link
              href={`/icpc/${encodeURIComponent(contestSlug)}/print-queue`}
              className="text-ink/70 hover:text-ink hover:underline"
            >
              Print Queue →
            </Link>
          </div>
        </div>

        <div className="border-2 border-line bg-panel p-4 space-y-2 shadow-[2px_2px_0_0_var(--color-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-ink/70">🏆 Contestants</span>
            <span className="border border-emerald-600 bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-300">
              {teamCount} {teamCount === 1 ? "team" : "teams"}
            </span>
          </div>
          <p className="font-term text-sm text-ink/75">
            {contestantMemberCount > 0
              ? `${contestantMemberCount} linked Arena member${contestantMemberCount === 1 ? "" : "s"} + desk logins.`
              : ICPC_ROLE_META.contestant.description}
          </p>
          <div className="flex flex-wrap gap-3 font-mono text-[11px] font-bold">
            <button type="button" onClick={onOpenTeamsTab} className="text-acm-dark hover:underline">
              Manage Teams →
            </button>
            <Link
              href={`/icpc/${encodeURIComponent(contestSlug)}`}
              className="text-ink/70 hover:text-ink hover:underline"
            >
              Contest Hub →
            </Link>
          </div>
        </div>
      </section>

      {/* 1a. Judge Onboarding & Approval Gate */}
      <JudgeInviteCard
        contestSlug={contestSlug}
        contestTitle={contestTitle}
        contestShortCode={contestShortCode}
        baseUrl={baseUrl}
        serverNowMs={serverNowMs}
        canGrantDomjudge={canGrantDomjudge}
        initialInvite={initialJudgeInvite}
        initialPendingRequests={initialJudgeRequests.pending}
        initialActiveLabPasses={initialJudgeRequests.activeLabPasses}
        initialActiveDomjudgeGrants={initialJudgeRequests.activeDomjudgeGrants}
        livePendingRequests={livePendingJudgeRequests}
        onInviteChange={onJudgeInviteChange}
        onJudgeDecided={(req, decision, approved) => {
          onJudgeRequestDecided?.(req, decision, approved);
          if (decision === "approve" && approved?.mode === "google" && approved.userId && approved.email && !onJudgeRequestDecided) {
            const added: ContestStaffEntry = {
              userId: approved.userId,
              role: "judge",
              name: approved.displayName,
              email: approved.email,
              pushDeviceCount: 0,
            };
            updateStaff((prev) =>
              prev.some((s) => s.userId === added.userId && s.role === "judge")
                ? prev
                : [...prev, added],
            );
          }
        }}
        onJudgePassRevoked={onJudgePassRevoked}
        onAllLabPassesRevoked={onAllLabPassesRevoked}
      />

      {/* 1b. Volunteer Runner QR Onboarding */}
      <RunnerInviteQrCard
        contestSlug={contestSlug}
        contestTitle={contestTitle}
        baseUrl={baseUrl}
        labs={labs}
        invite={initialRunnerInvite}
        shareRefToken={runnerShareRef}
        onInviteChange={onRunnerInviteChange}
        canManage={true}
        serverNowMs={serverNowMs}
        isFrozen={isFrozen}
      />

      {/* 2. Assign Staff & Roster */}
      <section className="border-2 border-line bg-panel p-5 space-y-5 shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/25 pb-3">
          <div>
            <h2 className="font-pixel text-sm text-title">CONTEST STAFF &amp; VOLUNTEERS</h2>
            <p className="font-term text-sm text-ink/75 mt-0.5">
              Assign Arena members as Contest Admins, Judges, or Balloon Runners for this contest only.
            </p>
          </div>
          {canManagePolicy && (
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/admin?section=roles" className="btn btn-ghost text-xs">
                Policy Engine Roles ↗
              </Link>
              <Link href="/admin?section=features" className="btn btn-ghost text-xs">
                Feature Policies ↗
              </Link>
            </div>
          )}
        </div>

        {/* 1-Click Copy Staff (Admins, Judges & Balloon Runners) from Past Contest */}
        {pastJudgeContests.length > 0 && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 px-4 py-3 ${
              staff.length === 0
                ? "border-acm bg-acm/10"
                : "border-line-soft bg-surface/60"
            }`}
          >
            <div className="space-y-0.5">
              <span className="block font-mono text-xs font-bold uppercase text-title">
                {staff.length === 0
                  ? `♻️ Quick Start: Copy Staff from ${pastJudgeContests[0]?.title ?? "Last Contest"}`
                  : "♻️ Copy Staff from Past Contest"}
              </span>
              <span className="block text-xs text-ink/70">
                Copies admins, judges, and balloon runners (automatically skips competing contestants).
              </span>
            </div>
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              <select
                aria-label="Choose a past contest to copy staff from"
                value={effectiveCopySourceId}
                onChange={(e) => setCopySourceId(e.target.value)}
                className="min-w-0 max-w-full border-2 border-line/50 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink focus:border-acm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                {pastJudgeContests.map((c) => {
                  const totalStaff = c.staffCount ?? c.judgeCount;
                  const detail =
                    c.staffCount !== undefined && c.judgeCount > 0 && c.judgeCount < totalStaff
                      ? `${totalStaff} staff · ${c.judgeCount} ${c.judgeCount === 1 ? "judge" : "judges"}`
                      : c.staffCount !== undefined
                        ? `${totalStaff} staff`
                        : `${c.judgeCount} ${c.judgeCount === 1 ? "judge" : "judges"}`;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.title} ({detail})
                    </option>
                  );
                })}
              </select>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={copyingMode !== null || !effectiveCopySourceId}
                onClick={() => void handleCopyStaff("all")}
              >
                {copyingMode === "all" ? "Copying…" : "Copy All Staff"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={
                  copyingMode !== null ||
                  !effectiveCopySourceId ||
                  (pastJudgeContests.find((c) => c.id === effectiveCopySourceId)?.judgeCount ?? 0) === 0
                }
                onClick={() => void handleCopyStaff("judges")}
              >
                {copyingMode === "judges" ? "Copying…" : "Judges only"}
              </Button>
            </div>
          </div>
        )}

        {/* Assignment Form */}
        <form onSubmit={handleAssignStaff} className="space-y-4 bg-surface/70 border border-line/30 p-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5 space-y-1.5 relative">
              <label className="block font-mono text-[11px] font-bold uppercase text-ink/75">
                1. Find Arena Member (name, email, or CF handle)
              </label>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSelectedCandidate(null);
                }}
                placeholder="Search e.g. Ahmad, @psut.edu.jo, handle…"
                className="w-full border-2 border-line bg-panel px-3 py-2 font-mono text-xs focus:border-acm focus:outline-none"
              />
              {selectedCandidate && (
                <div className="flex items-center justify-between gap-2 border border-acm/50 bg-acm/10 px-2.5 py-1.5 font-mono text-xs">
                  <span className="truncate">
                    Selected: <strong>{selectedCandidate.name}</strong> ({selectedCandidate.email})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCandidate(null);
                      setSearchQuery("");
                    }}
                    className="text-ink/65 hover:text-ink"
                  >
                    ✕
                  </button>
                </div>
              )}
              {searching && (
                <p className="font-mono text-[11px] text-ink/60">Searching members…</p>
              )}
              {!selectedCandidate && searchResults.length > 0 && (
                <ul className="max-h-52 overflow-y-auto border-2 border-line bg-panel divide-y divide-line/20 shadow-pixel">
                  {searchResults.map((cand) => (
                    <li key={cand.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCandidate(cand);
                          setSearchQuery(cand.email);
                          setSearchResults([]);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-acm/10 transition-colors flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-term text-sm font-bold text-title truncate">{cand.name}</p>
                          <p className="font-mono text-[11px] text-ink/65 truncate">{cand.email}</p>
                        </div>
                        {cand.cfHandle && (
                          <span className="shrink-0 border border-line/30 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink/70">
                            {cand.cfHandle}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="lg:col-span-5 space-y-1.5">
              <span className="block font-mono text-[11px] font-bold uppercase text-ink/75">
                2. Choose Contest Role
              </span>
              <div className="grid grid-cols-3 gap-2">
                {STAFF_ROLES.map((r) => {
                  const meta = ICPC_ROLE_META[r];
                  const active = assignRole === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAssignRole(r)}
                      className={`border-2 px-2.5 py-2 text-left transition-colors ${
                        active
                          ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                          : "border-line/35 bg-panel text-ink hover:border-line"
                      }`}
                    >
                      <div className="font-mono text-xs font-bold">
                        {meta.icon} {meta.shortLabel}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="font-term text-xs text-ink/70">{ICPC_ROLE_META[assignRole].description}</p>
            </div>

            <div className="lg:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={pending || !searchQuery.trim()}
                className="btn btn-primary w-full text-xs py-2.5"
              >
                {pending ? "SAVING…" : "+ ASSIGN"}
              </button>
            </div>
          </div>
        </form>

        {/* Staff Roster Filter & Table */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", ...STAFF_ROLES] as const).map((f) => {
                const active = roleFilter === f;
                const count = f === "all" ? groupedStaff.length : roleCounts[f];
                const label =
                  f === "all" ? "All Staff" : `${ICPC_ROLE_META[f].icon} ${ICPC_ROLE_META[f].label}s`;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setRoleFilter(f)}
                    className={`border px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                      active
                        ? "border-line bg-console text-paper"
                        : "border-line/30 bg-surface text-ink/75 hover:border-line hover:text-ink"
                    }`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>
            {groupedStaff.length > 0 &&
              (rolesError ? (
                <div
                  role="alert"
                  className="inline-flex items-center gap-2 border border-signal/50 bg-signal/10 px-2.5 py-1 font-mono text-xs text-rose-800 dark:text-rose-200"
                >
                  <span>{rolesError}</span>
                  {onRetryRoles && (
                    <button type="button" onClick={onRetryRoles} className="font-bold underline">
                      Retry
                    </button>
                  )}
                </div>
              ) : rolesLoading || !rolesLoaded ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="border border-line/35 bg-surface px-2.5 py-1 font-mono text-xs text-ink/70"
                >
                  Checking push…
                </span>
              ) : (
                <span
                  className={`border px-2.5 py-1 font-mono text-xs font-bold ${
                    pushReadyCount === groupedStaff.length
                      ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                      : "border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  }`}
                >
                  🔔 Push Ready: {pushReadyCount} / {groupedStaff.length}
                </span>
              ))}
          </div>

          {filteredStaff.length === 0 ? (
            <div className="border border-dashed border-line/40 bg-surface/50 px-4 py-6 text-center space-y-1">
              <p className="font-mono text-xs font-bold text-title">
                No per-contest staff assigned{roleFilter === "all" ? " yet" : ` as ${ICPC_ROLE_META[roleFilter].label}`}.
              </p>
              <p className="font-term text-sm text-ink/70">
                Use the search box above to add judges, balloon runners, or contest admins.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line/20 border-2 border-line/40 bg-surface/40">
              {filteredStaff.map((person) => (
                <div
                  key={person.userId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-term text-base font-bold text-title truncate">{person.name}</p>
                      {!rolesLoaded && !rolesError ? (
                        <span className="border border-line/30 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink/65">
                          Checking push…
                        </span>
                      ) : person.pushDeviceCount > 0 ? (
                        <span
                          className="border border-emerald-600/50 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800 dark:text-emerald-300"
                          title={`${person.pushDeviceCount} active push device${person.pushDeviceCount === 1 ? "" : "s"}`}
                        >
                          🔔 Push Ready ({person.pushDeviceCount})
                        </span>
                      ) : (
                        <span
                          className="border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300"
                          title="Has not enabled push notifications on a phone or browser yet"
                        >
                          🔕 No Push Yet
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-xs text-ink/65 truncate">{person.email}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {person.roles.map((r) => {
                      const meta = ICPC_ROLE_META[r];
                      const removeKey = `${person.userId}:${r}`;
                      const confirming = confirmRemoveKey === removeKey;
                      return (
                        <span
                          key={r}
                          className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs font-bold ${meta.badgeClass}`}
                        >
                          <span>
                            {meta.icon} {meta.shortLabel}
                          </span>
                          {confirming ? (
                            <>
                              <button
                                type="button"
                                disabled={pending}
                                aria-label={`Confirm revoking ${meta.label} role from ${person.name}`}
                                onClick={() => {
                                  setConfirmRemoveKey(null);
                                  handleRemoveRole(person.userId, r);
                                }}
                                className="ml-1 border border-line bg-signal px-1.5 py-0.5 text-[10px] font-bold text-white hover:brightness-110"
                              >
                                Revoke?
                              </button>
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => setConfirmRemoveKey(null)}
                                className="px-1.5 py-0.5 text-[10px] underline opacity-80 hover:opacity-100"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => setConfirmRemoveKey(removeKey)}
                              className="ml-0.5 opacity-70 hover:opacity-100"
                              title={`Remove ${meta.label} role`}
                              aria-label={`Remove ${meta.label} role from ${person.name}`}
                            >
                              ✕
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Volunteer Quick-Links & One-Click Briefing */}
          <div className="border-2 border-line/35 bg-surface/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-mono text-xs font-bold uppercase text-title">
                  📲 Volunteer &amp; Contestant Quick-Links
                </h3>
                <p className="font-term text-xs text-ink/70">
                  Share these direct links in your volunteer group chat so runners &amp; judges can open their console and enable push alerts in one tap.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const briefing = [
                    `🏁 ${contestTitle} — Contest Links`,
                    `🎈 Balloon Runners (open on phone & enable alerts): ${buildFullUrl(`/icpc/${encodeURIComponent(contestSlug)}/balloons`)}`,
                    `⚖️ Judges Console: ${buildFullUrl(`/icpc/${encodeURIComponent(contestSlug)}/judge`)}`,
                    `🖨️ Lab Print Queue: ${buildFullUrl(`/icpc/${encodeURIComponent(contestSlug)}/print-queue`)}`,
                    `🗺️ Lab Seat Map: ${buildFullUrl(`/icpc/${encodeURIComponent(contestSlug)}/seat-map`)}`,
                    `🏆 Contestant Desk Login: ${buildFullUrl(`/c/${encodeURIComponent(contestShortCode)}`)}`,
                  ].join("\n");
                  void copyText("briefing", briefing);
                }}
                className="btn btn-primary text-xs shrink-0"
              >
                {copiedKey === "briefing" ? "✓ COPIED BRIEFING!" : "📋 COPY VOLUNTEER BRIEFING"}
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { key: "balloons", icon: "🎈", label: "Balloon Queue", path: `/icpc/${encodeURIComponent(contestSlug)}/balloons` },
                { key: "judge", icon: "⚖️", label: "Judge Console", path: `/icpc/${encodeURIComponent(contestSlug)}/judge` },
                { key: "print", icon: "🖨️", label: "Print Queue", path: `/icpc/${encodeURIComponent(contestSlug)}/print-queue` },
                { key: "login", icon: "🏆", label: `Team Login (/c/${contestShortCode})`, path: `/c/${encodeURIComponent(contestShortCode)}` },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 border border-line/30 bg-panel px-3 py-2"
                >
                  <Link
                    href={item.path}
                    target="_blank"
                    className="font-mono text-xs font-bold text-title hover:text-acm hover:underline truncate"
                  >
                    {item.icon} {item.label}
                  </Link>
                  <button
                    type="button"
                    onClick={() => void copyText(item.key, buildFullUrl(item.path))}
                    className="shrink-0 border border-line/30 bg-surface px-2 py-0.5 font-mono text-[10px] font-bold text-ink hover:border-line"
                  >
                    {copiedKey === item.key ? "✓" : "Copy"}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Global Policy Engine Roles Summary */}
          {globalPolicyRoles.length > 0 && (
            <details className="border border-line/30 bg-surface/50 px-4 py-3">
              <summary className="cursor-pointer font-mono text-xs font-bold uppercase text-ink/80 select-none">
                Global Policy Engine Roles with ICPC Access ({globalPolicyRoles.length})
              </summary>
              <p className="mt-2 font-term text-sm text-ink/75">
                Members holding these global Policy Engine roles automatically have the listed ICPC capabilities across all contests.
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {globalPolicyRoles.map((gr) => (
                  <div key={gr.slug} className="border border-line/25 bg-panel p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 font-mono text-xs font-bold ${gr.color}`}>
                        {gr.name}
                      </span>
                      <span className="font-mono text-[11px] text-ink/65">
                        {gr.memberCount} {gr.memberCount === 1 ? "member" : "members"}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] text-ink/70 break-words">
                      {gr.isSuper ? "All capabilities (*)" : gr.capabilities.join(" · ")}
                    </p>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </section>
      </div>
      )}

      {/* 3. Policy Engine Access Matrix */}
      {subTab === "permissions" && (
      <section
        id="roles-panel-permissions"
        role="tabpanel"
        aria-labelledby="roles-tab-permissions"
        className="rounded-[2px] border-[1.5px] border-line-soft bg-panel p-5 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft pb-3">
          <div>
            <h2 className="font-mono text-sm font-bold text-title">Role Access Policy (Policy Engine)</h2>
            <p className="text-xs text-ink/75 mt-0.5">
              Control which Policy Engine capabilities each per-contest role can access, plus what contestants can use.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="btn btn-ghost text-xs"
          >
            Reset Defaults
          </button>
        </div>

        {/* Staff Capabilities Matrix */}
        <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line-soft bg-subtle/70 font-mono text-xs uppercase text-ink/80">
                <th className="px-4 py-3">Policy Engine Capability</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">🛡️ Admin</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">⚖️ Judge</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">🎈 Runner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {ICPC_POLICY_CAPABILITIES.map((cap) => {
                const judgeHas = policy.roleCapabilities.judge.includes(cap.key);
                const runnerHas = policy.roleCapabilities.balloon_runner.includes(cap.key);
                return (
                  <tr key={cap.key} className="hover:bg-subtle/40 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-title">{cap.label}</span>
                        <code className="rounded-[2px] border border-line-soft bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink/70">
                          {cap.key}
                        </code>
                      </div>
                      <p className="text-xs text-ink/70 mt-0.5">{cap.description}</p>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <Badge tone="neutral">ALWAYS</Badge>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <div className="inline-flex justify-center">
                        <Switch
                          checked={judgeHas}
                          ariaLabel={`Grant ${cap.label} to Judges`}
                          onChange={() => toggleRoleCapability("judge", cap.key)}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <div className="inline-flex justify-center">
                        <Switch
                          checked={runnerHas}
                          ariaLabel={`Grant ${cap.label} to Balloon Runners`}
                          onChange={() => toggleRoleCapability("balloon_runner", cap.key)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Contestant Access Controls */}
        <div className="space-y-2.5">
          <h3 className="font-mono text-xs font-bold uppercase text-ink/75">
            🏆 Contestant Access Controls
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[2px] border border-line-soft bg-surface px-4 py-3">
              <Switch
                checked={policy.contestantAccess.allowClarifications}
                label="Clarifications"
                description="Allow contestants to send questions to judges and read judge broadcasts."
                onChange={(next) =>
                  setPolicy((prev) => ({
                    ...prev,
                    contestantAccess: { ...prev.contestantAccess, allowClarifications: next },
                  }))
                }
              />
            </div>

            <div className="rounded-[2px] border border-line-soft bg-surface px-4 py-3">
              <Switch
                checked={policy.contestantAccess.allowPrintQueue}
                label="Lab Code Printing"
                description="Allow contestants to queue source files for physical printing in the lab."
                onChange={(next) =>
                  setPolicy((prev) => ({
                    ...prev,
                    contestantAccess: { ...prev.contestantAccess, allowPrintQueue: next },
                  }))
                }
              />
            </div>

            <div className="rounded-[2px] border border-line-soft bg-surface px-4 py-3">
              <Switch
                checked={policy.contestantAccess.allowScoreboard}
                label="Live Scoreboard Tab"
                description="Allow contestants to view the standings table inside the Contest Hub."
                onChange={(next) =>
                  setPolicy((prev) => ({
                    ...prev,
                    contestantAccess: { ...prev.contestantAccess, allowScoreboard: next },
                  }))
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[2px] border border-line-soft bg-surface px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-title">Submission Details</p>
                <p className="text-xs text-ink/70">
                  Currently <strong>{showSubmissionDetails ? "Enabled" : "Disabled"}</strong> for this contest (also gated by Policy Engine feature <code className="font-mono text-[10px]">icpc_submission_details</code>).
                </p>
              </div>
              {canManagePolicy && (
                <Link href="/admin?section=features" className="btn btn-ghost text-[11px] shrink-0">
                  Policy ↗
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
      )}

      {/* 4. Notification Routing Matrix */}
      {subTab === "notifications" && (
      <section
        id="roles-panel-notifications"
        role="tabpanel"
        aria-labelledby="roles-tab-notifications"
        className="rounded-[2px] border-[1.5px] border-line-soft bg-panel p-5 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft pb-3">
          <div>
            <h2 className="font-mono text-sm font-bold text-title">Notification Routing</h2>
            <p className="text-xs text-ink/75 mt-0.5">
              Choose exactly which roles receive live push &amp; in-app notifications for each contest event.
            </p>
          </div>
          <div className="rounded-[2px] border border-line-soft bg-surface px-3 py-2">
            <Switch
              size="sm"
              checked={policy.includeGlobalAdminsInNotifications}
              label="Include Global Site Admins"
              description="Route Admin alerts to all site admins too"
              onChange={(next) =>
                setPolicy((prev) => ({ ...prev, includeGlobalAdminsInNotifications: next }))
              }
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line-soft bg-subtle/70 font-mono text-xs uppercase text-ink/80">
                <th className="px-4 py-3">Contest Event</th>
                {ALL_ROLES.map((r) => (
                  <th key={r} className="px-3 py-3 text-center whitespace-nowrap">
                    {ICPC_ROLE_META[r].icon} {ICPC_ROLE_META[r].shortLabel}
                  </th>
                ))}
                <th className="px-3 py-3 text-right whitespace-nowrap">Test</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {ICPC_NOTIFICATION_EVENTS.map((evt) => {
                const enabledRoles = policy.notifications[evt.key] ?? [];
                return (
                  <tr key={evt.key} className="hover:bg-subtle/40 transition-colors">
                    <td className="px-4 py-3">
                      <p className="text-sm font-semibold text-title">
                        <span className="mr-1.5" aria-hidden="true">{evt.icon}</span>
                        {evt.label}
                      </p>
                      <p className="text-xs text-ink/70 mt-0.5">{evt.description}</p>
                    </td>
                    {ALL_ROLES.map((r) => {
                      const applicable = evt.applicableRoles.includes(r);
                      if (!applicable) {
                        return (
                          <td key={r} className="px-3 py-3 text-center font-mono text-xs text-ink/30">
                            —
                          </td>
                        );
                      }
                      const checked = enabledRoles.includes(r);
                      return (
                        <td key={r} className="px-3 py-3 text-center">
                          <div className="inline-flex justify-center">
                            <Switch
                              checked={checked}
                              ariaLabel={`Notify ${ICPC_ROLE_META[r].label}s for ${evt.label}`}
                              onChange={() => toggleNotificationRole(evt.key, r)}
                            />
                          </div>
                        </td>
                      );
                    })}
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      {evt.key !== "contest_announcements" ? (
                        <button
                          type="button"
                          disabled={testingEvent !== null}
                          onClick={() => void handleTestNotification(evt.key, "self")}
                          className="btn btn-ghost text-[11px] px-2.5 py-1"
                          title="Send a test alert to your own device"
                        >
                          {testingEvent === evt.key ? "…" : "🔔 Ping Me"}
                        </button>
                      ) : (
                        <span className="font-mono text-[10px] text-ink/45">In-hub</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {/* Save Bar (visible whenever editing Permissions/Notifications or when unsaved changes exist) */}
      {(subTab !== "staff" || isDirty) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-[1.5px] px-4 py-3 transition-colors ${
            isDirty
              ? "border-acm bg-acm/10"
              : "border-line-soft bg-surface"
          }`}
        >
          <p className="font-mono text-xs text-ink/80">
            {isDirty
              ? "● You have unsaved role access or notification routing changes."
              : "✓ Role access & notification routing policy is up to date."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {isDirty && (
              <button
                type="button"
                disabled={pending}
                onClick={() => setPolicy(JSON.parse(savedSnapshot) as IcpcContestRolePolicy)}
                className="btn btn-ghost text-xs"
              >
                Discard
              </button>
            )}
            <button
              type="button"
              disabled={pending || !isDirty}
              onClick={handleSavePolicy}
              className="btn btn-primary text-xs"
            >
              {pending ? "SAVING…" : "SAVE ROLES & NOTIFICATION POLICY"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
