import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatSubmissionHandlersLabel,
  getContestSubmissionHandlers,
  JUDGE_PRESENCE_TTL_MS,
  judgeNotesKvKey,
  parseJudgeHandoffNotes,
  updateJudgeSubmissionPresence,
} from "./icpc-judge-presence";

describe("icpc-judge-presence", () => {
  it("tracks multiple concurrent judges on the same submission and moves a judge when they switch", () => {
    const cid = "contest-presence-1";
    const t0 = 1_700_000_000_000;

    updateJudgeSubmissionPresence(cid, { id: "u1", name: "Ahmad" }, "sub-42", t0);
    updateJudgeSubmissionPresence(cid, { id: "u2", name: "Sara" }, "sub-42", t0 + 1000);

    const both = getContestSubmissionHandlers(cid, t0 + 2000);
    assert.deepEqual(both["sub-42"], [
      { userId: "u1", name: "Ahmad" },
      { userId: "u2", name: "Sara" },
    ]);

    // Ahmad switches to sub-99; Sara stays on sub-42
    updateJudgeSubmissionPresence(cid, { id: "u1", name: "Ahmad" }, "sub-99", t0 + 3000);
    const moved = getContestSubmissionHandlers(cid, t0 + 4000);
    assert.deepEqual(moved["sub-42"], [{ userId: "u2", name: "Sara" }]);
    assert.deepEqual(moved["sub-99"], [{ userId: "u1", name: "Ahmad" }]);

    // Clearing Sara removes sub-42
    updateJudgeSubmissionPresence(cid, { id: "u2", name: "Sara" }, null, t0 + 5000);
    const cleared = getContestSubmissionHandlers(cid, t0 + 6000);
    assert.equal(cleared["sub-42"], undefined);
    assert.deepEqual(cleared["sub-99"], [{ userId: "u1", name: "Ahmad" }]);

    // Cleanup
    updateJudgeSubmissionPresence(cid, { id: "u1", name: "Ahmad" }, null, t0 + 7000);
  });

  it("auto-expires stale judge presence after TTL", () => {
    const cid = "contest-presence-ttl";
    const t0 = 1_700_000_000_000;

    updateJudgeSubmissionPresence(cid, { id: "u1", name: "Ahmad" }, "sub-10", t0);
    assert.equal(getContestSubmissionHandlers(cid, t0 + JUDGE_PRESENCE_TTL_MS - 1)["sub-10"]?.length, 1);
    assert.deepEqual(getContestSubmissionHandlers(cid, t0 + JUDGE_PRESENCE_TTL_MS + 1), {});
  });

  it("formats handler labels relative to the viewing judge", () => {
    assert.equal(formatSubmissionHandlersLabel([], "u1"), null);
    assert.equal(formatSubmissionHandlersLabel([{ userId: "u1", name: "Ahmad" }], "u1"), "You");
    assert.equal(
      formatSubmissionHandlersLabel(
        [
          { userId: "u1", name: "Ahmad" },
          { userId: "u2", name: "Sara" },
        ],
        "u1",
      ),
      "You + Sara",
    );
    assert.equal(
      formatSubmissionHandlersLabel(
        [
          { userId: "u2", name: "Sara" },
          { userId: "u3", name: "Omar" },
        ],
        "u1",
      ),
      "Sara, Omar",
    );
    assert.equal(
      formatSubmissionHandlersLabel(
        [
          { userId: "u2", name: "Sara" },
          { userId: "u3", name: "Omar" },
          { userId: "u4", name: "Lina" },
        ],
        "u1",
      ),
      "Sara, Omar +1",
    );
  });

  it("parses and sanitizes judge handoff notes safely", () => {
    assert.equal(judgeNotesKvKey("cid-1"), "icpc:judge-notes:cid-1");
    assert.deepEqual(parseJudgeHandoffNotes(null), {});
    assert.deepEqual(parseJudgeHandoffNotes("{bad"), {});

    const parsed = parseJudgeHandoffNotes(
      JSON.stringify({
        "sub-1": {
          text: "  Checking test 14 edge case  ",
          authorName: "Sara",
          authorUserId: "u2",
          updatedAtIso: "2026-12-17T08:00:00.000Z",
        },
        "sub-empty": { text: "   ", authorName: "Ahmad" },
      }),
    );
    assert.deepEqual(Object.keys(parsed), ["sub-1"]);
    assert.equal(parsed["sub-1"].text, "Checking test 14 edge case");
    assert.equal(parsed["sub-1"].authorName, "Sara");
  });
});
