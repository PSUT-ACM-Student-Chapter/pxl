import { IDE_SNAPSHOT_REASONS, type ContestEventsBatchResponse } from "@pxl/ide-protocol/contest";
import { z } from "zod";
import { hmac } from "@/lib/crypto";
import { verifyTeamSessionToken } from "@/lib/icpc";
import { extractBearerToken, recordContestEvents, verifyIdeToken } from "@/lib/ide-contest";
import { IDE_CONTEST_EVENT_TYPES } from "@/lib/ide-contest-rules";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { evaluateIdePolicyForLabTeam, evaluateIdePolicyForUser, idePolicyMessage } from "@/lib/ide-policy";

// POST /api/ide/contest/events — receives batched anti-cheat & activity events
// from ide.psutacm.com during an active Contest Mode session for a verified
// Arena user OR standalone lab-login ICPC team.

const eventSchema = z.object({
  type: z.enum(IDE_CONTEST_EVENT_TYPES),
  at: z.string().max(40).optional(),
  meta: z
    .object({
      chars: z.number().int().min(0).max(100_000).optional(),
      lines: z.number().int().min(0).max(10_000).optional(),
      snippet: z.string().max(300).optional(),
      blurGapMs: z.number().int().min(0).max(3_600_000).optional(),
      awayMs: z.number().int().min(0).max(86_400_000).optional(),
      fileName: z.string().max(80).optional(),
      language: z.string().max(20).optional(),
      templateName: z.string().max(80).optional(),
      reason: z.string().max(160).optional(),
    })
    .optional(),
});

const snapshotSchema = z.object({
  fileName: z.string().min(1).max(80),
  language: z.string().min(1).max(20),
  code: z.string().max(32_768),
  reason: z.enum(IDE_SNAPSHOT_REASONS).optional(),
  at: z.string().max(40).optional(),
});

const bodySchema = z.object({
  sessionId: z.string().uuid(),
  clientInstanceId: z.string().min(1).max(64),
  events: z.array(eventSchema).max(50),
  snapshots: z.array(snapshotSchema).max(5).optional(),
});

const EVENTS_RATE_WINDOW_MS = 60_000;
const EVENTS_RATE_MAX_PER_WINDOW = 60;
const EVENTS_RATE_MAX_BUCKETS = 4_000;
const eventsRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkEventsRateLimit(actorKey: string): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now();
  const existing = eventsRateBuckets.get(actorKey);
  if (existing && existing.resetAt > now) {
    if (existing.count >= EVENTS_RATE_MAX_PER_WINDOW) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
    }
    existing.count += 1;
    return { ok: true };
  }
  if (eventsRateBuckets.size >= EVENTS_RATE_MAX_BUCKETS) {
    for (const [k, v] of eventsRateBuckets) {
      if (v.resetAt <= now) eventsRateBuckets.delete(k);
    }
    while (eventsRateBuckets.size >= EVENTS_RATE_MAX_BUCKETS) {
      const oldest = eventsRateBuckets.keys().next().value;
      if (oldest === undefined) break;
      eventsRateBuckets.delete(oldest);
    }
  }
  eventsRateBuckets.set(actorKey, { count: 1, resetAt: now + EVENTS_RATE_WINDOW_MS });
  return { ok: true };
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "POST, OPTIONS");
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const headers = ideCorsHeaders(origin, "POST, OPTIONS");
  const reply = (data: ContestEventsBatchResponse, status = 200, extraHeaders?: Record<string, string>) =>
    Response.json(data, { status, headers: extraHeaders ? { ...headers, ...extraHeaders } : headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const token = extractBearerToken(request);
  const teamToken = verifyTeamSessionToken(token ?? undefined);
  const user = teamToken ? null : await verifyIdeToken(token);
  if (!teamToken && !user) return reply({ ok: false, error: "Unauthorized." }, 401);

  const actorRateKey = teamToken ? `t:${teamToken.teamId}` : `u:${user!.id}`;
  const rateCheck = checkEventsRateLimit(actorRateKey);
  if (!rateCheck.ok) {
    return reply(
      { ok: false, error: "Too many contest telemetry batches — backing off." },
      429,
      { "Retry-After": String(rateCheck.retryAfterSec) },
    );
  }

  const idePolicy = teamToken ? await evaluateIdePolicyForLabTeam() : await evaluateIdePolicyForUser(user);
  const contestGate = idePolicy.feature("ide.contest_mode");
  if (!contestGate.visible) {
    return reply(
      { ok: false, active: false, error: idePolicyMessage(contestGate, "IDE Contest Mode is currently disabled.") },
      403,
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, error: "Invalid event payload." }, 400);

  const ip = (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",").at(-1) ??
    "unknown"
  ).trim();
  const ipHash = hmac(`contest-ip:${parsed.data.sessionId}:${ip}`).slice(0, 16);

  const res = await recordContestEvents({
    sessionId: parsed.data.sessionId,
    userId: user?.id ?? null,
    icpcTeamId: teamToken?.teamId ?? null,
    clientInstanceId: parsed.data.clientInstanceId,
    ipHash,
    events: parsed.data.events,
    snapshots: parsed.data.snapshots,
  });

  if (!res.ok) return reply({ ok: false, error: res.error }, 404);
  return reply({ ok: true, active: res.active, endsAt: res.endsAt });
}
