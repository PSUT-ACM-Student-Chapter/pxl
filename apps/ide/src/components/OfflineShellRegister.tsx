"use client";

import { useEffect } from "react";

const SW_ENABLED =
  process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_ENABLE_SW === "1";

/**
 * Registers the PXL IDE offline Service Worker in production builds so reloading
 * the IDE or running cached Python keeps working when internet or Arena is down.
 */
export function OfflineShellRegister() {
  useEffect(() => {
    if (!SW_ENABLED) return;
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    let cancelled = false;
    const register = () => {
      if (cancelled) return;
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(() => {
          // Ignore registration failures (e.g. private browsing or insecure dev origin).
        });
    };

    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
    }
    return () => {
      cancelled = true;
      window.removeEventListener("load", register);
    };
  }, []);

  return null;
}
