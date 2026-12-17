import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summarizeTeamAttendance } from "./icpc-admin-attendance";

describe("summarizeTeamAttendance", () => {
  it("computes overall, per-lab, and sorted missing teams while merging live seenTeamIds", () => {
    const teams = [
      { id: "t1", name: "Alpha", lab: "Lab 101", seat: "A2", lastSeenAt: "2026-05-01T09:50:00Z" },
      { id: "t2", name: "Beta", lab: "Lab 101", seat: "A1", lastSeenAt: null },
      { id: "t3", name: "Gamma", lab: "Lab 102", seat: "B3", lastSeenAt: null },
      { id: "t4", name: "Delta", lab: null, seat: null, lastSeenAt: null },
      { id: "t5", name: "DQ Team", lab: "Lab 101", seat: "A9", lastSeenAt: null, isDisqualified: true },
    ];

    const res = summarizeTeamAttendance(teams, new Set(["t3"]));
    assert.equal(res.total, 4);
    assert.equal(res.signedInCount, 2);
    assert.equal(res.missingCount, 2);
    assert.equal(res.pctSignedIn, 50);
    assert.deepEqual(res.byLab, [
      { lab: "Lab 101", total: 2, signedIn: 1, missing: 1 },
      { lab: "Lab 102", total: 1, signedIn: 1, missing: 0 },
      { lab: "Unassigned", total: 1, signedIn: 0, missing: 1 },
    ]);
    assert.deepEqual(
      res.missingTeams.map((t) => t.id),
      ["t2", "t4"],
    );
  });

  it("handles empty roster cleanly", () => {
    const res = summarizeTeamAttendance([]);
    assert.equal(res.total, 0);
    assert.equal(res.pctSignedIn, 0);
    assert.deepEqual(res.byLab, []);
    assert.deepEqual(res.missingTeams, []);
  });
});
