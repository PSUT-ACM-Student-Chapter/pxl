import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bumpIcpcActivityGen,
  bumpIcpcCacheGen,
  ByteLruSingleflightCache,
  getGlobalTtlCache,
  getIcpcCacheGen,
  getIcpcCacheTelemetry,
  getIcpcConfigGen,
  TtlSingleflightCache,
} from "./icpc-runtime-cache";

describe("icpc-runtime-cache", () => {
  it("isolates activityGen from configGen while bumpIcpcCacheGen bumps both", () => {
    const activity0 = getIcpcCacheGen();
    const config0 = getIcpcConfigGen();

    const activity1 = bumpIcpcActivityGen();
    assert.equal(activity1, activity0 + 1);
    assert.equal(getIcpcCacheGen(), activity1);
    assert.equal(getIcpcConfigGen(), config0);

    const activity2 = bumpIcpcCacheGen();
    assert.equal(activity2, activity1 + 1);
    assert.equal(getIcpcCacheGen(), activity2);
    assert.equal(getIcpcConfigGen(), config0 + 1);
  });

  it("reports hits, misses, entries, and byte totals via getIcpcCacheTelemetry (including direct .get() hits)", async () => {
    const slot = getGlobalTtlCache<string>("test:telemetry-slot", 10);
    const hitsBefore = slot.hits;
    const missesBefore = slot.misses;
    await slot.getOrLoad("k1", 5_000, async () => "v1");
    await slot.getOrLoad("k1", 5_000, async () => "v1-should-not-run");
    assert.equal(slot.get("k1"), "v1");
    assert.equal(slot.hits, hitsBefore + 2);
    assert.equal(slot.misses, missesBefore + 1);

    const telemetry = getIcpcCacheTelemetry();
    assert.ok(telemetry.totalHits >= 2);
    assert.ok(telemetry.totalMisses >= 1);
    assert.ok(telemetry.totalEntries >= 1);
    assert.equal(telemetry.configGen, getIcpcConfigGen());
    assert.equal(telemetry.activityGen, getIcpcCacheGen());
    const slotEntry = telemetry.slots.find((s) => s.name === "test:telemetry-slot");
    assert.ok(slotEntry);
    assert.equal(slotEntry.hits, slot.hits);
    assert.equal(slotEntry.misses, slot.misses);
  });

  it("TtlSingleflightCache coalesces concurrent loads, expires by TTL, and blocks stale in-flight writebacks", async () => {
    let clock = 1_000;
    const cache = new TtlSingleflightCache<string>({ maxEntries: 2, now: () => clock });
    let loads = 0;

    const [a, b] = await Promise.all([
      cache.getOrLoad("c1:state", 2_000, async () => {
        loads++;
        await new Promise((r) => setTimeout(r, 10));
        return "v1";
      }),
      cache.getOrLoad("c1:state", 2_000, async () => {
        loads++;
        return "v1-dup";
      }),
    ]);
    assert.equal(loads, 1);
    assert.equal(a, "v1");
    assert.equal(b, "v1");

    // Advance past TTL -> reloads
    clock += 2_500;
    const c = await cache.getOrLoad("c1:state", 2_000, async () => {
      loads++;
      return "v2";
    });
    assert.equal(loads, 2);
    assert.equal(c, "v2");

    // In-flight invalidation prevents stale value from being cached
    let resolveSlow!: (v: string) => void;
    const slowP = cache.getOrLoad("c2:board", 5_000, () => new Promise<string>((r) => { resolveSlow = r; }));
    cache.deletePrefix("c2:");
    resolveSlow("stale");
    assert.equal(await slowP, "stale");
    assert.equal(cache.get("c2:board"), undefined);
  });

  it("ByteLruSingleflightCache coalesces concurrent asset loads, enforces byte budget LRU, and skips oversized items", async () => {
    const cache = new ByteLruSingleflightCache<Uint8Array>({
      maxBytes: 1_000,
      maxEntries: 10,
      maxItemBytes: 600,
    });
    let reads = 0;

    const [p1, p2] = await Promise.all([
      cache.getOrLoad(
        "prob-a:v1",
        async () => {
          reads++;
          await new Promise((r) => setTimeout(r, 10));
          return new Uint8Array(400);
        },
        (v) => v.byteLength,
      ),
      cache.getOrLoad(
        "prob-a:v1",
        async () => {
          reads++;
          return new Uint8Array(400);
        },
        (v) => v.byteLength,
      ),
    ]);
    assert.equal(reads, 1);
    assert.equal(p1, p2);
    assert.equal(cache.bytes, 400);

    // Add prob-b (400B -> 800B total), touch prob-a so prob-b becomes LRU, then add prob-c (400B)
    cache.set("prob-b:v1", new Uint8Array(400), 400);
    assert.ok(cache.get("prob-a:v1"));
    cache.set("prob-c:v1", new Uint8Array(400), 400);

    assert.equal(cache.get("prob-b:v1"), undefined);
    assert.ok(cache.get("prob-a:v1"));
    assert.ok(cache.get("prob-c:v1"));
    assert.equal(cache.bytes, 800);

    // Oversized item (> maxItemBytes) is not cached
    cache.set("huge:v1", new Uint8Array(700), 700);
    assert.equal(cache.get("huge:v1"), undefined);
    assert.equal(cache.bytes, 800);

    // Prefix invalidation frees bytes cleanly
    cache.deletePrefix("prob-a:");
    assert.equal(cache.get("prob-a:v1"), undefined);
    assert.equal(cache.bytes, 400);

    // shouldCache=false skips persisting transient null/empty fallbacks
    const nullableCache = new ByteLruSingleflightCache<Uint8Array | null>({ maxBytes: 1_000 });
    let attempts = 0;
    const first = await nullableCache.getOrLoad(
      "transient:v1",
      async () => {
        attempts++;
        return null;
      },
      (v) => (v ? v.byteLength : 64),
      (v) => v !== null,
    );
    assert.equal(first, null);
    assert.equal(nullableCache.get("transient:v1"), undefined);
    const second = await nullableCache.getOrLoad(
      "transient:v1",
      async () => {
        attempts++;
        return new Uint8Array(100);
      },
      (v) => (v ? v.byteLength : 64),
      (v) => v !== null,
    );
    assert.equal(attempts, 2);
    assert.equal(second?.byteLength, 100);
    assert.ok(nullableCache.get("transient:v1"));
  });
});
