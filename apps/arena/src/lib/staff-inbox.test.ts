import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildStaffInbox, type StaffInboxCapabilities, type StaffInboxRawCounts } from "./staff-inbox-model";

const EMPTY_COUNTS: StaffInboxRawCounts = {
  prodDeployPaused: null,
  openFeedback: 0,
  allowlistExpired: 0,
  unlinkedMembers: 0,
  bannedMembers: 0,
  pendingHandleChecks: 0,
  semesterName: "Fall 2026",
  semesterDays: 40,
  hasTrainingHeads: true,
  untrainedTracks: [],
  pendingJudgeRequests: 0,
  pendingJudgeContestSlug: null,
  runningIcpcContests: 0,
  upcomingIcpcContests: 0,
  nextIcpcContestSlug: null,
  nextIcpcContestTitle: null,
  pendingCoachApplications: 0,
  coachPoolWaiting: 0,
  activeIdeSessions: 0,
  activeHiitEditions: 0,
  draftHiitEditions: 0,
  activeTeams: 0,
  openForms: 0,
};

const ALL_CAPS: StaffInboxCapabilities = {
  isSuper: true,
  allowedAdmin: () => true,
  canIcpcManage: true,
  canApproveIcpcJudges: true,
  canIcpcWorkspace: true,
  canCoachingManage: true,
  canContestMode: true,
  canHiitManage: true,
  canTeamsManage: true,
  canFormsManage: true,
  trainerTracks: [{ slug: "level-1", name: "Level 1" }],
  isTrainingHead: true,
  canTrainingFeature: true,
};

describe("buildStaffInbox", () => {
  it("sorts urgent items before action items before info items", () => {
    const res = buildStaffInbox(
      {
        ...EMPTY_COUNTS,
        unlinkedMembers: 4,
        openFeedback: 2,
        pendingCoachApplications: 1,
        pendingJudgeRequests: 3,
        pendingJudgeContestSlug: "jcpc-2026",
        activeIdeSessions: 1,
      },
      ALL_CAPS,
    );

    assert.deepEqual(
      res.items.map((i) => [i.id, i.urgency]),
      [
        ["icpc-judge-requests", "urgent"],
        ["ide-contest-mode", "urgent"],
        ["feedback-new", "action"],
        ["coaching-approvals", "action"],
        ["members-unlinked", "info"],
      ],
    );
    assert.equal(res.items[0]?.href, "/icpc/jcpc-2026/admin");
    assert.equal(res.actionableCount, 4);
  });

  it("strictly filters items and workspaces by capabilities including pendingHandleChecks", () => {
    const limitedCaps: StaffInboxCapabilities = {
      isSuper: false,
      allowedAdmin: (section) => section === "feedback",
      canIcpcManage: false,
      canApproveIcpcJudges: false,
      canIcpcWorkspace: false,
      canCoachingManage: true,
      canContestMode: false,
      canHiitManage: false,
      canTeamsManage: false,
      canFormsManage: false,
      trainerTracks: [],
      isTrainingHead: false,
      canTrainingFeature: false,
    };

    const res = buildStaffInbox(
      {
        ...EMPTY_COUNTS,
        prodDeployPaused: { paused: true, reason: "contest" },
        openFeedback: 3,
        allowlistExpired: 2,
        unlinkedMembers: 10,
        pendingHandleChecks: 5,
        pendingJudgeRequests: 5,
        runningIcpcContests: 1,
        pendingCoachApplications: 2,
        coachPoolWaiting: 4,
        activeIdeSessions: 2,
        activeTeams: 12,
        openForms: 3,
      },
      limitedCaps,
    );

    assert.deepEqual(
      res.items.map((i) => i.id),
      ["feedback-new", "coaching-approvals", "coaching-pool"],
    );
    assert.deepEqual(
      res.workspaces.map((w) => ({ id: w.id, badge: w.badge })),
      [{ id: "ws-coaching", badge: "6 waiting" }],
    );
  });

  it("links delegated non-manager judges to /judge instead of /admin and falls back to /icpc for multiple contests", () => {
    const delegateCaps: StaffInboxCapabilities = {
      ...ALL_CAPS,
      isSuper: false,
      allowedAdmin: () => false,
      canIcpcManage: false,
      canApproveIcpcJudges: true,
      canIcpcWorkspace: true,
    };
    const single = buildStaffInbox(
      {
        ...EMPTY_COUNTS,
        pendingJudgeRequests: 2,
        pendingJudgeContestSlug: "jcpc-2026",
      },
      delegateCaps,
    );
    assert.equal(single.items[0]?.href, "/icpc/jcpc-2026/judge");

    const multi = buildStaffInbox(
      {
        ...EMPTY_COUNTS,
        pendingJudgeRequests: 4,
        pendingJudgeContestSlug: null,
      },
      delegateCaps,
    );
    assert.equal(multi.items[0]?.href, "/icpc");
  });

  it("returns empty inbox cleanly when everything is clear", () => {
    const res = buildStaffInbox(EMPTY_COUNTS, ALL_CAPS);
    assert.equal(res.items.length, 0);
    assert.equal(res.actionableCount, 0);
    assert.ok(res.workspaces.length >= 6);
  });
});
