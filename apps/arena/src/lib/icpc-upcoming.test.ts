import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateIcpcBannerDisplay,
  formatIcpcCountdown,
  isIcpcBannerEligible,
  selectActiveIcpcBanner,
  toUpcomingIcpcContestItem,
  type RawUpcomingIcpcRow,
} from "./icpc-upcoming-rules";

const BASE_NOW = Date.parse("2026-12-26T12:00:00.000Z");

function makeRow(overrides: Partial<RawUpcomingIcpcRow> = {}): RawUpcomingIcpcRow {
  return {
    id: "c1",
    slug: "winter-icpc",
    shortCode: "WINT",
    title: "PSUT Winter ICPC",
    status: "scheduled",
    participantMode: "team",
    registrationMode: "self_register",
    promoteInBanner: true,
    startsAt: new Date(BASE_NOW + 3 * 3600_000),
    endsAt: new Date(BASE_NOW + 8 * 3600_000),
    linkedFormId: "f1",
    linkedFormSlug: "winter-icpc-register",
    linkedFormStatus: "open",
    linkedFormClosesAt: new Date(BASE_NOW + 2 * 3600_000),
    ...overrides,
  };
}

describe("icpc-upcoming-rules banner & prompt selection", () => {
  it("excludes drafts, ended contests, and exact endsAt boundary", () => {
    assert.equal(toUpcomingIcpcContestItem(makeRow({ status: "draft" }), BASE_NOW), null);
    assert.equal(toUpcomingIcpcContestItem(makeRow({ status: "ended" }), BASE_NOW), null);
    assert.equal(
      toUpcomingIcpcContestItem(
        makeRow({
          startsAt: new Date(BASE_NOW - 5 * 3600_000),
          endsAt: new Date(BASE_NOW),
        }),
        BASE_NOW,
      ),
      null,
    );
  });

  it("hides promoted banner when promoteInBanner is false, form closed, at capacity, or at exact closesAt boundary", () => {
    const unpromoted = toUpcomingIcpcContestItem(makeRow({ promoteInBanner: false }), BASE_NOW)!;
    assert.equal(isIcpcBannerEligible(unpromoted, BASE_NOW), false);

    const closedStatus = toUpcomingIcpcContestItem(makeRow({ linkedFormStatus: "closed" }), BASE_NOW)!;
    assert.equal(closedStatus.canRegisterNow, false);
    assert.equal(closedStatus.hasClosedRegistration, true);
    assert.equal(isIcpcBannerEligible(closedStatus, BASE_NOW), false);

    const exactDeadline = toUpcomingIcpcContestItem(
      makeRow({ linkedFormClosesAt: new Date(BASE_NOW) }),
      BASE_NOW,
    )!;
    assert.equal(exactDeadline.canRegisterNow, false);
    assert.equal(isIcpcBannerEligible(exactDeadline, BASE_NOW), false);

    const atCapacity = toUpcomingIcpcContestItem(
      makeRow({ linkedFormAtCapacity: true }),
      BASE_NOW,
    )!;
    assert.equal(atCapacity.canRegisterNow, false);
    assert.equal(atCapacity.hasClosedRegistration, true);
    assert.equal(isIcpcBannerEligible(atCapacity, BASE_NOW), false);
  });

  it("handles Solo with linked form (routes to form, hides when form closes) and staff-managed scheduled vs running", () => {
    const soloWithOpenForm = toUpcomingIcpcContestItem(
      makeRow({
        participantMode: "solo",
        linkedFormSlug: "solo-reg",
        linkedFormStatus: "open",
      }),
      BASE_NOW,
    )!;
    assert.equal(soloWithOpenForm.canSoloSelfRegister, false);
    assert.equal(soloWithOpenForm.canRegisterNow, true);
    assert.equal(soloWithOpenForm.registerHref, "/forms/solo-reg");

    const soloWithClosedForm = toUpcomingIcpcContestItem(
      makeRow({
        participantMode: "solo",
        linkedFormSlug: "solo-reg",
        linkedFormStatus: "closed",
      }),
      BASE_NOW,
    )!;
    assert.equal(soloWithClosedForm.canRegisterNow, false);
    assert.equal(isIcpcBannerEligible(soloWithClosedForm, BASE_NOW), false);

    // Staff-managed scheduled contest: eligible until startsAt with "View contest", hidden once running
    const staffScheduled = toUpcomingIcpcContestItem(
      makeRow({
        registrationMode: "staff_managed",
        linkedFormId: null,
        linkedFormSlug: null,
        linkedFormStatus: null,
        linkedFormClosesAt: null,
      }),
      BASE_NOW,
    )!;
    assert.equal(isIcpcBannerEligible(staffScheduled, BASE_NOW), true);
    const staffBanner = selectActiveIcpcBanner([staffScheduled], new Set(), BASE_NOW);
    assert.equal(staffBanner?.ctaLabel, "View contest");
    assert.equal(staffBanner?.ctaHref, "/icpc/winter-icpc");

    const staffRunning = toUpcomingIcpcContestItem(
      makeRow({
        status: "running",
        registrationMode: "staff_managed",
        startsAt: new Date(BASE_NOW),
        linkedFormId: null,
        linkedFormSlug: null,
        linkedFormStatus: null,
        linkedFormClosesAt: null,
      }),
      BASE_NOW,
    )!;
    assert.equal(staffRunning.effectiveStatus, "running");
    assert.equal(isIcpcBannerEligible(staffRunning, BASE_NOW), false);
  });

  it("auto-hides banner for registered users and prioritizes scheduled contests ahead of running contests", () => {
    const runningOpen = toUpcomingIcpcContestItem(
      makeRow({
        id: "c-live",
        slug: "live-solo",
        title: "Live Solo Round",
        status: "running",
        participantMode: "solo",
        startsAt: new Date(BASE_NOW - 30 * 60_000),
        endsAt: new Date(BASE_NOW + 90 * 60_000),
        linkedFormId: null,
        linkedFormSlug: null,
        linkedFormStatus: null,
        linkedFormClosesAt: null,
      }),
      BASE_NOW,
    )!;
    const first = toUpcomingIcpcContestItem(
      makeRow({ id: "c-soon", slug: "soon", title: "Sooner Round", startsAt: new Date(BASE_NOW + 2 * 3600_000) }),
      BASE_NOW,
    )!;
    const second = toUpcomingIcpcContestItem(
      makeRow({
        id: "c-later",
        slug: "later",
        title: "Solo Open",
        participantMode: "solo",
        linkedFormId: null,
        linkedFormSlug: null,
        linkedFormStatus: null,
        linkedFormClosesAt: null,
        startsAt: new Date(BASE_NOW + 26 * 3600_000),
        endsAt: new Date(BASE_NOW + 30 * 3600_000),
      }),
      BASE_NOW,
    )!;

    // Scheduled contest takes priority over running contest
    const forGuest = selectActiveIcpcBanner([runningOpen, second, first], new Set(), BASE_NOW);
    assert.equal(forGuest?.id, "c-soon");
    assert.equal(forGuest?.formatLabel, "Team");
    assert.equal(forGuest?.ctaHref, "/forms/winter-icpc-register");
    assert.equal(forGuest?.ctaLabel, "Register");

    // Registered in first -> falls through to second scheduled contest
    const forRegFirst = selectActiveIcpcBanner([runningOpen, second, first], new Set(["c-soon"]), BASE_NOW);
    assert.equal(forRegFirst?.id, "c-later");
    assert.equal(forRegFirst?.formatLabel, "Solo");
    assert.equal(forRegFirst?.ctaHref, "/icpc/later");

    // Registered in both scheduled -> falls through to live open solo contest
    const forRegBothSched = selectActiveIcpcBanner(
      [runningOpen, second, first],
      new Set(["c-soon", "c-later"]),
      BASE_NOW,
    );
    assert.equal(forRegBothSched?.id, "c-live");
    assert.equal(forRegBothSched?.canSoloSelfRegister, true);

    // Registered in all -> hides completely
    assert.equal(
      selectActiveIcpcBanner([runningOpen, second, first], new Set(["c-soon", "c-later", "c-live"]), BASE_NOW),
      null,
    );
  });

  it("keeps mixed (both) contests open for 1-click solo registration even after team form closes", () => {
    const mixed = toUpcomingIcpcContestItem(
      makeRow({
        participantMode: "both",
        linkedFormStatus: "closed",
      }),
      BASE_NOW,
    )!;
    assert.equal(mixed.canSoloSelfRegister, true);
    assert.equal(mixed.canRegisterNow, true);
    assert.equal(mixed.hasClosedRegistration, false);
    assert.equal(isIcpcBannerEligible(mixed, BASE_NOW), true);
    const banner = selectActiveIcpcBanner([mixed], new Set(), BASE_NOW);
    assert.equal(banner?.formatLabel, "Team & Solo");
    assert.equal(banner?.ctaHref, "/icpc/winter-icpc");
  });

  it("formats compact countdown strings cleanly including under-1-minute phrasing", () => {
    assert.equal(formatIcpcCountdown(BASE_NOW + 30_000, BASE_NOW), "in <1m");
    assert.equal(formatIcpcCountdown(BASE_NOW + 45 * 60_000, BASE_NOW), "in 45m");
    assert.equal(formatIcpcCountdown(BASE_NOW + (3 * 60 + 20) * 60_000, BASE_NOW), "in 3h 20m");
    assert.equal(formatIcpcCountdown(BASE_NOW + (50 * 60) * 60_000, BASE_NOW), "in 2d 2h");
  });

  it("computes client banner display state accurately across closesAt, endsAt, and closed both-mode forms", () => {
    // Mixed contest whose team form closed 1 hour ago, while contest starts in 3 days:
    // must remain visible (solo still open) and must NOT show false amber urgency.
    const mixedItem = toUpcomingIcpcContestItem(
      makeRow({
        participantMode: "both",
        startsAt: new Date(BASE_NOW + 72 * 3600_000),
        endsAt: new Date(BASE_NOW + 77 * 3600_000),
        linkedFormClosesAt: new Date(BASE_NOW - 3600_000),
      }),
      BASE_NOW,
    )!;
    const mixedBanner = selectActiveIcpcBanner([mixedItem], new Set(), BASE_NOW)!;
    const mixedDisplay = evaluateIcpcBannerDisplay(mixedBanner, BASE_NOW);
    assert.equal(mixedDisplay.visible, true);
    if (mixedDisplay.visible) {
      assert.equal(mixedDisplay.isUrgent, false);
      assert.equal(mixedDisplay.timingText, "starts in 3d 0h");
    }

    // Team-only banner hides automatically once closesAt passes on long-lived tab
    const teamItem = toUpcomingIcpcContestItem(makeRow(), BASE_NOW)!;
    const teamBanner = selectActiveIcpcBanner([teamItem], new Set(), BASE_NOW)!;
    assert.equal(evaluateIcpcBannerDisplay(teamBanner, BASE_NOW + 2 * 3600_000).visible, false);
    assert.equal(evaluateIcpcBannerDisplay(teamBanner, BASE_NOW + 8 * 3600_000).visible, false);

    // Urgent within 6h of closesAt
    const urgentDisplay = evaluateIcpcBannerDisplay(teamBanner, BASE_NOW);
    assert.equal(urgentDisplay.visible, true);
    if (urgentDisplay.visible) {
      assert.equal(urgentDisplay.isUrgent, true);
      assert.equal(urgentDisplay.timingText, "reg closes in 2h 0m");
    }
  });
});
