"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  resolveQuickPaletteEntries,
  toggleQuickPin,
  type PopularHighlight,
  type QuickAccessPageOption,
} from "@/lib/home-popular-model";
import {
  EMPTY_NAV_PREFS,
  MAX_PINNED_FAVORITES,
  NAV_PREFS_STORAGE_KEY,
  readScopedNavPrefs,
  serializeScopedNavPrefs,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";

const HIDDEN_COOKIE_NAME = "pxl_home_quick_hidden";
const HIDDEN_COOKIE_MAX_AGE = 60 * 60 * 24 * 180;
const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber";

function writeHiddenCookie(viewerScope: string, hidden: boolean) {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    if (hidden) {
      document.cookie = `${HIDDEN_COOKIE_NAME}=${encodeURIComponent(viewerScope)}; Path=/; Max-Age=${HIDDEN_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    } else {
      document.cookie = `${HIDDEN_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    }
  } catch {
    // ignore restricted cookie environments
  }
}

/**
 * Calm, zero-DB-write Home Quick-Access Strip (`#651`):
 * - Row 1 (signed-in / returning): Pinned & Recently visited pages from localStorage (policy-filtered)
 * - Row 2: 5-minute cached "Popular Right Now" live club highlights
 * - Dismissible with a quiet 1-click restore chip (cookie-backed for zero CLS).
 */
export function QuickAccessStrip({
  viewerScope,
  initialPrefs,
  initialHidden = false,
  allowedPages,
  popular,
}: {
  viewerScope: string;
  initialPrefs?: StoredNavPrefs | null;
  initialHidden?: boolean;
  allowedPages: QuickAccessPageOption[];
  popular: PopularHighlight[];
}) {
  const [prefs, setPrefs] = useState<StoredNavPrefs>(() => initialPrefs ?? EMPTY_NAV_PREFS);
  const [hidden, setHidden] = useState(initialHidden);
  const selfDispatchRef = useRef(false);
  const lastSerializedRef = useRef<string | null>(null);
  const fallbackRef = useRef<StoredNavPrefs>(initialPrefs ?? EMPTY_NAV_PREFS);

  useEffect(() => {
    fallbackRef.current = initialPrefs ?? EMPTY_NAV_PREFS;
  }, [initialPrefs]);

  useEffect(() => {
    const syncFromStorage = () => {
      if (selfDispatchRef.current) return;
      try {
        const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
        if (raw && raw === lastSerializedRef.current) return;
        if (!raw) {
          lastSerializedRef.current = null;
          setPrefs(fallbackRef.current);
          return;
        }
        const { prefs: stored, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (mismatch) {
          lastSerializedRef.current = null;
          setPrefs(fallbackRef.current);
          return;
        }
        lastSerializedRef.current = raw;
        setPrefs(stored);
      } catch {
        setPrefs(fallbackRef.current);
      }
    };
    const t = window.setTimeout(syncFromStorage, 0);
    window.addEventListener("pxl:nav-prefs-updated", syncFromStorage);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pxl:nav-prefs-updated", syncFromStorage);
    };
  }, [viewerScope]);

  const allowedSet = useMemo(() => new Set(allowedPages.map((p) => p.href)), [allowedPages]);

  const jumpItems = useMemo(() => {
    const resolved = resolveQuickPaletteEntries(allowedPages, prefs, 6);
    const out: Array<QuickAccessPageOption & { pinned: boolean }> = [
      ...resolved.pinned.map((p) => ({ href: p.href, label: p.label, hint: p.hint, pinned: true })),
      ...resolved.recent.map((r) => ({ href: r.href, label: r.label, hint: r.hint, pinned: false })),
    ];
    return out.slice(0, 6);
  }, [allowedPages, prefs]);

  const validPinCount = prefs.pins.length;

  const togglePin = (href: string) => {
    const nextPins = toggleQuickPin(prefs.pins, href, allowedSet, MAX_PINNED_FAVORITES);
    if (nextPins.length === prefs.pins.length && nextPins.every((p, i) => p === prefs.pins[i])) return;
    const next: StoredNavPrefs = { ...prefs, pins: nextPins };
    setPrefs(next);
    try {
      const serialized = serializeScopedNavPrefs(viewerScope, next);
      lastSerializedRef.current = serialized;
      window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serialized);
      selfDispatchRef.current = true;
      window.dispatchEvent(new Event("pxl:nav-prefs-updated"));
      selfDispatchRef.current = false;
    } catch {
      selfDispatchRef.current = false;
    }
  };

  if (jumpItems.length === 0 && popular.length === 0) {
    return null;
  }

  if (hidden) {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            setHidden(false);
            writeHiddenCookie(viewerScope, false);
          }}
          className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[2px] border border-line-soft bg-surface px-2.5 py-1 font-mono text-xs text-ink/75 transition-colors hover:border-line hover:text-title pointer-coarse:min-h-11 ${FOCUS_RING}`}
        >
          <span aria-hidden>⚡</span>
          <span>Show Quick Access</span>
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Quick access and popular in Arena"
      className="rounded-[2px] border-2 border-line bg-panel px-3.5 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-pixel text-[10px] tracking-wider text-ink/75 uppercase">Quick Access</span>
          <button
            type="button"
            onClick={() => document.dispatchEvent(new Event("pxl:search"))}
            className={`hidden cursor-pointer items-center gap-1 rounded-[2px] border border-line-soft bg-surface px-2 py-0.5 font-mono text-[11px] text-ink/75 hover:border-line hover:text-title sm:inline-flex pointer-coarse:hidden ${FOCUS_RING}`}
            title="Open Command Palette (Ctrl/⌘+K)"
          >
            <span>Search</span>
            <kbd aria-hidden className="font-mono text-[10px]">⌘K</kbd>
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            setHidden(true);
            writeHiddenCookie(viewerScope, true);
          }}
          aria-label="Hide Quick Access strip"
          className={`inline-flex min-h-7 cursor-pointer items-center rounded-[2px] px-1.5 font-mono text-[11px] text-ink/65 transition-colors hover:bg-surface hover:text-title pointer-coarse:min-h-11 ${FOCUS_RING}`}
        >
          Hide ×
        </button>
      </div>

      <div className="mt-2.5 space-y-3">
        {jumpItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-[11px] font-semibold uppercase text-ink/65">
              Recent &amp; Pinned:
            </span>
            {jumpItems.map((item) => {
              const pinsFull = !item.pinned && validPinCount >= MAX_PINNED_FAVORITES;
              return (
                <span
                  key={item.href}
                  className="inline-flex items-center rounded-[2px] border border-line-soft bg-surface text-xs transition-colors hover:border-line"
                >
                  <Link
                    href={item.href}
                    title={item.hint}
                    className={`inline-flex min-h-8 items-center px-2 py-1 font-semibold text-title hover:text-acm-dark pointer-coarse:min-h-11 ${FOCUS_RING}`}
                  >
                    <span>{item.label}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => togglePin(item.href)}
                    disabled={pinsFull}
                    aria-pressed={item.pinned}
                    aria-label={item.pinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                    title={
                      item.pinned
                        ? "Unpin shortcut"
                        : pinsFull
                          ? `Max ${MAX_PINNED_FAVORITES} pinned favorites (unpin one first)`
                          : `Pin favorite (up to ${MAX_PINNED_FAVORITES})`
                    }
                    className={`inline-flex min-h-8 items-center justify-center border-l border-line-soft px-1.5 text-[11px] transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${FOCUS_RING} ${
                      item.pinned
                        ? "cursor-pointer bg-amber/20 text-title hover:bg-amber/35"
                        : pinsFull
                          ? "cursor-not-allowed text-ink/30"
                          : "cursor-pointer text-ink/55 hover:bg-subtle hover:text-title"
                    }`}
                  >
                    <span aria-hidden>{item.pinned ? "★" : "☆"}</span>
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {popular.length > 0 && (
          <div className="space-y-1.5">
            <p className="font-mono text-[11px] font-semibold uppercase text-ink/65">
              Happening in Arena
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
              {popular.map((h) => (
                <Link
                  key={h.id}
                  href={h.href}
                  className={`group flex min-w-0 items-center gap-2.5 rounded-[2px] border-2 px-2.5 py-2 transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                    h.live
                      ? "border-signal bg-signal/10 hover:bg-signal/15"
                      : "border-line-soft bg-surface hover:border-line hover:bg-subtle"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`shrink-0 text-sm ${h.live ? "motion-safe:animate-pulse text-signal" : "text-ink/80"}`}
                  >
                    {h.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-title group-hover:underline">
                      {h.label}
                    </span>
                    <span className="block truncate font-mono text-[11px] text-ink/70">
                      {h.detail}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
