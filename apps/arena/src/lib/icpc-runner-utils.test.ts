import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDeskQrUrl,
  computeWaitUrgency,
  partitionDeskBalloons,
  selectBatchClaimIds,
} from "./icpc-runner-utils";

describe("computeWaitUrgency", () => {
  const base = Date.parse("2026-05-01T12:00:00Z");

  it("classifies <1m and <5m as normal", () => {
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:59:30Z", base), {
      minutes: 0,
      label: "<1m",
      level: "normal",
    });
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:56:00Z", base), {
      minutes: 4,
      label: "4m",
      level: "normal",
    });
  });

  it("classifies 5–9m as warn and >=10m as urgent", () => {
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:55:00Z", base), {
      minutes: 5,
      label: "5m",
      level: "warn",
    });
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:48:00Z", base), {
      minutes: 12,
      label: "12m",
      level: "urgent",
    });
    assert.deepEqual(computeWaitUrgency("2026-05-01T10:45:00Z", base), {
      minutes: 75,
      label: "1h 15m",
      level: "urgent",
    });
  });

  it("clamps future timestamps safely", () => {
    assert.deepEqual(computeWaitUrgency("2026-05-01T12:05:00Z", base), {
      minutes: 0,
      label: "<1m",
      level: "normal",
    });
  });
});

describe("partitionDeskBalloons", () => {
  const sample = [
    { id: "b1", teamId: "t1", status: "claimed" as const, claimedBy: "u1" },
    { id: "b2", teamId: "t1", status: "claimed" as const, claimedBy: "u2" },
    { id: "b3", teamId: "t1", status: "unclaimed" as const, claimedBy: null },
    { id: "b4", teamId: "t1", status: "delivered" as const, claimedBy: "u1" },
    { id: "b5", teamId: "t2", status: "unclaimed" as const, claimedBy: null },
  ];

  it("separates current runner's claimed balloons from other runners' balloons", () => {
    const res = partitionDeskBalloons(sample, "t1", "u1", false);
    assert.deepEqual(
      res.readyToDeliver.map((b) => b.id),
      ["b1"],
    );
    assert.deepEqual(
      res.claimedByOther.map((b) => b.id),
      ["b2"],
    );
    assert.deepEqual(
      res.unclaimed.map((b) => b.id),
      ["b3"],
    );
    assert.equal(res.deliveredCount, 1);
    assert.equal(res.totalForDesk, 4);
  });

  it("lets managers deliver any claimed balloon for the desk", () => {
    const res = partitionDeskBalloons(sample, "t1", "u3", true);
    assert.deepEqual(
      res.readyToDeliver.map((b) => b.id),
      ["b1", "b2"],
    );
    assert.deepEqual(res.claimedByOther, []);
  });
});

describe("selectBatchClaimIds & buildDeskQrUrl", () => {
  it("caps batch claims to the requested limit", () => {
    const items = [
      { id: "1", status: "unclaimed" },
      { id: "2", status: "claimed" },
      { id: "3", status: "unclaimed" },
      { id: "4", status: "unclaimed" },
      { id: "5", status: "unclaimed" },
    ];
    assert.deepEqual(selectBatchClaimIds(items, 3), ["1", "3", "4"]);
  });

  it("builds a zero-secret desk QR URL", () => {
    assert.equal(
      buildDeskQrUrl("https://arena.psutacm.com/", "jcpc-2026", "team-uuid-1", "Lab A"),
      "https://arena.psutacm.com/icpc/jcpc-2026/balloons?desk=team-uuid-1&lab=Lab+A",
    );
  });
});
