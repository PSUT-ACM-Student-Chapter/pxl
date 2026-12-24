import assert from "node:assert/strict";
import test from "node:test";
import {
  getWaitingWorkerCount,
  notifyWorkersOfNewJob,
  waitForJobNotification,
} from "./icpc-worker-wakeups";

test("notifyWorkersOfNewJob wakes only 2 matching waiters instead of broadcasting to all", async () => {
  const controllers = Array.from({ length: 6 }, () => new AbortController());
  const results = new Array<boolean | null>(6).fill(null);

  const promises = controllers.map((c, idx) =>
    waitForJobNotification(2_000, c.signal, {
      eligiblePools: ["official", "ide"],
      scopedContestId: null,
    }).then((woken) => {
      results[idx] = woken;
      return woken;
    }),
  );

  assert.equal(getWaitingWorkerCount(), 6);
  const wokenCount = notifyWorkersOfNewJob({ requiredPool: "official", contestId: "c-1" });
  assert.equal(wokenCount, 2);

  await Promise.all([promises[0], promises[1]]);
  assert.equal(results[0], true);
  assert.equal(results[1], true);
  assert.equal(results[2], null);
  assert.equal(getWaitingWorkerCount(), 4);

  for (const c of controllers) c.abort();
  await Promise.all(promises);
  assert.equal(getWaitingWorkerCount(), 0);
});

test("notifyWorkersOfNewJob respects requiredPool and contestId scoping", async () => {
  const cRef = new AbortController();
  const cOffC1 = new AbortController();
  const cOffC2 = new AbortController();
  const cGlobal = new AbortController();

  let refWoken = false;
  let offC1Woken = false;
  let offC2Woken = false;
  let globalWoken = false;

  const pRef = waitForJobNotification(2_000, cRef.signal, {
    eligiblePools: ["reference", "official"],
    scopedContestId: null,
  }).then((w) => {
    refWoken = w;
  });
  const pOffC1 = waitForJobNotification(2_000, cOffC1.signal, {
    eligiblePools: ["official"],
    scopedContestId: "contest-1",
  }).then((w) => {
    offC1Woken = w;
  });
  const pOffC2 = waitForJobNotification(2_000, cOffC2.signal, {
    eligiblePools: ["official"],
    scopedContestId: "contest-2",
  }).then((w) => {
    offC2Woken = w;
  });
  const pGlobal = waitForJobNotification(2_000, cGlobal.signal, {
    eligiblePools: ["official"],
    scopedContestId: null,
  }).then((w) => {
    globalWoken = w;
  });

  // Reference job must only wake the reference waiter, never official-only waiters.
  assert.equal(notifyWorkersOfNewJob({ requiredPool: "reference", contestId: "contest-1", count: 2 }), 1);
  await pRef;
  assert.equal(refWoken, true);
  assert.equal(offC1Woken, false);

  // Contest-2 job should wake contest-2 waiter and global waiter, NOT contest-1 waiter.
  assert.equal(notifyWorkersOfNewJob({ requiredPool: "official", contestId: "contest-2", count: 2 }), 2);
  await Promise.all([pOffC2, pGlobal]);
  assert.equal(offC2Woken, true);
  assert.equal(globalWoken, true);
  assert.equal(offC1Woken, false);

  cOffC1.abort();
  await pOffC1;
  assert.equal(getWaitingWorkerCount(), 0);
});

test("notifyWorkersOfNewJob with contestId: null wakes only global workers, never contest-scoped ones", async () => {
  const cScoped = new AbortController();
  const cGlobal = new AbortController();
  let scopedWoken = false;
  let globalWoken = false;

  const pScoped = waitForJobNotification(2_000, cScoped.signal, {
    eligiblePools: ["ide", "official"],
    scopedContestId: "contest-99",
  }).then((w) => {
    scopedWoken = w;
  });
  const pGlobal = waitForJobNotification(2_000, cGlobal.signal, {
    eligiblePools: ["ide"],
    scopedContestId: null,
  }).then((w) => {
    globalWoken = w;
  });

  assert.equal(notifyWorkersOfNewJob({ requiredPool: "ide", contestId: null, count: 2 }), 1);
  await pGlobal;
  assert.equal(globalWoken, true);
  assert.equal(scopedWoken, false);

  cScoped.abort();
  await pScoped;
  assert.equal(getWaitingWorkerCount(), 0);
});
