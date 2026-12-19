import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeResponsePartySize } from "./form-analytics";
import {
  buildCapacityTransitionNotice,
  checkSubmissionCapacity,
  detectCapacityTransition,
  evaluateFormAcceptingState,
  minFormPartySize,
  remainingCapacityInfo,
} from "./form-capacity";
import type { FormSchema } from "./form-schema";

const TEAM_SCHEMA: FormSchema = {
  version: 1,
  sections: [
    {
      id: "sec1",
      title: "Team Registration",
      afterAction: "submit",
      questions: [
        { id: "q_name", type: "short_text", label: "Full Name", required: true },
        { id: "q_m2_name", type: "short_text", label: "Team Member 2 Name", required: false },
        { id: "q_m3_name", type: "short_text", label: "Team Member 3 Name", required: false },
      ],
    },
  ],
};

const BASE_FORM = {
  status: "open" as const,
  closesAt: null,
  maxResponses: null as number | null,
  maxUsers: null as number | null,
  allowUserCapOverflow: false,
  schema: TEAM_SCHEMA,
};

describe("computeResponsePartySize", () => {
  it("counts 1 for solo, 2 for pair, 3 for trio", () => {
    assert.equal(computeResponsePartySize(TEAM_SCHEMA, { q_name: "Alice" }, "contest"), 1);
    assert.equal(computeResponsePartySize(TEAM_SCHEMA, { q_name: "Alice", q_m2_name: "Bob" }, "contest"), 2);
    assert.equal(
      computeResponsePartySize(TEAM_SCHEMA, { q_name: "Alice", q_m2_name: "Bob", q_m3_name: "Charlie" }, "contest"),
      3,
    );
  });
});

describe("minFormPartySize", () => {
  it("returns 1 when teamFinder is disabled or solo is allowed", () => {
    assert.equal(minFormPartySize(TEAM_SCHEMA), 1);
    assert.equal(
      minFormPartySize({ teamFinder: { enabled: true, allowedSizes: [2, 3], allowSoloSearch: true } }),
      1,
    );
  });

  it("returns smallest allowed size considering both solo and pair search", () => {
    assert.equal(
      minFormPartySize({ teamFinder: { enabled: true, allowedSizes: [2, 3], allowSoloSearch: false } }),
      2,
    );
    // Trios-only with default allowPairSearch (true) still accepts pairs searching for a 3rd.
    assert.equal(
      minFormPartySize({ teamFinder: { enabled: true, allowedSizes: [3], allowSoloSearch: false } }),
      2,
    );
    // Trios-only with both solo and pair search disabled requires at least 3.
    assert.equal(
      minFormPartySize({
        teamFinder: { enabled: true, allowedSizes: [3], allowSoloSearch: false, allowPairSearch: false },
      }),
      3,
    );
  });
});

describe("evaluateFormAcceptingState", () => {
  it("closes when either maxResponses or maxUsers is reached", () => {
    const form = { ...BASE_FORM, maxResponses: 30, maxUsers: 90 };

    assert.deepEqual(evaluateFormAcceptingState(form, { responseCount: 29, userCount: 87 }), { open: true });
    assert.deepEqual(evaluateFormAcceptingState(form, { responseCount: 30, userCount: 60 }), {
      open: false,
      reason: "full",
      fullBy: "responses",
    });
    assert.deepEqual(evaluateFormAcceptingState(form, { responseCount: 25, userCount: 90 }), {
      open: false,
      reason: "full",
      fullBy: "users",
    });
    assert.deepEqual(evaluateFormAcceptingState(form, { responseCount: 30, userCount: 90 }), {
      open: false,
      reason: "full",
      fullBy: "both",
    });
  });

  it("closes early in strict mode when remaining seats < minimum allowed team size", () => {
    const triosOnly = {
      ...BASE_FORM,
      maxUsers: 90,
      allowUserCapOverflow: false,
      schema: {
        ...TEAM_SCHEMA,
        teamFinder: {
          enabled: true,
          allowedSizes: [3] as (1 | 2 | 3)[],
          allowSoloSearch: false,
          allowPairSearch: false,
        },
      },
    };
    assert.deepEqual(evaluateFormAcceptingState(triosOnly, { responseCount: 29, userCount: 87 }), { open: true });
    assert.deepEqual(evaluateFormAcceptingState(triosOnly, { responseCount: 29, userCount: 88 }), {
      open: false,
      reason: "full",
      fullBy: "users",
    });

    // When pair search is enabled, 2 seats remaining still allows a pair looking for a 3rd.
    const triosWithPairSearch = {
      ...triosOnly,
      schema: {
        ...TEAM_SCHEMA,
        teamFinder: {
          enabled: true,
          allowedSizes: [3] as (1 | 2 | 3)[],
          allowSoloSearch: false,
          allowPairSearch: true,
        },
      },
    };
    assert.deepEqual(evaluateFormAcceptingState(triosWithPairSearch, { responseCount: 29, userCount: 88 }), {
      open: true,
    });
    assert.deepEqual(evaluateFormAcceptingState(triosWithPairSearch, { responseCount: 29, userCount: 89 }), {
      open: false,
      reason: "full",
      fullBy: "users",
    });

    // Soft overflow keeps accepting while under maxUsers even if only 2 seats remain.
    const triosSoft = { ...triosOnly, allowUserCapOverflow: true };
    assert.deepEqual(evaluateFormAcceptingState(triosSoft, { responseCount: 29, userCount: 88 }), { open: true });
    assert.deepEqual(evaluateFormAcceptingState(triosSoft, { responseCount: 30, userCount: 91 }), {
      open: false,
      reason: "full",
      fullBy: "users",
    });
  });
});

describe("checkSubmissionCapacity", () => {
  it("enforces strict boundary fit for new submissions", () => {
    const strictForm = { ...BASE_FORM, maxUsers: 90, allowUserCapOverflow: false };
    const counts = { responseCount: 30, userCount: 88 };

    const trio = checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 3 });
    assert.equal(trio.ok, false);
    if (!trio.ok) assert.match(trio.error, /Only 2 participant spots remaining/);

    assert.deepEqual(checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 2 }), { ok: true });
    assert.deepEqual(checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 1 }), { ok: true });
  });

  it("allows last team overflow when allowUserCapOverflow is true", () => {
    const softForm = { ...BASE_FORM, maxUsers: 90, allowUserCapOverflow: true };
    assert.deepEqual(checkSubmissionCapacity(softForm, { responseCount: 30, userCount: 88 }, { incomingPartySize: 3 }), {
      ok: true,
    });
    const afterFull = checkSubmissionCapacity(softForm, { responseCount: 31, userCount: 91 }, { incomingPartySize: 1 });
    assert.equal(afterFull.ok, false);
  });

  it("checks net delta when editing an existing response", () => {
    const strictForm = { ...BASE_FORM, maxResponses: 30, maxUsers: 90, allowUserCapOverflow: false };
    const counts = { responseCount: 30, userCount: 89 };

    // Same size or shrinking is always allowed even when at response cap and 1 seat from user cap
    assert.deepEqual(
      checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 3, isEdit: true, oldPartySize: 3 }),
      { ok: true },
    );
    assert.deepEqual(
      checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 1, isEdit: true, oldPartySize: 3 }),
      { ok: true },
    );

    // Growing by +1 fits (89 + 1 = 90)
    assert.deepEqual(
      checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 2, isEdit: true, oldPartySize: 1 }),
      { ok: true },
    );

    // Growing by +2 exceeds cap (89 + 2 = 91 > 90)
    const blocked = checkSubmissionCapacity(strictForm, counts, { incomingPartySize: 3, isEdit: true, oldPartySize: 1 });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.error, /Cannot add 2 more participants/);
  });

  it("blocks growing an edit when soft-mode form is already at/over maxUsers", () => {
    const softForm = { ...BASE_FORM, maxUsers: 90, allowUserCapOverflow: true };
    const blocked = checkSubmissionCapacity(
      softForm,
      { responseCount: 30, userCount: 90 },
      { incomingPartySize: 3, isEdit: true, oldPartySize: 1 },
    );
    assert.equal(blocked.ok, false);
    // Still allows shrinking
    assert.deepEqual(
      checkSubmissionCapacity(
        softForm,
        { responseCount: 30, userCount: 90 },
        { incomingPartySize: 1, isEdit: true, oldPartySize: 2 },
      ),
      { ok: true },
    );
  });

  it("still blocks locked first submit if form is closed or expired", () => {
    const closedForm = { ...BASE_FORM, status: "closed" as const, maxUsers: 10 };
    assert.equal(
      checkSubmissionCapacity(closedForm, { responseCount: 10, userCount: 10 }, { incomingPartySize: 3, isLockedFirstSubmit: true }).ok,
      false,
    );
    const fullOpenForm = { ...BASE_FORM, status: "open" as const, maxUsers: 10 };
    assert.deepEqual(
      checkSubmissionCapacity(fullOpenForm, { responseCount: 10, userCount: 10 }, { incomingPartySize: 3, isLockedFirstSubmit: true }),
      { ok: true },
    );
  });
});

describe("capacity transitions and notices", () => {
  it("detects open->full and full->open transitions only", () => {
    const open = { open: true as const };
    const fullUsers = { open: false as const, reason: "full" as const, fullBy: "users" as const };
    const closed = { open: false as const, reason: "closed" as const };

    assert.equal(detectCapacityTransition(open, fullUsers), "became_full");
    assert.equal(detectCapacityTransition(fullUsers, open), "reopened");
    assert.equal(detectCapacityTransition(open, open), null);
    assert.equal(detectCapacityTransition(fullUsers, fullUsers), null);
    assert.equal(detectCapacityTransition(closed, open), null);
  });

  it("builds clear full and reopened notification messages", () => {
    const fullNotice = buildCapacityTransitionNotice({
      transition: "became_full",
      trigger: "submission",
      formTitle: "Spring Contest",
      maxResponses: 30,
      maxUsers: 90,
      afterCounts: { responseCount: 30, userCount: 90 },
      fullBy: "both",
    });
    assert.equal(fullNotice.title, "Form Full: Spring Contest");
    assert.match(fullNotice.body, /90\/90 participants, 30\/30 responses/);

    const reopenNotice = buildCapacityTransitionNotice({
      transition: "reopened",
      trigger: "delete_own",
      formTitle: "Spring Contest",
      maxResponses: 30,
      maxUsers: 90,
      afterCounts: { responseCount: 29, userCount: 87 },
    });
    assert.equal(reopenNotice.title, "Form Reopened: Spring Contest");
    assert.match(reopenNotice.body, /A student deleted their response/);
    assert.match(reopenNotice.body, /87\/90 participants, 29\/30 responses/);
  });

  it("formats remainingCapacityInfo for single and dual caps", () => {
    const dual = remainingCapacityInfo({ maxResponses: 30, maxUsers: 90 }, { responseCount: 28, userCount: 85 });
    assert.equal(dual.responseSpotsLeft, 2);
    assert.equal(dual.userSpotsLeft, 5);
    assert.equal(dual.nudgeSpotsLeft, 2);
    assert.equal(dual.badgeLabel, "5 participant spots · 2 responses left");

    const usersOnly = remainingCapacityInfo({ maxResponses: null, maxUsers: 60 }, { responseCount: 20, userCount: 59 });
    assert.equal(usersOnly.badgeLabel, "1 of 60 participant spots left");
    assert.equal(usersOnly.nudgeSpotsLeft, 1);
  });

  it("builds attendance_decline and attendance_restore capacity transition notices", () => {
    const reopen = buildCapacityTransitionNotice({
      transition: "reopened",
      trigger: "attendance_decline",
      formTitle: "Spring Contest",
      maxResponses: 30,
      maxUsers: 90,
      afterCounts: { responseCount: 29, userCount: 87 },
    });
    assert.equal(reopen.title, "Form Reopened: Spring Contest");
    assert.match(reopen.body, /A team or participant declined attendance/);

    const refull = buildCapacityTransitionNotice({
      transition: "became_full",
      trigger: "attendance_restore",
      formTitle: "Spring Contest",
      maxResponses: 30,
      maxUsers: 90,
      afterCounts: { responseCount: 30, userCount: 90 },
      fullBy: "responses",
    });
    assert.equal(refull.title, "Form Full: Spring Contest");
    assert.match(refull.body, /A previously declined entry was restored/);
  });
});

