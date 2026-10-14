import { liveTick, liveView } from "@/lib/live";

// Polled by the /live terminal every few seconds. Each call may advance the
// live poller by a few members (at most once per ~4 s, whoever asks).
export async function GET() {
  try {
    await liveTick();
  } catch (e) {
    console.error("[live] tick failed", e);
  }
  // Same data for everyone: let Vercel's CDN answer repeat requests for 3 s, so a
  // flood of requests reaches the database a few times a second at most.
  return Response.json(await liveView(), {
    headers: { "cache-control": "public, max-age=0, s-maxage=3, stale-while-revalidate=10" },
  });
}
