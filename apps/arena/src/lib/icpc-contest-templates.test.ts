import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCloneFormDefaults,
  CONTEST_TEMPLATE_MAP,
  CONTEST_TEMPLATE_PRESETS,
} from "./icpc-contest-templates";

describe("icpc-contest-templates", () => {
  it("provides Native PXL Judge + Autojudge defaults across all 3 templates", () => {
    assert.equal(CONTEST_TEMPLATE_PRESETS.length, 3);
    for (const preset of CONTEST_TEMPLATE_PRESETS) {
      assert.equal(preset.judgeBackend, "native");
      assert.equal(preset.judgingMode, "auto");
    }
    assert.equal(CONTEST_TEMPLATE_MAP.psut_lab.participantMode, "team");
    assert.equal(CONTEST_TEMPLATE_MAP.psut_lab.idePolicy, "strict_ide");
    assert.equal(CONTEST_TEMPLATE_MAP.psut_lab.freezeMinutesBeforeEnd, 60);

    assert.equal(CONTEST_TEMPLATE_MAP.solo_rated.participantMode, "solo");
    assert.equal(CONTEST_TEMPLATE_MAP.solo_rated.arenaRated, true);
    assert.equal(CONTEST_TEMPLATE_MAP.solo_rated.autoCreateForm, false);

    assert.equal(CONTEST_TEMPLATE_MAP.practice_mashup.participantMode, "both");
    assert.equal(CONTEST_TEMPLATE_MAP.practice_mashup.freezeMinutesBeforeEnd, 0);
  });

  it("derives clamped form defaults from a previous contest when cloning", () => {
    const cloned = buildCloneFormDefaults({
      id: "00000000-0000-0000-0000-000000000001",
      slug: "psut-2025",
      title: "PSUT 2025",
      participantMode: "team",
      registrationMode: "self_register",
      durationHours: 5.1,
      freezeMinutesBeforeEnd: 60,
      idePolicy: "strict_ide",
      judgingMode: "auto",
      judgeBackend: "native",
      arenaRated: true, // ignored on team contests
      contestClass: null,
      deliveryMode: "onsite",
      venue: "PSUT Labs",
    });

    assert.equal(cloned.durationHours, "5");
    assert.equal(cloned.arenaRated, false);
    assert.equal(cloned.autoCreateForm, true);
    assert.equal(cloned.idePolicy, "strict_ide");
    assert.equal(cloned.freezeMinutesBeforeEnd, 60);
    assert.equal(cloned.deliveryMode, "onsite");
  });
});
