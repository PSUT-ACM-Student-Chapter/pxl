import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CAT_TREATS,
  CAT_UNLOCKS,
  catTreatById,
  catUnlockById,
  isValidWardrobeChoice,
  resolveWardrobeOutfit,
  unlockedCatsFromOwned,
  unlockedOutfitsFromOwned,
} from "./cat-shop";

describe("Arena Cat Shop catalog & wardrobe helpers", () => {
  it("defines treats and ultra-rare 4th & 5th cats with positive GP prices", () => {
    assert.ok(CAT_TREATS.length >= 4);
    assert.ok(CAT_UNLOCKS.length >= 8);
    for (const t of CAT_TREATS) assert.ok(t.price > 0);
    const mocha = catUnlockById("cat-unlock-mocha");
    const nova = catUnlockById("cat-unlock-nova");
    assert.ok(mocha && mocha.price === 10000 && mocha.rarity === "legendary");
    assert.ok(nova && nova.price === 5000 && nova.rarity === "legendary");
    assert.ok(catTreatById("treat-kibble"));
  });

  it("derives unlocked cats and outfits from owned purchase ids", () => {
    assert.deepEqual(unlockedCatsFromOwned([]), ["luna", "whiskers", "socks"]);
    assert.deepEqual(unlockedCatsFromOwned(["cat-unlock-mocha"]), ["luna", "whiskers", "socks", "mocha"]);
    assert.deepEqual(unlockedCatsFromOwned(["cat-unlock-mocha", "cat-unlock-nova"]), [
      "luna",
      "whiskers",
      "socks",
      "mocha",
      "nova",
    ]);

    const starterOutfits = unlockedOutfitsFromOwned([]);
    assert.ok(starterOutfits.includes("bowtie"));
    assert.ok(!starterOutfits.includes("halo"));

    const withHalo = unlockedOutfitsFromOwned(["cat-outfit-halo"]);
    assert.ok(withHalo.includes("halo"));
  });

  it("validates and resolves personal wardrobe assignments", () => {
    const unlocked = unlockedOutfitsFromOwned(["cat-outfit-cape"]);
    assert.equal(isValidWardrobeChoice("random", unlocked), true);
    assert.equal(isValidWardrobeChoice("none", unlocked), true);
    assert.equal(isValidWardrobeChoice("cape", unlocked), true);
    assert.equal(isValidWardrobeChoice("halo", unlocked), false);

    assert.deepEqual(resolveWardrobeOutfit({ socks: "bowtie", luna: "none" }, "socks"), {
      mode: "fixed",
      outfit: "bowtie",
    });
    assert.deepEqual(resolveWardrobeOutfit({ socks: "bowtie", luna: "none" }, "luna"), { mode: "none" });
    assert.deepEqual(resolveWardrobeOutfit({}, "whiskers"), { mode: "random" });
  });
});
