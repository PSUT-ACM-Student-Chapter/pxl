import { getIcpcContestBySlug } from "@/lib/icpc";
import {
  isIcpcJudgeActorStillAuthorized,
  resolveIcpcJudgeActor,
} from "@/lib/icpc-judge-auth";
import { subscribeIcpcJudgeEvents, type IcpcJudgeEvent } from "@/lib/icpc-judge-events";

export const dynamic = "force-dynamic";

const KEEPALIVE_MS = 25_000;
const AUTH_RECHECK_EVERY_TICKS = 3; // Re-verify auth roughly every 75s on open streams
const MAX_CONSECUTIVE_AUTH_ERRORS = 2;
const MAX_STREAM_MS = 30 * 60_000; // Bound max stream lifetime; EventSource auto-reconnects if still authorized
const encoder = new TextEncoder();

/**
 * GET /api/icpc/[slug]/judge/stream
 * Server-Sent Events stream pushing real-time notifications to open Judge Consoles
 * whenever submissions, verdicts, clarifications, or judge requests arrive.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const actor = await resolveIcpcJudgeActor(contest.id, { mode: "minimal" });
  if (!actor) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const nowMs = Date.now();
  const seatRemainingMs =
    actor.kind === "seat" ? Date.parse(actor.seatExpiresAtIso) - nowMs : MAX_STREAM_MS;
  if (!Number.isFinite(seatRemainingMs) || seatRemainingMs <= 0) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const streamLifetimeMs = Math.max(1_000, Math.min(MAX_STREAM_MS, seatRemainingMs));

  // Capture identity once during request handling so periodic checks never depend on cookies() / React.cache().
  const identity =
    actor.kind === "seat"
      ? ({ kind: "seat", seatId: actor.seatId } as const)
      : ({ kind: "user", userId: actor.userId } as const);

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let keepaliveTicks = 0;
      let consecutiveAuthErrors = 0;

      const sendRaw = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          teardown();
        }
      };

      const onEvent = (evt: IcpcJudgeEvent) => {
        sendRaw(`event: judge-update\ndata: ${JSON.stringify(evt)}\n\n`);
      };

      let unsub: (() => void) | null = null;
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
      let lifetimeTimer: ReturnType<typeof setTimeout> | null = null;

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

      const onEvict = () => {
        // Notify browser clients of eviction so excess tabs fall back to polling instead of ping-ponging reconnects.
        sendRaw(`event: evicted\ndata: ${JSON.stringify({ reason: "limit" })}\n\n`);
        teardown();
      };

      unsub = subscribeIcpcJudgeEvents(contest.id, onEvent, {
        actorId: actor.actorId,
        onEvict,
      });

      lifetimeTimer = setTimeout(teardown, streamLifetimeMs);

      keepaliveTimer = setInterval(() => {
        if (closed) return;
        keepaliveTicks += 1;
        if (keepaliveTicks % AUTH_RECHECK_EVERY_TICKS === 0) {
          void isIcpcJudgeActorStillAuthorized(contest.id, identity)
            .then((stillAuthorized) => {
              if (closed) return;
              consecutiveAuthErrors = 0;
              if (!stillAuthorized) {
                teardown();
              } else {
                sendRaw(": keepalive\n\n");
              }
            })
            .catch(() => {
              if (closed) return;
              consecutiveAuthErrors += 1;
              if (consecutiveAuthErrors >= MAX_CONSECUTIVE_AUTH_ERRORS) {
                teardown();
              } else {
                sendRaw(": keepalive\n\n");
              }
            });
          return;
        }
        sendRaw(": keepalive\n\n");
      }, KEEPALIVE_MS);

      cleanup = teardown;
      request.signal.addEventListener("abort", teardown, { once: true });

      // Tell EventSource to reconnect after 3s if a proxy/network drop occurs.
      sendRaw("retry: 3000\n");
      sendRaw(`event: ready\ndata: ${JSON.stringify({ ok: true, contestId: contest.id, at: Date.now() })}\n\n`);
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
