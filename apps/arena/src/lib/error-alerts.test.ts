import assert from "node:assert/strict";
import { test } from "node:test";
import { createErrorAlertReporter } from "./error-alerts";

const WEBHOOK = "https://discord.com/api/webhooks/1234567890123456789/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const CTX = { routerKind: "App Router", routePath: "/api/duels", routeType: "route" };

function mockFetch(status = 204) {
  const calls: { url: string; content: string; allowed_mentions?: { parse: string[] } }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { content: string; allowed_mentions?: { parse: string[] } };
    calls.push({ url: String(input), content: body.content, allowed_mentions: body.allowed_mentions });
    return new Response(null, { status });
  }) as typeof fetch;
  return { calls, fn };
}

test("no-ops when webhook URL is unset", async () => {
  const { calls, fn } = mockFetch();
  const report = createErrorAlertReporter({ app: "arena", webhookUrl: () => undefined, fetchImpl: fn });
  const sent = await report({ name: "Error", message: "boom" }, { path: "/x", method: "GET" }, CTX);
  assert.equal(sent, false);
  assert.equal(calls.length, 0);
});

test("ignores Next.js control-flow digests", async () => {
  const { calls, fn } = mockFetch();
  const report = createErrorAlertReporter({ app: "arena", webhookUrl: () => WEBHOOK, fetchImpl: fn });
  const sent = await report(
    { name: "Error", message: "NEXT_REDIRECT", digest: "NEXT_REDIRECT;replace;/login" },
    { path: "/me", method: "GET" },
    CTX,
  );
  assert.equal(sent, false);
  assert.equal(calls.length, 0);
});

test("strips query strings so tokens and params never leak", async () => {
  const { calls, fn } = mockFetch();
  const report = createErrorAlertReporter({ app: "arena", webhookUrl: () => WEBHOOK, fetchImpl: fn });
  const sent = await report(
    { name: "TypeError", message: "cannot read x", digest: "abc123" },
    { path: "/auth/callback?code=SECRET_TOKEN&state=xyz", method: "GET" },
    { routerKind: "App Router", routePath: "/auth/callback", routeType: "route" },
  );
  assert.equal(sent, true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]!.content.includes("GET /auth/callback"));
  assert.equal(calls[0]!.content.includes("SECRET_TOKEN"), false);
  assert.ok(calls[0]!.content.includes("digest: abc123"));
});

test("deduplicates same error within 5m window and reports suppressed count after", async () => {
  let t = 1_000_000;
  const { calls, fn } = mockFetch();
  const report = createErrorAlertReporter({
    app: "arena",
    webhookUrl: () => WEBHOOK,
    fetchImpl: fn,
    now: () => t,
    windowMs: 5 * 60_000,
  });

  const err = { name: "Error", message: "db connection refused" };
  const req = { path: "/api/duels", method: "POST" };

  assert.equal(await report(err, req, CTX), true);
  assert.equal(await report(err, req, CTX), false);
  assert.equal(await report(err, req, CTX), false);
  assert.equal(calls.length, 1);

  t += 5 * 60_000 + 1;
  assert.equal(await report(err, req, CTX), true);
  assert.equal(calls.length, 2);
  assert.ok(calls[1]!.content.includes("+2 suppressed"));
});

test("enforces global cap across distinct errors in window", async () => {
  let t = 2_000_000;
  const { calls, fn } = mockFetch();
  const report = createErrorAlertReporter({
    app: "arena",
    webhookUrl: () => WEBHOOK,
    fetchImpl: fn,
    now: () => t,
    windowMs: 60_000,
    globalCap: 3,
  });

  for (let i = 0; i < 5; i++) {
    await report({ name: "Error", message: `err ${i}` }, { path: `/r/${i}`, method: "GET" }, { ...CTX, routePath: `/r/${i}` });
  }
  assert.equal(calls.length, 3);

  t += 60_001;
  assert.equal(
    await report({ name: "Error", message: "after window" }, { path: "/r/next", method: "GET" }, { ...CTX, routePath: "/r/next" }),
    true,
  );
  assert.equal(calls.length, 4);
});

test("disables Discord mentions, escapes backticks, and caps long paths", async () => {
  const { calls, fn } = mockFetch();
  const report = createErrorAlertReporter({ app: "arena", webhookUrl: () => WEBHOOK, fetchImpl: fn });
  const longPath = "/u/" + "`@everyone`" + "a".repeat(2500);
  const sent = await report(
    { name: "Error", message: "bad `input` @here" },
    { path: longPath, method: "GET" },
    { routerKind: "App Router", routePath: "/u/[handle]", routeType: "page" },
  );
  assert.equal(sent, true);
  assert.deepEqual(calls[0]!.allowed_mentions, { parse: [] });
  assert.ok(calls[0]!.content.length < 1000);
  assert.equal(calls[0]!.content.includes("`@everyone`"), false);
});

test("swallows webhook network failures without throwing", async () => {
  const failingFetch = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;

  const report = createErrorAlertReporter({ app: "arena", webhookUrl: () => WEBHOOK, fetchImpl: failingFetch });
  const sent = await report({ name: "Error", message: "boom" }, { path: "/x", method: "GET" }, CTX);
  assert.equal(sent, false);
});
