import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashSubmissionPayload, IcpcSubmitDedupGuard } from "./icpc-submit-dedup";

describe("IcpcSubmitDedupGuard", () => {
  it("blocks concurrent in-flight identical submissions and allows retry after release without acceptance", () => {
    const clock = 1_000;
    const guard = new IcpcSubmitDedupGuard({ now: () => clock });
    const h = hashSubmissionPayload("cpp", "int main() {}");

    const first = guard.tryAcquire("c1:t1:p1", h);
    assert.equal(first.ok, true);
    if (!first.ok) return;

    // Concurrent double-click must be rejected while first is still in flight
    const dup = guard.tryAcquire("c1:t1:p1", h);
    assert.equal(dup.ok, false);

    // Different code on the same problem is allowed
    const h2 = hashSubmissionPayload("cpp", "int main() { return 0; }");
    const other = guard.tryAcquire("c1:t1:p1", h2);
    assert.equal(other.ok, true);
    if (other.ok) guard.release("c1:t1:p1", h2, other.token);

    // Releasing on upstream failure (without recordAccepted) allows immediate retry
    guard.release("c1:t1:p1", h, first.token);
    const retry = guard.tryAcquire("c1:t1:p1", h);
    assert.equal(retry.ok, true);
    if (retry.ok) guard.release("c1:t1:p1", h, retry.token);
  });

  it("blocks identical re-submissions for ttlMs after recordAccepted and allows after code change or expiry", () => {
    let clock = 10_000;
    const guard = new IcpcSubmitDedupGuard({ ttlMs: 60_000, now: () => clock });
    const hCpp = hashSubmissionPayload("cpp", "int main(){}");
    const hPy = hashSubmissionPayload("python3", "int main(){}");

    const acq = guard.tryAcquire("c1:t1:p1", hCpp);
    assert.equal(acq.ok, true);
    if (acq.ok) {
      guard.recordAccepted("c1:t1:p1", hCpp);
      guard.release("c1:t1:p1", hCpp, acq.token);
    }

    // Identical language + code blocked within TTL
    clock += 5_000;
    assert.equal(guard.tryAcquire("c1:t1:p1", hCpp).ok, false);

    // Different language with same text is distinct
    const diffLang = guard.tryAcquire("c1:t1:p1", hPy);
    assert.equal(diffLang.ok, true);
    if (diffLang.ok) guard.release("c1:t1:p1", hPy, diffLang.token);

    // After TTL expiry, same code is allowed again
    clock += 60_000;
    const afterTtl = guard.tryAcquire("c1:t1:p1", hCpp);
    assert.equal(afterTtl.ok, true);
    if (afterTtl.ok) guard.release("c1:t1:p1", hCpp, afterTtl.token);
  });

  it("expires stale in-flight locks after inFlightTtlMs and ignores stale token releases", () => {
    let clock = 1_000;
    const guard = new IcpcSubmitDedupGuard({ inFlightTtlMs: 5_000, now: () => clock });
    const h = hashSubmissionPayload("cpp", "int main(){}");

    const stale = guard.tryAcquire("c1:t1:p1", h);
    assert.equal(stale.ok, true);
    if (!stale.ok) return;

    clock += 6_000;
    const fresh = guard.tryAcquire("c1:t1:p1", h);
    assert.equal(fresh.ok, true);
    if (!fresh.ok) return;

    // Stale token release MUST NOT clear the fresh lock
    guard.release("c1:t1:p1", h, stale.token);
    assert.equal(guard.tryAcquire("c1:t1:p1", h).ok, false);

    guard.release("c1:t1:p1", h, fresh.token);
    assert.equal(guard.tryAcquire("c1:t1:p1", h).ok, true);
  });

  it("enforces bounded map sizes by pruning expired entries first", () => {
    let clock = 1_000;
    const guard = new IcpcSubmitDedupGuard({ maxEntries: 2, ttlMs: 1_000, now: () => clock });
    guard.recordAccepted("k1", "h1");
    guard.recordAccepted("k2", "h2");
    clock += 2_000;
    guard.recordAccepted("k3", "h3");
    assert.equal(guard.lastHashSize, 1);
  });
});
