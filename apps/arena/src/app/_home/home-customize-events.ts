"use client";

import {
  NAV_PREFS_STORAGE_KEY,
  readScopedNavPrefs,
  serializeScopedNavPrefs,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";

export const OPEN_HOME_CUSTOMIZE_EVENT = "pxl:open-home-customize";
export const QUICK_ACCESS_VISIBILITY_EVENT = "pxl:home-quick-visibility";
export const QUICK_ACCESS_HIDDEN_COOKIE = "pxl_home_quick_hidden";
export const HOME_FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber";
const HIDDEN_COOKIE_MAX_AGE = 60 * 60 * 24 * 180;

export function writeQuickAccessHiddenCookie(viewerScope: string, hidden: boolean) {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    if (hidden) {
      document.cookie = `${QUICK_ACCESS_HIDDEN_COOKIE}=${encodeURIComponent(viewerScope)}; Path=/; Max-Age=${HIDDEN_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    } else {
      document.cookie = `${QUICK_ACCESS_HIDDEN_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    }
  } catch {
    // ignore restricted cookie environments
  }
}

export function setQuickAccessVisibility(viewerScope: string, hidden: boolean) {
  writeQuickAccessHiddenCookie(viewerScope, hidden);
  try {
    window.dispatchEvent(
      new CustomEvent<{ viewerScope: string; hidden: boolean }>(QUICK_ACCESS_VISIBILITY_EVENT, {
        detail: { viewerScope, hidden },
      }),
    );
  } catch {
    // ignore event errors
  }
}

export function readScopedNavPrefsFromStorage(
  viewerScope: string,
  fallback: StoredNavPrefs,
): { prefs: StoredNavPrefs; raw: string | null } {
  try {
    const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
    if (!raw) return { prefs: fallback, raw: null };
    const { prefs, mismatch } = readScopedNavPrefs(raw, viewerScope);
    if (mismatch) return { prefs: fallback, raw: null };
    return { prefs, raw };
  } catch {
    return { prefs: fallback, raw: null };
  }
}

export function writeScopedNavPrefsAndNotify(
  viewerScope: string,
  next: StoredNavPrefs,
  selfDispatchRef: { current: boolean },
): { ok: true; serialized: string } | { ok: false } {
  try {
    const serialized = serializeScopedNavPrefs(viewerScope, next);
    window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serialized);
    selfDispatchRef.current = true;
    try {
      window.dispatchEvent(new Event("pxl:nav-prefs-updated"));
    } finally {
      selfDispatchRef.current = false;
    }
    return { ok: true, serialized };
  } catch {
    selfDispatchRef.current = false;
    return { ok: false };
  }
}
