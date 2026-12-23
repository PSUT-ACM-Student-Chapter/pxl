import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isNodeAccessPermitted } from "./cas-auth-policy";

describe("cas-auth scope & role policy", () => {
  it("denies contest-scoped nodes when contestId is missing or mismatched", () => {
    assert.equal(
      isNodeAccessPermitted({
        role: "lan_contest",
        scopedContestId: "contest-a",
        requestedContestId: null,
      }),
      false,
    );
    assert.equal(
      isNodeAccessPermitted({
        role: "lan_contest",
        scopedContestId: "contest-a",
        requestedContestId: "contest-b",
      }),
      false,
    );
    assert.equal(
      isNodeAccessPermitted({
        role: "lan_contest",
        scopedContestId: "contest-a",
        requestedContestId: "contest-a",
        requireWrite: true,
      }),
      true,
    );
  });

  it("strictly denies CAS write access to workers even within their scoped contest", () => {
    assert.equal(
      isNodeAccessPermitted({
        role: "worker",
        scopedContestId: "contest-a",
        requestedContestId: "contest-a",
        requireWrite: false,
      }),
      true,
    );
    assert.equal(
      isNodeAccessPermitted({
        role: "worker",
        scopedContestId: "contest-a",
        requestedContestId: "contest-a",
        requireWrite: true,
      }),
      false,
    );
    assert.equal(
      isNodeAccessPermitted({
        role: "worker",
        scopedContestId: null,
        requestedContestId: null,
        requireWrite: true,
      }),
      false,
    );
  });
});
