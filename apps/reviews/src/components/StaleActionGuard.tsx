"use client";

import { useEffect } from "react";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@/lib/stale-action";

/**
 * Listens for unhandled stale-deployment errors (Server Action IDs or JS chunks
 * invalidated by a newer rollout) that bypass React error boundaries — e.g.
 * direct `await action()` calls in click handlers — and reloads the tab once.
 */
export function StaleActionGuard() {
  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => {
      if (isStaleDeploymentError(event.reason) && tryReloadForStaleDeployment()) {
        event.preventDefault();
      }
    };
    const onError = (event: ErrorEvent) => {
      if (isStaleDeploymentError(event.error ?? event.message) && tryReloadForStaleDeployment()) {
        event.preventDefault();
      }
    };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);

  return null;
}
