import { redirect } from "next/navigation";

/**
 * Legacy /live route: unified into /contests?tab=live.
 * Keeps old bookmarks and Discord links working with zero breakage.
 */
export default function LiveRedirectPage() {
  redirect("/contests?tab=live");
}
