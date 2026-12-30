"use client";

import { useEffect } from "react";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "./stale-action";

/**
 * Global safety net for Next.js App Router stale-deployment errors.
 * When a user keeps a tab open across a deploy and triggers a Server Action or
 * lazy chunk load from an older build, reloads the page once so they seamlessly
 * get the new bundle instead of a dead button or white error screen.
 */
export function StaleActionGuard() {
  useEffect(() => {
    const handleRejection = (event: PromiseRejectionEvent) => {
      if (!isStaleDeploymentError(event.reason)) return;
      if (tryReloadForStaleDeployment()) {
        event.preventDefault();
      }
    };

    const handleError = (event: ErrorEvent) => {
      if (!isStaleDeploymentError(event.error ?? event.message)) return;
      if (tryReloadForStaleDeployment()) {
        event.preventDefault();
      }
    };

    window.addEventListener("unhandledrejection", handleRejection);
    window.addEventListener("error", handleError);
    return () => {
      window.removeEventListener("unhandledrejection", handleRejection);
      window.removeEventListener("error", handleError);
    };
  }, []);

  return null;
}
