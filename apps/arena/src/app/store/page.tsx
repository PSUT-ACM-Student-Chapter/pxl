import { redirect } from "next/navigation";

// The old store's address; the shop lives at /shop now (reached from your profile).
export default function StoreRedirect() {
  redirect("/shop");
}
