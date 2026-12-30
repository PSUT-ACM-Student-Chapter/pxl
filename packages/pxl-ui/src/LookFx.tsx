"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { Look, LookFxOptions } from "./look-fx";

export type LookFxProps = {
  /** `"full"` runs drifting sprites, ghost, and music/sound dock; `"outfit-only"` only styles PXL's outfit. */
  mode?: "full" | "outfit-only";
  /** Optional explicit look (defaults to `?look=` preview or today's look). */
  look?: Look;
  /** Controlled seasonal FX on/off flag (omit for uncontrolled localStorage persistence). */
  on?: boolean;
  /** Called whenever the user toggles seasonal FX from the dock. */
  onToggle?: (next: boolean) => void;
  /** Optional window CustomEvent<boolean> name to keep external switches in sync (e.g. `"pxl:fx"`). */
  syncEvent?: string;
};

/**
 * Seasonal and holiday effects (`@pxl/ui/look-fx`): drifting sprites, the
 * Halloween ghost on route transitions, and the music/sound dock — or
 * `"outfit-only"` mode for apps like PXL IDE that only dress up the PXL logo.
 * Lazy-loaded after idle so it stays out of the initial JS bundle.
 */
export function LookFx({
  mode = "full",
  look,
  on,
  onToggle,
  syncEvent,
}: LookFxProps = {}) {
  const fx = useRef<{ stop: () => void; ghost: () => void; setOn: (next: boolean) => void } | null>(null);
  const latestOnRef = useRef<boolean | undefined>(on);
  const onToggleRef = useRef(onToggle);
  const selfDispatchRef = useRef(false);
  const path = usePathname();

  useEffect(() => {
    onToggleRef.current = onToggle;
  }, [onToggle]);

  useEffect(() => {
    latestOnRef.current = on;
    if (on !== undefined) fx.current?.setOn(on);
  }, [on]);

  useEffect(() => {
    if (mode !== "full" || !syncEvent) return;
    const onExternalFx = (e: Event) => {
      if (selfDispatchRef.current) return;
      const next = (e as CustomEvent<boolean>).detail;
      if (typeof next !== "boolean") return;
      latestOnRef.current = next;
      fx.current?.setOn(next);
    };
    window.addEventListener(syncEvent, onExternalFx);
    return () => window.removeEventListener(syncEvent, onExternalFx);
  }, [mode, syncEvent]);

  useEffect(() => {
    let cancelled = false;
    let outfitStyle: HTMLStyleElement | null = null;
    const root = document.documentElement;

    const load = () => {
      if (mode === "outfit-only") {
        import("./look-fx")
          .then(({ isLook, lookOf, outfitCss }) => {
            if (cancelled) return;
            const preview = new URLSearchParams(location.search).get("look");
            const resolved = isLook(preview) ? preview : (look ?? lookOf(Date.now()));
            outfitStyle = document.createElement("style");
            outfitStyle.textContent = outfitCss(resolved);
            document.head.append(outfitStyle);
            root.dataset.look = resolved;
          })
          .catch(() => {});
        return;
      }

      import("./look-fx")
        .then(({ startLookFx }) => {
          if (cancelled) return;
          const opts: LookFxOptions = {};
          if (look !== undefined) opts.look = look;
          if (latestOnRef.current !== undefined) opts.on = latestOnRef.current;
          if (onToggleRef.current || syncEvent) {
            opts.onToggle = (next) => {
              latestOnRef.current = next;
              if (onToggleRef.current) {
                onToggleRef.current(next);
              } else {
                try {
                  localStorage.setItem("pxl-look-fx", next ? "on" : "off");
                } catch {
                  // Ignore storage errors in restricted contexts.
                }
              }
              if (syncEvent) {
                selfDispatchRef.current = true;
                try {
                  window.dispatchEvent(new CustomEvent(syncEvent, { detail: next }));
                } finally {
                  selfDispatchRef.current = false;
                }
              }
            };
          }
          fx.current = startLookFx(opts);
        })
        .catch(() => {});
    };

    const hasRic = typeof window.requestIdleCallback === "function";
    const handle = hasRic
      ? window.requestIdleCallback(load, { timeout: 1500 })
      : window.setTimeout(load, 1);

    return () => {
      cancelled = true;
      if (hasRic) window.cancelIdleCallback(handle);
      else clearTimeout(handle);
      fx.current?.stop();
      fx.current = null;
      if (outfitStyle) {
        outfitStyle.remove();
        delete root.dataset.look;
      }
    };
  }, [look, mode, syncEvent]);

  useEffect(() => {
    if (mode === "full") {
      fx.current?.ghost();
    }
  }, [mode, path]);

  return null;
}
