// Pure Discord webhook validation/masking, CRON_SECRET verification, schedule checks,
// and Discord embed payload builder for PXL Analytics weekly dashboard digests.

import { safeCompare } from "@pxl/policy/tokens";

const ALLOWED_DISCORD_HOSTS = new Set(["discord.com", "discordapp.com"]);
const DISCORD_WEBHOOK_PATH_RE = /^\/api\/webhooks\/(\d{17,22})\/([A-Za-z0-9_-]{40,120})\/?$/;
const MIN_CRON_SECRET_LEN = 24;
export const MIN_DIGEST_INTERVAL_MS = 20 * 60 * 60 * 1000; // 20 hours guard against duplicate ticks

/**
 * Strictly validate a Discord webhook URL to prevent SSRF or credential smuggling.
 * Allows ONLY `https://discord.com/api/webhooks/<snowflake>/<token>` (or `discordapp.com`).
 */
export function validateDiscordWebhookUrl(
  raw: string,
): { ok: true; canonicalUrl: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) {
    return { ok: false, error: "Discord webhook URL must be between 1 and 300 characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid Discord webhook URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Discord webhook URL must use HTTPS." };
  }
  if (parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: "Discord webhook URL must not include credentials or a custom port." };
  }
  if (!ALLOWED_DISCORD_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: "Only official discord.com webhook URLs are allowed." };
  }
  const match = DISCORD_WEBHOOK_PATH_RE.exec(parsed.pathname);
  if (!match) {
    return { ok: false, error: "URL must match https://discord.com/api/webhooks/<id>/<token>." };
  }
  const [, webhookId, webhookToken] = match;
  return {
    ok: true,
    canonicalUrl: `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`,
  };
}

/** Mask a stored Discord webhook URL so raw tokens are never sent back to browser clients. */
export function maskDiscordWebhookUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const validated = validateDiscordWebhookUrl(url);
  if (!validated.ok) return "https://discord.com/api/webhooks/••••";
  const match = DISCORD_WEBHOOK_PATH_RE.exec(new URL(validated.canonicalUrl).pathname);
  if (!match) return "https://discord.com/api/webhooks/••••";
  const [, webhookId, token] = match;
  const tail = token.slice(-4);
  return `https://discord.com/api/webhooks/${webhookId}/••••${tail}`;
}

/** Constant-time verification of `Authorization: Bearer <CRON_SECRET>` for scheduled digest triggers. */
export function verifyCronBearerToken(
  authHeader: string | null | undefined,
  expectedSecret: string | null | undefined,
): boolean {
  const secret = expectedSecret?.trim() ?? "";
  if (secret.length < MIN_CRON_SECRET_LEN) return false;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return false;
  return safeCompare(token, secret);
}

export type DigestWidgetSummary = {
  title: string;
  headline: string;
  detail: string;
};

export type DigestWidgetResultInput =
  | {
      ok: true;
      sourceLabel: string;
      columns: string[];
      rows: unknown[][];
      yColumns: string[];
      kpi?: { total: number; deltaPct: number | null; metricLabel: string };
      funnel?: { users: number; pctOfFirst: number }[];
    }
  | {
      ok: false;
      sourceLabel: string;
      error: string;
    };

function parseFiniteNumericCell(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === "boolean") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Convert a widget execution result into a safe, compact Discord embed summary.
 * Never leaks internal error strings or raw string cells from arbitrary SQL/HogQL widgets.
 */
export function summarizeWidgetResult(
  title: string,
  res: DigestWidgetResultInput,
  isRawWidget: boolean,
): DigestWidgetSummary {
  if (!res.ok) {
    return { title, headline: "Unavailable", detail: `${res.sourceLabel} · Query unavailable` };
  }
  if (res.kpi) {
    const delta =
      res.kpi.deltaPct !== null
        ? ` (${res.kpi.deltaPct >= 0 ? "+" : ""}${res.kpi.deltaPct.toFixed(1)}%)`
        : "";
    return {
      title,
      headline: `${res.kpi.total.toLocaleString()}${delta}`,
      detail: `${res.kpi.metricLabel} · ${res.sourceLabel}`,
    };
  }
  if (res.funnel && res.funnel.length > 0) {
    const first = res.funnel[0];
    const last = res.funnel[res.funnel.length - 1];
    return {
      title,
      headline: `${last.pctOfFirst.toFixed(1)}% completion`,
      detail: `${first.users.toLocaleString()} → ${last.users.toLocaleString()} users · ${res.sourceLabel}`,
    };
  }
  if (res.rows.length > 0) {
    const yNameIdx = res.yColumns[0] ? res.columns.indexOf(res.yColumns[0]) : -1;
    const yIdx = yNameIdx >= 0 ? yNameIdx : res.columns.length > 1 ? 1 : 0;
    const numericVals = res.rows
      .map((r) => parseFiniteNumericCell(r[yIdx]))
      .filter((n): n is number => n !== null);
    const sum = numericVals.reduce((a, b) => a + b, 0);

    // For arbitrary raw SQL/HogQL widgets, emit only aggregate row/numeric totals (never raw string cells).
    if (isRawWidget) {
      return {
        title,
        headline: numericVals.length > 0 ? sum.toLocaleString() : `${res.rows.length} rows`,
        detail: `${res.rows.length} rows · ${res.sourceLabel}`,
      };
    }

    const lastRow = res.rows[res.rows.length - 1];
    const latestBucket = String(lastRow[0] ?? "—").slice(0, 40);
    const latestVal = lastRow[yIdx] === null || lastRow[yIdx] === undefined ? "—" : String(lastRow[yIdx]).slice(0, 30);
    return {
      title,
      headline: numericVals.length > 0 ? sum.toLocaleString() : `${res.rows.length} rows`,
      detail:
        res.columns.length > 1
          ? `Latest: ${latestBucket} (${latestVal}) · ${res.sourceLabel}`
          : `${res.rows.length} rows · ${res.sourceLabel}`,
    };
  }
  return { title, headline: "No data", detail: res.sourceLabel };
}

/** Build a calm, compact Discord webhook embed payload with strict Discord length bounds and zero PII. */
export function buildDashboardDigestEmbed(opts: {
  dashboardTitle: string;
  dashboardUrl: string;
  rangeLabel: string;
  widgetSummaries: readonly DigestWidgetSummary[];
  isTest?: boolean;
  generatedAt?: Date;
}): {
  username: string;
  embeds: [
    {
      title: string;
      url: string;
      description: string;
      color: number;
      fields: { name: string; value: string; inline: boolean }[];
      footer: { text: string };
      timestamp: string;
    },
  ];
} {
  const titlePrefix = opts.isTest ? "[Test Digest] " : "";
  const safeTitle = `${titlePrefix}${opts.dashboardTitle}`.slice(0, 240);
  const fields = opts.widgetSummaries.slice(0, 8).map((w) => ({
    name: w.title.trim().slice(0, 240) || "Metric",
    value: `**${w.headline.trim().slice(0, 120) || "—"}**\n${w.detail.trim().slice(0, 240)}`.trim(),
    inline: true,
  }));

  if (fields.length === 0) {
    fields.push({
      name: "Dashboard Status",
      value: "No widget metrics were returned for this period.",
      inline: false,
    });
  }

  return {
    username: "PXL Analytics",
    embeds: [
      {
        title: safeTitle,
        url: opts.dashboardUrl,
        description: `Aggregate summary over the last **${opts.rangeLabel}** (zero student PII).`,
        color: 0x0085ca,
        fields,
        footer: { text: "PXL Analytics · PSUT ACM Student Chapter" },
        timestamp: (opts.generatedAt ?? new Date()).toISOString(),
      },
    ],
  };
}
