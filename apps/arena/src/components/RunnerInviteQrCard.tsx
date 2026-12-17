"use client";

import { useEffect, useState, useTransition } from "react";
import { QrCode } from "@/components/QrCode";
import {
  buildRunnerJoinUrl,
  type IcpcRunnerInviteConfig,
} from "@/lib/icpc-runner-utils";
import { upsertRunnerInviteAction } from "@/app/icpc/[slug]/admin/role-actions";

/**
 * Reusable Volunteer / Balloon Runner QR Onboarding card.
 * Shown in Admin Studio -> Roles & Notifications AND inside the Balloon Runner
 * manager toolbar so coordinators can onboard hallway volunteers in seconds.
 */
export function RunnerInviteQrCard({
  contestSlug,
  contestTitle,
  baseUrl,
  labs = [],
  initialInvite,
  onInviteChange,
  compact = false,
}: {
  contestSlug: string;
  contestTitle: string;
  baseUrl: string;
  labs?: string[];
  initialInvite: IcpcRunnerInviteConfig | null;
  onInviteChange?: (next: IcpcRunnerInviteConfig) => void;
  compact?: boolean;
}) {
  const [invite, setInvite] = useState<IcpcRunnerInviteConfig | null>(initialInvite);
  const [selectedLab, setSelectedLab] = useState<string>("ALL");
  const [fullscreen, setFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const effectiveLab = selectedLab === "ALL" || labs.includes(selectedLab) ? selectedLab : "ALL";
  const joinUrl =
    invite?.enabled && invite.code
      ? buildRunnerJoinUrl(baseUrl, contestSlug, invite.code, effectiveLab === "ALL" ? null : effectiveLab)
      : null;

  function mutate(action: "enable" | "rotate" | "disable") {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await upsertRunnerInviteAction(contestSlug, action);
        if (!res.ok) {
          setFlash({ ok: false, text: res.error });
          return;
        }
        if (res.data) {
          setInvite(res.data);
          onInviteChange?.(res.data);
        }
        setFlash({ ok: true, text: res.message ?? "Updated runner invite QR." });
      } catch {
        setFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  async function copyLink() {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFlash({ ok: false, text: "Could not copy link." });
    }
  }

  return (
    <div className="border-2 border-line bg-panel p-4 shadow-[2px_2px_0_0_var(--color-shadow)] space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              📱 Volunteer Runner QR Onboarding
            </h3>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                invite?.enabled
                  ? "border-emerald-600/70 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                  : "border-line/40 bg-surface text-ink/70"
              }`}
            >
              {invite?.enabled ? "ACTIVE" : "OFF"}
            </span>
          </div>
          <p className="mt-1 font-term text-sm text-ink/75">
            Volunteers scan this QR on their phone to sign in and join as a <strong>Balloon Runner</strong> (existing Admin/Judge roles are never downgraded).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!invite?.enabled ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => mutate("enable")}
              className="inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "ENABLING…" : "ENABLE RUNNER QR"}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={pending}
                onClick={() => setFullscreen(true)}
                className="inline-flex items-center border-2 border-line bg-acm px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-white hover:opacity-90 disabled:opacity-50"
              >
                SHOW BIG QR
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => mutate("rotate")}
                className="inline-flex items-center border-2 border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-50"
              >
                ↻ ROTATE
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => mutate("disable")}
                className="inline-flex items-center border-2 border-signal/70 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-signal hover:bg-signal/10 disabled:opacity-50"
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
          className={`flex items-center justify-between border px-3 py-1.5 font-mono text-xs ${
            flash.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="underline">
            OK
          </button>
        </div>
      )}

      {invite?.enabled && joinUrl && (
        <div className={`flex flex-col gap-4 border-t border-line/25 pt-3 ${compact ? "" : "sm:flex-row sm:items-center"}`}>
          <div className="flex flex-col items-center gap-1.5 self-start">
            <QrCode
              value={joinUrl}
              size={compact ? 148 : 164}
              label={`Volunteer Balloon Runner QR for ${contestTitle}`}
              className="border-2 border-line shadow-[2px_2px_0_0_var(--color-shadow)]"
            />
            <span className="font-mono text-[10px] font-bold uppercase text-ink/65">
              {effectiveLab === "ALL" ? "All Labs" : `Pre-filtered: ${effectiveLab}`}
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            {labs.length > 0 && (
              <div className="space-y-1">
                <label className="block font-mono text-[11px] font-bold uppercase text-ink/70">
                  Pre-select Lab when Volunteer Scans
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedLab("ALL")}
                    className={`border-2 px-2.5 py-1 font-mono text-xs font-bold ${
                      effectiveLab === "ALL"
                        ? "border-line bg-acm text-white"
                        : "border-line/40 bg-surface text-ink hover:border-line"
                    }`}
                  >
                    All Labs
                  </button>
                  {labs.map((lab) => (
                    <button
                      key={lab}
                      type="button"
                      onClick={() => setSelectedLab(lab)}
                      className={`border-2 px-2.5 py-1 font-mono text-xs font-bold ${
                        effectiveLab === lab
                          ? "border-line bg-acm text-white"
                          : "border-line/40 bg-surface text-ink hover:border-line"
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
                <code className="min-w-0 flex-1 truncate border border-line/40 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink">
                  {joinUrl}
                </code>
                <button
                  type="button"
                  onClick={copyLink}
                  className="inline-flex shrink-0 items-center border-2 border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
                >
                  {copied ? "✓ COPIED" : "COPY LINK"}
                </button>
              </div>
            </div>

            <p className="font-term text-xs text-ink/70">
              Tip: Rotate or disable this QR after volunteer check-in finishes so old screenshots can&apos;t add runners later.
            </p>
          </div>
        </div>
      )}

      {/* Fullscreen QR Overlay for scanning from across a room / phone screen */}
      {fullscreen && joinUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Volunteer Balloon Runner QR Code"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setFullscreen(false)}
        >
          <div
            className="w-full max-w-md border-2 border-line bg-panel p-6 text-center shadow-pixel space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <p className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                🎈 VOLUNTEER BALLOON RUNNER INVITE
              </p>
              <h4 className="font-pixel text-base text-title">{contestTitle}</h4>
              {effectiveLab !== "ALL" && (
                <p className="font-mono text-xs font-bold text-ink/80">Assigned Lab: {effectiveLab}</p>
              )}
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
              onClick={() => setFullscreen(false)}
              className="inline-flex items-center justify-center border-2 border-line bg-acm px-5 py-2 font-mono text-xs font-bold uppercase text-white"
            >
              CLOSE ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
