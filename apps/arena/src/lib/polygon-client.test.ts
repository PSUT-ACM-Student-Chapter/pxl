import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { pickLatestReadyLinuxPackage, signPolygonParams } from "./polygon-client";

describe("polygon-client", () => {
  it("computes deterministic SHA-512 apiSig with lexicographically sorted params", () => {
    const params = signPolygonParams(
      "contest.problems",
      { contestId: 42150 },
      { apiKey: "myKey", apiSecret: "mySecret" },
      { rand: "123456", timeSec: 1700000000 },
    );

    const expectedHash = crypto
      .createHash("sha512")
      .update("123456/contest.problems?apiKey=myKey&contestId=42150&time=1700000000#mySecret", "utf8")
      .digest("hex");

    assert.equal(params.get("apiKey"), "myKey");
    assert.equal(params.get("contestId"), "42150");
    assert.equal(params.get("time"), "1700000000");
    assert.equal(params.get("apiSig"), `123456${expectedHash}`);
  });

  it("picks the highest-revision READY linux package and ignores standard/failed packages", () => {
    const picked = pickLatestReadyLinuxPackage([
      { id: 10, revision: 12, creationTimeSeconds: 100, state: "READY", type: "standard" },
      { id: 11, revision: 10, creationTimeSeconds: 101, state: "READY", type: "linux" },
      { id: 12, revision: 14, creationTimeSeconds: 102, state: "FAILED", type: "linux" },
      { id: 13, revision: 13, creationTimeSeconds: 103, state: "READY", type: "linux" },
      { id: 14, revision: 13, creationTimeSeconds: 104, state: "READY", type: "linux" },
    ]);
    assert.ok(picked);
    assert.equal(picked.id, 14);
    assert.equal(picked.revision, 13);

    assert.equal(
      pickLatestReadyLinuxPackage([
        { id: 1, revision: 1, creationTimeSeconds: 100, state: "READY", type: "standard" },
      ]),
      null,
    );
  });
});
