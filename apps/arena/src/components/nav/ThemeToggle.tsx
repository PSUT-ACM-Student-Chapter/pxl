"use client";

import { useCallback } from "react";
import { normalizeThemePreference, sanitizePostHogPath } from "@pxl/analytics/config";
import { ThemeToggle as SharedThemeToggle, type ThemePreference } from "@pxl/ui/theme-toggle";
import { captureArenaEvent } from "@/components/PostHogAnalytics";

/**
 * Arena wrapper around `@pxl/ui/theme-toggle` adding `pxl-theme` cookie persistence,
 * `data-tour="theme"`, and PostHog theme-toggle telemetry.
 */
export function ThemeToggle({
  initial,
  variant = "icon",
}: {
  initial: ThemePreference;
  variant?: "icon" | "menu" | "chip";
}) {
  const handleChange = useCallback((next: "light" | "dark", prev: ThemePreference) => {
    captureArenaEvent("theme_toggled", {
      from_preference: normalizeThemePreference(prev),
      to_preference: next,
      resolved_theme: next,
      pathname: sanitizePostHogPath(window.location.pathname) ?? "/",
    });
  }, []);

  return (
    <SharedThemeToggle
      initial={initial}
      cookieName="pxl-theme"
      variant={variant}
      dataTour="theme"
      onChange={handleChange}
    />
  );
}
