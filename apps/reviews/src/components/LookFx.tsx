"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * The seasonal and holiday effects (look-fx.ts, shared with Arena):
 * drifting sprites, PXL's outfit, the Halloween ghost on every page, and the
 * music and sound dock. Choices are kept in this browser only.
 */
export function LookFx() {
  const fx = useRef<{ stop(): void; ghost(): void } | null>(null);
  const path = usePathname();
  useEffect(() => {
    let cancelled = false;
    import("@/lib/look-fx").then(({ startLookFx }) => {
      if (cancelled) return;
      fx.current = startLookFx();
    });
    return () => {
      cancelled = true;
      fx.current?.stop();
      fx.current = null;
    };
  }, []);
  useEffect(() => {
    fx.current?.ghost();
  }, [path]);
  return null;
}
