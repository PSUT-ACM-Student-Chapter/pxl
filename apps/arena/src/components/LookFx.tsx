"use client";

import { useCallback } from "react";
import type { Look } from "@pxl/ui/look-fx";
import { LookFx as SharedLookFx } from "@pxl/ui/LookFx";
import { savePref } from "./nav/prefs";

/**
 * Arena wrapper around `@pxl/ui/LookFx` that persists the member's seasonal FX
 * choice in the `pxl-season` cookie and syncs `/me` & `FallingGifts` via `pxl:fx`.
 */
export function LookFx({ look, on }: { look: Look; on: boolean }) {
  const handleToggle = useCallback((next: boolean) => {
    savePref("pxl-season", next ? "auto" : "off");
  }, []);

  return <SharedLookFx look={look} on={on} onToggle={handleToggle} syncEvent="pxl:fx" />;
}
