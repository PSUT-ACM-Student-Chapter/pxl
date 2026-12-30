import { revalidatePath } from "next/cache";
import { db } from "@/db";
import {
  getContestDayMode,
  getContestProtectionMode,
  setContestDayMode,
  setContestLockdown,
  setContestProtectionMode,
} from "@/lib/contest-lockdown";
import { getIcpcContestBySlug } from "@/lib/icpc";
import { logIcpcAudit } from "@/lib/icpc-control-plane";
import { extractBearerToken, readTextWithLimit, verifyLoadTestToken } from "@/lib/icpc-loadtest";
import { isLoadTestEnvironmentAllowed } from "@/lib/icpc-loadtest-core";
import { runContestPrewarmAll } from "@/lib/icpc-preflight";
import { applyIcpcScalingPreset, getIcpcScalingSettings } from "@/lib/icpc-scaling-settings";
import { detectScalingPreset } from "@/lib/icpc-scaling-settings-core";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const MAX_CONTROL_BODY_BYTES = 8 * 1024;

type ControlPayload = {
  action?: unknown;
  value?: unknown;
};

/**
 * POST /api/icpc/[slug]/loadtest/control
 * Staging-only remote control endpoint for `tools/icpc-lab` Arena Mode switches.
 * Strictly allowlists:
 *   - contest_day_mode (boolean)
 *   - scaling_preset ("standard" | "large")
 *   - protection_mode (boolean)
 *   - prewarm (boolean)
 * Authenticated via short-lived HMAC Bearer `labControlToken` (minted only for global icpc.manage).
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (
    !isLoadTestEnvironmentAllowed(process.env, [
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
      request.url,
    ])
  ) {
    return Response.json(
      { ok: false, error: "Staging load-test control endpoint is disabled in production." },
      { status: 403, headers: NO_STORE },
    );
  }

  const bearer = extractBearerToken(request);
  const verified = verifyLoadTestToken(bearer, "control");
  if (!verified) {
    return Response.json(
      { ok: false, error: "Invalid or expired labControlToken." },
      { status: 401, headers: NO_STORE },
    );
  }

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest || verified.contestId !== contest.id) {
    return Response.json(
      { ok: false, error: "Invalid or expired labControlToken." },
      { status: 401, headers: NO_STORE },
    );
  }

  const bodyRes = await readTextWithLimit(request, MAX_CONTROL_BODY_BYTES);
  if (!bodyRes.ok) {
    return Response.json(
      { ok: false, error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE },
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(bodyRes.text);
  } catch {
    return Response.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!parsedRaw || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
    return Response.json(
      { ok: false, error: "Request body must be a JSON object." },
      { status: 400, headers: NO_STORE },
    );
  }
  const body = parsedRaw as ControlPayload;

  const action = typeof body.action === "string" ? body.action.trim() : "";

  try {
    if (action === "contest_day_mode") {
      if (typeof body.value !== "boolean") {
        return Response.json(
          { ok: false, error: "contest_day_mode requires a boolean value." },
          { status: 400, headers: NO_STORE },
        );
      }
      const enabled = body.value;
      const dayMode = await setContestDayMode({
        enabled,
        updatedBy: "icpc-lab",
      });
      await Promise.all([
        setContestLockdown(enabled),
        setContestProtectionMode(enabled),
      ]);
      const settings = enabled
        ? await applyIcpcScalingPreset("large")
        : await getIcpcScalingSettings();

      await logIcpcAudit(db, {
        contestId: contest.id,
        actorUserId: null,
        actorName: "icpc-lab",
        action: "role_policy_update",
        targetType: "contest",
        targetId: contest.id,
        summary: enabled
          ? "Staging icpc-lab enabled Contest Day Mode (+ Large Contest Preset)."
          : "Staging icpc-lab disabled Contest Day Mode.",
        details: { source: "icpc-lab", enabled },
      }).catch(() => {});

      revalidatePath("/", "layout");
      revalidatePath(`/icpc/${contest.slug}/admin`, "layout");

      return Response.json(
        {
          ok: true,
          message: enabled
            ? "Contest Day Mode enabled (Large Contest Preset + Protection active)."
            : "Contest Day Mode disabled — normal staging routes resumed.",
          contestDayMode: dayMode.enabled,
          scalingPreset: detectScalingPreset(settings),
          protectionMode: enabled,
        },
        { headers: NO_STORE },
      );
    }

    if (action === "scaling_preset") {
      if (body.value !== "standard" && body.value !== "large") {
        return Response.json(
          { ok: false, error: 'scaling_preset requires value "standard" or "large".' },
          { status: 400, headers: NO_STORE },
        );
      }
      const settings = await applyIcpcScalingPreset(body.value);
      const [dayMode, protectionMode] = await Promise.all([
        getContestDayMode(),
        getContestProtectionMode(),
      ]);

      await logIcpcAudit(db, {
        contestId: contest.id,
        actorUserId: null,
        actorName: "icpc-lab",
        action: "role_policy_update",
        targetType: "contest",
        targetId: contest.id,
        summary: `Staging icpc-lab applied ${body.value} scaling preset.`,
        details: { source: "icpc-lab", preset: body.value },
      }).catch(() => {});

      revalidatePath(`/icpc/${contest.slug}/admin`, "layout");

      return Response.json(
        {
          ok: true,
          message:
            body.value === "large"
              ? "Applied Large Contest Preset (200–300 Teams)."
              : "Applied Standard Scaling Preset (≤100 Teams).",
          contestDayMode: dayMode.enabled,
          scalingPreset: detectScalingPreset(settings),
          protectionMode,
        },
        { headers: NO_STORE },
      );
    }

    if (action === "protection_mode") {
      if (typeof body.value !== "boolean") {
        return Response.json(
          { ok: false, error: "protection_mode requires a boolean value." },
          { status: 400, headers: NO_STORE },
        );
      }
      await setContestProtectionMode(body.value);
      const [dayMode, settings] = await Promise.all([
        getContestDayMode(),
        getIcpcScalingSettings(),
      ]);

      await logIcpcAudit(db, {
        contestId: contest.id,
        actorUserId: null,
        actorName: "icpc-lab",
        action: "role_policy_update",
        targetType: "contest",
        targetId: contest.id,
        summary: body.value
          ? "Staging icpc-lab enabled Contest Protection Mode."
          : "Staging icpc-lab disabled Contest Protection Mode.",
        details: { source: "icpc-lab", protectionMode: body.value },
      }).catch(() => {});

      revalidatePath(`/icpc/${contest.slug}/admin`, "layout");

      return Response.json(
        {
          ok: true,
          message: body.value
            ? "Contest Protection Mode enabled (public IDE shedding active)."
            : "Contest Protection Mode disabled.",
          contestDayMode: dayMode.enabled,
          scalingPreset: detectScalingPreset(settings),
          protectionMode: body.value,
        },
        { headers: NO_STORE },
      );
    }

    if (action === "prewarm") {
      if (typeof body.value !== "boolean") {
        return Response.json(
          { ok: false, error: "prewarm requires a boolean value." },
          { status: 400, headers: NO_STORE },
        );
      }
      const [dayMode, protectionMode, settings] = await Promise.all([
        getContestDayMode(),
        getContestProtectionMode(),
        getIcpcScalingSettings(),
      ]);
      if (!body.value) {
        return Response.json(
          {
            ok: true,
            message: "Pre-warm skipped (value=false).",
            contestDayMode: dayMode.enabled,
            scalingPreset: detectScalingPreset(settings),
            protectionMode,
          },
          { headers: NO_STORE },
        );
      }
      const report = await runContestPrewarmAll(contest);
      await logIcpcAudit(db, {
        contestId: contest.id,
        actorUserId: null,
        actorName: "icpc-lab",
        action: "role_policy_update",
        targetType: "contest",
        targetId: contest.id,
        summary: `Staging icpc-lab ran Pre-Warm (${report.pdfsWarmed} PDFs, ${report.casReadyCount}/${report.problemCount} CAS, ${report.onlineWorkers} workers).`,
        details: { source: "icpc-lab", action: "prewarm", durationMs: report.durationMs },
      }).catch(() => {});
      revalidatePath(`/icpc/${contest.slug}/admin`, "layout");
      return Response.json(
        {
          ok: true,
          message: `Pre-warmed ${report.pdfsWarmed} PDFs, ${report.casReadyCount}/${report.problemCount} CAS packages, and signaled ${report.onlineWorkers} worker(s) in ${report.durationMs}ms.`,
          contestDayMode: dayMode.enabled,
          scalingPreset: detectScalingPreset(settings),
          protectionMode,
        },
        { headers: NO_STORE },
      );
    }

    return Response.json(
      { ok: false, error: `Unsupported action "${action}".` },
      { status: 400, headers: NO_STORE },
    );
  } catch (err) {
    console.error("[loadtest/control] failed:", err instanceof Error ? err.message : String(err));
    return Response.json(
      { ok: false, error: "Could not apply staging Arena control." },
      { status: 500, headers: NO_STORE },
    );
  }
}
