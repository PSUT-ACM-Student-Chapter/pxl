import { currentUser } from "@/lib/auth";
import { getIcpcBalloonPermissions, getIcpcContestBySlug } from "@/lib/icpc";
import {
  getIcpcBalloonBusEpoch,
  getIcpcBalloonVersion,
  subscribeIcpcBalloonEvents,
  type IcpcBalloonBurstEvent,
} from "@/lib/icpc-balloon-events";

import {
  jitteredSseLifetimeMs,
  SSE_KEEPALIVE_FRAME,
} from "@/lib/icpc-contestant-events";

export const dynamic = "force-dynamic";

const KEEPALIVE_MS = 25_000;
const encoder = new TextEncoder();

/**
 * GET /api/icpc/[slug]/balloons/stream
 * Server-Sent Events stream pushing 250ms-coalesced balloon queue updates to connected
 * Balloon Runners with zero idle DB queries and bounded per-actor / per-contest caps.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  if (request.signal.aborted) {
    return new Response(null, { status: 499, headers: { "Cache-Control": "private, no-store" } });
  }

  const user = await currentUser();
  if (!user) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const { canRun, canManageBalloons } = await getIcpcBalloonPermissions(user, contest.id);
  if (!canRun && !canManageBalloons) {
    return Response.json(
      { ok: false, error: "Forbidden." },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (request.signal.aborted) {
    return new Response(null, { status: 499, headers: { "Cache-Control": "private, no-store" } });
  }

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (request.signal.aborted) {
        try {
          controller.close();
        } catch {
          // ignore
        }
        return;
      }

      let closed = false;
      let unsub: (() => void) | null = null;
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
      let lifetimeTimer: ReturnType<typeof setTimeout> | null = null;

      const sendBytes = (bytes: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(bytes);
        } catch {
          teardown();
        }
      };

      const sendRaw = (chunk: string) => {
        sendBytes(encoder.encode(chunk));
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
          // Stream may already be closed by client disconnect.
        }
      };

      const onEvent = (evt: IcpcBalloonBurstEvent) => {
        sendRaw(`event: balloon-update\ndata: ${JSON.stringify(evt)}\n\n`);
      };

      const onEvict = (reason: "limit" | "revoked") => {
        if (reason === "limit") {
          // Tell excess tabs they hit the stream cap so they fall back cleanly instead of reconnect ping-ponging.
          sendRaw(`event: evicted\ndata: ${JSON.stringify({ reason: "limit" })}\n\n`);
        }
        teardown();
      };

      unsub = subscribeIcpcBalloonEvents(contest.id, onEvent, {
        actorId: user.id,
        onEvict,
      });

      lifetimeTimer = setTimeout(teardown, jitteredSseLifetimeMs());
      if (typeof lifetimeTimer === "object" && "unref" in lifetimeTimer && typeof lifetimeTimer.unref === "function") {
        lifetimeTimer.unref();
      }
      keepaliveTimer = setInterval(() => {
        if (closed) return;
        sendBytes(SSE_KEEPALIVE_FRAME);
      }, KEEPALIVE_MS);
      if (typeof keepaliveTimer === "object" && "unref" in keepaliveTimer && typeof keepaliveTimer.unref === "function") {
        keepaliveTimer.unref();
      }

      cleanup = teardown;
      request.signal.addEventListener("abort", teardown, { once: true });

      sendRaw("retry: 3000\n");
      sendRaw(
        `event: ready\ndata: ${JSON.stringify({
          ok: true,
          contestId: contest.id,
          epoch: getIcpcBalloonBusEpoch(),
          version: getIcpcBalloonVersion(contest.id),
          at: Date.now(),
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
    },
  });
}
