import assert from "node:assert/strict";
import test from "node:test";
import {
  canMutateSoloItem,
  canMutateTeamAssignment,
  canMutateTeamGoal,
  selectMembersForOneOnOneLink,
} from "./coaching-access-rules";

test("canMutateSoloItem restricts paired trainees to self-added items while coaches/self-coaches edit all", () => {
  assert.equal(canMutateSoloItem({ isCoachOrSelfCoach: true, isTrainee: false, source: "coach" }), true);
  assert.equal(canMutateSoloItem({ isCoachOrSelfCoach: true, isTrainee: true, source: "self" }), true);
  assert.equal(canMutateSoloItem({ isCoachOrSelfCoach: false, isTrainee: true, source: "self" }), true);
  assert.equal(canMutateSoloItem({ isCoachOrSelfCoach: false, isTrainee: true, source: "coach" }), false);
  assert.equal(canMutateSoloItem({ isCoachOrSelfCoach: false, isTrainee: false, source: "self" }), false);
});

test("canMutateTeamAssignment blocks team members from deleting coach items or manually toggling coach CF problems", () => {
  assert.equal(canMutateTeamAssignment({ role: "coach", source: "coach", kind: "problem", action: "toggle" }), true);
  assert.equal(canMutateTeamAssignment({ role: "manager", source: "team", kind: "problem", action: "remove" }), true);

  // Team members can toggle or remove team-added problems
  assert.equal(canMutateTeamAssignment({ role: "member", source: "team", kind: "problem", action: "toggle" }), true);
  assert.equal(canMutateTeamAssignment({ role: "member", source: "team", kind: "problem", action: "remove" }), true);

  // Team members can toggle coach non-problem resources (e.g. readings), but CANNOT toggle coach CF problems or remove coach items
  assert.equal(canMutateTeamAssignment({ role: "member", source: "coach", kind: "resource", action: "toggle" }), true);
  assert.equal(canMutateTeamAssignment({ role: "member", source: "coach", kind: "problem", action: "toggle" }), false);
  assert.equal(canMutateTeamAssignment({ role: "member", source: "coach", kind: "resource", action: "remove" }), false);
  assert.equal(canMutateTeamAssignment({ role: "member", source: "coach", kind: "problem", action: "remove" }), false);
});

test("canMutateTeamGoal restricts team members to team-owned goals", () => {
  assert.equal(canMutateTeamGoal({ role: "coach", source: "coach" }), true);
  assert.equal(canMutateTeamGoal({ role: "member", source: "team" }), true);
  assert.equal(canMutateTeamGoal({ role: "member", source: "coach" }), false);
});

test("selectMembersForOneOnOneLink respects existing coaches, pending 1:1 offers, and coaching-tree cycles", () => {
  const res = selectMembersForOneOnOneLink({
    coachId: "coach-A",
    eligibleMemberIds: [
      "coach-A", // self -> ignored
      "u-free", // eligible -> link
      "u-already-same", // already coached by coach-A -> skip without incrementing skippedExistingCoach
      "u-already-other", // coached by coach-B -> skippedExistingCoach
      "u-pending-offer", // has pending 1:1 offer -> skippedPendingOffer
      "coach-root", // ancestor of coach-A (coach-root -> coach-mid -> coach-A) -> skippedCycle
    ],
    activePairs: [
      { coachId: "coach-A", traineeId: "u-already-same" },
      { coachId: "coach-B", traineeId: "u-already-other" },
      { coachId: "coach-root", traineeId: "coach-mid" },
      { coachId: "coach-mid", traineeId: "coach-A" },
    ],
    pendingSoloOfferTraineeIds: ["u-pending-offer"],
  });

  assert.deepEqual(res.toLink, ["u-free"]);
  assert.equal(res.skippedExistingCoach, 1);
  assert.equal(res.skippedPendingOffer, 1);
  assert.equal(res.skippedCycle, 1);
});
