import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  confirmExperimentToggle,
  confirmFeaturePolicyToggle,
  confirmFormStatus,
  confirmHiitStatus,
  confirmIcpcBlindHourApproval,
  confirmIcpcCeremonyToggle,
  confirmIcpcContestDayMode,
  confirmIcpcCustomScaling,
  confirmIcpcDayModeSubFlag,
  confirmIcpcIdePolicy,
  confirmIcpcJudgingMode,
  confirmIcpcParticipantMode,
  confirmIcpcProtectionMode,
  confirmIcpcRegistrationMode,
  confirmIcpcScalingPreset,
  confirmIcpcScoreboardFreeze,
  confirmIcpcWorkerAction,
  confirmLectureStatus,
  confirmWrappedStatus,
} from "./state-confirm";

describe("state-confirm copy builders", () => {
  it("confirmIcpcJudgingMode covers all modes, scopes, and live contest warning", () => {
    const allAuto = confirmIcpcJudgingMode({ next: "auto", scope: "all", contestStatus: "running" });
    assert.equal(allAuto.danger, false);
    assert.match(allAuto.title, /ALL PROBLEMS TO AUTO/i);
    assert.match(allAuto.message, /currently LIVE/);

    const probHybrid = confirmIcpcJudgingMode({
      next: "auto_manual",
      scope: "problem",
      problemLetter: "C",
      problemTitle: "Graph Walk",
      contestStatus: "draft",
    });
    assert.equal(probHybrid.danger, true);
    assert.match(probHybrid.title, /PROBLEM C TO HYBRID/i);
    assert.match(probHybrid.message, /Graph Walk/);
    assert.doesNotMatch(probHybrid.message, /currently LIVE/);

    const probManual = confirmIcpcJudgingMode({
      next: "manual",
      scope: "problem",
      problemLetter: "A",
    });
    assert.equal(probManual.danger, true);
    assert.match(probManual.message, /without|not run autotests/i);
  });

  it("confirmIcpcIdePolicy marks strict_ide as danger and open_ide as primary", () => {
    const strict = confirmIcpcIdePolicy("strict_ide", "running");
    assert.equal(strict.danger, true);
    assert.match(strict.message, /takes effect immediately/);

    const open = confirmIcpcIdePolicy("open_ide", "draft");
    assert.equal(open.danger, false);
    assert.doesNotMatch(open.message, /takes effect immediately/);
  });

  it("confirmIcpcParticipantMode and confirmIcpcRegistrationMode produce explicit wording", () => {
    assert.equal(confirmIcpcParticipantMode("solo").danger, false);
    assert.match(confirmIcpcParticipantMode("team").message, /2–3 members/);
    assert.equal(confirmIcpcRegistrationMode("self_register").danger, false);
    assert.equal(confirmIcpcRegistrationMode("staff_managed").danger, true);
  });

  it("confirmIcpcScoreboardFreeze and confirmIcpcBlindHourApproval distinguish approval state", () => {
    const freeze = confirmIcpcScoreboardFreeze({ nextFrozen: true });
    assert.equal(freeze.danger, true);
    assert.match(freeze.confirmLabel, /FREEZE/);

    const approveUnfreeze = confirmIcpcScoreboardFreeze({ nextFrozen: false, awaitingApproval: true });
    assert.equal(approveUnfreeze.danger, true);
    assert.match(approveUnfreeze.title, /APPROVE & UNFREEZE/);

    const plainUnfreeze = confirmIcpcScoreboardFreeze({ nextFrozen: false, awaitingApproval: false, requireApproval: false });
    assert.match(plainUnfreeze.title, /^UNFREEZE SCOREBOARD/);

    assert.equal(confirmIcpcBlindHourApproval(true).danger, false);
    assert.equal(confirmIcpcBlindHourApproval(false).danger, true);
  });

  it("confirmIcpcWorkerAction, ProtectionMode, ContestDayMode, SubFlags, and Scaling reflect risk tone", () => {
    assert.equal(confirmIcpcWorkerAction("drain", "lab-1").danger, true);
    assert.equal(confirmIcpcWorkerAction("quarantine", "lab-1").danger, true);
    assert.equal(confirmIcpcWorkerAction("online", "lab-1").danger, false);

    assert.equal(confirmIcpcProtectionMode(true).danger, true);
    assert.equal(confirmIcpcProtectionMode(false).danger, false);

    assert.equal(confirmIcpcContestDayMode(true).danger, true);
    assert.equal(confirmIcpcContestDayMode(false).danger, false);

    // Safety guards are danger when turning OFF, non-danger when turning ON
    assert.equal(confirmIcpcDayModeSubFlag("pauseProdDeploys", true).danger, false);
    assert.equal(confirmIcpcDayModeSubFlag("pauseProdDeploys", false).danger, true);
    assert.equal(confirmIcpcDayModeSubFlag("contestProtectionMode", true).danger, false);
    assert.equal(confirmIcpcDayModeSubFlag("contestProtectionMode", false).danger, true);
    // Turning OFF soft-pause non-ICPC routes clearly describes reopening
    const reopenRoutes = confirmIcpcDayModeSubFlag("pauseNonIcpcRoutes", false);
    assert.equal(reopenRoutes.danger, false);
    assert.match(reopenRoutes.message, /Reopen/i);
    assert.equal(confirmIcpcDayModeSubFlag("pauseNonIcpcRoutes", true).danger, true);

    assert.equal(confirmIcpcScalingPreset("large").danger, false);
    assert.equal(confirmIcpcScalingPreset("standard").danger, true);
    assert.equal(confirmIcpcCustomScaling().danger, true);
  });

  it("confirmIcpcCeremonyToggle warns strongly when publishing public AC solutions", () => {
    const pubLive = confirmIcpcCeremonyToggle({ field: "allowPublicAccepted", next: true, contestEnded: true });
    assert.equal(pubLive.danger, true);
    assert.match(pubLive.message, /right now/i);

    const pubPreEnd = confirmIcpcCeremonyToggle({ field: "allowPublicAccepted", next: true, contestEnded: false });
    assert.equal(pubPreEnd.danger, true);
    assert.match(pubPreEnd.message, /after contest end/i);

    const upsolveOn = confirmIcpcCeremonyToggle({ field: "upsolving", next: true, contestEnded: true });
    assert.equal(upsolveOn.danger, false);
    assert.equal(confirmIcpcCeremonyToggle({ field: "upsolving", next: false, contestEnded: true }).danger, true);
  });

  it("confirmHiitStatus always notes Discord launch on draft->active and distinguishes member notifications", () => {
    const launchNotify = confirmHiitStatus({
      editionName: "Winter HIIT",
      current: "draft",
      next: "active",
      notifyLaunch: true,
    });
    assert.equal(launchNotify.danger, false);
    assert.match(launchNotify.message, /Discord launch announcement/);
    assert.match(launchNotify.message, /in-app member launch notification/);

    const silentLaunch = confirmHiitStatus({
      editionName: "Winter HIIT",
      current: "draft",
      next: "active",
      notifyLaunch: false,
    });
    assert.match(silentLaunch.message, /Discord launch announcement/);
    assert.match(silentLaunch.message, /in-app member notifications are off/);

    const resumeFromFinished = confirmHiitStatus({
      editionName: "Winter HIIT",
      current: "finished",
      next: "active",
      notifyLaunch: true,
    });
    assert.doesNotMatch(resumeFromFinished.message, /Discord launch announcement/);

    assert.equal(
      confirmHiitStatus({ editionName: "Winter HIIT", current: "active", next: "finished", notifyLaunch: false }).danger,
      true,
    );
    assert.equal(
      confirmHiitStatus({ editionName: "Winter HIIT", current: "active", next: "draft", notifyLaunch: false }).danger,
      true,
    );
  });

  it("confirmLectureStatus notes Discord posting when publishing unannounced lecture", () => {
    const pubDiscord = confirmLectureStatus({ lectureTitle: "Graphs 1", next: "published", willAnnounceDiscord: true });
    assert.equal(pubDiscord.danger, false);
    assert.match(pubDiscord.message, /Discord/);

    const pubQuiet = confirmLectureStatus({ lectureTitle: "Graphs 1", next: "published", willAnnounceDiscord: false });
    assert.doesNotMatch(pubQuiet.message, /Discord/);

    assert.equal(confirmLectureStatus({ lectureTitle: "Graphs 1", next: "live", willAnnounceDiscord: false }).danger, false);
    assert.equal(confirmLectureStatus({ lectureTitle: "Graphs 1", next: "draft", willAnnounceDiscord: false }).danger, true);
  });

  it("confirmFormStatus, FeaturePolicy, Experiment, and Wrapped cover all lifecycle directions", () => {
    assert.equal(confirmFormStatus({ formTitle: "Signup", next: "open" }).danger, false);
    const closeWithTeams = confirmFormStatus({ formTitle: "Signup", next: "closed", autoCreateTeamsOnClose: true });
    assert.equal(closeWithTeams.danger, true);
    assert.match(closeWithTeams.message, /Arena Teams/);
    assert.equal(confirmFormStatus({ formTitle: "Signup", next: "draft" }).danger, true);

    assert.equal(confirmFeaturePolicyToggle({ featureLabel: "ICPC", featureKey: "arena.icpc", nextOn: false }).danger, true);
    assert.equal(confirmFeaturePolicyToggle({ featureLabel: "ICPC", featureKey: "arena.icpc", nextOn: true }).danger, false);

    assert.equal(confirmExperimentToggle({ name: "Nav Layout", key: "arena.nav", nextRunning: true }).danger, false);
    assert.equal(confirmExperimentToggle({ name: "Nav Layout", key: "arena.nav", nextRunning: false }).danger, true);

    assert.equal(confirmWrappedStatus(2026, "live").danger, false);
    assert.equal(confirmWrappedStatus(2026, "archived").danger, false);
    assert.equal(confirmWrappedStatus(2026, "draft").danger, true);
  });
});
