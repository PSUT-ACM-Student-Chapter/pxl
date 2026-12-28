import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDashboardDigestEmbed,
  maskDiscordWebhookUrl,
  summarizeWidgetResult,
  validateDiscordWebhookUrl,
  verifyCronBearerToken,
} from "./digests-core";

const SAMPLE_WEBHOOK =
  "https://discord.com/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_-1234";

describe("validateDiscordWebhookUrl & maskDiscordWebhookUrl", () => {
  it("accepts official discord.com and discordapp.com webhook URLs and canonicalizes host", () => {
    const res1 = validateDiscordWebhookUrl(SAMPLE_WEBHOOK);
    assert.equal(res1.ok, true);
    if (res1.ok) assert.equal(res1.canonicalUrl, SAMPLE_WEBHOOK);

    const legacy = SAMPLE_WEBHOOK.replace("discord.com", "discordapp.com");
    const res2 = validateDiscordWebhookUrl(`${legacy}?wait=true`);
    assert.equal(res2.ok, true);
    if (res2.ok) assert.equal(res2.canonicalUrl, SAMPLE_WEBHOOK);

    const masked = maskDiscordWebhookUrl(SAMPLE_WEBHOOK);
    assert.equal(masked, "https://discord.com/api/webhooks/1234567890123456789/••••1234");
    assert.equal(masked?.includes("abcdef"), false);
  });

  it("handles null, empty, and malformed inputs safely in maskDiscordWebhookUrl", () => {
    assert.equal(maskDiscordWebhookUrl(null), null);
    assert.equal(maskDiscordWebhookUrl(undefined), null);
    assert.equal(maskDiscordWebhookUrl(""), null);
    assert.equal(maskDiscordWebhookUrl("https://evil.example/secret-token"), "https://discord.com/api/webhooks/••••");
  });

  it("rejects SSRF targets, non-HTTPS, credentials, custom ports, and malformed paths", () => {
    const bad = [
      "http://discord.com/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      "https://evil.discord.com/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      "https://169.254.169.254/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      "https://user:pass@discord.com/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      "https://discord.com:8443/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      "https://discord.com/api/webhooks/notanid/short",
      "https://discord.com/api/v10/channels/12345/messages",
      "javascript:alert(1)",
    ];
    for (const url of bad) {
      assert.equal(validateDiscordWebhookUrl(url).ok, false, `Expected rejection for: ${url}`);
    }
  });
});

describe("verifyCronBearerToken", () => {
  it("accepts matching long Bearer secrets and rejects short or mismatched tokens", () => {
    const secret = "pxl-analytics-cron-secret-32-chars-minimum";
    assert.equal(verifyCronBearerToken(`Bearer ${secret}`, secret), true);
    assert.equal(verifyCronBearerToken(`Bearer wrong-secret-value-here-0000`, secret), false);
    assert.equal(verifyCronBearerToken(secret, secret), false);
    assert.equal(verifyCronBearerToken("Bearer short", "short"), false);
    assert.equal(verifyCronBearerToken(null, secret), false);
  });
});

describe("summarizeWidgetResult & buildDashboardDigestEmbed", () => {
  it("never leaks raw SQL/HogQL string cells or internal error messages into Discord summaries", () => {
    const errSummary = summarizeWidgetResult(
      "Secret Query",
      {
        ok: false,
        sourceLabel: "Arena Postgres",
        error: "FATAL: password authentication failed for ARENA_READONLY_DATABASE_URL",
      },
      true,
    );
    assert.equal(errSummary.headline, "Unavailable");
    assert.equal(errSummary.detail.includes("ARENA_READONLY_DATABASE_URL"), false);
    assert.equal(errSummary.detail.includes("FATAL"), false);

    const rawSummary = summarizeWidgetResult(
      "Ad-hoc Query",
      {
        ok: true,
        sourceLabel: "PostHog HogQL",
        columns: ["label", "count"],
        yColumns: ["count"],
        rows: [
          ["sensitive-student-note", 4],
          ["private-handle-string", 6],
        ],
      },
      true,
    );
    assert.equal(rawSummary.headline, "10");
    assert.equal(rawSummary.detail, "2 rows · PostHog HogQL");
    assert.equal(rawSummary.detail.includes("private-handle-string"), false);
    assert.equal(rawSummary.detail.includes("sensitive-student-note"), false);
  });

  it("formats curated KPI, funnel, and time-series summaries cleanly", () => {
    const kpiSummary = summarizeWidgetResult(
      "Verified Solves",
      {
        ok: true,
        sourceLabel: "Arena Postgres",
        columns: ["day", "solves"],
        yColumns: ["solves"],
        rows: [["2026-12-27", 42]],
        kpi: { total: 120, deltaPct: 12.5, metricLabel: "Solves" },
      },
      false,
    );
    assert.equal(kpiSummary.headline, "120 (+12.5%)");
    assert.equal(kpiSummary.detail, "Solves · Arena Postgres");

    const curatedRowSummary = summarizeWidgetResult(
      "Daily Solves",
      {
        ok: true,
        sourceLabel: "Arena Postgres",
        columns: ["day", "solves"],
        yColumns: ["solves"],
        rows: [
          ["2026-12-26", 10],
          ["2026-12-27", 15],
        ],
      },
      false,
    );
    assert.equal(curatedRowSummary.headline, "25");
    assert.equal(curatedRowSummary.detail, "Latest: 2026-12-27 (15) · Arena Postgres");
  });

  it("builds a bounded Discord embed capped at 8 fields and handles empty widget lists", () => {
    const embed = buildDashboardDigestEmbed({
      dashboardTitle: "Weekly Chapter Health",
      dashboardUrl: "https://analytics.psutacm.com/d/weekly",
      rangeLabel: "7 days",
      isTest: true,
      widgetSummaries: Array.from({ length: 12 }, (_, i) => ({
        title: `Widget ${i + 1}`,
        headline: `${(i + 1) * 100}`,
        detail: "7d total",
      })),
    });
    assert.equal(embed.embeds[0].title, "[Test Digest] Weekly Chapter Health");
    assert.equal(embed.embeds[0].fields.length, 8);

    const emptyEmbed = buildDashboardDigestEmbed({
      dashboardTitle: "Empty Board",
      dashboardUrl: "https://analytics.psutacm.com/d/empty",
      rangeLabel: "7 days",
      widgetSummaries: [],
    });
    assert.equal(emptyEmbed.embeds[0].fields.length, 1);
    assert.equal(emptyEmbed.embeds[0].fields[0].name, "Dashboard Status");
  });
});
