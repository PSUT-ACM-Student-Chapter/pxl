"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { evaluateIcpcBannerDisplay, type ActiveIcpcBannerData } from "@/lib/icpc-upcoming-rules";

const emptySubscribe = () => () => {};

/**
 * Slim 1-line opt-in top banner for an upcoming PSUT ICPC contest (#627).
 * Plugs into `layout.tsx`'s single-banner priority chain (never stacks), auto-hides
 * on the contest's own hub/form pages or once closed/ended, advances its countdown
 * every 60s on long-lived tabs without SSR hydration mismatch, and scopes dismissal per contest.
 */
export function IcpcContestBanner({
  banner,
  nowMs,
}: {
  banner: ActiveIcpcBannerData;
  nowMs: number;
}) {
  const pathname = usePathname();
  const storageKey = `pxl_icpc_banner_dismissed_${banner.id}`;
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const trackedBannerIdRef = useRef<string | null>(null);
  const [tickState, setTickState] = useState<{ baseNowMs: number; elapsedMs: number }>({
    baseNowMs: nowMs,
    elapsedMs: 0,
  });

  useEffect(() => {
    const id = window.setInterval(() => {
      setTickState((prev) =>
        prev.baseNowMs === nowMs
          ? { baseNowMs: nowMs, elapsedMs: prev.elapsedMs + 60_000 }
          : { baseNowMs: nowMs, elapsedMs: 60_000 },
      );
    }, 60_000);
    return () => window.clearInterval(id);
  }, [nowMs]);

  const dismissedStored = useSyncExternalStore(
    emptySubscribe,
    () => {
      try {
        return sessionStorage.getItem(storageKey) === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );

  const hubPath = `/icpc/${encodeURIComponent(banner.slug)}`;
  const formPath = banner.linkedFormSlug
    ? `/forms/${encodeURIComponent(banner.linkedFormSlug)}`
    : null;
  const hiddenOnRoute = Boolean(
    pathname === hubPath ||
      pathname?.startsWith(`${hubPath}/`) ||
      (formPath && (pathname === formPath || pathname?.startsWith(`${formPath}/`))),
  );
  const effectiveNow = nowMs + (tickState.baseNowMs === nowMs ? tickState.elapsedMs : 0);
  const display = evaluateIcpcBannerDisplay(banner, effectiveNow);
  const shouldRender = dismissedId !== banner.id && !dismissedStored && !hiddenOnRoute && display.visible;

  const bannerIsLive = display.visible ? display.isLive : false;
  const bannerIsUrgent = display.visible ? display.isUrgent : false;

  useEffect(() => {
    if (!shouldRender || trackedBannerIdRef.current === banner.id) return;
    trackedBannerIdRef.current = banner.id;
    captureArenaEvent("contest_banner_viewed", {
      contest_slug: banner.slug,
      is_live: bannerIsLive,
      is_urgent: bannerIsUrgent,
    });
  }, [shouldRender, banner.id, banner.slug, bannerIsLive, bannerIsUrgent]);

  if (!shouldRender || !display.visible) return null;

  const { isLive, isUrgent, timingText } = display;

  // Uses semantic `--color-ink` so dark-mode `.announcement.bg-amber` (#33260c / #ffe3a8) stays crisp.
  const toneClass = isUrgent
    ? "bg-amber text-ink border-b-2 border-line"
    : "bg-sky text-ink border-b-2 border-line";

  const pillClass = isUrgent
    ? "border border-current/30 bg-current/10"
    : "border border-line-soft bg-surface/85 text-ink";

  const focusRingClass = isUrgent
    ? "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-current"
    : "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

  function handleDismiss() {
    setDismissedId(banner.id);
    try {
      sessionStorage.setItem(storageKey, "1");
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }

  return (
    <aside aria-label="Upcoming contest announcement" className={`announcement print:hidden ${toneClass}`}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-1.5 text-sm font-medium sm:flex-nowrap">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span aria-hidden className="shrink-0">
            {isLive ? "●" : "🏆"}
          </span>
          <span className="min-w-0 truncate font-semibold">{banner.title}</span>
          <span
            className={`hidden shrink-0 rounded-[2px] px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase sm:inline-block ${pillClass}`}
          >
            {banner.formatLabel}
          </span>
          <span className="shrink-0 font-mono text-xs opacity-85">{timingText}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={banner.ctaHref}
            onClick={() =>
              captureArenaEvent("contest_banner_clicked", {
                contest_slug: banner.slug,
                is_live: isLive,
                is_urgent: isUrgent,
              })
            }
            className={`chip ${focusRingClass} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}
          >
            {banner.ctaLabel} ▶
          </Link>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={`Dismiss ${banner.title} banner`}
            className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[2px] border border-current/35 font-mono text-xs leading-none opacity-80 transition-opacity hover:opacity-100 ${focusRingClass} pointer-coarse:h-11 pointer-coarse:w-11`}
          >
            ×
          </button>
        </div>
      </div>
    </aside>
  );
}
