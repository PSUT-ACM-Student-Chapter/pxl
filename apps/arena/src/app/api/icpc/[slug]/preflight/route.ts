import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { runContestPreflightCheck } from "@/lib/icpc-preflight";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/preflight
 * Staff-only (`icpc.manage`) pre-flight diagnostics endpoint (#730):
 * - Default: returns JSON `ContestPreflightReport` (ulimit, somaxconn, heap, DB pool, PDF MB, CAS, worker pools, campus IP).
 * - `?sse=1`: emits 3 unbuffered SSE `ping` events spaced 100ms apart so the browser verifies live streaming through Cloudflare/Traefik.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Sign in required." }, { status: 401 });
  }
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404 });
  }
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const url = new URL(request.url);
  if (url.searchParams.get("sse") === "1") {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (let seq = 1; seq <= 3; seq++) {
            const payload = JSON.stringify({ seq, serverMs: Date.now() });
            controller.enqueue(encoder.encode(`event: ping\ndata: ${payload}\n\n`));
            if (seq < 3) {
              await new Promise((r) => setTimeout(r, 100));
            }
          }
          controller.enqueue(encoder.encode(`event: done\ndata: {"ok":true}\n\n`));
        } finally {
          try {
            controller.close();
          } catch {
            // Stream closed by client
          }
        }
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        "Content-Encoding": "identity",
      },
    });
  }

  const report = await runContestPreflightCheck(contest, request.headers);
  return Response.json(
    { ok: true, report },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
