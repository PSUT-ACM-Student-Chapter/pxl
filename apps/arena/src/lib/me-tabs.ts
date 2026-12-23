export type MeTabId = "accounts" | "profile" | "notifications";

/** Resolve `/me?tab=...` query parameter into a canonical Settings tab ID. */
export function resolveMeTab(raw: string | string[] | undefined): MeTabId {
  const val = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  if (val === "profile" || val === "settings" || val === "preferences") return "profile";
  if (val === "notifications") return "notifications";
  return "accounts";
}

/** Resolve `/me#<hash>` deep links (such as `#batch`, `#discord`, `#handle`, `#apikey`, `#notifications`). */
export function tabFromHash(hash: string): { tab: MeTabId; anchor: string } | null {
  const h = hash.replace(/^#/, "").trim().toLowerCase();
  if (!h) return null;
  if (h === "notifications") return { tab: "notifications", anchor: "notifications" };
  if (h === "profile" || h === "settings" || h === "batch" || h === "privacy" || h === "preferences" || h === "cats" || h === "tips") {
    return { tab: "profile", anchor: h === "privacy" || h === "preferences" || h === "profile" ? "settings" : h };
  }
  if (h === "discord" || h === "handle" || h === "apikey" || h === "accounts" || h === "account") {
    return { tab: "accounts", anchor: h === "account" || h === "accounts" ? "handle" : h };
  }
  return null;
}
