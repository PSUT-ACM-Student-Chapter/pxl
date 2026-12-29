import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createErrorAlertReporter,
  maskDiscordWebhookUrl,
  postDiscordWebhook,
  validateDiscordWebhookUrl,
} from "./discord-webhook.mjs";

const VALID_ID = "1234567890123456789";
const VALID_TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
const VALID_WEBHOOK = `https://discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}`;

test("validateDiscordWebhookUrl enforces canonical Discord HTTPS URLs and blocks SSRF bypasses", () => {
  const ok = validateDiscordWebhookUrl(VALID_WEBHOOK);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.canonicalUrl, VALID_WEBHOOK);
    assert.equal(ok.webhookId, VALID_ID);
    assert.equal(ok.tail, "89_-");
  }

  // Legacy discordapp.com host canonicalizes to discord.com
  const legacy = validateDiscordWebhookUrl(`https://discordapp.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}/`);
  assert.equal(legacy.ok, true);
  if (legacy.ok) assert.equal(legacy.canonicalUrl, VALID_WEBHOOK);

  const rejected = [
    "",
    `http://discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}`,
    `https://user:pass@discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}`,
    `https://discord.com:8443/api/webhooks/${VALID_ID}/${VALID_TOKEN}`,
    `https://discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}?wait=true`,
    `https://discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}#frag`,
    `https://evil.discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}`,
    `https://169.254.169.254/api/webhooks/${VALID_ID}/${VALID_TOKEN}`,
    "https://discord.com/api/webhooks/123/short",
    `https://discord.com/api/webhooks/${VALID_ID}/${VALID_TOKEN}/../other`,
  ];
  for (const bad of rejected) {
    assert.equal(validateDiscordWebhookUrl(bad).ok, false, `Expected rejection for: ${bad}`);
  }
});

test("maskDiscordWebhookUrl redacts secrets cleanly", () => {
  assert.equal(maskDiscordWebhookUrl(null), null);
  assert.equal(maskDiscordWebhookUrl("   "), null);
  assert.equal(maskDiscordWebhookUrl(VALID_WEBHOOK), `https://discord.com/api/webhooks/${VALID_ID}/••••89_-`);
  assert.equal(maskDiscordWebhookUrl("https://evil.example/secret-token"), "https://discord.com/api/webhooks/••••");
});

test("postDiscordWebhook enforces redirect=error, disables mentions by default, and cancels response body", async () => {
  let canceled = false;
  let capturedInit;
  let capturedUrl = "";

  const fakeFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return {
      ok: true,
      status: 204,
      body: {
        cancel: async () => {
          canceled = true;
        },
      },
    };
  };

  const res = await postDiscordWebhook(VALID_WEBHOOK, { content: "hello @everyone" }, { fetchImpl: fakeFetch });
  assert.equal(res.ok, true);
  assert.equal(capturedUrl, VALID_WEBHOOK);
  assert.equal(capturedInit.redirect, "error");
  assert.equal(canceled, true);
  assert.deepEqual(JSON.parse(capturedInit.body).allowed_mentions, { parse: [] });

  // Invalid webhook URL never invokes fetch
  let called = false;
  const badRes = await postDiscordWebhook(
    "https://169.254.169.254/latest/meta-data",
    { content: "ssrf" },
    {
      fetchImpl: async () => {
        called = true;
        return new Response(null, { status: 204 });
      },
    },
  );
  assert.equal(badRes.ok, false);
  assert.equal(called, false);
});

test("createErrorAlertReporter deduplicates, enforces global cap, strips query params, ignores NEXT_* digests, and validates webhook", async () => {
  let nowMs = 1_000_000;
  const sentPayloads = [];
  const fakeFetch = async (_url, init) => {
    sentPayloads.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  };

  const report = createErrorAlertReporter({
    service: "analytics",
    webhookUrl: () => VALID_WEBHOOK,
    fetchImpl: fakeFetch,
    now: () => nowMs,
    dedupeWindowMs: 60_000,
    globalCap: 2,
  });

  // Ignores Next.js control flow
  assert.equal(
    await report({ name: "Error", message: "redirect", digest: "NEXT_REDIRECT" }, { path: "/admin", method: "GET" }),
    false,
  );
  assert.equal(sentPayloads.length, 0);

  // Strips query strings and escapes backticks
  assert.equal(
    await report(
      { name: "TypeError", message: "bad `token`", digest: "d1" },
      { path: "/api/x?secret=TOP_SECRET", method: "POST" },
      { routerKind: "App Router", routePath: "/api/x", routeType: "route" },
    ),
    true,
  );
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].content.includes("TOP_SECRET"), false);
  assert.equal(sentPayloads[0].content.includes("`token`"), false);
  assert.deepEqual(sentPayloads[0].allowed_mentions, { parse: [] });

  // Deduplicates identical error within window
  assert.equal(
    await report(
      { name: "TypeError", message: "bad `token`", digest: "d1" },
      { path: "/api/x", method: "POST" },
      { routerKind: "App Router", routePath: "/api/x", routeType: "route" },
    ),
    false,
  );

  // Global cap blocks 3rd distinct alert in same window
  assert.equal(await report({ name: "Error", message: "two" }, { path: "/b", method: "GET" }), true);
  assert.equal(await report({ name: "Error", message: "three" }, { path: "/c", method: "GET" }), false);
  assert.equal(sentPayloads.length, 2);

  // After window expires, reports suppressed count for first key
  nowMs += 60_001;
  assert.equal(
    await report(
      { name: "TypeError", message: "bad `token`", digest: "d1" },
      { path: "/api/x", method: "POST" },
      { routerKind: "App Router", routePath: "/api/x", routeType: "route" },
    ),
    true,
  );
  assert.ok(sentPayloads[2].content.includes("+1 suppressed"));

  // Rejects invalid/SSRF webhook URL cleanly without throwing
  const badReport = createErrorAlertReporter({
    service: "ide",
    webhookUrl: () => "http://127.0.0.1:9999/hook",
    fetchImpl: fakeFetch,
  });
  assert.equal(await badReport({ name: "Error", message: "boom" }, { path: "/", method: "GET" }), false);
});

test("postDiscordWebhook never leaks webhook token in error messages and reporter strips query from routePath", async () => {
  const leakyFetch = async () => {
    throw new Error(`request to ${VALID_WEBHOOK} failed`);
  };
  const errRes = await postDiscordWebhook(VALID_WEBHOOK, { content: "hi" }, { fetchImpl: leakyFetch });
  assert.equal(errRes.ok, false);
  if (!errRes.ok) {
    assert.equal(errRes.error.includes(VALID_TOKEN), false);
    assert.equal(errRes.error.includes(VALID_ID), false);
  }

  // Non-object payload returns error instead of throwing TypeError
  const nonObj = await postDiscordWebhook(VALID_WEBHOOK, null, { fetchImpl: leakyFetch });
  assert.equal(nonObj.ok, false);

  // Reporter strips query params from context.routePath and survives non-string digest
  const sent = [];
  const report = createErrorAlertReporter({
    service: "arena",
    webhookUrl: () => VALID_WEBHOOK,
    fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(String(init.body)).content);
      return new Response(null, { status: 204 });
    },
  });
  const ok = await report(
    { name: "Error", message: "oops", digest: 12345 },
    { path: "/ok", method: "GET" },
    { routePath: "/secret?token=LEAK_ME" },
  );
  assert.equal(ok, true);
  assert.equal(sent[0].includes("LEAK_ME"), false);
});

