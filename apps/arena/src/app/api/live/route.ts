import { liveTick, liveView } from "@/lib/live";

// Polled by the /live terminal every few seconds. Each call may advance the
// live poller by a few members (at most once per ~4 s, whoever asks).
export async function GET() {
  try {
    await liveTick();
  } catch (e) {
    console.error("[live] tick failed", e);
  }
  return Response.json(await liveView(), { headers: { "cache-control": "no-store" } });
}
