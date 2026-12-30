import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HANDOVER_DOC_URL,
  HANDOVER_EXTERNAL_CHECKLIST,
  HANDOVER_STEPS,
  validateHandoverSemesterInput,
} from "./handover-core";

describe("handover-core (#650)", () => {
  it("defines 5 ordered guided steps and complete external HANDOVER.md checklist", () => {
    assert.equal(HANDOVER_STEPS.length, 5);
    assert.deepEqual(
      HANDOVER_STEPS.map((s) => s.id),
      ["archive", "semester", "roles", "integrations", "summary"],
    );
    assert.ok(HANDOVER_EXTERNAL_CHECKLIST.length >= 6);
    assert.ok(HANDOVER_DOC_URL.endsWith("/apps/arena/HANDOVER.md"));
  });

  it("validates new semester rollover inputs and rejects duplicate archive slugs and impossible dates", () => {
    const ok = validateHandoverSemesterInput({
      name: "Spring 2027",
      starts: "2027-02-15",
      confirm: "spring 2027",
      existingSlugs: ["fall-2026"],
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.slug, "spring-2027");
      assert.equal(ok.name, "Spring 2027");
    }

    const dup = validateHandoverSemesterInput({
      name: "Fall 2026",
      starts: "2026-10-01",
      confirm: "Fall 2026",
      existingSlugs: ["fall-2026"],
    });
    assert.equal(dup.ok, false);

    const badConfirm = validateHandoverSemesterInput({
      name: "Spring 2027",
      starts: "2027-02-15",
      confirm: "Wrong Name",
      existingSlugs: [],
    });
    assert.equal(badConfirm.ok, false);

    for (const impossibleDate of ["02/15/2027", "2027-02-31", "2027-13-01", "1999-01-01"]) {
      const badDate = validateHandoverSemesterInput({
        name: "Spring 2027",
        starts: impossibleDate,
        confirm: "Spring 2027",
        existingSlugs: [],
      });
      assert.equal(badDate.ok, false, `expected ${impossibleDate} to be rejected`);
    }

    const shortName = validateHandoverSemesterInput({
      name: "S1",
      starts: "2027-02-15",
      confirm: "S1",
      existingSlugs: [],
    });
    assert.equal(shortName.ok, false);
  });
});
