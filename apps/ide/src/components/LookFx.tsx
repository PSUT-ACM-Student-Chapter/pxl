"use client";

import { useEffect } from "react";
import { isLook, lookOf, outfitCss } from "@/lib/look-fx";

/**
 * Today's seasonal or holiday look (look-fx.ts, shared with the Arena), shown
 * only as PXL's outfit on the logo: the IDE has no drifting effects, music or
 * sound buttons. ?look=… previews another look.
 */
export function LookFx() {
  useEffect(() => {
    const preview = new URLSearchParams(location.search).get("look");
    const look = isLook(preview) ? preview : lookOf(Date.now());
    const root = document.documentElement;
    const style = document.createElement("style");
    style.textContent = outfitCss(look);
    document.head.append(style);
    root.dataset.look = look;
    return () => {
      style.remove();
      delete root.dataset.look;
    };
  }, []);
  return null;
}
