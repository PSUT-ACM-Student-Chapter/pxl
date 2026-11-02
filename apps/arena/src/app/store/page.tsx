import { redirect } from "next/navigation";

// The GIT GUD store was removed; keep old links (Discord messages, bookmarks) working.
export default function StoreRedirect() {
  redirect("/gitgud");
}
