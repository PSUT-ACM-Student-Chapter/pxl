"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { dateTimeFmt } from "@/components/format";
import { PendingJudgeRequestRow } from "@/components/PendingJudgeRequestRow";
import {
  buildJudgeHubUrl,
  buildJudgeJoinUrl,
  buildJudgeShortUrl,
  isJudgeInviteActive,
  type IcpcJudgeInviteAdminView,
  type JudgeInviteExpiryPreset,
  type JudgeRequestItem,
} from "@/lib/icpc-judge-invite-utils";
import {
  decideJudgeRequestAction,
  revokeAllLabJudgePassesAction,
  revokeJudgePassAction,
  upsertJudgeInviteAction,
  type UpsertJudgeInviteInput,
} from "@/app/icpc/[slug]/admin/role-actions";

const EXPIRY_PRESETS: ReadonlyArray<{ value: JudgeInviteExpiryPreset; label: string }> = [
  { value: "1h", label: "1 hour" },
  { value: "2h", label: "2 hours" },
  { value: "6h", label: "6 hours" },
  { value: "contest_end", label: "Until end" },
  { value: "none", label: "No expiry" },
];

function MiniSwitch({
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
 * Desktop-first Judge Onboarding & Approval Gate card for Admin Studio -> Roles & Notifications.
 * Supports direct Discord/WhatsApp links, bare-PC `/j` Room Codes, optional IDE-style Passcode gate,
 * external alumni/faculty guests, no-Google Lab PC Temporary Passes, and configurable DOMjudge access.
 */
export function JudgeInviteCard({
  contestSlug,
  contestTitle,
  contestShortCode,
  baseUrl,
  serverNowMs,
  canGrantDomjudge,
  initialInvite,
  initialPendingRequests,
  initialActiveLabPasses,
  initialActiveDomjudgeGrants,
  livePendingRequests,
  onInviteChange,
  onJudgeDecided,
  onJudgePassRevoked,
  onAllLabPassesRevoked,
}: {
  contestSlug: string;
  contestTitle: string;
  contestShortCode: string;
  baseUrl: string;
  serverNowMs: number;
  canGrantDomjudge: boolean;
  initialInvite: IcpcJudgeInviteAdminView | null;
  initialPendingRequests: JudgeRequestItem[];
  initialActiveLabPasses: JudgeRequestItem[];
  initialActiveDomjudgeGrants: JudgeRequestItem[];
  livePendingRequests?: JudgeRequestItem[];
  onInviteChange?: (next: IcpcJudgeInviteAdminView) => void;
  onJudgeDecided?: (req: JudgeRequestItem, decision: "approve" | "deny", updated?: JudgeRequestItem) => void;
  onJudgePassRevoked?: (requestId: string) => void;
  onAllLabPassesRevoked?: () => void;
}) {
  const [invite, setInvite] = useState<IcpcJudgeInviteAdminView | null>(initialInvite);
  const [localPendingReqs, setLocalPendingReqs] = useState<JudgeRequestItem[]>(initialPendingRequests);
  const [localLabPasses, setLocalLabPasses] = useState<JudgeRequestItem[]>(initialActiveLabPasses);
  const [localDomjudgeGrants, setLocalDomjudgeGrants] = useState<JudgeRequestItem[]>(initialActiveDomjudgeGrants);
  const [domjudgeOverrideMap, setDomjudgeOverrideMap] = useState<Record<string, boolean>>({});

  const pendingReqs = livePendingRequests ?? localPendingReqs;
  const labPasses = onJudgePassRevoked ? initialActiveLabPasses : localLabPasses;
  const domjudgeGrants = onJudgePassRevoked ? initialActiveDomjudgeGrants : localDomjudgeGrants;

  const [passcodeOpen, setPasscodeOpen] = useState(false);
  const [passcodeDraft, setPasscodeDraft] = useState("");
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const bigCodeBtnRef = useRef<HTMLButtonElement | null>(null);

  function closeFullscreen() {
    setFullscreen(false);
    setTimeout(() => bigCodeBtnRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFullscreen(false);
        setTimeout(() => bigCodeBtnRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const active = isJudgeInviteActive(invite, serverNowMs);
  const expired = Boolean(invite?.enabled && invite.expiresAt && !active);
  const joinUrl = invite?.code ? buildJudgeJoinUrl(baseUrl, contestSlug, invite.code) : "";
  const shortHubUrl = buildJudgeHubUrl(baseUrl);
  const shortContestUrl = buildJudgeShortUrl(baseUrl, contestShortCode);
  const displayHubHost = shortHubUrl.replace(/^https?:\/\//i, "");
  const trimmedDraft = passcodeDraft.trim();

  function mutateInvite(input: UpsertJudgeInviteInput, onSuccess?: () => void) {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await upsertJudgeInviteAction(contestSlug, input);
        if (!res.ok) {
          setFlash({ ok: false, text: res.error });
          return;
        }
        if (res.data) {
          setInvite(res.data);
          onInviteChange?.(res.data);
        }
        setFlash({ ok: true, text: res.message ?? "Updated judge onboarding." });
        onSuccess?.();
      } catch {
        setFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  function handleDecide(req: JudgeRequestItem, decision: "approve" | "deny") {
    setFlash(null);
    const grantDomjudge =
      req.mode === "google" && canGrantDomjudge
        ? (domjudgeOverrideMap[req.id] ?? req.grantDomjudge)
        : false;
    startTransition(async () => {
      try {
        const res = await decideJudgeRequestAction(contestSlug, {
          requestId: req.id,
          decision,
          grantDomjudge,
        });
        if (!res.ok) {
          setFlash({ ok: false, text: res.error });
          return;
        }
        const approved = decision === "approve" ? res.data?.request : undefined;
        if (!livePendingRequests) {
          setLocalPendingReqs((prev) => prev.filter((r) => r.id !== req.id));
        }
        if (approved && !onJudgePassRevoked) {
          if (approved.mode === "lab_pass") {
            setLocalLabPasses((prev) => [approved, ...prev.filter((p) => p.id !== approved.id)]);
          } else if (approved.grantDomjudge) {
            setLocalDomjudgeGrants((prev) => [approved, ...prev.filter((g) => g.id !== approved.id)]);
          }
        }
        onJudgeDecided?.(req, decision, approved);
        setFlash({ ok: true, text: res.message ?? (decision === "approve" ? "Approved." : "Denied.") });
      } catch {
        setFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  function handleRevoke(req: JudgeRequestItem) {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await revokeJudgePassAction(contestSlug, { requestId: req.id });
        if (!res.ok) {
          setFlash({ ok: false, text: res.error });
          return;
        }
        if (!onJudgePassRevoked) {
          setLocalLabPasses((prev) => prev.filter((p) => p.id !== req.id));
          setLocalDomjudgeGrants((prev) => prev.filter((g) => g.id !== req.id));
        }
        onJudgePassRevoked?.(req.id);
        setFlash({ ok: true, text: res.message ?? "Revoked." });
      } catch {
        setFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  function handleRevokeAllLabPasses() {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await revokeAllLabJudgePassesAction(contestSlug);
        if (!res.ok) {
          setFlash({ ok: false, text: res.error });
          return;
        }
        if (!onAllLabPassesRevoked) {
          setLocalLabPasses([]);
        }
        setConfirmRevokeAll(false);
        onAllLabPassesRevoked?.();
        setFlash({ ok: true, text: res.message ?? "Revoked all Lab PC passes." });
      } catch {
        setFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setFlash({ ok: false, text: "Could not copy to clipboard." });
    }
  }

  function copyJudgeBriefing() {
    if (!invite) return;
    const lines = [
      `⚖️ ${contestTitle} — Judge Onboarding`,
      `• Personal laptop / Google link: ${joinUrl}`,
      `• Lab PC (bare browser): open ${shortHubUrl} and enter code ${invite.formattedRoomCode}`,
      ...(invite.hasPasscode ? ["• Passcode: ask the organizer in the judge room"] : []),
      "• An organizer will approve your request using the 4-character code on your screen.",
    ];
    void copyText("briefing", lines.join("\n"));
  }

  return (
    <div className="border-2 border-line bg-panel p-4 sm:p-5 shadow-[3px_3px_0_0_var(--color-shadow)] space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              ⚖️ Judge Onboarding &amp; Approval Gate
            </h3>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                active
                  ? "border-emerald-600/70 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                  : expired
                    ? "border-amber-500/70 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                    : "border-line/40 bg-surface text-ink/70"
              }`}
            >
              {active ? "ACTIVE" : expired ? "EXPIRED" : "OFF"}
            </span>
            {invite?.hasPasscode && (
              <span className="border border-acm/60 bg-acm/10 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-acm-dark">
                🔒 PASSCODE ON
              </span>
            )}
            {pendingReqs.length > 0 && (
              <span className="border border-amber-500 bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-900 dark:text-amber-200">
                {pendingReqs.length} WAITING APPROVAL
              </span>
            )}
          </div>
          <p className="font-term text-sm text-ink/75">
            Fast, approval-gated onboarding for personal laptops, alumni/faculty Google accounts, and shared lab PCs —
            every judge must be approved before gaining access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!active ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => mutateInvite({ action: expired ? "rotate" : "enable", expiryPreset: "2h" })}
              className="inline-flex min-h-9 items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "ENABLING…" : expired ? "RE-ENABLE (2H)" : "ENABLE JUDGE INVITE"}
            </button>
          ) : (
            <>
              <button
                ref={bigCodeBtnRef}
                type="button"
                disabled={pending}
                onClick={() => setFullscreen(true)}
                className="inline-flex min-h-9 items-center border-2 border-line bg-acm px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-white hover:opacity-90 disabled:opacity-50"
              >
                SHOW BIG CODE
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => mutateInvite({ action: "rotate" })}
                className="inline-flex min-h-9 items-center border-2 border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-50"
              >
                ↻ ROTATE
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => mutateInvite({ action: "disable" })}
                className="inline-flex min-h-9 items-center border-2 border-signal/70 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
              >
                DISABLE
              </button>
            </>
          )}
        </div>
      </div>

      {flash && (
        <div
          role={flash.ok ? "status" : "alert"}
          className={`flex items-center justify-between gap-2 border px-3 py-1.5 font-mono text-xs ${
            flash.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="underline shrink-0">
            OK
          </button>
        </div>
      )}

      {/* Pending Judge Approval Queue (always visible whenever requests exist) */}
      {pendingReqs.length > 0 && (
        <div className="border-2 border-amber-500/80 bg-amber-500/10 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-mono text-xs font-bold uppercase text-amber-950 dark:text-amber-200">
              ⏳ Pending Judge Approvals ({pendingReqs.length})
            </h4>
            <span className="font-term text-xs text-ink/75">
              Match the 4-char code on the judge&apos;s screen before approving.
            </span>
          </div>

          <div className="space-y-2">
            {pendingReqs.map((req) => (
              <PendingJudgeRequestRow
                key={req.id}
                req={req}
                canGrantDomjudge={canGrantDomjudge}
                includeDomjudge={domjudgeOverrideMap[req.id] ?? req.grantDomjudge}
                onToggleDomjudge={(checked) =>
                  setDomjudgeOverrideMap((prev) => ({ ...prev, [req.id]: checked }))
                }
                pending={pending}
                onApprove={() => handleDecide(req, "approve")}
                onDeny={() => handleDecide(req, "deny")}
              />
            ))}
          </div>
        </div>
      )}

      {/* Active Invite Sharing & Configurable Settings */}
      {active && invite && (
        <div className="space-y-4 border-t border-line/25 pt-4">
          {/* Two Entry Points Side-by-Side */}
          <div className="grid gap-3 lg:grid-cols-2">
            {/* 1. Bare Lab PC Room Code */}
            <div className="border-2 border-line/40 bg-surface/75 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold uppercase text-title">
                  🖥️ Bare Lab PC (Whiteboard Code)
                </span>
                <button
                  type="button"
                  onClick={() => void copyText("room", `${shortHubUrl} — Room Code: ${invite.formattedRoomCode}`)}
                  className="border border-line/40 bg-panel px-2 py-1 font-mono text-[10px] font-bold uppercase text-ink hover:border-line"
                >
                  {copiedKey === "room" ? "✓ COPIED" : "COPY"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="border-2 border-line bg-panel px-3.5 py-1.5 font-mono text-xl font-bold tracking-[0.2em] text-title shadow-[2px_2px_0_0_var(--color-shadow)]">
                  {invite.formattedRoomCode}
                </div>
                <div className="min-w-0 font-mono text-xs text-ink/80 space-y-0.5">
                  <div>
                    Open <strong className="text-acm-dark">{displayHubHost}</strong>
                  </div>
                  <div className="text-[11px] text-ink/65 truncate">or {shortContestUrl.replace(/^https?:\/\//i, "")}</div>
                </div>
              </div>
            </div>

            {/* 2. Direct Laptop / Chat Link */}
            <div className="border-2 border-line/40 bg-surface/75 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold uppercase text-title">
                  💻 Direct Link (Discord / WhatsApp)
                </span>
                <button
                  type="button"
                  onClick={copyJudgeBriefing}
                  className="border border-acm/60 bg-acm/10 px-2 py-1 font-mono text-[10px] font-bold uppercase text-acm-dark hover:bg-acm/20"
                >
                  {copiedKey === "briefing" ? "✓ BRIEFING COPIED" : "📋 COPY BRIEFING"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-48 flex-1 truncate border border-line/40 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink">
                  {joinUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText("link", joinUrl)}
                  className="shrink-0 min-h-9 border-2 border-line/60 bg-panel px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
                >
                  {copiedKey === "link" ? "✓ COPIED" : "COPY LINK"}
                </button>
              </div>
            </div>
          </div>

          {/* Configurable Security & Scope Controls */}
          <div className="border border-line/35 bg-surface/60 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/20 pb-2.5">
              <span className="font-mono text-[11px] font-bold uppercase text-ink/80">
                Invite Security &amp; Access Scope
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[10px] text-ink/65">
                  {invite.expiresAt ? `Expires ${dateTimeFmt.format(new Date(invite.expiresAt))}` : "No auto-expiry"}
                </span>
                {EXPIRY_PRESETS.map((p) => {
                  const isActivePreset = p.value === "none" && !invite.expiresAt;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      disabled={pending}
                      aria-pressed={p.value === "none" ? isActivePreset : undefined}
                      onClick={() => mutateInvite({ action: "update", expiryPreset: p.value })}
                      className={`border px-2 py-1 font-mono text-[10px] font-bold disabled:opacity-50 ${
                        isActivePreset
                          ? "border-acm bg-acm/15 text-acm-dark"
                          : "border-line/35 bg-panel text-ink/80 hover:border-line hover:text-ink"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {/* Passcode Gate */}
              <div className="border border-line/25 bg-panel p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-mono text-xs font-bold text-title">🔒 Require Room Passcode</p>
                      {passcodeOpen && !invite.hasPasscode && (
                        <span className="border border-amber-500/70 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-900 dark:text-amber-200">
                          Not saved yet
                        </span>
                      )}
                    </div>
                    <p className="font-term text-xs text-ink/70">
                      Spoken password required before a request reaches the approval queue.
                    </p>
                  </div>
                  <MiniSwitch
                    checked={invite.hasPasscode || passcodeOpen}
                    disabled={pending}
                    label="Require room passcode before approval"
                    onChange={(next) => {
                      if (next) {
                        setPasscodeOpen(true);
                      } else {
                        setPasscodeOpen(false);
                        setPasscodeDraft("");
                        if (invite.hasPasscode) {
                          mutateInvite({ action: "update", passcodeAction: "clear" });
                        }
                      }
                    }}
                  />
                </div>
                {(passcodeOpen || invite.hasPasscode) && (
                  <form
                    aria-label="Room passcode"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (pending || trimmedDraft.length < 4) return;
                      mutateInvite(
                        { action: "update", passcodeAction: "set", passcode: trimmedDraft },
                        () => {
                          setPasscodeDraft("");
                          setPasscodeOpen(false);
                        },
                      );
                    }}
                    className="space-y-1.5 pt-1"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        aria-label="Room passcode"
                        value={passcodeDraft}
                        onChange={(e) => setPasscodeDraft(e.target.value)}
                        placeholder={invite.hasPasscode ? "Enter new passcode to change…" : "Set passcode (4+ chars)…"}
                        maxLength={64}
                        className="min-w-48 flex-1 border border-line/50 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-acm focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={pending || trimmedDraft.length < 4}
                        className="min-h-9 border border-line bg-acm px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-white disabled:opacity-50"
                      >
                        {invite.hasPasscode ? "UPDATE" : "SAVE"}
                      </button>
                      {passcodeOpen && !invite.hasPasscode && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => {
                            setPasscodeOpen(false);
                            setPasscodeDraft("");
                          }}
                          className="min-h-9 border border-line/40 bg-surface px-2 py-1 font-mono text-[11px] font-bold uppercase text-ink/80 hover:border-line"
                        >
                          CANCEL
                        </button>
                      )}
                    </div>
                    {trimmedDraft.length > 0 && trimmedDraft.length < 4 && (
                      <p className="font-mono text-[10px] text-amber-800 dark:text-amber-300">
                        Enter at least 4 characters.
                      </p>
                    )}
                  </form>
                )}
              </div>

              {/* Lab PC Passes */}
              <div className="border border-line/25 bg-panel p-3 flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-xs font-bold text-title">🖥️ Lab PC Temporary Passes</p>
                  <p className="font-term text-xs text-ink/70">
                    Let judges on shared lab PCs join without signing into personal Google accounts.
                  </p>
                </div>
                <MiniSwitch
                  checked={invite.allowLabPass}
                  disabled={pending}
                  label="Allow Lab PC temporary passes"
                  onChange={(next) => mutateInvite({ action: "update", allowLabPass: next })}
                />
              </div>

              {/* External Guests */}
              <div className="border border-line/25 bg-panel p-3 flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-xs font-bold text-title">🌐 External Alumni &amp; Faculty</p>
                  <p className="font-term text-xs text-ink/70">
                    Allow non-@std.psut.edu.jo Google accounts (temporary guest access granted only on approval).
                  </p>
                </div>
                <MiniSwitch
                  checked={invite.allowExternalGuests}
                  disabled={pending}
                  label="Allow external alumni and faculty guests"
                  onChange={(next) => mutateInvite({ action: "update", allowExternalGuests: next })}
                />
              </div>

              {/* Judge-to-Judge Approvals */}
              <div className="border border-line/25 bg-panel p-3 flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-xs font-bold text-title">🤝 Judges Can Approve Judges</p>
                  <p className="font-term text-xs text-ink/70">
                    Let approved Google-signed judges approve incoming requests from the Judge Console.
                  </p>
                </div>
                <MiniSwitch
                  checked={invite.allowJudgeApprovals}
                  disabled={pending}
                  label="Allow approved judges to approve new judge requests"
                  onChange={(next) => mutateInvite({ action: "update", allowJudgeApprovals: next })}
                />
              </div>

              {/* Configurable DOMjudge Access Scope */}
              <div className="sm:col-span-2 border border-line/35 bg-panel p-3 flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-xs font-bold text-title">
                      🏛️ Also Grant DOMjudge (judge.psutacm.com) Access
                    </p>
                    <span className="border border-line/35 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-ink/75">
                      Google Judges Only · Auto-Expires
                    </span>
                  </div>
                  <p className="font-term text-xs text-ink/70">
                    {canGrantDomjudge
                      ? "When enabled, Google-verified judges approved via this invite also receive contest-scoped DOMjudge access (synced to Cloudflare Access & revoked automatically after the contest)."
                      : "Only admins with DOMjudge access permissions can enable direct DOMjudge access on invite links."}
                  </p>
                </div>
                <MiniSwitch
                  checked={invite.grantDomjudge}
                  disabled={pending || !canGrantDomjudge}
                  label="Also grant DOMjudge access to approved Google judges"
                  onChange={(next) => mutateInvite({ action: "update", grantDomjudge: next })}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Active Lab PC Passes & Contest DOMjudge Grants */}
      {(labPasses.length > 0 || domjudgeGrants.length > 0) && (
        <div className="border-t border-line/25 pt-3 space-y-3">
          {labPasses.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-mono text-xs font-bold uppercase text-title">
                  🖥️ Active Lab PC Judge Passes ({labPasses.length})
                </h4>
                {confirmRevokeAll ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={handleRevokeAllLabPasses}
                      className="min-h-9 border border-signal bg-signal px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-white hover:opacity-90 disabled:opacity-50"
                    >
                      Confirm Revoke ({labPasses.length})?
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => setConfirmRevokeAll(false)}
                      className="min-h-9 border border-line/50 bg-surface px-2 py-1 font-mono text-[10px] font-bold uppercase text-ink hover:border-line disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => setConfirmRevokeAll(true)}
                    className="min-h-9 border border-signal/70 bg-surface px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
                  >
                    Revoke All Lab Passes
                  </button>
                )}
              </div>
              <div className="divide-y divide-line/20 border border-line/35 bg-surface/50">
                {labPasses.map((pass) => (
                  <div key={pass.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-term text-sm font-bold text-title truncate">
                        {pass.displayName}{" "}
                        <span className="font-mono text-[10px] font-normal text-ink/65">
                          (code {pass.pairingCode})
                        </span>
                      </p>
                      <p className="font-mono text-[10px] text-ink/65">
                        Approved by {pass.decidedByName || "Admin"} · Expires{" "}
                        {dateTimeFmt.format(new Date(pass.expiresAt))}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={pending}
                      aria-label={`Revoke ${pass.displayName}`}
                      onClick={() => handleRevoke(pass)}
                      className="min-h-9 border border-signal/60 bg-panel px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {domjudgeGrants.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-mono text-xs font-bold uppercase text-title">
                🏛️ Active Contest DOMjudge Grants ({domjudgeGrants.length})
              </h4>
              <div className="divide-y divide-line/20 border border-line/35 bg-surface/50">
                {domjudgeGrants.map((grant) => (
                  <div key={grant.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-term text-sm font-bold text-title truncate">
                        {grant.displayName}{" "}
                        <span className="font-mono text-[11px] font-normal text-ink/70">{grant.email}</span>
                      </p>
                      <p className="font-mono text-[10px] text-ink/65">
                        DOMjudge access expires {dateTimeFmt.format(new Date(grant.expiresAt))}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={pending}
                      aria-label={`Revoke DOMjudge access for ${grant.displayName}`}
                      onClick={() => handleRevoke(grant)}
                      className="min-h-9 border border-signal/60 bg-panel px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
                    >
                      Revoke DOMjudge
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Judge Room Code Modal (for Judge Room projector / whiteboard screen) */}
      {fullscreen && active && invite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Judge Room Onboarding Code"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={closeFullscreen}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto border-2 border-line bg-panel p-6 sm:p-8 text-center shadow-pixel space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                ⚖️ ICPC JUDGE ROOM ENTRY
              </p>
              <h4 className="font-pixel text-base text-title">{contestTitle}</h4>
            </div>

            <div className="space-y-2 border-2 border-line/35 bg-surface p-5">
              <p className="font-mono text-xs font-bold uppercase text-ink/70">1. Open in any browser</p>
              <p className="font-mono text-2xl sm:text-3xl font-bold text-acm-dark break-all">{displayHubHost}</p>
            </div>

            <div className="space-y-2">
              <p className="font-mono text-xs font-bold uppercase text-ink/70">2. Enter Judge Room Code</p>
              <div className="inline-block max-w-full border-4 border-line bg-surface px-4 sm:px-8 py-4 font-mono text-3xl sm:text-5xl font-bold tracking-[0.22em] text-title shadow-[4px_4px_0_0_var(--color-shadow)]">
                {invite.formattedRoomCode}
              </div>
            </div>

            <p className="font-term text-sm text-ink/80">
              {invite.hasPasscode
                ? "Enter the spoken passcode from the organizer, then read your 4-character verification code for approval."
                : "Sign in with Google or request a Lab PC Pass, then read your 4-character verification code for approval."}
            </p>

            <button
              type="button"
              autoFocus
              onClick={closeFullscreen}
              className="inline-flex min-h-9 items-center justify-center border-2 border-line bg-acm px-5 py-2 font-mono text-xs font-bold uppercase text-white"
            >
              CLOSE (ESC) ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
