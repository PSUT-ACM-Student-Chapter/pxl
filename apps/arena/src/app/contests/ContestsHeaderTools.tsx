"use client";

import { useEffect, useRef, useState } from "react";
import { buttonClasses } from "@/components/ui";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/ActionMenu";
import { usePopover } from "@/components/ui/usePopover";

function safeWebcalHref(raw: string): string {
  const s = raw.trim();
  if (s.startsWith("/api/contests.ics")) return s;
  try {
    const u = new URL(s);
    if (u.protocol === "webcal:" && u.pathname === "/api/contests.ics") return u.toString();
  } catch {
    // Fall back to relative feed path
  }
  return "/api/contests.ics";
}

function safeGoogleCalendarHref(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" && u.hostname === "calendar.google.com") return u.toString();
  } catch {
    // Reject malformed URLs
  }
  return null;
}

/**
 * Compact header-only dropdown for secondary organizer tools (Seat Maps, DOMjudge, PC²).
 * Problem Vault sits beside it as a direct secondary button so the most-used tool is 1 click away.
 */
export function OrganizerToolsMenu({
  canManageSeatMaps,
  canAccessBackupJudges,
}: {
  canManageSeatMaps: boolean;
  canAccessBackupJudges: boolean;
}) {
  const items: ActionMenuItem[] = [];
  if (canManageSeatMaps) {
    items.push({ id: "seat-maps", label: "Seat Maps", href: "/icpc?tab=seat-maps", icon: "🗺" });
  }
  if (canManageSeatMaps && canAccessBackupJudges) {
    items.push({ kind: "divider", id: "div-judges" });
  }
  if (canAccessBackupJudges) {
    items.push(
      { id: "domjudge", label: "DOMjudge", href: "/icpc?tab=domjudge", icon: "⚖" },
      { id: "pc2", label: "PC² Backup", href: "/icpc?tab=pc2", icon: "🖥" },
    );
  }
  if (items.length === 0) return null;

  return (
    <ActionMenu
      label="Organizer tools"
      align="left"
      trigger={
        <span className="inline-flex items-center gap-1">
          <span>Organizer</span>
          <span aria-hidden className="opacity-70">▾</span>
        </span>
      }
      triggerVariant="secondary"
      triggerSize="sm"
      items={items}
    />
  );
}

/**
 * Compact calendar subscription popover inside the unified Contests window bar,
 * replacing the full-width bottom Calendar Reminders window to keep the page calm.
 */
export function CalendarSubscribeMenu({
  feedUrl,
  webcalUrl,
  googleUrl,
  codeforcesOnlyUrl,
  atcoderOnlyUrl,
}: {
  feedUrl: string;
  webcalUrl: string;
  googleUrl: string;
  codeforcesOnlyUrl: string;
  atcoderOnlyUrl: string;
}) {
  const { open, box, panel, id, toggle, close } = usePopover({ arrows: false });
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const safeWebcal = safeWebcalHref(webcalUrl);
  const safeGoogle = safeGoogleCalendarHref(googleUrl);
  const safeCfOnly = safeWebcalHref(codeforcesOnlyUrl);
  const safeAcOnly = safeWebcalHref(atcoderOnlyUrl);

  async function copyFeed() {
    if (timerRef.current) clearTimeout(timerRef.current);
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopyState("copied");
      timerRef.current = setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("failed");
      timerRef.current = setTimeout(() => setCopyState("idle"), 2400);
    }
  }

  return (
    <div ref={box} className="relative inline-block tracking-normal" data-tour="contests-cal">
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={buttonClasses({ variant: "secondary", size: "sm" })}
      >
        <span aria-hidden>📅</span>
        <span>Calendar</span>
      </button>

      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Subscribe to contest calendar reminders"
          className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-[2px] border-2 border-line bg-panel p-3.5 text-left font-sans tracking-normal text-ink shadow-[3px_3px_0_0_var(--color-shadow)]"
        >
          <p className="text-xs font-semibold text-title">Calendar Reminders</p>
          <p className="mt-1 text-xs leading-relaxed text-ink/75">
            Subscribe once for automatic <strong>1h</strong> and <strong>10m</strong> reminders for Codeforces, AtCoder, and PSUT Mini Divs.
          </p>

          <div className="mt-3 flex flex-col gap-1.5">
            <a
              href={safeWebcal}
              onClick={close}
              className={buttonClasses({ variant: "primary", size: "sm", className: "w-full justify-center" })}
            >
              📅 Apple / Outlook (All)
            </a>
            {safeGoogle && (
              <a
                href={safeGoogle}
                target="_blank"
                rel="noopener noreferrer"
                onClick={close}
                className={buttonClasses({ variant: "secondary", size: "sm", className: "w-full justify-center" })}
              >
                Google Calendar ↗
              </a>
            )}
            <button
              type="button"
              onClick={copyFeed}
              className={buttonClasses({ variant: "ghost", size: "sm", className: "w-full justify-center" })}
            >
              {copyState === "copied"
                ? "✓ Feed URL copied"
                : copyState === "failed"
                  ? "Copy blocked by browser"
                  : "Copy .ics feed URL"}
            </button>
            <span className="sr-only" aria-live="polite">
              {copyState === "copied"
                ? "Calendar feed URL copied to clipboard."
                : copyState === "failed"
                  ? "Could not copy feed URL."
                  : ""}
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line-soft pt-2 text-xs text-ink/70">
            <span>One site:</span>
            <div className="flex items-center gap-1">
              <a
                href={safeCfOnly}
                onClick={close}
                className="inline-flex min-h-8 items-center rounded-[2px] px-1.5 font-mono font-semibold text-title hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
              >
                Codeforces
              </a>
              <span aria-hidden>·</span>
              <a
                href={safeAcOnly}
                onClick={close}
                className="inline-flex min-h-8 items-center rounded-[2px] px-1.5 font-mono font-semibold text-title hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
              >
                AtCoder
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
