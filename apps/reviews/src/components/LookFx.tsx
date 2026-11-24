"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * The seasonal and holiday effects (look-fx.ts, shared with Arena):
 * drifting sprites, PXL's outfit, the Halloween ghost on every page, and the
 * music and sound dock. Lazy-loaded after idle so it stays out of the initial bundle.
 */
export function LookFx() {
  const fx = useRef<{ stop: () => void; ghost: () => void } | null>(null);
  const path = usePathname();
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      import("@/lib/look-fx").then(({ startLookFx }) => {
        if (cancelled) return;
        fx.current = startLookFx();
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
  }, []);
  useEffect(() => {
    fx.current?.ghost();
  }, [path]);
  return null;
}
