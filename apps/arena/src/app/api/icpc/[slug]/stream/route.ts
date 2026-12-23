import { getIcpcContestBySlug } from "@/lib/icpc";
import {
  subscribeIcpcContestantEvents,
  type IcpcContestantEvent,
} from "@/lib/icpc-contestant-events";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export const dynamic = "force-dynamic";

const KEEPALIVE_MS = 25_000;
const MAX_STREAM_MS = 30 * 60_000;
const encoder = new TextEncoder();

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/stream
 * Scoped Server-Sent Events stream pushing real-time submission progress
 * ("Compiling" -> "Running 14/50" -> "AC") and contest updates directly to the
 * authenticated contestant/IDE session with zero polling lag.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const cors = ideCorsHeaders(request.headers.get("origin"));
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store", ...cors } },
    );
  }

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store", ...cors } },
    );
  }

  const teamId = actor.teamId;
  const userId = actor.userId;
  const actorId = teamId ? `team:${teamId}` : userId ? `user:${userId}` : "staff";

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsub: (() => void) | null = null;
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
      let lifetimeTimer: ReturnType<typeof setTimeout> | null = null;

      const sendRaw = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          teardown();
        }
      };

      const teardown = () => {
        if (closed) return;
        closed = true;
        if (keepaliveTimer) clearInterval(keepaliveTimer);
        if (lifetimeTimer) clearTimeout(lifetimeTimer);
        unsub?.();
        request.signal.removeEventListener("abort", teardown);
        try {
          controller.close();
        } catch {
          // ignore close errors on client disconnect
        }
      };

      const onEvent = (evt: IcpcContestantEvent) => {
        sendRaw(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
      };

      const onEvict = () => {
        sendRaw(`event: evicted\ndata: ${JSON.stringify({ reason: "limit" })}\n\n`);
        teardown();
      };

      unsub = subscribeIcpcContestantEvents(contest.id, onEvent, {
        actorId,
        teamId,
        userId,
        onEvict,
      });

      lifetimeTimer = setTimeout(teardown, MAX_STREAM_MS);
      keepaliveTimer = setInterval(() => {
        sendRaw(": keepalive\n\n");
      }, KEEPALIVE_MS);

      cleanup = teardown;
      request.signal.addEventListener("abort", teardown, { once: true });

      sendRaw("retry: 3000\n");
      sendRaw(
        `event: ready\ndata: ${JSON.stringify({
          ok: true,
          contestId: contest.id,
          serverNowMs: Date.now(),
        })}\n\n`,
      );
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...cors,
    },
  });
}
