import { currentUser } from "@/lib/auth";
import { isDecember, monthGifts } from "@/lib/gifts";

// GET /api/gifts — the signed-in member's gifts (solves this month), for the
// /gifts page to pick up new ones. December only; admins can ?preview=1.
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user?.cfHandle) return Response.json({ active: false, gifts: [] });
  const preview = user.isAdmin && new URL(request.url).searchParams.get("preview") === "1";
  if (!isDecember() && !preview) return Response.json({ active: false, gifts: [] });
  return Response.json({ active: true, ...(await monthGifts(user.id)) }, { headers: { "cache-control": "private, no-store" } });
}
