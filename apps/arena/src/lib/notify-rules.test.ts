import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultGlobalConfig,
  effectiveCategoryPrefs,
  resolveChannels,
  sanitizeNotificationUrl,
  visibleCategoriesForRoles,
  type NotifyPrefs,
} from "./notify-rules";

test("resolveChannels respects admin global channel and category switches", () => {
  const global = defaultGlobalConfig();
  global.channels.email = false;
  const r1 = resolveChannels({
    global,
    prefs: {},
    category: "coaching",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.equal(r1.inApp, true);
  assert.equal(r1.discord, true);
  assert.equal(r1.email, false);

  const global2 = defaultGlobalConfig();
  global2.categories.duels = false;
  const r2 = resolveChannels({
    global: global2,
    prefs: {},
    category: "duels",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.deepEqual(r2, { inApp: false, discord: false, email: false, fallbackToEmailOnDiscordFailure: false });
});

test("resolveChannels respects user opt-outs and per-track mute", () => {
  const global = defaultGlobalConfig();
  const prefs: NotifyPrefs = {
    categories: { coaching: { inApp: true, discord: false, email: false } },
    mutedTracks: ["beginner"],
  };

  const r1 = resolveChannels({
    global,
    prefs,
    category: "coaching",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.equal(r1.inApp, true);
  assert.equal(r1.discord, false);
  assert.equal(r1.email, false);

  const muted = resolveChannels({
    global,
    prefs,
    category: "training",
    trackSlug: "beginner",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.deepEqual(muted, { inApp: false, discord: false, email: false, fallbackToEmailOnDiscordFailure: false });

  const unmuted = resolveChannels({
    global,
    prefs,
    category: "training",
    trackSlug: "intermediate",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.equal(unmuted.inApp, true);
  assert.equal(unmuted.discord, true);
  assert.equal(unmuted.email, false);
  assert.equal(unmuted.fallbackToEmailOnDiscordFailure, true);
});

test("resolveChannels smart fallback upgrades unlinked Discord to Email when enabled", () => {
  const global = defaultGlobalConfig();
  // Duels defaults to discord=true, email=false.
  const r1 = resolveChannels({
    global,
    prefs: { discordFallbackToEmail: true },
    category: "duels",
    hasDiscord: false,
    hasEmail: true,
  });
  assert.equal(r1.discord, false);
  assert.equal(r1.email, true);

  // When fallback is explicitly disabled, email stays false.
  const r2 = resolveChannels({
    global,
    prefs: { discordFallbackToEmail: false },
    category: "duels",
    hasDiscord: false,
    hasEmail: true,
  });
  assert.equal(r2.email, false);

  // When Discord IS linked and email is off, fallbackToEmailOnDiscordFailure is true.
  const r3 = resolveChannels({
    global,
    prefs: { discordFallbackToEmail: true },
    category: "duels",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.equal(r3.discord, true);
  assert.equal(r3.email, false);
  assert.equal(r3.fallbackToEmailOnDiscordFailure, true);
});

test("critical override bypasses user opt-outs and category mute, but respects global channel kill-switch", () => {
  const global = defaultGlobalConfig();
  global.channels.discord = false;
  global.categories.events = false;
  const prefs: NotifyPrefs = {
    categories: { events: { inApp: false, discord: false, email: false } },
  };
  const r = resolveChannels({
    global,
    prefs,
    category: "events",
    hasDiscord: true,
    hasEmail: true,
    critical: true,
  });
  assert.equal(r.inApp, true);
  assert.equal(r.discord, false);
  assert.equal(r.email, true);
});

test("visibleCategoriesForRoles exposes operational categories only to matching roles", () => {
  const member = visibleCategoriesForRoles({});
  assert.ok(member.includes("coaching"));
  assert.ok(!member.includes("coach_ops"));
  assert.ok(!member.includes("trainer_ops"));
  assert.ok(!member.includes("admin_ops"));

  const coach = visibleCategoriesForRoles({ isCoach: true });
  assert.ok(coach.includes("coach_ops"));
  assert.ok(!coach.includes("admin_ops"));

  const dev = visibleCategoriesForRoles({ isDeveloper: true });
  assert.ok(dev.includes("admin_ops"));
  assert.ok(!dev.includes("trainer_ops"));
  assert.ok(!member.includes("minidivs"));
  assert.ok(!member.includes("quests"));
  assert.ok(!member.includes("digest"));
});

test("effectiveCategoryPrefs merges sparse overrides onto defaults", () => {
  const merged = effectiveCategoryPrefs({ categories: { daily: { email: true } } }, "daily");
  assert.deepEqual(merged, { inApp: true, discord: false, email: true });
});

test("explicit email opt-out is never bypassed by discordFallbackToEmail", () => {
  const global = defaultGlobalConfig();
  // Coaching defaults to email=true, so setting email=false is an explicit opt-out.
  const prefs: NotifyPrefs = {
    categories: { coaching: { inApp: true, discord: true, email: false } },
    discordFallbackToEmail: true,
  };
  const unlinked = resolveChannels({
    global,
    prefs,
    category: "coaching",
    hasDiscord: false,
    hasEmail: true,
  });
  assert.equal(unlinked.email, false);

  const linked = resolveChannels({
    global,
    prefs,
    category: "coaching",
    hasDiscord: true,
    hasEmail: true,
  });
  assert.equal(linked.fallbackToEmailOnDiscordFailure, false);

  // Duels defaults to email=false, so saving /me with email=false still allows fallback...
  const savedDuels = resolveChannels({
    global,
    prefs: { categories: { duels: { inApp: true, discord: true, email: false } }, discordFallbackToEmail: true },
    category: "duels",
    hasDiscord: false,
    hasEmail: true,
  });
  assert.equal(savedDuels.email, true);

  // ...unless the user explicitly unsubscribed from duels emails.
  const unsubDuels = resolveChannels({
    global,
    prefs: {
      categories: { duels: { inApp: true, discord: true, email: false } },
      emailUnsubscribed: ["duels"],
      discordFallbackToEmail: true,
    },
    category: "duels",
    hasDiscord: false,
    hasEmail: true,
  });
  assert.equal(unsubDuels.email, false);
});

test("sanitizeNotificationUrl allows safe relative and https URLs and rejects unsafe schemes", () => {
  assert.equal(sanitizeNotificationUrl("/coach"), "/coach");
  assert.equal(sanitizeNotificationUrl("/training/beginner?tab=resources#item-1"), "/training/beginner?tab=resources#item-1");
  assert.equal(sanitizeNotificationUrl("https://codeforces.com/contests"), "https://codeforces.com/contests");
  assert.equal(sanitizeNotificationUrl("//evil.com/phish"), null);
  assert.equal(sanitizeNotificationUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeNotificationUrl("http://insecure.example"), null);
  assert.equal(sanitizeNotificationUrl("not a url"), null);
});

test("forceEmail sends both Discord DM and Email when email is allowed", () => {
  const global = defaultGlobalConfig();
  const r = resolveChannels({
    global,
    prefs: undefined,
    category: "events",
    hasDiscord: true,
    hasEmail: true,
    forceEmail: true,
  });
  assert.equal(r.discord, true);
  assert.equal(r.email, true);
  assert.equal(r.fallbackToEmailOnDiscordFailure, false);

  const optedOut = resolveChannels({
    global,
    prefs: { emailUnsubscribed: ["events"] },
    category: "events",
    hasDiscord: true,
    hasEmail: true,
    forceEmail: true,
  });
  assert.equal(optedOut.discord, true);
  assert.equal(optedOut.email, false);
});

test("sanitizeNotificationUrl accepts long signed attendance URLs up to 1024 chars and rejects over-limit", () => {
  const longAttendanceUrl = `/forms/spring-collegiate-programming-contest-2026/attendance?token=${"a".repeat(600)}.${"b".repeat(43)}`;
  assert.equal(sanitizeNotificationUrl(longAttendanceUrl), longAttendanceUrl);
  const exactMax = `/${"a".repeat(1023)}`;
  assert.equal(exactMax.length, 1024);
  assert.equal(sanitizeNotificationUrl(exactMax), exactMax);
  assert.equal(sanitizeNotificationUrl(`/${"a".repeat(1024)}`), null);
});

test("onlyChannels ['in_app', 'discord'] never enables email or email fallback", () => {
  const global = defaultGlobalConfig();
  const unlinked = resolveChannels({
    global,
    prefs: undefined,
    category: "events",
    hasDiscord: false,
    hasEmail: true,
    forceEmail: true,
    onlyChannels: ["in_app", "discord"],
  });
  assert.equal(unlinked.inApp, true);
  assert.equal(unlinked.discord, false);
  assert.equal(unlinked.email, false);
  assert.equal(unlinked.fallbackToEmailOnDiscordFailure, false);

  const linked = resolveChannels({
    global,
    prefs: undefined,
    category: "events",
    hasDiscord: true,
    hasEmail: true,
    forceEmail: true,
    onlyChannels: ["in_app", "discord"],
  });
  assert.equal(linked.inApp, true);
  assert.equal(linked.discord, true);
  assert.equal(linked.email, false);
  assert.equal(linked.fallbackToEmailOnDiscordFailure, false);
});
