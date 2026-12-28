import "server-only";
import { and, asc, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { dashboardWidgets, dashboards, db, isDatabaseConfigured } from "@/db";
import type { AnalyticsSessionUser } from "./auth";
import { canEditDashboard } from "./dashboards";
import { DATE_RANGES, parseDateRange, type WidgetQuerySpec } from "./datasets";
import {
  buildDashboardDigestEmbed,
  maskDiscordWebhookUrl,
  MIN_DIGEST_INTERVAL_MS,
  summarizeWidgetResult,
  validateDiscordWebhookUrl,
} from "./digests-core";
import { getSyncedAnalyticsPolicy } from "./policy";
import { claimRefreshCooldown } from "./query-cache";
import { analyticsAppUrl } from "./sso";
import { executeDashboardWidgets } from "./widget-executor";

const DISCORD_POST_TIMEOUT_MS = 8_000;
const MAX_DIGESTS_PER_TICK = 10;

const globalForCron = globalThis as unknown as {
  analyticsDigestCronRunning?: boolean;
};

async function postToDiscordWebhook(
  webhookUrl: string,
  payload: ReturnType<typeof buildDashboardDigestEmbed>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const validated = validateDiscordWebhookUrl(webhookUrl);
  if (!validated.ok) return { ok: false, error: validated.error };

  try {
    const res = await fetch(validated.canonicalUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(DISCORD_POST_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) {
      return { ok: false, error: `Discord webhook returned HTTP ${res.status}.` };
    }
    return { ok: true };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      error: isTimeout ? "Discord webhook request timed out." : "Could not reach Discord webhook endpoint.",
    };
  }
}

async function deliverDashboardDigest(opts: {
  dashboard: { id: string; slug: string; title: string; defaultRange: string };
  webhookUrl: string;
  actor: { userId: string; handle: string | null };
  allowRawSql: boolean;
  isTest?: boolean;
  generatedAt?: Date;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const widgets = await db
    .select()
    .from(dashboardWidgets)
    .where(eq(dashboardWidgets.dashboardId, opts.dashboard.id))
    .orderBy(asc(dashboardWidgets.position), asc(dashboardWidgets.createdAt))
    .limit(6);

  const range = parseDateRange(opts.dashboard.defaultRange);
  const rangeLabel = DATE_RANGES.find((r) => r.id === range)?.label ?? range;
  const results = await executeDashboardWidgets(
    widgets.map((w) => ({
      id: w.id,
      title: w.title,
      vizType: w.vizType,
      querySpec: w.querySpec as unknown as WidgetQuerySpec,
    })),
    {
      range,
      filters: { app: "all", ratingTier: "all" },
      actor: opts.actor,
      source: "digest",
      allowRawSql: opts.allowRawSql,
    },
  );

  const summaries = widgets.map((w, idx) => {
    const spec = w.querySpec as unknown as WidgetQuerySpec;
    return summarizeWidgetResult(
      w.title,
      results[idx] ?? { ok: false, sourceLabel: "Analytics", error: "No result" },
      spec.kind === "raw",
    );
  });

  const embed = buildDashboardDigestEmbed({
    dashboardTitle: opts.dashboard.title,
    dashboardUrl: `${analyticsAppUrl()}/d/${opts.dashboard.slug}`,
    rangeLabel,
    widgetSummaries: summaries,
    isTest: opts.isTest,
    generatedAt: opts.generatedAt,
  });

  return postToDiscordWebhook(opts.webhookUrl, embed);
}

/** Update a custom dashboard's weekly Discord digest schedule and/or webhook URL. */
export async function updateDashboardDigestSettings(
  slug: string,
  user: AnalyticsSessionUser,
  input: {
    digestEnabled?: boolean;
    digestDayOfWeek?: number;
    digestHourUtc?: number;
    discordWebhookUrl?: string;
    clearWebhook?: boolean;
  },
): Promise<
  | {
      ok: true;
      digestEnabled: boolean;
      digestDayOfWeek: number;
      digestHourUtc: number;
      maskedWebhookUrl: string | null;
    }
  | { ok: false; error: string; status: number }
> {
  if (!isDatabaseConfigured()) {
    return { ok: false, error: "Analytics database is not configured.", status: 503 };
  }

  const [dash] = await db.select().from(dashboards).where(eq(dashboards.slug, slug)).limit(1);
  if (!dash) return { ok: false, error: "Dashboard not found.", status: 404 };
  if (!canEditDashboard(user, dash)) {
    return { ok: false, error: "Not authorized to configure digests for this dashboard.", status: 403 };
  }

  let nextWebhook = dash.discordWebhookUrl;
  if (input.clearWebhook) {
    nextWebhook = null;
  } else if (typeof input.discordWebhookUrl === "string" && input.discordWebhookUrl.trim()) {
    const validated = validateDiscordWebhookUrl(input.discordWebhookUrl);
    if (!validated.ok) {
      return { ok: false, error: validated.error, status: 400 };
    }
    nextWebhook = validated.canonicalUrl;
  }

  const nextDay =
    typeof input.digestDayOfWeek === "number" && Number.isInteger(input.digestDayOfWeek)
      ? Math.min(6, Math.max(0, input.digestDayOfWeek))
      : dash.digestDayOfWeek;
  const nextHour =
    typeof input.digestHourUtc === "number" && Number.isInteger(input.digestHourUtc)
      ? Math.min(23, Math.max(0, input.digestHourUtc))
      : dash.digestHourUtc;
  const nextEnabled =
    typeof input.digestEnabled === "boolean"
      ? input.digestEnabled && Boolean(nextWebhook)
      : dash.digestEnabled && Boolean(nextWebhook);

  if (input.digestEnabled === true && !nextWebhook) {
    return { ok: false, error: "Add a Discord webhook URL before enabling weekly digests.", status: 400 };
  }

  await db
    .update(dashboards)
    .set({
      discordWebhookUrl: nextWebhook,
      digestEnabled: nextEnabled,
      digestDayOfWeek: nextDay,
      digestHourUtc: nextHour,
      updatedAt: new Date(),
    })
    .where(eq(dashboards.id, dash.id));

  return {
    ok: true,
    digestEnabled: nextEnabled,
    digestDayOfWeek: nextDay,
    digestHourUtc: nextHour,
    maskedWebhookUrl: maskDiscordWebhookUrl(nextWebhook),
  };
}

/** Send an immediate test digest for a custom dashboard to its saved Discord webhook. */
export async function sendTestDashboardDigest(
  slug: string,
  user: AnalyticsSessionUser,
): Promise<{ ok: true } | { ok: false; error: string; status: number; retryAfterSec?: number }> {
  if (!isDatabaseConfigured()) {
    return { ok: false, error: "Analytics database is not configured.", status: 503 };
  }

  const [dash] = await db.select().from(dashboards).where(eq(dashboards.slug, slug)).limit(1);
  if (!dash) return { ok: false, error: "Dashboard not found.", status: 404 };
  if (!canEditDashboard(user, dash)) {
    return { ok: false, error: "Not authorized to send test digests for this dashboard.", status: 403 };
  }
  if (!dash.discordWebhookUrl) {
    return { ok: false, error: "Save a Discord webhook URL first before sending a test digest.", status: 400 };
  }

  // Claim cooldown AFTER verifying dashboard ownership & webhook presence (prevents bogus-slug cache eviction).
  const userCd = claimRefreshCooldown(`digest-test:user:${user.userId}`, 15_000);
  if (!userCd.allowed) {
    return {
      ok: false,
      error: `Wait ${userCd.retryAfterSec}s before sending another test digest.`,
      status: 429,
      retryAfterSec: userCd.retryAfterSec,
    };
  }
  const dashCd = claimRefreshCooldown(`digest-test:dash:${dash.id}`, 30_000);
  if (!dashCd.allowed) {
    return {
      ok: false,
      error: `Wait ${dashCd.retryAfterSec}s before testing this dashboard's digest again.`,
      status: 429,
      retryAfterSec: dashCd.retryAfterSec,
    };
  }

  const sent = await deliverDashboardDigest({
    dashboard: dash,
    webhookUrl: dash.discordWebhookUrl,
    actor: { userId: user.userId, handle: user.handle },
    allowRawSql: user.access.featuresEnabled["analytics.sql_lab"],
    isTest: true,
  });
  if (!sent.ok) {
    return { ok: false, error: sent.error, status: 502 };
  }
  return { ok: true };
}

/** Run scheduled weekly Discord digests due at `nowUtc` (called by `POST /api/cron/digests`). */
export async function runScheduledDigests(nowUtc: Date = new Date()): Promise<{
  skippedOverlap?: boolean;
  disabledByPolicy?: boolean;
  hasMore?: boolean;
  checked: number;
  sent: number;
  failed: number;
}> {
  if (globalForCron.analyticsDigestCronRunning) {
    return { skippedOverlap: true, checked: 0, sent: 0, failed: 0 };
  }
  if (!isDatabaseConfigured()) {
    return { checked: 0, sent: 0, failed: 0 };
  }

  globalForCron.analyticsDigestCronRunning = true;
  try {
    // Honor centrally synced `@pxl/policy` feature kill switches before running cron digests.
    const syncedPolicy = await getSyncedAnalyticsPolicy();
    const digestsFeature = syncedPolicy?.snapshot.features["analytics.digests"];
    if (digestsFeature?.mode === "disabled") {
      return { disabledByPolicy: true, checked: 0, sent: 0, failed: 0 };
    }
    const sqlLabFeature = syncedPolicy?.snapshot.features["analytics.sql_lab"];
    const allowRawSql = sqlLabFeature?.mode !== "disabled";

    const dayOfWeek = nowUtc.getUTCDay();
    const hourUtc = nowUtc.getUTCHours();
    const cutoff = new Date(nowUtc.getTime() - MIN_DIGEST_INTERVAL_MS);

    const due = await db
      .select({
        id: dashboards.id,
        slug: dashboards.slug,
        title: dashboards.title,
        defaultRange: dashboards.defaultRange,
      })
      .from(dashboards)
      .where(
        and(
          eq(dashboards.digestEnabled, true),
          isNotNull(dashboards.discordWebhookUrl),
          eq(dashboards.digestDayOfWeek, dayOfWeek),
          eq(dashboards.digestHourUtc, hourUtc),
          or(isNull(dashboards.lastDigestAt), lt(dashboards.lastDigestAt, cutoff)),
        ),
      )
      .orderBy(sql`${dashboards.lastDigestAt} ASC NULLS FIRST`)
      .limit(MAX_DIGESTS_PER_TICK);

    let sentCount = 0;
    let failedCount = 0;

    for (const dash of due) {
      try {
        // Atomically claim the digest slot and fetch the latest non-null webhook URL.
        const claimed = await db
          .update(dashboards)
          .set({ lastDigestAt: nowUtc })
          .where(
            and(
              eq(dashboards.id, dash.id),
              eq(dashboards.digestEnabled, true),
              isNotNull(dashboards.discordWebhookUrl),
              or(isNull(dashboards.lastDigestAt), lt(dashboards.lastDigestAt, cutoff)),
            ),
          )
          .returning({ id: dashboards.id, discordWebhookUrl: dashboards.discordWebhookUrl });

        const webhookUrl = claimed[0]?.discordWebhookUrl;
        if (!webhookUrl) continue;

        const res = await deliverDashboardDigest({
          dashboard: dash,
          webhookUrl,
          actor: { userId: "cron:digests", handle: "digest-cron" },
          allowRawSql,
          generatedAt: nowUtc,
        });
        if (res.ok) {
          sentCount++;
        } else {
          failedCount++;
        }
      } catch {
        failedCount++;
      }
    }

    return {
      checked: due.length,
      sent: sentCount,
      failed: failedCount,
      hasMore: due.length === MAX_DIGESTS_PER_TICK,
    };
  } finally {
    globalForCron.analyticsDigestCronRunning = false;
  }
}
