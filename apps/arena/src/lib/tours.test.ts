import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getPageNudge, getRoleTips, tourMatchesPath, toursForContext, type TourContext } from "./tours";

const visitor: TourContext = {
  signedIn: false,
  member: false,
  profile: null,
  isAdmin: false,
  isDeveloper: false,
  isHeadOfTraining: false,
  trainerTracks: [],
  hiitManager: false,
  formsManager: false,
  contestModeManager: false,
  tournamentCreator: false,
  coachingManager: false,
  hasCoach: false,
  trainees: [],
  hasDiscord: false,
  discordInviteUrl: null,
};

const student: TourContext = {
  ...visitor,
  signedIn: true,
  member: true,
  profile: "/u/alice",
  hasCoach: true,
  discordInviteUrl: "https://discord.gg/psut-acm",
};

const trainer: TourContext = {
  ...student,
  trainerTracks: [{ slug: "level-1", name: "Level 1" }],
  hiitManager: true,
  contestModeManager: true,
  tournamentCreator: true,
};

const headWithoutTracks: TourContext = {
  ...student,
  isHeadOfTraining: true,
  trainerTracks: [],
};

const dev: TourContext = {
  ...student,
  isDeveloper: true,
};

const admin: TourContext = {
  ...trainer,
  isAdmin: true,
  isHeadOfTraining: true,
  formsManager: true,
  coachingManager: true,
  hasDiscord: true,
};

describe("toursForContext", () => {
  it("limits signed-out visitors to public tours and strips member-only steps", () => {
    const tours = toursForContext(visitor);
    assert.deepEqual(
      tours.map((t) => t.id),
      ["essentials", "compete"],
    );
    const essentials = tours.find((t) => t.id === "essentials")!;
    assert.ok(essentials.steps.every((s) => !s.member));
    assert.ok(essentials.steps.some((s) => s.path === "/hiit"));
    assert.ok(essentials.steps.some((s) => s.path === "/contests?tab=upcoming"));
  });

  it("gives students member tours without manager/admin/dev tours", () => {
    const ids = toursForContext(student).map((t) => t.id);
    assert.deepEqual(ids, ["essentials", "practice", "compete", "coaching", "todo", "profile"]);
    const profileTour = toursForContext(student).find((t) => t.id === "profile")!;
    assert.equal(profileTour.steps[0].path, "/u/alice");
    const coachTour = toursForContext(student).find((t) => t.id === "coaching")!;
    assert.equal(coachTour.steps[2].path, "/coach/alice");
  });

  it("encodes trainee handles when resolving @coachPlan", () => {
    const coachCtx: TourContext = { ...student, hasCoach: false, trainees: ["user name#1"] };
    const coachTour = toursForContext(coachCtx).find((t) => t.id === "coaching")!;
    assert.equal(coachTour.steps[2].path, "/coach/user%20name%231");
  });

  it("gives trainers their track tour with resolved track path and HIIT/tournament/contest-mode steps", () => {
    const tours = toursForContext(trainer);
    const ids = tours.map((t) => t.id);
    assert.ok(ids.includes("trainer"));
    assert.ok(ids.includes("hiit-manage"));
    assert.ok(!ids.includes("admin"));
    assert.ok(!ids.includes("dev"));

    const trainerTour = tours.find((t) => t.id === "trainer")!;
    assert.equal(trainerTour.steps[0].path, "/training/level-1/manage");
    assert.ok(!trainerTour.steps.some((s) => s.path === "/training/announce"));

    const compete = tours.find((t) => t.id === "compete")!;
    assert.ok(compete.steps.some((s) => s.path === "/tournaments?tab=create"));
    assert.ok(compete.steps.some((s) => s.path === "/contest-mode"));
  });

  it("gives head of training without assigned tracks only the announce step (no dead track steps)", () => {
    const trainerTour = toursForContext(headWithoutTracks).find((t) => t.id === "trainer")!;
    assert.equal(trainerTour.steps.length, 1);
    assert.equal(trainerTour.steps[0].path, "/training/announce");
  });

  it("gives developers the dev tour without the admin tour", () => {
    const ids = toursForContext(dev).map((t) => t.id);
    assert.ok(ids.includes("dev"));
    assert.ok(!ids.includes("admin"));
  });

  it("gives admins all tours including head-of-training announce", () => {
    const tours = toursForContext(admin);
    const ids = tours.map((t) => t.id);
    for (const expected of ["essentials", "practice", "compete", "coaching", "profile", "trainer", "hiit-manage", "forms-manage", "coach-manage", "admin", "dev"]) {
      assert.ok(ids.includes(expected), `expected ${expected}`);
    }
    const trainerTour = tours.find((t) => t.id === "trainer")!;
    assert.ok(trainerTour.steps.some((s) => s.path === "/training/announce"));
  });
});

describe("tourMatchesPath", () => {
  it("matches trainer tour only on manage and announce paths", () => {
    const t = { id: "trainer", matchPaths: ["/training"] };
    assert.equal(tourMatchesPath(t, "/training/level-1/manage"), true);
    assert.equal(tourMatchesPath(t, "/training/announce"), true);
    assert.equal(tourMatchesPath(t, "/training"), false);
  });

  it("matches essentials only on home", () => {
    const t = { id: "essentials", matchPaths: ["/"] };
    assert.equal(tourMatchesPath(t, "/"), true);
    assert.equal(tourMatchesPath(t, "/daily"), false);
  });
});

describe("getPageNudge & getRoleTips", () => {
  it("returns contextual nudges only when the viewer has the role", () => {
    assert.equal(getPageNudge("/", visitor)?.id, "home");
    assert.equal(getPageNudge("/hiit/manage", student), null);
    assert.equal(getPageNudge("/hiit/manage", trainer)?.id, "hiit-manage");
    assert.equal(getPageNudge("/training/level-1/manage", trainer)?.id, "trainer");
    assert.equal(getPageNudge("/training/level-1/manage", headWithoutTracks), null);
    assert.equal(getPageNudge("/admin", dev)?.id, "dev-admin");
    assert.equal(getPageNudge("/admin", admin)?.id, "admin-panel");
  });

  it("includes Discord server invite tip when student has not linked Discord", () => {
    const tips = getRoleTips(student);
    const discordTip = tips.find((t) => t.id === "link-discord");
    assert.ok(discordTip);
    assert.equal(discordTip.href, "https://discord.gg/psut-acm");
    assert.equal(discordTip.external, true);
  });

  it("omits Discord link tip when already linked", () => {
    const tips = getRoleTips(admin);
    assert.equal(tips.find((t) => t.id === "link-discord"), undefined);
    assert.ok(tips.some((t) => t.id === "admin-reach"));
    assert.ok(tips.some((t) => t.id === "dev-sandbox"));
  });

  it("shows Discord popup nudge on high-intent student pages when unlinked", () => {
    const fallback = getPageNudge("/notifications", student);
    assert.equal(fallback?.id, "discord-nudge");
    assert.equal(fallback?.href, "https://discord.gg/psut-acm");
    assert.equal(fallback?.external, true);

    const oauth = getPageNudge("/duels", { ...student, discordOAuthReady: true });
    assert.equal(oauth?.id, "discord-nudge");
    assert.equal(oauth?.href, "/auth/discord?src=nudge&next=%2Fduels");
    assert.equal(oauth?.external, undefined);

    assert.equal(getPageNudge("/notifications", admin), null);
  });
});
