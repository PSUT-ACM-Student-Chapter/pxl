"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_PREFS,
  PREFS_EVENT,
  PREFS_STORAGE_KEY,
  loadScreensaverPrefs,
  saveScreensaverPrefs,
  type ScreensaverPrefs,
} from "@/lib/screensaver";
import { ScreensaverCanvas } from "./ScreensaverCanvas";

/**
 * Syncs with localStorage + custom pxl:screensaver-prefs events so any toggle
 * (account menu, mobile MoreSheet, or /screensaver page) updates everywhere instantly.
 */
export function useScreensaverPrefs() {
  const [prefs, setPrefs] = useState<ScreensaverPrefs>(DEFAULT_PREFS);
  const prefsRef = useRef<ScreensaverPrefs>(DEFAULT_PREFS);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const loaded = loadScreensaverPrefs();
      prefsRef.current = loaded;
      setPrefs(loaded);
    }, 0);
    const onSync = (e: Event) => {
      const next = (e as CustomEvent<ScreensaverPrefs>).detail;
      if (next) {
        prefsRef.current = next;
        setPrefs(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREFS_STORAGE_KEY || e.key === null) {
        const loaded = loadScreensaverPrefs();
        prefsRef.current = loaded;
        setPrefs(loaded);
      }
    };
    document.addEventListener(PREFS_EVENT, onSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener(PREFS_EVENT, onSync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const update = useCallback((patch: Partial<ScreensaverPrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefs(next);
    saveScreensaverPrefs(next);
  }, []);

  return [prefs, update] as const;
}

/**
 * Mounted once in Arena's RootLayout.
 * Off by default (zero listeners). When turned on, watches any Arena page for
 * inactivity (default 5 min) and fades in the fullscreen screensaver overlay.
 */
export function IdleScreensaverProvider() {
  const pathname = usePathname();
  const [prefs] = useScreensaverPrefs();
  const [active, setActive] = useState(false);
  const activatedAtRef = useRef(0);
  const originPointerRef = useRef<{ x: number; y: number } | null>(null);

  const disabledOnRoute = pathname === "/screensaver";

  useEffect(() => {
    const onPreview = () => {
      activatedAtRef.current = performance.now();
      originPointerRef.current = null;
      setActive(true);
    };
    document.addEventListener("pxl:screensaver-preview", onPreview);
    return () => document.removeEventListener("pxl:screensaver-preview", onPreview);
  }, []);

  // Inactivity timer — only attaches listeners when idleEnabled is true.
  useEffect(() => {
    if (!prefs.idleEnabled || disabledOnRoute || active) return;

    const thresholdMs = Math.max(1, prefs.idleMinutes) * 60 * 1000;
    let timer = 0;
    let lastReset = 0;

    const arm = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      timer = window.setTimeout(() => {
        if (!document.hidden) {
          activatedAtRef.current = performance.now();
          originPointerRef.current = null;
          setActive(true);
        }
      }, thresholdMs);
    };

    const onActivity = () => {
      const now = performance.now();
      if (now - lastReset < 1000) return;
      lastReset = now;
      arm();
    };

    const onVisibility = () => {
      if (document.hidden) window.clearTimeout(timer);
      else arm();
    };

    arm();
    const events: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "scroll"];
    for (const ev of events) window.addEventListener(ev, onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, onActivity);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [prefs.idleEnabled, prefs.idleMinutes, disabledOnRoute, active]);

  // Dismiss overlay in capture phase so wake-up keys never trigger shortcuts underneath.
  useEffect(() => {
    if (!active) return;

    const dismiss = () => setActive(false);

    const onKey = (e: KeyboardEvent) => {
      if (performance.now() - activatedAtRef.current < 400) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dismiss();
    };

    const onMove = (e: PointerEvent) => {
      if (performance.now() - activatedAtRef.current < 500) return;
      if (!originPointerRef.current) {
        originPointerRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      if (Math.hypot(e.clientX - originPointerRef.current.x, e.clientY - originPointerRef.current.y) > 18) {
        dismiss();
      }
    };

    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("pointermove", onMove);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PXL Arena inactivity screensaver"
      className="fixed inset-0 z-[100] bg-[#050914] animate-[pxl-screensaver-in_260ms_ease-out]"
      onPointerDown={() => {
        if (performance.now() - activatedAtRef.current >= 400) setActive(false);
      }}
    >
      <ScreensaverCanvas
        mode={prefs.idleMode}
        showClock={prefs.showClock}
        scanlines={prefs.scanlines}
        speed={prefs.speed}
        interactive={false}
        className="h-full w-full"
      />
      <div className="pointer-events-none absolute right-4 bottom-4 max-w-[calc(100vw-2rem)] border-2 border-phosphor/60 bg-crt/90 px-3 py-1.5 font-term text-base text-glow shadow-pixel-sm">
        Move, tap, or press any key to return
      </div>
    </div>
  );
}

/**
 * Compact menu row (matching ThemeToggle variant="menu") for toggling the
 * 5-minute Arena inactivity screensaver from the account dropdown or mobile MoreSheet.
 */
export function IdleScreensaverMenuToggle() {
  const [prefs, update] = useScreensaverPrefs();
  return (
    <button
      type="button"
      onClick={() => update({ idleEnabled: !prefs.idleEnabled })}
      aria-pressed={prefs.idleEnabled}
      className="flex min-h-11 w-full items-center justify-between border-t border-ink/10 px-3 py-2 font-sans text-sm font-semibold first:border-t-0 hover:bg-sky/60 sm:min-h-0"
    >
      <span className="flex items-center gap-2">
        <span aria-hidden className="w-4 text-center text-sm leading-none">
          🖥
        </span>
        <span>Idle screensaver ({prefs.idleMinutes}m)</span>
      </span>
      <span className={`text-xs font-normal ${prefs.idleEnabled ? "font-semibold text-acm-dark" : "text-ink/60"}`}>
        {prefs.idleEnabled ? "on" : "off"}
      </span>
    </button>
  );
}
