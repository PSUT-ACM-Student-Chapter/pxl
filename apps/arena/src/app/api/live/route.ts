import { liveTick, liveView } from "@/lib/live";

// Polled by the /live terminal every few seconds. Each call may advance the
// live poller by a few members (at most once per ~4 s, whoever asks).
export async function GET() {
  try {
    await liveTick();
  } catch (e) {
    console.error("[live] tick failed", e);
  }
  const view = await liveView();
  // Same data for everyone: cache briefly when live, longer when idle so CDN absorbs repeat polls.
  const cacheControl = view.isLive
    ? "public, max-age=0, s-maxage=3, stale-while-revalidate=10"
    : "public, max-age=0, s-maxage=60, stale-while-revalidate=120";
  return Response.json(view, {
    headers: { "cache-control": cacheControl },
  });
}
