import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_PREFS,
  KONAMI_SEQUENCE,
  MODE_CATALOG,
  SCREENSAVER_MODES,
  formatClockParts,
  matchKonami,
  matchSecretWord,
  sanitizePrefs,
} from "./screensaver";

test("default prefs have inactivity screensaver OFF, 5 minutes, and cats-bugs mode", () => {
  assert.equal(DEFAULT_PREFS.idleEnabled, false);
  assert.equal(DEFAULT_PREFS.idleMinutes, 5);
  assert.equal(DEFAULT_PREFS.idleMode, "cats-bugs");
  assert.equal(DEFAULT_PREFS.showClock, true);
});

test("MODE_CATALOG covers every ScreensaverMode exactly once", () => {
  assert.deepEqual(
    MODE_CATALOG.map((m) => m.id),
    [...SCREENSAVER_MODES],
  );
});

test("sanitizePrefs clamps invalid values and preserves valid ones", () => {
  const clean = sanitizePrefs({
    idleEnabled: true,
    idleMinutes: 999,
    idleMode: "invalid-mode",
    showClock: false,
    scanlines: false,
    autoShuffle: true,
    speed: 42,
  });
  assert.equal(clean.idleEnabled, true);
  assert.equal(clean.idleMinutes, 30);
  assert.equal(clean.idleMode, "cats-bugs");
  assert.equal(clean.showClock, false);
  assert.equal(clean.scanlines, false);
  assert.equal(clean.autoShuffle, true);
  assert.equal(clean.speed, 1);

  assert.equal(sanitizePrefs({ idleMinutes: -5 }).idleMinutes, 1);
  assert.equal(sanitizePrefs({ speed: 1.5 }).speed, 1.5);
  assert.deepEqual(sanitizePrefs(null), DEFAULT_PREFS);
});

test("matchSecretWord detects pspsps, ac, tle, wa, bo, and boo", () => {
  const run = (text: string) => {
    let buf = "";
    const hits: string[] = [];
    for (const ch of text) {
      const res = matchSecretWord(buf, ch);
      buf = res.nextBuffer;
      if (res.trigger) hits.push(res.trigger);
    }
    return hits;
  };

  assert.deepEqual(run("pspsps"), ["pspsps"]);
  assert.deepEqual(run("helloac"), ["ac"]);
  assert.deepEqual(run("tle"), ["tle"]);
  assert.deepEqual(run("wa"), ["wa"]);
  assert.deepEqual(run("bo"), ["bo"]);
  assert.deepEqual(run("boo"), ["bo", "boo"]);
});

test("matchKonami fires on the exact sequence and resets", () => {
  let buf: string[] = [];
  let fired = 0;
  for (const key of ["x", ...KONAMI_SEQUENCE]) {
    const res = matchKonami(buf, key);
    buf = res.nextBuffer;
    if (res.matched) fired++;
  }
  assert.equal(fired, 1);
  assert.deepEqual(buf, []);
});

test("formatClockParts detects witching hour and 13:37", () => {
  const witch = formatClockParts(new Date(2026, 11, 14, 3, 15, 9));
  assert.equal(witch.hours, "03");
  assert.equal(witch.minutes, "15");
  assert.equal(witch.seconds, "09");
  assert.equal(witch.isWitchingHour, true);
  assert.equal(witch.isLeetTime, false);

  const leet = formatClockParts(new Date(2026, 11, 14, 13, 37, 0));
  assert.equal(leet.isLeetTime, true);
  assert.equal(leet.isWitchingHour, false);
});
