"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { dateTimeFmt } from "@/components/format";
import { PendingJudgeRequestRow } from "@/components/PendingJudgeRequestRow";
import { QrCode } from "@/components/QrCode";
import {
  buildJudgeJoinUrl,
  isJudgeInviteActive,
  type IcpcJudgeInviteAdminView,
  type JudgeInviteExpiryPreset,
  type JudgeRequestItem,
} from "@/lib/icpc-judge-invite-utils";
import {
  assignIcpcStaffRoleAction,
  decideJudgeRequestAction,
  removeIcpcStaffRoleAction,
  revokeAllLabJudgePassesAction,
  revokeJudgePassAction,
  searchUsersForIcpcStaffAction,
  toggleJudgeDelegationPolicyAction,
  upsertJudgeInviteAction,
  type StaffSearchCandidate,
  type UpsertJudgeInviteInput,
} from "@/app/icpc/[slug]/admin/role-actions";
import { decideJudgeRequestFromConsoleAction } from "@/app/icpc/[slug]/judge/actions";

export type JudgeRosterMember = {
  userId: string;
  name: string;
  email: string;
};

type ShareTab = "share" | "approvals" | "roster";

const EXPIRY_PRESETS: ReadonlyArray<{ value: JudgeInviteExpiryPreset; label: string }> = [
  { value: "1h", label: "1 hour" },
  { value: "2h", label: "2 hours" },
  { value: "6h", label: "6 hours" },
  { value: "contest_end", label: "Until contest end" },
  { value: "none", label: "No expiry" },
];

function PolicySwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center border-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-acm ${
        disabled
          ? "cursor-not-allowed border-line/20 bg-surface opacity-45"
          : checked
            ? "cursor-pointer border-line bg-acm"
            : "cursor-pointer border-line/50 bg-surface hover:border-line"
      }`}
    >
      <span
        className={`inline-block h-3 w-3 border border-line/40 transition-transform ${
          checked ? "translate-x-4 bg-white" : "translate-x-0.5 bg-ink/50"
        }`}
      />
    </button>
  );
}

/**
 * Easy, serious Share & Delegate Judges modal for the Judge Console.
 * Unifies:
 *  - 1-click Share Link / QR / Room Code / WhatsApp-Discord Invite Message
 *  - 1-click Policy Engine delegation switch (`icpc.judge.delegate`)
 *  - Pending judge request approvals & active Lab PC passes
 *  - Direct Arena judge roster search & assignment
 */
export function JudgeShareDelegatePanel({
  open,
  onClose,
  contestSlug,
  contestTitle,
  baseUrl,
  serverNowMs,
  canManage,
  canDelegateJudges,
  canManagePolicy,
  canApproveJudges,
  canGrantDomjudge,
  judgesCanDelegatePolicy,
  onJudgesCanDelegatePolicyChange,
  invite,
  onInviteChange,
  pendingRequests,
  onPendingRequestsChange,
  activeLabPasses,
  onActiveLabPassesChange,
  judgeStaff,
  onJudgeStaffChange,
}: {
  open: boolean;
  onClose: () => void;
  contestSlug: string;
  contestTitle: string;
  baseUrl: string;
  serverNowMs: number;
  canManage: boolean;
  canDelegateJudges: boolean;
  canManagePolicy: boolean;
  canApproveJudges: boolean;
  canGrantDomjudge: boolean;
  judgesCanDelegatePolicy: boolean;
  onJudgesCanDelegatePolicyChange: (next: boolean) => void;
  invite: IcpcJudgeInviteAdminView | null;
  onInviteChange: (next: IcpcJudgeInviteAdminView) => void;
  pendingRequests: JudgeRequestItem[];
  onPendingRequestsChange: (updater: (prev: JudgeRequestItem[]) => JudgeRequestItem[]) => void;
  activeLabPasses: JudgeRequestItem[];
  onActiveLabPassesChange: (updater: (prev: JudgeRequestItem[]) => JudgeRequestItem[]) => void;
  judgeStaff: JudgeRosterMember[];
  onJudgeStaffChange: (updater: (prev: JudgeRosterMember[]) => JudgeRosterMember[]) => void;
}) {
  const [tab, setTab] = useState<ShareTab>(() =>
    canDelegateJudges ? "share" : "approvals",
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [projectorOpen, setProjectorOpen] = useState(false);
  const [passcodeOpen, setPasscodeOpen] = useState(false);
  const [passcodeDraft, setPasscodeDraft] = useState("");
  const [domjudgeOverrideMap, setDomjudgeOverrideMap] = useState<Record<string, boolean>>({});
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<StaffSearchCandidate[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [liveNowMs, setLiveNowMs] = useState(serverNowMs);
  const [pending, startTransition] = useTransition();
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clockBaseRef = useRef<{ serverMs: number; clientMs: number } | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Keep invite expiry status fresh while modal is open without calling Date.now() in render
  useEffect(() => {
    clockBaseRef.current = { serverMs: serverNowMs, clientMs: Date.now() };
    const syncId = setTimeout(() => setLiveNowMs(serverNowMs), 0);
    if (!open) return () => clearTimeout(syncId);
    const interval = setInterval(() => {
      const base = clockBaseRef.current;
      if (!base) return;
      setLiveNowMs(base.serverMs + Math.max(0, Date.now() - base.clientMs));
    }, 30_000);
    return () => {
      clearTimeout(syncId);
      clearInterval(interval);
    };
  }, [open, serverNowMs]);

  // Reset transient confirmation/overlay state whenever the modal closes or delegation is revoked
  useEffect(() => {
    if (!open) {
      const t = setTimeout(() => {
        setProjectorOpen(false);
        setFlash(null);
        setPasscodeOpen(false);
        setPasscodeDraft("");
        setConfirmRevokeAll(false);
        setConfirmRemoveId(null);
      }, 0);
      return () => clearTimeout(t);
    }
    if (!canDelegateJudges && projectorOpen) {
      const t = setTimeout(() => setProjectorOpen(false), 0);
      return () => clearTimeout(t);
    }
  }, [open, canDelegateJudges, projectorOpen]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (projectorOpen) setProjectorOpen(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, projectorOpen, onClose]);

  const minSearchChars = canManage ? 2 : 3;

  useEffect(() => {
    if (!open || !canDelegateJudges || tab !== "roster") return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < minSearchChars) {
      const t = setTimeout(() => {
        setSearchResults([]);
        setSearchError(null);
        setHasSearched(false);
        setSearching(false);
      }, 0);
      return () => clearTimeout(t);
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await searchUsersForIcpcStaffAction(contestSlug, trimmed);
        if (cancelled) return;
        if (res.ok && res.data) {
          setSearchResults(res.data);
          setHasSearched(true);
        } else if (!res.ok) {
          setSearchResults([]);
          setSearchError(res.error);
          setHasSearched(true);
        }
      } catch {
        if (!cancelled) {
          setSearchResults([]);
          setSearchError("Network error while searching members.");
          setHasSearched(true);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, canDelegateJudges, tab, searchQuery, contestSlug, minSearchChars]);

  if (!open) return null;

  const effectiveTab: ShareTab = !canDelegateJudges ? "approvals" : tab;
  const active = isJudgeInviteActive(invite, liveNowMs);
  const origin = baseUrl || (typeof window !== "undefined" ? window.location.origin : "");
  const cleanOrigin = origin.replace(/\/+$/, "");
  const joinUrl = invite ? buildJudgeJoinUrl(cleanOrigin, contestSlug, invite.code) : "";
  const hubUrl = `${cleanOrigin}/judge`;

  const inviteMessage = invite
    ? [
        `ICPC Judge Access — ${contestTitle}`,
        `Direct link: ${joinUrl}`,
        `Or open ${hubUrl} and enter Room Code: ${invite.formattedRoomCode}`,
        invite.hasPasscode ? "(Room passcode required — ask the organizer.)" : null,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  async function copyText(key: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setFlash({ ok: false, text: "Clipboard unavailable — copy the code manually." });
    }
  }

  function mutateInvite(input: UpsertJudgeInviteInput) {
    setFlash(null);
    startTransition(async () => {
      const res = await upsertJudgeInviteAction(contestSlug, input);
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      if (res.data) onInviteChange(res.data);
      if (input.passcodeAction === "set" || input.passcodeAction === "clear") {
        setPasscodeOpen(false);
        setPasscodeDraft("");
      }
      setFlash({ ok: true, text: res.message ?? "Judge invite updated." });
    });
  }

  function handleTogglePolicyDelegation(next: boolean) {
    setFlash(null);
    startTransition(async () => {
      const res = await toggleJudgeDelegationPolicyAction(contestSlug, next);
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      if (res.data) {
        onJudgesCanDelegatePolicyChange(res.data.judgesCanDelegate);
      }
      setFlash({ ok: true, text: res.message ?? "Policy Engine updated." });
    });
  }

  function handleDecideRequest(req: JudgeRequestItem, decision: "approve" | "deny") {
    setFlash(null);
    const grantDomjudge =
      req.mode === "google" && canGrantDomjudge
        ? (domjudgeOverrideMap[req.id] ?? req.grantDomjudge)
        : false;
    startTransition(async () => {
      const res = canDelegateJudges
        ? await decideJudgeRequestAction(contestSlug, { requestId: req.id, decision, grantDomjudge })
        : await decideJudgeRequestFromConsoleAction(contestSlug, {
            requestId: req.id,
            decision,
            grantDomjudge,
          });
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      onPendingRequestsChange((prev) => prev.filter((r) => r.id !== req.id));
      if (decision === "approve") {
        const resData = "data" in res ? res.data : undefined;
        const updatedReq =
          resData && typeof resData === "object" && "request" in resData
            ? (resData.request as JudgeRequestItem | undefined)
            : undefined;
        if (updatedReq && updatedReq.mode === "lab_pass") {
          onActiveLabPassesChange((prev) => [updatedReq, ...prev.filter((p) => p.id !== updatedReq.id)]);
        } else if (updatedReq && updatedReq.userId && updatedReq.email) {
          onJudgeStaffChange((prev) =>
            prev.some((s) => s.userId === updatedReq.userId)
              ? prev
              : [...prev, { userId: updatedReq.userId!, name: updatedReq.displayName, email: updatedReq.email! }],
          );
        }
      }
      setFlash({ ok: true, text: res.message ?? (decision === "approve" ? "Approved." : "Denied.") });
    });
  }

  function handleRevokePass(requestId: string) {
    setFlash(null);
    startTransition(async () => {
      const res = await revokeJudgePassAction(contestSlug, { requestId });
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      onActiveLabPassesChange((prev) => prev.filter((p) => p.id !== requestId));
      setFlash({ ok: true, text: res.message ?? "Lab pass revoked." });
    });
  }

  function handleRevokeAllLabPasses() {
    setFlash(null);
    startTransition(async () => {
      const res = await revokeAllLabJudgePassesAction(contestSlug);
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      onActiveLabPassesChange(() => []);
      setConfirmRevokeAll(false);
      setFlash({ ok: true, text: res.message ?? "Revoked all active lab passes." });
    });
  }

  function handleAssignJudge(candidate: StaffSearchCandidate) {
    setFlash(null);
    startTransition(async () => {
      const res = await assignIcpcStaffRoleAction(contestSlug, {
        userIdOrEmail: candidate.id,
        role: "judge",
      });
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      if (res.data) {
        onJudgeStaffChange((prev) =>
          prev.some((m) => m.userId === res.data!.userId)
            ? prev
            : [...prev, { userId: res.data!.userId, name: res.data!.name, email: res.data!.email }],
        );
      }
      setSearchQuery("");
      setSearchResults([]);
      setFlash({ ok: true, text: res.message ?? "Judge added." });
    });
  }

  function handleRemoveJudge(userId: string) {
    setFlash(null);
    startTransition(async () => {
      const res = await removeIcpcStaffRoleAction(contestSlug, { userId, role: "judge" });
      if (!res.ok) {
        setFlash({ ok: false, text: res.error });
        return;
      }
      onJudgeStaffChange((prev) => prev.filter((m) => m.userId !== userId));
      setConfirmRemoveId(null);
      setFlash({ ok: true, text: res.message ?? "Removed judge." });
    });
  }

  const assignedJudgeIds = new Set(judgeStaff.map((j) => j.userId));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share and delegate judge access"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col border-2 border-line bg-panel text-ink shadow-pixel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-line bg-surface px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-pixel text-xs text-title tracking-wider uppercase">
              Share &amp; Delegate Judges
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-ink/70 truncate">
              {contestTitle} · Invite judges via link, QR, or Room Code, or manage Policy Engine delegation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Share and Delegate panel"
            className="h-8 shrink-0 border-2 border-line/50 bg-panel px-2.5 font-mono text-xs font-bold hover:border-line"
          >
            ✕ Close
          </button>
        </div>

        {/* Navigation tabs */}
        <div
          role="tablist"
          aria-label="Share and delegate sections"
          className="flex flex-wrap items-center gap-1 border-b border-line/25 bg-surface/60 px-4 py-2 font-mono text-xs"
        >
          {canDelegateJudges && (
            <button
              id="judge-share-tab-share"
              type="button"
              role="tab"
              aria-selected={effectiveTab === "share"}
              aria-controls="judge-share-panel-share"
              onClick={() => setTab("share")}
              className={`border-2 px-3 py-1.5 font-bold transition-colors ${
                effectiveTab === "share"
                  ? "border-line bg-acm text-white"
                  : "border-line/30 bg-panel text-ink/80 hover:border-line"
              }`}
            >
              Share Link &amp; Policy
            </button>
          )}
          {(canDelegateJudges || canApproveJudges) && (
            <button
              id="judge-share-tab-approvals"
              type="button"
              role="tab"
              aria-selected={effectiveTab === "approvals"}
              aria-controls="judge-share-panel-approvals"
              onClick={() => setTab("approvals")}
              className={`inline-flex items-center gap-1.5 border-2 px-3 py-1.5 font-bold transition-colors ${
                effectiveTab === "approvals"
                  ? "border-line bg-acm text-white"
                  : "border-line/30 bg-panel text-ink/80 hover:border-line"
              }`}
            >
              <span>Requests &amp; Passes</span>
              {pendingRequests.length > 0 && (
                <span className="bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-slate-950">
                  {pendingRequests.length}
                </span>
              )}
            </button>
          )}
          {canDelegateJudges && (
            <button
              id="judge-share-tab-roster"
              type="button"
              role="tab"
              aria-selected={effectiveTab === "roster"}
              aria-controls="judge-share-panel-roster"
              onClick={() => setTab("roster")}
              className={`inline-flex items-center gap-1.5 border-2 px-3 py-1.5 font-bold transition-colors ${
                effectiveTab === "roster"
                  ? "border-line bg-acm text-white"
                  : "border-line/30 bg-panel text-ink/80 hover:border-line"
              }`}
            >
              <span>Assigned Judges</span>
              <span className="border border-current/30 px-1 text-[10px]">{judgeStaff.length}</span>
            </button>
          )}
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {flash && (
            <div
              role="status"
              className={`flex items-center justify-between gap-2 border-2 px-3 py-2 font-mono text-xs ${
                flash.ok
                  ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
                  : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
              }`}
            >
              <span>{flash.text}</span>
              <button type="button" onClick={() => setFlash(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {/* TAB 1: SHARE LINK, QR, ROOM CODE & POLICY ENGINE DELEGATION */}
          {effectiveTab === "share" && canDelegateJudges && (
            <div
              id="judge-share-panel-share"
              role="tabpanel"
              aria-labelledby="judge-share-tab-share"
              className="space-y-4"
            >
              {/* Quick Share Card */}
              <section className="border-2 border-line/60 bg-surface p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/20 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                        Judge Invite Link, QR &amp; Room Code
                      </h3>
                      <span
                        className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          active
                            ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                            : "border-line/30 bg-panel text-ink/65"
                        }`}
                      >
                        {active ? "Active" : invite?.enabled ? "Expired" : "Paused"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-ink/70">
                      Every incoming judge still requires one-click approval before seeing submissions.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                    {!active ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => mutateInvite({ action: "enable", expiryPreset: "2h" })}
                        className="border-2 border-line bg-acm px-3 py-1.5 font-bold text-white hover:opacity-90 disabled:opacity-50"
                      >
                        Enable Judge Invite
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => mutateInvite({ action: "rotate" })}
                          className="border border-line/50 bg-panel px-2.5 py-1 font-semibold hover:border-line disabled:opacity-50"
                          title="Generate a fresh link and room code, invalidating the previous one"
                        >
                          Rotate Code
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => mutateInvite({ action: "disable" })}
                          className="border border-signal/70 bg-panel px-2.5 py-1 font-semibold text-rose-800 dark:text-rose-200 hover:bg-signal/10 disabled:opacity-50"
                        >
                          Pause
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {active && invite ? (
                  <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
                    {/* Vector QR */}
                    <div className="flex flex-col items-center gap-2 border border-line/25 bg-panel p-3">
                      <QrCode
                        value={joinUrl}
                        size={140}
                        label={`QR code to join ${contestTitle} as Judge`}
                      />
                      <button
                        type="button"
                        onClick={() => setProjectorOpen(true)}
                        className="w-full border border-line/40 bg-surface px-2 py-1 font-mono text-[11px] font-bold hover:border-line"
                      >
                        Project Fullscreen
                      </button>
                    </div>

                    {/* Copyable Room Code + Direct Share Buttons */}
                    <div className="space-y-3 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 border border-line/30 bg-panel px-3 py-2.5">
                        <div>
                          <span className="block font-mono text-[10px] font-bold uppercase text-ink/60">
                            6-Char Room Code (open {hubUrl.replace(/^https?:\/\//, "")})
                          </span>
                          <span className="font-mono text-2xl font-black tracking-[0.2em] text-title">
                            {invite.formattedRoomCode}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyText("code", invite.formattedRoomCode)}
                          className="border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold hover:border-line"
                        >
                          {copiedKey === "code" ? "Copied ✓" : "Copy Code"}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <button
                          type="button"
                          onClick={() => void copyText("msg", inviteMessage)}
                          className="border-2 border-line bg-acm px-3 py-1.5 font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                        >
                          {copiedKey === "msg" ? "Invite Copied ✓" : "Copy Invite Message"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyText("link", joinUrl)}
                          className="border-2 border-line/60 bg-panel px-3 py-1.5 font-bold text-ink hover:border-line"
                        >
                          {copiedKey === "link" ? "Link Copied ✓" : "Copy Direct Link"}
                        </button>
                        <select
                          aria-label="Invite expiry preset"
                          disabled={pending}
                          defaultValue=""
                          onChange={(e) => {
                            const preset = e.target.value as JudgeInviteExpiryPreset | "";
                            if (preset) mutateInvite({ action: "update", expiryPreset: preset });
                            e.currentTarget.value = "";
                          }}
                          className="h-9 border border-line/40 bg-panel px-2 font-mono text-xs text-ink"
                        >
                          <option value="" disabled>
                            {invite.expiresAt
                              ? `Expires ${dateTimeFmt.format(new Date(invite.expiresAt))}`
                              : "Expiry: No expiry"}
                          </option>
                          {EXPIRY_PRESETS.map((p) => (
                            <option key={p.value} value={p.value}>
                              Set expiry: {p.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <p className="break-all font-mono text-[11px] text-ink/60">{joinUrl}</p>
                    </div>
                  </div>
                ) : (
                  <p className="font-mono text-xs text-ink/70">
                    Enable the judge invite to generate a shareable link, scannable QR code, and 6-character Room Code for laptops and shared lab PCs.
                  </p>
                )}

                {/* Onboarding Controls */}
                <div className="grid gap-2.5 border-t border-line/20 pt-3 sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-3 border border-line/20 bg-panel px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-title">External Alumni / Faculty</p>
                      <p className="text-[11px] text-ink/65">Allow non-PSUT Google accounts to request judge access.</p>
                    </div>
                    <PolicySwitch
                      checked={invite?.allowExternalGuests ?? true}
                      disabled={pending}
                      label="Allow external alumni and faculty guests"
                      onChange={(next) => mutateInvite({ action: "update", allowExternalGuests: next })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 border border-line/20 bg-panel px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-title">Shared Lab PC Passes</p>
                      <p className="text-[11px] text-ink/65">Temporary contest-scoped judge session without Google login.</p>
                    </div>
                    <PolicySwitch
                      checked={invite?.allowLabPass ?? true}
                      disabled={pending}
                      label="Allow shared Lab PC temporary judge passes"
                      onChange={(next) => mutateInvite({ action: "update", allowLabPass: next })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 border border-line/20 bg-panel px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-title">Room Passcode Gate</p>
                      <p className="text-[11px] text-ink/65">
                        {invite?.hasPasscode
                          ? "Passcode required before submitting requests."
                          : "Optional extra secret word for the judge room."}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => setPasscodeOpen((v) => !v)}
                        className="border border-line/50 bg-surface px-2 py-1 font-bold hover:border-line"
                      >
                        {invite?.hasPasscode ? "Change" : "Set"}
                      </button>
                      {invite?.hasPasscode && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => mutateInvite({ action: "update", passcodeAction: "clear" })}
                          className="border border-signal/60 bg-surface px-2 py-1 font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/10"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 border border-line/20 bg-panel px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-title">Judges Can Approve Requests</p>
                      <p className="text-[11px] text-ink/65">Let signed-in judges approve incoming requests in queue.</p>
                    </div>
                    <PolicySwitch
                      checked={invite?.allowJudgeApprovals ?? false}
                      disabled={pending}
                      label="Let signed-in judges approve incoming requests"
                      onChange={(next) => mutateInvite({ action: "update", allowJudgeApprovals: next })}
                    />
                  </div>

                  {canGrantDomjudge && (
                    <div className="flex items-center justify-between gap-3 border border-line/20 bg-panel px-3 py-2 sm:col-span-2">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-bold text-title">Default DOMjudge Jury Grant</p>
                        <p className="text-[11px] text-ink/65">
                          Pre-check temporary DOMjudge jury access when approving Google-verified judges.
                        </p>
                      </div>
                      <PolicySwitch
                        checked={invite?.grantDomjudge ?? false}
                        disabled={pending}
                        label="Include DOMjudge jury grant by default"
                        onChange={(next) => mutateInvite({ action: "update", grantDomjudge: next })}
                      />
                    </div>
                  )}
                </div>

                {passcodeOpen && (
                  <div className="flex flex-wrap items-center gap-2 border border-line/30 bg-panel p-2.5 font-mono text-xs">
                    <input
                      type="text"
                      value={passcodeDraft}
                      onChange={(e) => setPasscodeDraft(e.target.value)}
                      placeholder="Enter passcode (min 4 chars)…"
                      maxLength={64}
                      className="min-w-44 flex-1 border border-line/40 bg-surface px-2.5 py-1.5 text-ink"
                    />
                    <button
                      type="button"
                      disabled={pending || passcodeDraft.trim().length < 4}
                      onClick={() =>
                        mutateInvite({
                          action: "update",
                          passcodeAction: "set",
                          passcode: passcodeDraft.trim(),
                        })
                      }
                      className="border-2 border-line bg-acm px-3 py-1.5 font-bold text-white disabled:opacity-45"
                    >
                      Save Passcode
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPasscodeOpen(false);
                        setPasscodeDraft("");
                      }}
                      className="border border-line/40 bg-surface px-2.5 py-1.5 text-ink/75"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </section>

              {/* Policy Engine Delegation Section */}
              <section className="border-2 border-line/60 bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-acm-dark dark:text-acm">
                      Policy Engine · icpc.judge.delegate
                    </p>
                    <h3 className="mt-0.5 font-mono text-xs font-bold text-title">
                      Delegate Judge Role Sharing to Other Judges
                    </h3>
                    <p className="mt-1 text-xs text-ink/70">
                      Controlled by the <code className="font-mono font-semibold">icpc.judge.delegate</code> capability in the Policy Engine. Delegated judges can share links/QR, approve or revoke Lab PC passes, and add/remove contest Judges — without getting Contest Admin or DOMjudge privileges.
                    </p>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-2.5 border border-line/30 bg-panel px-3 py-2 shrink-0">
                      <span className="font-mono text-xs font-bold text-title">
                        {judgesCanDelegatePolicy ? "Judges Can Delegate" : "Admins Only"}
                      </span>
                      <PolicySwitch
                        checked={judgesCanDelegatePolicy}
                        disabled={pending}
                        label="Allow Contest Judges to delegate Judge access via Policy Engine"
                        onChange={handleTogglePolicyDelegation}
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-xs">
                  {canManagePolicy && (
                    <Link
                      href="/admin?section=roles"
                      className="border border-line/50 bg-panel px-2.5 py-1 font-bold text-ink hover:border-line"
                    >
                      Global Policy Engine (Roles) →
                    </Link>
                  )}
                  {canManage && (
                    <Link
                      href={`/icpc/${encodeURIComponent(contestSlug)}/admin?tab=roles`}
                      className="border border-line/50 bg-panel px-2.5 py-1 font-bold text-ink hover:border-line"
                    >
                      Contest Role Matrix →
                    </Link>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* TAB 2: PENDING REQUESTS & ACTIVE LAB PASSES */}
          {effectiveTab === "approvals" && (
            <div
              id="judge-share-panel-approvals"
              role="tabpanel"
              aria-labelledby="judge-share-tab-approvals"
              className="space-y-4"
            >
              <section className="space-y-2">
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                  Pending Approval Requests ({pendingRequests.length})
                </h3>
                {pendingRequests.length === 0 ? (
                  <p className="border border-line/20 bg-surface px-3.5 py-4 font-mono text-xs text-ink/65">
                    No pending judge requests right now. Share the Room Code or QR link to onboard judges.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {pendingRequests.map((req) => (
                      <PendingJudgeRequestRow
                        key={req.id}
                        req={req}
                        canGrantDomjudge={canGrantDomjudge}
                        includeDomjudge={domjudgeOverrideMap[req.id] ?? req.grantDomjudge}
                        onToggleDomjudge={(next) =>
                          setDomjudgeOverrideMap((prev) => ({ ...prev, [req.id]: next }))
                        }
                        pending={pending}
                        onApprove={() => handleDecideRequest(req, "approve")}
                        onDeny={() => handleDecideRequest(req, "deny")}
                      />
                    ))}
                  </div>
                )}
              </section>

              {canDelegateJudges && (
                <section className="space-y-2 border-t border-line/20 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                      Active Lab PC Passes ({activeLabPasses.length})
                    </h3>
                    {activeLabPasses.length > 0 &&
                      (confirmRevokeAll ? (
                        <div className="flex items-center gap-1.5 font-mono text-xs">
                          <button
                            type="button"
                            disabled={pending}
                            onClick={handleRevokeAllLabPasses}
                            className="border-2 border-signal bg-signal px-2.5 py-1 font-bold text-white"
                          >
                            Confirm Revoke All ({activeLabPasses.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeAll(false)}
                            className="border border-line/40 bg-surface px-2 py-1"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeAll(true)}
                          className="border border-signal/70 bg-surface px-2.5 py-1 font-mono text-xs font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/10"
                        >
                          Revoke All Lab Passes
                        </button>
                      ))}
                  </div>

                  {activeLabPasses.length === 0 ? (
                    <p className="border border-line/20 bg-surface px-3.5 py-3 font-mono text-xs text-ink/65">
                      No active Lab PC passes.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {activeLabPasses.map((pass) => (
                        <div
                          key={pass.id}
                          className="flex flex-wrap items-center justify-between gap-2 border border-line/30 bg-surface px-3 py-2 font-mono text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-title">{pass.displayName}</span>
                            <span className="ml-2 text-[11px] text-ink/60">
                              Expires {dateTimeFmt.format(new Date(pass.expiresAt))}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => handleRevokePass(pass.id)}
                            className="border border-signal/60 bg-panel px-2.5 py-1 text-[11px] font-bold text-rose-800 dark:text-rose-200 hover:bg-signal/10 disabled:opacity-50"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* TAB 3: DIRECT JUDGE ROSTER */}
          {effectiveTab === "roster" && canDelegateJudges && (
            <div
              id="judge-share-panel-roster"
              role="tabpanel"
              aria-labelledby="judge-share-tab-roster"
              className="space-y-4"
            >
              <section className="space-y-2">
                <label
                  htmlFor="judge-delegate-search"
                  className="block font-mono text-xs font-bold uppercase tracking-wider text-title"
                >
                  Add Arena Member as Contest Judge
                </label>
                <input
                  id="judge-delegate-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    canManage
                      ? "Search by name, email, or Codeforces handle…"
                      : "Search by name, handle (3+ chars), or exact email…"
                  }
                  className="w-full border-2 border-line/40 bg-surface px-3 py-2 font-mono text-xs text-ink focus:border-acm focus:outline-none"
                />
                {searching && (
                  <p className="font-mono text-[11px] text-ink/60">Searching members…</p>
                )}
                {!searching && searchError && (
                  <p role="alert" className="border border-signal/60 bg-signal/10 px-3 py-2 font-mono text-[11px] text-rose-800 dark:text-rose-200">
                    {searchError}
                  </p>
                )}
                {!searching && !searchError && hasSearched && searchResults.length === 0 && (
                  <p className="border border-line/20 bg-surface px-3 py-2 font-mono text-[11px] text-ink/65">
                    No matching members found.
                  </p>
                )}
                {searchResults.length > 0 && (
                  <div className="divide-y divide-line/15 border border-line/30 bg-surface">
                    {searchResults.map((cand) => {
                      const already = assignedJudgeIds.has(cand.id);
                      return (
                        <div
                          key={cand.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-title">{cand.name}</span>
                            <span className="ml-2 text-[11px] text-ink/65">{cand.email}</span>
                            {cand.cfHandle && (
                              <span className="ml-2 text-[11px] text-acm-dark dark:text-acm">@{cand.cfHandle}</span>
                            )}
                          </div>
                          {already ? (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Already Judge
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => handleAssignJudge(cand)}
                              className="border-2 border-line bg-acm px-2.5 py-1 text-[11px] font-bold text-white hover:opacity-90 disabled:opacity-50"
                            >
                              + Add Judge
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="space-y-2 border-t border-line/20 pt-3">
                <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                  Contest Judges ({judgeStaff.length})
                </h3>
                {judgeStaff.length === 0 ? (
                  <p className="border border-line/20 bg-surface px-3.5 py-4 font-mono text-xs text-ink/65">
                    No per-contest Judges assigned yet. (Global Policy Engine judges and Contest Admins still have access.)
                  </p>
                ) : (
                  <div className="divide-y divide-line/15 border border-line/30 bg-surface">
                    {judgeStaff.map((member) => (
                      <div
                        key={member.userId}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-title">{member.name}</span>
                          <span className="ml-2 text-[11px] text-ink/65">{member.email}</span>
                        </div>
                        {confirmRemoveId === member.userId ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => handleRemoveJudge(member.userId)}
                              className="border border-signal bg-signal px-2 py-0.5 text-[11px] font-bold text-white"
                            >
                              Confirm Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveId(null)}
                              className="border border-line/40 bg-panel px-2 py-0.5 text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => setConfirmRemoveId(member.userId)}
                            className="border border-line/40 bg-panel px-2.5 py-1 text-[11px] font-semibold text-ink/75 hover:border-signal hover:text-signal"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Fullscreen Projector Overlay for Judge QR & Room Code */}
      {canDelegateJudges && projectorOpen && active && invite && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-6 bg-console p-6 text-paper"
          onClick={(e) => {
            e.stopPropagation();
            setProjectorOpen(false);
          }}
        >
          <p className="font-mono text-sm font-bold uppercase tracking-widest text-phosphor">
            ICPC JUDGE ACCESS · {contestTitle}
          </p>
          <div className="border-4 border-paper bg-white p-4">
            <QrCode value={joinUrl} size={280} label={`Fullscreen QR for ${contestTitle} judge access`} />
          </div>
          <div className="text-center space-y-2">
            <p className="font-mono text-base text-paper/80">
              Open <strong className="text-paper">{hubUrl.replace(/^https?:\/\//, "")}</strong> and enter Room Code:
            </p>
            <p className="font-mono text-5xl font-black tracking-[0.25em] text-phosphor sm:text-6xl">
              {invite.formattedRoomCode}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setProjectorOpen(false)}
            className="border-2 border-paper/60 px-4 py-2 font-mono text-xs font-bold uppercase text-paper hover:bg-paper hover:text-console"
          >
            Exit Projector View (Esc)
          </button>
        </div>
      )}
    </div>
  );
}
