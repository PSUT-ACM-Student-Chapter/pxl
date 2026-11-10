"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { startLookFx } from "@/lib/look-fx";

/**
 * The seasonal and holiday effects (look-fx.ts, shared with Arena):
 * drifting sprites, PXL's outfit, the Halloween ghost on every page, and the
 * music and sound dock. Choices are kept in this browser only.
 */
export function LookFx() {
  const fx = useRef<ReturnType<typeof startLookFx> | null>(null);
  const path = usePathname();
  useEffect(() => {
    fx.current = startLookFx();
    return () => fx.current?.stop();
  }, []);
  useEffect(() => {
    fx.current?.ghost();
  }, [path]);
  return null;
}
