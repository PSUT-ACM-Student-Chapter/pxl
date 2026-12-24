"use client";

import Link from "next/link";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Badge, Button, ButtonLink, Card, Inset, type BadgeTone } from "@pxl/ui";
import { pickTipIndex, tipsForSurface, type ArenaTip, type TipBadge } from "@/lib/tips";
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

const BADGE_TONE: Record<TipBadge, BadgeTone> = {
  "PRO TIP": "warning",
  SETUP: "danger",
  STUDENT: "info",
  COACH: "success",
  TRAINER: "accent",
  MANAGER: "neutral",
  ADMIN: "neutral",
};

/**
 * Shared link renderer for tips. Uses a plain `<a>` for `/auth/*` routes so Next.js
 * never prefetches OAuth redirect handlers or clobbers OAuth state cookies.
 */
function TipLink({ tip }: { tip: ArenaTip }) {
  if (!tip.href) return null;
  const label = tip.hrefLabel ?? (tip.external ? "Open ↗" : "Open");
  if (tip.href.startsWith("/auth/")) {
    return (
      <a
        href={tip.href}
        className="inline-flex min-h-7 items-center rounded-[2px] border border-control bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-ink hover:bg-subtle"
      >
        {label}
      </a>
    );
  }
  return (
    <ButtonLink href={tip.href} external={tip.external} variant="secondary" size="sm" className="min-h-7 px-2 py-0.5">
      {label}
    </ButtonLink>
  );
}

/**
 * Compact, single-row homepage tip strip built with @pxl/ui primitives.
 * Rotates gently across a small shortlist of high-signal setup nudges & shortcuts,
 * and can be dismissed in one click with instant undo.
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
      <Inset tone="neutral" role="status" className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-ink/80">
          Homepage tips hidden. Re-enable anytime in{" "}
          <Link href="/me" className="font-semibold underline">
            Settings
          </Link>{" "}
          or{" "}
          <Link href="/help" className="font-semibold underline">
            Help
          </Link>
          .
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            className="min-h-7 px-2 py-0.5"
            onClick={() => {
              setDisabled(false);
              setJustHidden(false);
            }}
          >
            Undo
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="min-h-7 min-w-7 p-1 text-xs"
            onClick={() => setJustHidden(false)}
            aria-label="Close notice"
          >
            ✕
          </Button>
        </div>
      </Inset>
    );
  }

  const idx = pickTipIndex(tips.length, seed + offset);
  const tip = tips[idx];

  return (
    <Inset
      tone={tip.badge === "SETUP" ? "info" : "neutral"}
      role="region"
      aria-label="Arena tip"
      className="flex flex-wrap items-center justify-between gap-2.5 py-2"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs sm:text-sm">
        <Badge tone={BADGE_TONE[tip.badge]} icon={tip.icon}>
          {tip.badge === "SETUP" ? "Setup" : "Tip"}
        </Badge>
        <p className="min-w-0 flex-1 leading-snug text-ink/90">
          <strong className="text-title">{tip.title}:</strong> {tip.text}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <TipLink tip={tip} />
        {tips.length > 1 && (
          <Button
            size="icon"
            variant="ghost"
            className="min-h-7 min-w-7 p-1 text-xs"
            onClick={() => setOffset((n) => (n + 1) % tips.length)}
            aria-label="Next tip"
            title="Next tip"
          >
            ↻
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="min-h-7 min-w-7 p-1 text-xs"
          onClick={() => {
            setDisabled(true);
            setJustHidden(true);
          }}
          aria-label="Hide homepage tips"
          title="Hide homepage tips"
        >
          ✕
        </Button>
      </div>
    </Inset>
  );
}

/** Preference switch for `/me` (Settings) and `/help` built with @pxl/ui primitives. */
export function TipsPreferenceToggle() {
  const { disabled, hydrated, setDisabled } = useTipsPreference();
  if (!hydrated) return null;

  return (
    <Card padding="sm" className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold text-title">💡 Homepage Tips</p>
          <Badge tone={disabled ? "neutral" : "success"}>{disabled ? "Hidden" : "Shown"}</Badge>
        </div>
        <p className="text-xs text-ink/75">
          Show one compact daily tip or setup reminder on the homepage.
        </p>
      </div>
      <Button
        size="sm"
        variant={disabled ? "primary" : "secondary"}
        role="switch"
        aria-checked={!disabled}
        onClick={() => setDisabled(!disabled)}
      >
        {disabled ? "Show tips" : "Hide tips"}
      </Button>
    </Card>
  );
}
