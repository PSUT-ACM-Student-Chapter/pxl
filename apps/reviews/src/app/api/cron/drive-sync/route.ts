import { safeEqual } from "@/lib/crypto";
import { driveConfigured, syncToDrive } from "@/lib/drive";

// Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!driveConfigured()) return Response.json({ skipped: "drive not configured" });
  return Response.json(await syncToDrive());
}
