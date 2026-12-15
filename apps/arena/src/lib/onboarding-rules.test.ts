import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPresetNotifyPrefs,
  inferOnboardingPreset,
  isClientOnboardingEventKind,
  needsOnboarding,
  parseWelcomeStep,
  postLoginDestination,
  welcomeHref,
} from "./onboarding-rules";

describe("needsOnboarding & postLoginDestination", () => {
  it("routes brand new users to /welcome while preserving safe next paths", () => {
    assert.equal(needsOnboarding({ cfHandle: null, onboardingCompletedAt: null }), true);
    assert.equal(postLoginDestination({ cfHandle: null, onboardingCompletedAt: null }, null), "/welcome");
    assert.equal(
      postLoginDestination({ cfHandle: null, onboardingCompletedAt: null }, "/duels"),
      "/welcome?next=%2Fduels",
    );
  });

  it("lets event form links bypass /welcome immediately", () => {
    assert.equal(
      postLoginDestination({ cfHandle: null, onboardingCompletedAt: null }, "/forms/psut-cup"),
      "/forms/psut-cup",
    );
  });

  it("skips /welcome once CF is linked or onboarding is marked completed", () => {
    assert.equal(needsOnboarding({ cfHandle: "tourist", onboardingCompletedAt: null }), false);
    assert.equal(needsOnboarding({ cfHandle: null, onboardingCompletedAt: new Date() }), false);
    assert.equal(postLoginDestination({ cfHandle: null, onboardingCompletedAt: new Date() }, null), "/");
    assert.equal(postLoginDestination({ cfHandle: "tourist", onboardingCompletedAt: null }, "/shop"), "/shop");
  });
});

describe("welcomeHref & parseWelcomeStep", () => {
  it("clamps invalid steps to 1 and formats clean URLs", () => {
    assert.equal(parseWelcomeStep("1"), 1);
    assert.equal(parseWelcomeStep("2"), 2);
    assert.equal(parseWelcomeStep("3"), 3);
    assert.equal(parseWelcomeStep("99"), 1);
    assert.equal(parseWelcomeStep(undefined), 1);

    assert.equal(welcomeHref(1), "/welcome");
    assert.equal(welcomeHref(2, "/duels"), "/welcome?step=2&next=%2Fduels");
    assert.equal(welcomeHref(1, "/welcome?step=2", { discord: "linked" }), "/welcome?discord=linked");
  });
});

describe("buildPresetNotifyPrefs & inferOnboardingPreset", () => {
  it("applies recommended, all, and quiet presets accurately and respects emailReady", () => {
    const cats = ["duels", "events"] as const;
    const quiet = buildPresetNotifyPrefs("quiet", [...cats], true);
    assert.equal(quiet.discordFallbackToEmail, false);
    assert.deepEqual(quiet.categories.duels, { inApp: true, discord: false, email: false });
    assert.equal(inferOnboardingPreset(quiet), "quiet");

    const all = buildPresetNotifyPrefs("all", [...cats], true);
    assert.equal(all.discordFallbackToEmail, true);
    assert.deepEqual(all.categories.duels, { inApp: true, discord: true, email: true });
    assert.equal(inferOnboardingPreset(all), "all");

    const recNoEmail = buildPresetNotifyPrefs("recommended", [...cats], false);
    assert.equal(recNoEmail.categories.events?.email, false);
  });
});

describe("isClientOnboardingEventKind", () => {
  it("allows only client-originated events and rejects server-authoritative conversions", () => {
    assert.equal(isClientOnboardingEventKind("started"), true);
    assert.equal(isClientOnboardingEventKind("step_viewed"), true);
    assert.equal(isClientOnboardingEventKind("push_enabled"), true);
    assert.equal(isClientOnboardingEventKind("cf_verified"), false);
    assert.equal(isClientOnboardingEventKind("discord_linked"), false);
    assert.equal(isClientOnboardingEventKind("completed"), false);
  });
});
