import { getIcpcContestBySlug } from "@/lib/icpc";
import {
  CAPACITY_EVICT_RETRY_MS,
  DUPLICATE_EVICT_RETRY_MS,
  encodeContestantResyncFrame,
  getContestantEventReplay,
  getLatestContestantEventId,
  jitteredSseLifetimeMs,
  subscribeIcpcContestantEvents,
  type ContestantEvictReason,
  type IcpcContestantEvent,
} from "@/lib/icpc-contestant-events";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { verifyProjectorKey } from "@/lib/icpc-projector";
import { getIcpcScalingSettings } from "@/lib/icpc-scaling-settings";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export const dynamic = "force-dynamic";

const encoder = new TextEncoder();

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/stream
 * Scoped Server-Sent Events stream pushing real-time coarse submission progress
 * ("Compiling" -> "Running 25%" -> "AC") and contest updates directly to the
 * authenticated contestant/IDE session with O(1) fanout, 1 shared keepalive timer,
 * pre-encoded broadcast frames, and `Last-Event-ID` ring-buffer replay.
 *
 * Also accepts the `x-projector-key` header in strict public-only mode (emitting ONLY
 * `scoreboard_delta`, `contest_update`, and broadcast `clarification` events with zero
 * team/user data) so a Go `pxl-worker sse-relay` can fan out 10,000+ spectators from 1 upstream stream (#592).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const cors = ideCorsHeaders(request.headers.get("origin"));
  const { slug } = await context.params;
  const [contest, scaling] = await Promise.all([
    getIcpcContestBySlug(slug),
    getIcpcScalingSettings(),
  ]);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store", ...cors } },
    );
  }

  const providedKey = request.headers.get("x-projector-key");
  let isPublicRelay = false;
  let teamId: string | null = null;
  let userId: string | null = null;
  let actorId = "staff";

  if (providedKey !== null) {
    // Key-authenticated projector/relay streams ALWAYS stay in strict public-only mode (header-only; never query string).
    if (!verifyProjectorKey(contest.projectorKey, providedKey)) {
      return Response.json(
        { ok: false, error: "Unauthorized." },
        { status: 401, headers: { "Cache-Control": "private, no-store", ...cors } },
      );
    }
    isPublicRelay = true;
    actorId = "projector-relay";
  } else {
    const actor = await resolveIcpcApiActor(request, contest.id);
    if (!actor) {
      return Response.json(
        { ok: false, error: "Unauthorized." },
        { status: 401, headers: { "Cache-Control": "private, no-store", ...cors } },
      );
    }
    teamId = actor.teamId;
    userId = actor.userId;
    actorId = teamId
      ? `team:${teamId}`
      : userId
        ? `user:${userId}`
        : actor.judgeSeatId
          ? `seat:${actor.judgeSeatId}`
          : "staff";
  }

  const url = new URL(request.url);
  const lastEventId =
    request.headers.get("last-event-id") ?? url.searchParams.get("lastEventId");
  const maxPerContest = scaling.sseContestantCap;

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsub: (() => void) | null = null;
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
        if (lifetimeTimer) clearTimeout(lifetimeTimer);
        unsub?.();
        request.signal.removeEventListener("abort", teardown);
        try {
          controller.close();
        } catch {
          // ignore close errors on client disconnect
        }
      };

      const onEvent = (_evt: IcpcContestantEvent, preEncodedFrame?: Uint8Array) => {
        if (preEncodedFrame) {
          sendBytes(preEncodedFrame);
        }
      };

      const onEvict = (reason: ContestantEvictReason) => {
        if (reason !== "error") {
          const retryAfterMs =
            reason === "duplicate" ? DUPLICATE_EVICT_RETRY_MS : CAPACITY_EVICT_RETRY_MS;
          sendRaw(
            `event: evicted\ndata: ${JSON.stringify({
              reason,
              retryAfterMs,
            })}\n\n`,
          );
        }
        teardown();
      };

      unsub = subscribeIcpcContestantEvents(contest.id, onEvent, {
        actorId,
        teamId,
        userId,
        isRelay: isPublicRelay,
        maxPerContest,
        sendKeepalive: sendBytes,
        onEvict,
      });

      lifetimeTimer = setTimeout(teardown, jitteredSseLifetimeMs());
      if (
        typeof lifetimeTimer === "object" &&
        "unref" in lifetimeTimer &&
        typeof lifetimeTimer.unref === "function"
      ) {
        lifetimeTimer.unref();
      }

      cleanup = teardown;
      request.signal.addEventListener("abort", teardown, { once: true });

      const latestEventId = getLatestContestantEventId(contest.id);
      sendRaw("retry: 3000\n");
      sendRaw(
        `event: ready\ndata: ${JSON.stringify({
          ok: true,
          contestId: contest.id,
          latestEventId,
          serverNowMs: Date.now(),
        })}\n\n`,
      );

      // Replay missed broadcast events immediately from the 50-event ring buffer if Last-Event-ID was supplied.
      if (lastEventId) {
        const replay = getContestantEventReplay(contest.id, lastEventId, {
          isRelay: isPublicRelay,
        });
        if (replay.status === "resync") {
          sendBytes(encodeContestantResyncFrame(contest.id));
        } else {
          for (const frame of replay.frames) {
            sendBytes(frame);
          }
        }
      }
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
