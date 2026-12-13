"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pickTipIndex, tipsForSurface, type ArenaTip, type TipBadge, type TipSurface } from "@/lib/tips";
import { Pxl } from "./Pxl";
import { useTourContext } from "./PxlTour";

const KEY_DISABLED = "pxl-tips-disabled";
const EVENT_PREF = "pxl:tips-pref";

function readDisabled(): boolean {
  try {
    return window.localStorage.getItem(KEY_DISABLED) === "1";
  } catch {
    return false;
  }
}

function writeDisabled(disabled: boolean) {
  try {
    if (disabled) window.localStorage.setItem(KEY_DISABLED, "1");
    else window.localStorage.removeItem(KEY_DISABLED);
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  document.dispatchEvent(new Event(EVENT_PREF));
}

function subscribeTipsPref(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY_DISABLED) onChange();
  };
  document.addEventListener(EVENT_PREF, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener(EVENT_PREF, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Reactive tips preference synced across tabs and SSR-safe (returns "ssr" on server). */
function useTipsPreference() {
  const snapshot = useSyncExternalStore<"ssr" | "on" | "off">(
    subscribeTipsPref,
    () => (readDisabled() ? "off" : "on"),
    () => "ssr",
  );
  const setDisabled = useCallback((next: boolean) => writeDisabled(next), []);
  return { hydrated: snapshot !== "ssr", disabled: snapshot === "off", setDisabled };
}

const BADGE_CLASS: Record<TipBadge, string> = {
  "PRO TIP": "bg-amber text-ink",
  SETUP: "bg-signal text-white",
  STUDENT: "bg-sky text-title",
  COACH: "bg-phosphor text-ink",
  TRAINER: "bg-grape/25 text-title",
  MANAGER: "bg-beige text-ink",
  ADMIN: "bg-navy text-paper",
};

/**
 * Shared link renderer for tips. Uses a plain `<a>` for `/auth/*` routes so Next.js
 * never prefetches OAuth redirect handlers or clobbers OAuth state cookies.
 */
function TipLink({ tip }: { tip: ArenaTip }) {
  if (!tip.href) return null;
  const label = tip.hrefLabel ?? (tip.external ? "OPEN ↗" : "OPEN ▶");
  if (tip.external) {
    return (
      <a href={tip.href} target="_blank" rel="noreferrer noopener" className="chip whitespace-nowrap">
        {label}
      </a>
    );
  }
  if (tip.href.startsWith("/auth/")) {
    return (
      <a href={tip.href} className="chip whitespace-nowrap">
        {label}
      </a>
    );
  }
  return (
    <Link href={tip.href} className="chip whitespace-nowrap">
      {label}
    </Link>
  );
}

/**
 * Homepage Tips & Tricks card/banner: rotates daily, lets visitors browse tips
 * with ◀ / ▶, and includes a 1-click disable switch with instant undo.
 */
export function HomeTipsBanner({ seed = 0 }: { seed?: number }) {
  const ctx = useTourContext();
  const { disabled, hydrated, setDisabled } = useTipsPreference();
  const tips = useMemo(() => tipsForSurface(ctx, "home"), [ctx]);
  const [offset, setOffset] = useState(0);
  const [justHidden, setJustHidden] = useState(false);

  if (!hydrated || tips.length === 0) return null;

  if (disabled) {
    if (!justHidden) return null;
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 border-2 border-dashed border-line/50 bg-surface px-3.5 py-2 text-xs text-ink/80"
      >
        <span>
          Tips &amp; tricks hidden. You can re-enable them anytime in{" "}
          <Link href="/me" className="font-semibold underline">
            Settings
          </Link>{" "}
          or{" "}
          <Link href="/help" className="font-semibold underline">
            Help
          </Link>
          .
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setDisabled(false);
              setJustHidden(false);
            }}
            className="chip"
          >
            UNDO
          </button>
          <button
            type="button"
            onClick={() => setJustHidden(false)}
            aria-label="Close notice"
            className="text-ink/60 hover:text-ink"
          >
            ✕
          </button>
        </div>
      </div>
    );
  }

  const idx = pickTipIndex(tips.length, seed + offset);
  const tip = tips[idx];

  return (
    <section
      aria-label="Arena tips and tricks"
      className="border-2 border-line bg-amber/15 p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] sm:px-4 sm:py-3"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden
            className="grid h-9 w-9 shrink-0 place-items-center border-2 border-line bg-surface text-base"
          >
            {tip.icon}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="border border-line bg-amber px-1.5 py-0.5 font-pixel text-[7px] leading-tight text-ink">
                💡 TIP &amp; TRICK
              </span>
              <span className={`border border-line px-1.5 py-0.5 font-pixel text-[7px] leading-tight ${BADGE_CLASS[tip.badge]}`}>
                {tip.badge}
              </span>
              <span className="font-term text-sm text-ink/65">
                {idx + 1}/{tips.length}
              </span>
            </div>
            <p className="text-sm leading-snug text-ink">
              <strong className="text-title">{tip.title}:</strong> {tip.text}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
          <TipLink tip={tip} />
          {tips.length > 1 && (
            <div className="inline-flex items-center">
              <button
                type="button"
                onClick={() => setOffset((n) => (n - 1 + tips.length) % tips.length)}
                aria-label="Previous tip"
                title="Previous tip"
                className="inline-flex min-h-7 items-center border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] text-title hover:bg-sky/50"
              >
                ◀
              </button>
              <button
                type="button"
                onClick={() => setOffset((n) => (n + 1) % tips.length)}
                aria-label="Next tip"
                title="Next tip"
                className="inline-flex min-h-7 items-center border-y-2 border-r-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] text-title hover:bg-sky/50"
              >
                ▶
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setDisabled(true);
              setJustHidden(true);
            }}
            title="Disable tips & tricks across the Arena"
            className="px-1.5 py-1 text-xs text-ink/65 underline hover:text-ink"
          >
            Hide tips
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Contextual tip shown after finishing a problem (GitGud / Daily Gud) or
 * submitting a form. Can render as a floating PXL pop-up or an inline card,
 * and can be dismissed (including via Escape) or permanently disabled in 1 click.
 */
export function PostActionTip({
  surface,
  variant = "popup",
  heading = "NICE WORK! QUICK TIP",
  seed = 0,
}: {
  surface: Exclude<TipSurface, "home">;
  variant?: "popup" | "inline";
  heading?: string;
  seed?: number;
}) {
  const ctx = useTourContext();
  const { disabled, hydrated, setDisabled } = useTipsPreference();
  const tips = useMemo(() => tipsForSurface(ctx, surface), [ctx, surface]);
  const [dismissed, setDismissed] = useState(false);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (variant !== "popup" || dismissed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDismissed(true);
    };
    const onTourStart = () => setDismissed(true);
    window.addEventListener("keydown", onKey);
    document.addEventListener("pxl:tour", onTourStart);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pxl:tour", onTourStart);
    };
  }, [variant, dismissed]);

  if (!hydrated || disabled || dismissed || tips.length === 0) return null;

  const idx = pickTipIndex(tips.length, seed + offset);
  const tip = tips[idx];

  const body = (
    <div className="min-w-0 flex-1 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="border border-line bg-amber px-1.5 py-0.5 font-pixel text-[7px] leading-tight text-ink">
          💡 {heading}
        </span>
        <span className={`border border-line px-1.5 py-0.5 font-pixel text-[7px] leading-tight ${BADGE_CLASS[tip.badge]}`}>
          {tip.badge}
        </span>
      </div>
      <p className="leading-snug text-ink">
        <strong className="text-title">
          {tip.icon} {tip.title}:
        </strong>{" "}
        {tip.text}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <TipLink tip={tip} />
        {tips.length > 1 && (
          <button
            type="button"
            onClick={() => setOffset((n) => (n + 1) % tips.length)}
            className="chip whitespace-nowrap"
          >
            NEXT TIP ↻
          </button>
        )}
        <button type="button" onClick={() => setDismissed(true)} className="chip whitespace-nowrap">
          GOT IT
        </button>
        <button
          type="button"
          onClick={() => setDisabled(true)}
          className="text-xs text-ink/70 underline hover:text-ink"
        >
          Disable tips
        </button>
      </div>
    </div>
  );

  if (variant === "inline") {
    return (
      <div
        role="note"
        aria-label="PXL tip"
        className="flex items-start gap-3 border-2 border-line bg-amber/15 p-3.5"
      >
        <Pxl size={42} mood="happy" />
        {body}
      </div>
    );
  }

  return (
    <aside
      aria-label="PXL tip"
      className="fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-50 flex items-start gap-3 border-2 border-line bg-panel p-3.5 shadow-[4px_4px_0_0_var(--color-shadow)] sm:left-auto sm:max-w-sm md:bottom-4"
    >
      <Pxl size={44} mood="happy" />
      {body}
    </aside>
  );
}

/** Preference switch for `/me` (Settings) and `/help` so users can disable or re-enable Tips & Tricks anytime. */
export function TipsPreferenceToggle() {
  const { disabled, hydrated, setDisabled } = useTipsPreference();
  if (!hydrated) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/40 bg-surface p-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-title">💡 Arena Tips &amp; Tricks</p>
        <p className="text-xs text-ink/75">
          Show helpful role-tailored PXL tips on the homepage, Settings, Notifications, and after finishing a problem or form.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={!disabled}
        onClick={() => setDisabled(!disabled)}
        className={`border-2 border-line px-3 py-1.5 font-pixel text-[8px] cursor-pointer transition-colors ${
          disabled ? "bg-panel text-ink/75 hover:bg-sky/40" : "bg-phosphor text-ink hover:opacity-90"
        }`}
      >
        {disabled ? "OFF · ENABLE" : "✓ ON · DISABLE"}
      </button>
    </div>
  );
}
