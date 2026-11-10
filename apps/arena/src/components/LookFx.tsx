"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { type Look, startLookFx } from "@/lib/look-fx";
import { savePref } from "./nav/prefs";

/**
 * The seasonal and holiday effects (look-fx.ts): drifting sprites, the
 * Halloween ghost on every page, and the music and sound dock. The member's
 * on/off choice goes in the `pxl-season` cookie so the server renders it too.
 */
export function LookFx({ look, on }: { look: Look; on: boolean }) {
  const fx = useRef<ReturnType<typeof startLookFx> | null>(null);
  const path = usePathname();
  useEffect(() => {
    fx.current = startLookFx({
      look,
      on,
      onToggle: (next) => {
        savePref("pxl-season", next ? "auto" : "off");
        // December's falling gifts (FallingGifts.tsx) follow the same switch.
        window.dispatchEvent(new CustomEvent("pxl:fx", { detail: next }));
      },
    });
    return () => fx.current?.stop();
  }, [look, on]);
  useEffect(() => {
    fx.current?.ghost();
  }, [path]);
  return null;
}
