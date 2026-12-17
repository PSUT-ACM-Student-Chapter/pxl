"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { QrCode } from "@/components/QrCode";
import {
  buildRunnerJoinUrl,
  formatRunnerInviteExpiry,
  getRunnerQrCapabilities,
  type IcpcRunnerInviteConfig,
  type RunnerQrShareMode,
} from "@/lib/icpc-runner-utils";
import {
  upsertRunnerInviteAction,
  type UpsertRunnerInviteInput,
} from "@/app/icpc/[slug]/admin/role-actions";

const SHARE_MODE_OPTIONS: ReadonlyArray<{
  mode: RunnerQrShareMode;
  icon: string;
  label: string;
  hint: string;
}> = [
  {
    mode: "managers_only",
    icon: "🔒",
    label: "Managers Only",
    hint: "Only Admins & Balloon Managers see this QR.",
  },
  {
    mode: "runners_share",
    icon: "📲",
    label: "Runners Can Share",
    hint: "Runners can show & copy the active QR (read-only).",
  },
  {
    mode: "runners_create",
    icon: "✨",
    label: "Runners Can Create",
    hint: "Runners can also create, rotate & turn off QRs.",
  },
];

const EXPIRY_PRESETS: ReadonlyArray<{ minutes: number | null; label: string }> = [
  { minutes: 30, label: "30m" },
  { minutes: 60, label: "1h" },
  { minutes: 120, label: "2h" },
  { minutes: null, label: "Manual" },
];

const FOCUS_RING =
  "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

/**
 * Reusable Volunteer / Balloon Runner QR Onboarding card.
 * Shown in Admin Studio -> Roles & Notifications AND inside the Balloon Runner
 * toolbar for Managers (full control + permission policy) and authorized Runners
 * (read-only sharing or full QR creation when granted by an admin).
 */
export function RunnerInviteQrCard({
  contestSlug,
  contestTitle,
  baseUrl,
  labs = [],
  invite,
  shareRefToken = null,
  onInviteChange,
  canManage,
  canRun = false,
  serverNowMs,
  isFrozen = false,
  compact = false,
}: {
  contestSlug: string;
  contestTitle: string;
  baseUrl: string;
  labs?: string[];
  invite: IcpcRunnerInviteConfig | null;
  shareRefToken?: string | null;
  onInviteChange?: (
    next: IcpcRunnerInviteConfig | null,
    nextServerNowMs?: number,
    nextShareRefToken?: string | null,
  ) => void;
  canManage: boolean;
  canRun?: boolean;
  serverNowMs: number;
  isFrozen?: boolean;
  compact?: boolean;
}) {
  const [localNowMs, setLocalNowMs] = useState<number>(serverNowMs);
  const [selectedLab, setSelectedLab] = useState<string>("ALL");
  // Used when QR is OFF/expired so user can choose expiry before clicking Enable/Create.
  const [draftExpiryMins, setDraftExpiryMins] = useState<number | null>(60);
  // Keyed to the confirmed server `expiresAt` so reload/tab switches never highlight a wrong preset.
  const [confirmedPreset, setConfirmedPreset] = useState<{
    expiresAt: string;
    minutes: number;
  } | null>(null);
  // Bound to the active QR `code` so disable/expiry/rotation never leaves a ghost modal open.
  const [fullscreenCode, setFullscreenCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const labHeadingId = useId();
  const bigQrButtonRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectiveNowRef = useRef<number>(Math.max(serverNowMs, localNowMs));

  const effectiveNowMs = Math.max(serverNowMs, localNowMs);
  const caps = getRunnerQrCapabilities(invite, { canManage, canRun }, effectiveNowMs);
  const expiryLabel = formatRunnerInviteExpiry(invite?.expiresAt, effectiveNowMs);
  const isExpired = Boolean(!caps.active && expiryLabel === "Expired");
  const currentAccess: RunnerQrShareMode = invite?.runnerAccess ?? "managers_only";

  const effectiveLab = selectedLab === "ALL" || labs.includes(selectedLab) ? selectedLab : "ALL";
  const joinUrl =
    caps.active && invite?.code
      ? buildRunnerJoinUrl(
          baseUrl,
          contestSlug,
          invite.code,
          effectiveLab === "ALL" ? null : effectiveLab,
          shareRefToken,
        )
      : null;

  const isFullscreenOpen = Boolean(
    caps.active && joinUrl && invite?.code && fullscreenCode === invite.code,
  );

  useEffect(() => {
    effectiveNowRef.current = effectiveNowMs;
  }, [effectiveNowMs]);

  // Live clock tick (every 15s) while an active timed QR is shown so countdowns stay fresh
  // and flip to EXPIRED on-screen even on pages without background polling (e.g. Admin Studio).
  useEffect(() => {
    if (!caps.active || !invite?.expiresAt) return;
    const anchorServer = effectiveNowRef.current;
    const anchorClient = Date.now();
    const id = setInterval(() => {
      setLocalNowMs(anchorServer + (Date.now() - anchorClient));
    }, 15_000);
    return () => clearInterval(id);
  }, [caps.active, invite?.expiresAt, serverNowMs]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreenOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFullscreenCode(null);
        requestAnimationFrame(() => bigQrButtonRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreenOpen]);

  if (!caps.canViewCard) return null;

  function closeFullscreen() {
    setFullscreenCode(null);
    requestAnimationFrame(() => bigQrButtonRef.current?.focus());
  }

  function mutate(
    input: UpsertRunnerInviteInput,
    options?: { requestedMinutes?: number | null; clearFullscreen?: boolean },
  ) {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await upsertRunnerInviteAction(contestSlug, input);
        if (!res.ok) {
          setFlash({ ok: false, text: res.error });
          return;
        }
        if (options?.clearFullscreen) {
          setFullscreenCode(null);
        }
        if (res.data) {
          setLocalNowMs(res.data.serverNowMs);
          if (
            typeof options?.requestedMinutes === "number" &&
            res.data.config?.expiresAt
          ) {
            setConfirmedPreset({
              expiresAt: res.data.config.expiresAt,
              minutes: options.requestedMinutes,
            });
          } else if (options?.requestedMinutes === null || !res.data.config?.expiresAt) {
            setConfirmedPreset(null);
          }
          onInviteChange?.(
            res.data.config,
            res.data.serverNowMs,
            res.data.shareRefToken,
          );
        }
        setFlash({ ok: true, text: res.message ?? "Updated runner invite QR." });
      } catch {
        setFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  function handleExpiryPresetClick(minutes: number | null) {
    if (!caps.active) {
      setDraftExpiryMins(minutes);
      return;
    }
    if (caps.canCreateOrRotate) {
      mutate(
        { action: "enable", expiresInMinutes: minutes },
        { requestedMinutes: minutes },
      );
    }
  }

  function handleRotateClick() {
    const rotateMinutes = !invite?.expiresAt
      ? null
      : confirmedPreset && confirmedPreset.expiresAt === invite.expiresAt
        ? confirmedPreset.minutes
        : undefined;
    mutate(
      {
        action: "rotate",
        ...(rotateMinutes !== undefined ? { expiresInMinutes: rotateMinutes } : {}),
      },
      { requestedMinutes: rotateMinutes, clearFullscreen: true },
    );
  }

  async function copyLink() {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setFlash({ ok: false, text: "Could not copy link." });
    }
  }

  const cardTitle = caps.canConfigurePolicy
    ? "📱 Volunteer Runner QR Onboarding"
    : caps.isReadOnlyShare
      ? "📱 Share Volunteer Runner QR"
      : "📱 Volunteer Runner QR";

  const cardSubtitle = caps.canConfigurePolicy
    ? "Volunteers scan this QR on their phone to sign in and join as a Balloon Runner (existing Admin/Judge roles are never downgraded)."
    : caps.isReadOnlyShare
      ? "Show this active QR so another volunteer can scan and join as a Balloon Runner. Only coordinators can rotate or disable it."
      : "Admin granted Balloon Runners permission to create and manage Volunteer Runner QRs for this contest.";

  return (
    <div className="border-2 border-line bg-panel p-4 shadow-pixel-sm space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              {cardTitle}
            </h3>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                caps.active
                  ? "border-emerald-600/70 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                  : isExpired
                    ? "border-amber-600/70 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                    : "border-control/50 bg-surface text-ink/75"
              }`}
            >
              {caps.active
                ? expiryLabel
                  ? `ACTIVE · ${expiryLabel}`
                  : "ACTIVE"
                : isExpired
                  ? "EXPIRED"
                  : "OFF"}
            </span>
            {!caps.canConfigurePolicy && (
              <span className="border border-acm/70 bg-acm/10 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-title">
                {caps.isReadOnlyShare ? "READ-ONLY SHARE" : "CREATOR ACCESS"}
              </span>
            )}
          </div>
          <p className="mt-1 font-term text-sm text-ink/75">{cardSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!caps.active ? (
            caps.canCreateOrRotate && (
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  mutate(
                    { action: "enable", expiresInMinutes: draftExpiryMins },
                    { requestedMinutes: draftExpiryMins },
                  )
                }
                className={`inline-flex items-center border-2 border-control bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-pixel-sm hover:opacity-90 disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING}`}
              >
                {pending
                  ? "ENABLING…"
                  : isExpired
                    ? "RE-ENABLE RUNNER QR"
                    : caps.canConfigurePolicy
                      ? "ENABLE RUNNER QR"
                      : "CREATE RUNNER QR"}
              </button>
            )
          ) : (
            <>
              <button
                ref={bigQrButtonRef}
                type="button"
                disabled={pending}
                onClick={() => setFullscreenCode(invite?.code ?? null)}
                className={`inline-flex items-center border-2 border-control bg-acm px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-white hover:opacity-90 disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING}`}
              >
                SHOW BIG QR
              </button>
              {caps.canCreateOrRotate && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={handleRotateClick}
                  className={`inline-flex items-center border-2 border-control/75 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-control disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING}`}
                >
                  ↻ ROTATE
                </button>
              )}
              {caps.canDisable && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => mutate({ action: "disable" }, { clearFullscreen: true })}
                  className={`inline-flex items-center border-2 border-signal/80 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING}`}
                >
                  DISABLE
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Blind Hour / Freeze Warning */}
      {isFrozen && caps.active && (
        <div
          role="status"
          className="border-2 border-amber-500/80 bg-amber-500/15 px-3 py-2 font-term text-sm text-amber-950 dark:text-amber-100"
        >
          <strong className="font-mono text-xs uppercase">❄️ Scoreboard Freeze Active:</strong>{" "}
          Volunteers who join via this QR gain access to the Balloon &amp; Print Queues.{" "}
          {caps.canDisable
            ? "Disable or rotate once onboarding finishes."
            : "Ask an organizer to disable or rotate this QR once onboarding finishes."}
        </div>
      )}

      {/* Admin / Manager Permission Policy Selector */}
      {caps.canConfigurePolicy && (
        <div className="border border-line/45 bg-surface/70 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/80">
              Runner QR Permission
            </span>
            <span className="font-term text-xs text-ink/65">
              Applies immediately to all Balloon Runners
            </span>
          </div>
          <div
            className="grid grid-cols-1 gap-2 sm:grid-cols-3"
            role="group"
            aria-label="Runner QR permission level"
          >
            {SHARE_MODE_OPTIONS.map((opt) => {
              const selected = currentAccess === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  aria-pressed={selected}
                  disabled={pending}
                  onClick={() => {
                    if (selected) return;
                    mutate({ action: "update_policy", runnerAccess: opt.mode });
                  }}
                  className={`flex flex-col items-start gap-0.5 border-2 px-2.5 py-2 text-left transition-colors disabled:opacity-60 [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING} ${
                    selected
                      ? "border-acm bg-acm/15 text-title shadow-pixel-sm"
                      : "border-control/60 bg-panel text-ink/85 hover:border-control"
                  }`}
                >
                  <span className="font-mono text-xs font-bold">
                    {opt.icon} {opt.label}
                  </span>
                  <span className="font-term text-xs leading-snug text-ink/75">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Auto-Expiry Duration Controls (Managers & Runners with Create access) */}
      {caps.canCreateOrRotate && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface/50 px-3 py-2">
          <span className="font-mono text-[11px] font-bold uppercase text-ink/75">
            ⏱ Auto-Expire
          </span>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="QR auto-expiry duration"
          >
            {EXPIRY_PRESETS.map((preset) => {
              const isSelected = caps.active
                ? (preset.minutes === null && !invite?.expiresAt) ||
                  (preset.minutes !== null &&
                    Boolean(invite?.expiresAt) &&
                    confirmedPreset?.expiresAt === invite?.expiresAt &&
                    confirmedPreset?.minutes === preset.minutes)
                : draftExpiryMins === preset.minutes;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={pending}
                  onClick={() => handleExpiryPresetClick(preset.minutes)}
                  className={`border-2 px-2.5 py-1 font-mono text-xs font-bold transition-colors disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING} ${
                    isSelected
                      ? "border-control bg-acm text-white"
                      : "border-control/60 bg-panel text-ink hover:border-control"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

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
          <button
            type="button"
            onClick={() => setFlash(null)}
            className={`shrink-0 px-2 py-1 underline ${FOCUS_RING}`}
          >
            OK
          </button>
        </div>
      )}

      {caps.active && joinUrl && (
        <div
          className={`flex flex-col gap-4 border-t border-line/25 pt-3 ${compact ? "" : "sm:flex-row sm:items-center"}`}
        >
          <div
            className={`flex flex-col items-center gap-1.5 self-center ${compact ? "" : "sm:self-start"}`}
          >
            <QrCode
              value={joinUrl}
              size={compact ? 148 : 164}
              label={`Volunteer Balloon Runner QR for ${contestTitle}`}
              className="border-2 border-line shadow-pixel-sm"
            />
            <span className="font-mono text-[10px] font-bold uppercase text-ink/65">
              {effectiveLab === "ALL" ? "All Labs" : `Pre-filtered: ${effectiveLab}`}
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            {labs.length > 0 && (
              <div className="space-y-1">
                <p id={labHeadingId} className="font-mono text-[11px] font-bold uppercase text-ink/70">
                  Pre-select Lab when Volunteer Scans
                </p>
                <div role="group" aria-labelledby={labHeadingId} className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    aria-pressed={effectiveLab === "ALL"}
                    onClick={() => setSelectedLab("ALL")}
                    className={`border-2 px-2.5 py-1 font-mono text-xs font-bold [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING} ${
                      effectiveLab === "ALL"
                        ? "border-control bg-acm text-white"
                        : "border-control/60 bg-surface text-ink hover:border-control"
                    }`}
                  >
                    All Labs
                  </button>
                  {labs.map((lab) => (
                    <button
                      key={lab}
                      type="button"
                      aria-pressed={effectiveLab === lab}
                      onClick={() => setSelectedLab(lab)}
                      className={`border-2 px-2.5 py-1 font-mono text-xs font-bold [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING} ${
                        effectiveLab === lab
                          ? "border-control bg-acm text-white"
                          : "border-control/60 bg-surface text-ink hover:border-control"
                      }`}
                    >
                      {lab}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <p className="font-mono text-[11px] font-bold uppercase text-ink/70">Direct Invite Link</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate border border-line/45 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink">
                  {joinUrl}
                </code>
                <button
                  type="button"
                  onClick={copyLink}
                  className={`inline-flex shrink-0 items-center border-2 border-control/75 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-control [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING}`}
                >
                  {copied ? "✓ COPIED" : "COPY LINK"}
                </button>
              </div>
            </div>

            <p className="font-term text-xs text-ink/70">
              {caps.isReadOnlyShare
                ? "New runners scanning this code are logged in the contest audit trail with your name as the sharer."
                : "Tip: Use auto-expiry or rotate/disable after volunteer check-in finishes so old screenshots can\u2019t add runners later."}
            </p>
          </div>
        </div>
      )}

      {/* Fullscreen QR Overlay for scanning from across a room / phone screen */}
      {isFullscreenOpen && joinUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Volunteer Balloon Runner QR Code"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={closeFullscreen}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto border-2 border-line bg-panel p-4 text-center shadow-pixel space-y-4 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                🎈 VOLUNTEER BALLOON RUNNER INVITE
              </p>
              <h4 className="font-pixel text-base text-title">{contestTitle}</h4>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {effectiveLab !== "ALL" && (
                  <span className="border border-acm/60 bg-acm/10 px-2 py-0.5 font-mono text-xs font-bold text-title">
                    Assigned Lab: {effectiveLab}
                  </span>
                )}
                {expiryLabel && (
                  <span className="border border-emerald-600/60 bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold text-emerald-900 dark:text-emerald-200">
                    ⏱ {expiryLabel}
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-center">
              <QrCode
                value={joinUrl}
                size={272}
                ecc="M"
                label={`Fullscreen Volunteer Runner QR for ${contestTitle}`}
                className="border-4 border-line"
              />
            </div>

            <p className="font-term text-sm text-ink/80">
              Scan with your phone camera → sign in to Arena → tap <strong>Join as Balloon Runner</strong> → enable Push Alerts.
            </p>

            <button
              type="button"
              autoFocus
              onClick={closeFullscreen}
              className={`inline-flex items-center justify-center border-2 border-control bg-acm px-5 py-2 font-mono text-xs font-bold uppercase text-white [@media(pointer:coarse)]:min-h-11 ${FOCUS_RING}`}
            >
              CLOSE ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
