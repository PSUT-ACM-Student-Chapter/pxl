"use client";

import { useEffect } from "react";
import {
  normalizeThemePreference,
  resolveThemeMode,
  sanitizePostHogPath,
  viewportBucketForWidth,
} from "@pxl/analytics/config";
import {
  capturePxlEvent,
  identifyPxlUser,
  PxlPostHogClient,
  registerPxlSuperProperties,
  type PxlSuperProperties,
} from "@pxl/analytics/react";
import { currentTheme, THEME_KEY } from "@/lib/themes";
import { readVimMode, VIM_MODE_EVENT } from "@/lib/vim-mode";

type Props = {
  apiKey: string;
  uiHost: string;
};

const loadPostHog = () => import("posthog-js").then((m) => m.default);

/** Sanitize IDE pathnames and redact private collab room IDs (`/r/<roomId>` -> `/r/[room]`). */
export function redactIdePath(pathname: string): string {
  const clean = sanitizePostHogPath(pathname) ?? "/";
  return clean.replace(/^\/r\/[^/]+/, "/r/[room]");
}

/** Fire a named IDE interaction event (strictly zero PII / source code / filenames). */
export function captureIdeEvent(
  event: string,
  properties?: Record<string, string | number | boolean | null | undefined>,
) {
  capturePxlEvent(event, properties);
}

/** Register privacy-safe IDE super-properties (theme, vim mode, layout, viewport). */
export function registerIdeSuperProperties(properties: PxlSuperProperties) {
  registerPxlSuperProperties(properties);
}

/** Sync the signed-in Arena opaque user UUID so Arena -> IDE funnels connect without any PII. */
export function identifyIdeUser(userId: string | null | undefined) {
  identifyPxlUser(userId);
}

/**
 * Privacy-preserving PostHog analytics for PXL IDE powered by `@pxl/analytics/react`:
 * Waits for initial Arena auth resolution before firing `$pageview` so shared lab PCs never merge profiles,
 * registers coarse theme, palette, vim, viewport & reduced-motion super-properties, respects DNT,
 * redacts private collab room IDs, and scrubs `#hash` fragments so shared source code is never captured.
 */
export function PostHogAnalytics({ apiKey, uiHost }: Props) {
  useEffect(() => {
    if (!apiKey) return;
    let resizeTimer: number | null = null;
    const syncUiContext = () => {
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
      let storedTheme: string | null = null;
      try {
        storedTheme = localStorage.getItem(THEME_KEY);
      } catch {
        // ignore storage errors
      }
      const themePreference = normalizeThemePreference(
        storedTheme ? document.documentElement.dataset.theme : null,
      );
      const resolvedTheme = resolveThemeMode(themePreference, prefersDark);
      const ideTheme = currentTheme();
      const activeLook = document.documentElement.dataset.look || "default";
      registerPxlSuperProperties({
        theme_preference: themePreference,
        resolved_theme: resolvedTheme,
        ide_theme: ideTheme,
        vim_mode: readVimMode(),
        active_look: activeLook,
        viewport_bucket: viewportBucketForWidth(window.innerWidth),
        reduced_motion: reducedMotion,
      });
    };
    const onVimToggle = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail;
      const enabled = typeof detail?.enabled === "boolean" ? detail.enabled : readVimMode();
      registerPxlSuperProperties({ vim_mode: enabled });
      capturePxlEvent("ide_vim_toggled", { enabled });
    };
    const onResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(syncUiContext, 250);
    };
    syncUiContext();
    const motionMq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const colorMq = window.matchMedia?.("(prefers-color-scheme: dark)");
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("pxl:theme", syncUiContext);
    document.addEventListener(VIM_MODE_EVENT, onVimToggle);
    motionMq?.addEventListener("change", syncUiContext);
    colorMq?.addEventListener("change", syncUiContext);
    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pxl:theme", syncUiContext);
      document.removeEventListener(VIM_MODE_EVENT, onVimToggle);
      motionMq?.removeEventListener("change", syncUiContext);
      colorMq?.removeEventListener("change", syncUiContext);
    };
  }, [apiKey]);

  return (
    <PxlPostHogClient
      app="ide"
      apiKey={apiKey}
      uiHost={uiHost}
      loadPostHog={loadPostHog}
      urlSanitization="strip_hash"
      redactPath={redactIdePath}
      enableSessionRecording={true}
      respectDnt={true}
      disableFeatureFlags={true}
      disableSurveys={true}
      waitForIdentity={true}
    />
  );
}
