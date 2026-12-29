"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { Look } from "@/lib/look-fx";
import { savePref } from "./nav/prefs";

/**
 * The seasonal and holiday effects (look-fx.ts): drifting sprites, the
 * Halloween ghost on every page, and the music and sound dock. The member's
 * on/off choice goes in the `pxl-season` cookie so the server renders it too.
 * Lazy-loaded after idle so it stays out of the initial bundle.
 */
export function LookFx({ look, on }: { look: Look; on: boolean }) {
  const fx = useRef<{ stop: () => void; ghost: () => void; setOn: (next: boolean) => void } | null>(null);
  const latestOnRef = useRef(on);
  const selfDispatchRef = useRef(false);
  const path = usePathname();

  useEffect(() => {
    latestOnRef.current = on;
    fx.current?.setOn(on);
  }, [on]);

  useEffect(() => {
    const onExternalFx = (e: Event) => {
      if (selfDispatchRef.current) return;
      const next = (e as CustomEvent<boolean>).detail;
      if (typeof next !== "boolean") return;
      latestOnRef.current = next;
      fx.current?.setOn(next);
    };
    window.addEventListener("pxl:fx", onExternalFx);
    return () => window.removeEventListener("pxl:fx", onExternalFx);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      import("@/lib/look-fx").then(({ startLookFx }) => {
        if (cancelled) return;
        fx.current = startLookFx({
          look,
          on: latestOnRef.current,
          onToggle: (next) => {
            latestOnRef.current = next;
            savePref("pxl-season", next ? "auto" : "off");
            // December's falling gifts (FallingGifts.tsx) and /me AppearanceControls follow the same switch.
            selfDispatchRef.current = true;
            try {
              window.dispatchEvent(new CustomEvent("pxl:fx", { detail: next }));
            } finally {
              selfDispatchRef.current = false;
            }
          },
        });
      });
    };
    const hasRic = typeof window.requestIdleCallback === "function";
    const handle = hasRic ? window.requestIdleCallback(load, { timeout: 1500 }) : window.setTimeout(load, 1);
    return () => {
      cancelled = true;
      if (hasRic) window.cancelIdleCallback(handle);
      else clearTimeout(handle);
      fx.current?.stop();
      fx.current = null;
    };
  }, [look]);

  useEffect(() => {
    fx.current?.ghost();
  }, [path]);

  return null;
}
