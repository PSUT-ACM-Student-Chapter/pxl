export type MeTabId = "profile" | "notifications" | "appearance";

/** Resolve `/me?tab=...` query parameter (including legacy aliases) into one of the 3 canonical Settings tabs. */
export function resolveMeTab(raw: string | string[] | undefined): MeTabId {
  const val = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  if (val === "notifications" || val === "discord" || val === "alerts") return "notifications";
  if (
    val === "appearance" ||
    val === "navigation" ||
    val === "privacy" ||
    val === "preferences" ||
    val === "settings" ||
    val === "theme" ||
    val === "apikey"
  ) {
    return "appearance";
  }
  // Default (including legacy ?tab=accounts / ?tab=account / ?tab=profile) lands on Profile & Handle.
  return "profile";
}

/** Resolve `/me#<hash>` deep links (such as `#handle`, `#batch`, `#discord`, `#notifications`, `#navigation`, `#privacy`, `#apikey`). */
export function tabFromHash(hash: string): { tab: MeTabId; anchor: string } | null {
  const h = hash.replace(/^#/, "").trim().toLowerCase();
  if (!h) return null;
  if (h === "handle" || h === "batch" || h === "profile" || h === "account" || h === "accounts") {
    return { tab: "profile", anchor: h === "batch" ? "batch" : "handle" };
  }
  if (h === "notifications" || h === "discord") {
    return { tab: "notifications", anchor: h };
  }
  if (
    h === "appearance" ||
    h === "navigation" ||
    h === "theme" ||
    h === "zen" ||
    h === "cats" ||
    h === "tips" ||
    h === "privacy" ||
    h === "settings" ||
    h === "preferences" ||
    h === "apikey"
  ) {
    if (h === "theme" || h === "preferences") return { tab: "appearance", anchor: "appearance" };
    if (h === "settings") return { tab: "appearance", anchor: "privacy" };
    return { tab: "appearance", anchor: h };
  }
  return null;
}
