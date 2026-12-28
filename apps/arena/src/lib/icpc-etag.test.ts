import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPreSerializedEtagPayload,
  computeWeakEtag,
  jsonWithEtag,
  matchesIfNoneMatch,
  preSerializedJsonWithEtag,
} from "./icpc-etag";

describe("icpc-etag", () => {
  it("computes deterministic weak ETags and matches RFC 9110 If-None-Match headers", () => {
    const a = computeWeakEtag({ ok: true, rows: [1, 2] });
    const b = computeWeakEtag({ ok: true, rows: [1, 2] });
    const c = computeWeakEtag({ ok: true, rows: [1, 3] });

    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.ok(a.startsWith('W/"') && a.endsWith('"'));

    assert.equal(matchesIfNoneMatch(a, a), true);
    assert.equal(matchesIfNoneMatch(a.slice(2), a), true);
    assert.equal(matchesIfNoneMatch(`"other", ${a}`, a), true);
    assert.equal(matchesIfNoneMatch("*", a), true);
    assert.equal(matchesIfNoneMatch(c, a), false);
    assert.equal(matchesIfNoneMatch(null, a), false);
  });

  it("returns 304 Not Modified with X-Server-Now-Ms and CORS expose headers when hashPayload matches", async () => {
    const hashPayload = { ok: true, problems: ["A"], submissions: [] };
    const firstReq = new Request("https://arena.psutacm.com/api/icpc/demo/state");
    const firstRes = jsonWithEtag(
      firstReq,
      { ...hashPayload, serverNowMs: 1_000 },
      {
        hashPayload,
        serverNowMs: 1_000,
        cors: { "Access-Control-Allow-Origin": "https://ide.psutacm.com" },
      },
    );
    assert.equal(firstRes.status, 200);
    const etag = firstRes.headers.get("etag");
    assert.ok(etag);
    assert.equal(firstRes.headers.get("cache-control"), "private, no-cache");
    assert.equal(firstRes.headers.get("x-server-now-ms"), "1000");
    assert.match(firstRes.headers.get("access-control-expose-headers") ?? "", /ETag/);
    assert.match(firstRes.headers.get("access-control-expose-headers") ?? "", /X-Server-Now-Ms/);

    const secondReq = new Request("https://arena.psutacm.com/api/icpc/demo/state", {
      headers: { "If-None-Match": etag! },
    });
    const secondRes = jsonWithEtag(
      secondReq,
      { ...hashPayload, serverNowMs: 6_000 },
      {
        hashPayload,
        serverNowMs: 6_000,
        cors: { "Access-Control-Allow-Origin": "https://ide.psutacm.com" },
      },
    );
    assert.equal(secondRes.status, 304);
    assert.equal(secondRes.headers.get("x-server-now-ms"), "6000");
    assert.equal(await secondRes.text(), "");
  });

  it("serves preSerializedJsonWithEtag with injected serverNowMs on 200 and empty 304 on ETag match", async () => {
    const hashPayload = { ok: true, rows: [{ teamId: "t1", solved: 3 }] };
    const pre = buildPreSerializedEtagPayload(hashPayload);
    assert.equal(pre.etag, computeWeakEtag(hashPayload));

    const res200 = preSerializedJsonWithEtag(
      new Request("https://arena.psutacm.com/api/icpc/demo/scoreboard"),
      pre,
      { serverNowMs: 12_345, vary: "Origin, Cookie" },
    );
    assert.equal(res200.status, 200);
    assert.equal(res200.headers.get("etag"), pre.etag);
    assert.equal(res200.headers.get("x-server-now-ms"), "12345");
    assert.equal(res200.headers.get("vary"), "Origin, Cookie");
    const parsed = (await res200.json()) as Record<string, unknown>;
    assert.deepEqual(parsed, { serverNowMs: 12_345, ...hashPayload });

    const res304 = preSerializedJsonWithEtag(
      new Request("https://arena.psutacm.com/api/icpc/demo/scoreboard", {
        headers: { "If-None-Match": pre.etag },
      }),
      pre,
      { serverNowMs: 99_999 },
    );
    assert.equal(res304.status, 304);
    assert.equal(res304.headers.get("x-server-now-ms"), "99999");
    assert.equal(await res304.text(), "");

    // Defensively strips any accidental serverNowMs inside hashPayload so injected timestamp always wins
    const preWithStaleNow = buildPreSerializedEtagPayload({ ok: true, serverNowMs: 1 });
    const resFresh = preSerializedJsonWithEtag(
      new Request("https://arena.psutacm.com/api/icpc/demo/scoreboard"),
      preWithStaleNow,
      { serverNowMs: 55_555 },
    );
    assert.deepEqual(await resFresh.json(), { serverNowMs: 55_555, ok: true });
  });
});
