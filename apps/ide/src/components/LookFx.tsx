"use client";

import { useEffect } from "react";

/**
 * Today's seasonal or holiday look (look-fx.ts, shared with the Arena), shown
 * only as PXL's outfit on the logo: the IDE has no drifting effects, music or
 * sound buttons. ?look=… previews another look.
 */
export function LookFx() {
  useEffect(() => {
    let cancelled = false;
    let style: HTMLStyleElement | null = null;
    const root = document.documentElement;
    import("@/lib/look-fx").then(({ isLook, lookOf, outfitCss }) => {
      if (cancelled) return;
      const preview = new URLSearchParams(location.search).get("look");
      const look = isLook(preview) ? preview : lookOf(Date.now());
      style = document.createElement("style");
      style.textContent = outfitCss(look);
      document.head.append(style);
      root.dataset.look = look;
    });
    return () => {
      cancelled = true;
      style?.remove();
      delete root.dataset.look;
    };
  }, []);
  return null;
}
