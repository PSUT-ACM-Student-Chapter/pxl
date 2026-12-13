import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ARENA_CAT_TIPS,
  CAT_IDS,
  CATS,
  DISABLE_CATS_PROMPTS,
  PET_LINES,
  pickArenaCatTip,
  pickDisablePrompt,
  pickRandomCat,
  pickRandomOutfit,
  pickThemeReaction,
} from "./cats";

describe("Arena cat companions", () => {
  it("defines Luna, Whiskers, and Socks with distinct palettes, tips, praises, and jokes", () => {
    assert.deepEqual(CAT_IDS, ["luna", "whiskers", "socks"]);
    for (const id of CAT_IDS) {
      assert.ok(CATS[id].name.length > 0);
      assert.ok(PET_LINES[id].length > 0);
      assert.ok(ARENA_CAT_TIPS.some((t) => t.cat === id && t.kind === "tip"), `expected tips for ${id}`);
      assert.ok(ARENA_CAT_TIPS.some((t) => t.cat === id && t.kind === "praise"), `expected praises for ${id}`);
      assert.ok(ARENA_CAT_TIPS.some((t) => t.cat === id && t.kind === "joke"), `expected jokes for ${id}`);
    }
    // Socks must have crisp white paws on a dark coat.
    assert.equal(CATS.socks.palette.paws, "#ffffff");
    assert.notEqual(CATS.socks.palette.fur, CATS.socks.palette.paws);
  });

  it("pickRandomCat avoids repeating the excluded cat", () => {
    for (const excluded of CAT_IDS) {
      for (const r of [0, 0.25, 0.5, 0.75, 0.99]) {
        const picked = pickRandomCat(excluded, () => r);
        assert.notEqual(picked, excluded);
      }
    }
  });

  it("pickArenaCatTip returns a tip for the requested cat and avoids repeating last tip", () => {
    const first = pickArenaCatTip("luna", "/daily", undefined, () => 0.1);
    assert.equal(first.cat, "luna");
    const second = pickArenaCatTip("luna", "/daily", first.id, () => 0.1);
    assert.equal(second.cat, "luna");
    assert.notEqual(second.id, first.id);
  });

  it("pickDisablePrompt wraps around funny confirmation prompts", () => {
    assert.ok(DISABLE_CATS_PROMPTS.length >= 3);
    assert.equal(pickDisablePrompt(0).title, DISABLE_CATS_PROMPTS[0].title);
    assert.equal(pickDisablePrompt(DISABLE_CATS_PROMPTS.length).title, DISABLE_CATS_PROMPTS[0].title);
  });

  it("pickRandomOutfit respects probability and pickThemeReaction picks matching outfits", () => {
    assert.equal(pickRandomOutfit(0.5, () => 0.9), undefined);
    assert.ok(pickRandomOutfit(0.5, () => 0.1));
    assert.equal(pickThemeReaction("luna", "light", () => 0).outfit, "shades");
    assert.equal(pickThemeReaction("socks", "dark", () => 0).outfit, "bowtie");
    assert.equal(pickThemeReaction("whiskers", "system", () => 0).outfit, "bowtie");
  });

  it("gives every cat path-relevant tips on Settings (/me) and Notifications (/notifications)", () => {
    for (const id of CAT_IDS) {
      const settingsTip = pickArenaCatTip(id, "/me", undefined, () => 0.1);
      assert.equal(settingsTip.cat, id);
      assert.ok(settingsTip.paths?.includes("/me"), `expected /me tip for ${id}`);

      const notifTip = pickArenaCatTip(id, "/notifications", undefined, () => 0.1);
      assert.equal(notifTip.cat, id);
      assert.ok(notifTip.paths?.includes("/notifications"), `expected /notifications tip for ${id}`);
    }
  });
});
