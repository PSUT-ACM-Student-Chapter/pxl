import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CAT_IDS,
  CATS,
  DISABLE_CATS_PROMPTS,
  IDE_CAT_TIPS,
  describeErrorForCat,
  pickDisablePrompt,
  pickIdeActivity,
  pickIdeCatSpot,
  pickIdeCatTip,
  pickIdeThemeReaction,
  pickRandomCat,
  pickRandomOutfit,
} from "./cats";

describe("IDE cat companions", () => {
  it("defines Luna, Whiskers, and Socks with tips, praises, and jokes", () => {
    assert.deepEqual(CAT_IDS, ["luna", "whiskers", "socks"]);
    for (const id of CAT_IDS) {
      assert.ok(CATS[id].name.length > 0);
      assert.ok(IDE_CAT_TIPS.some((t) => t.cat === id && t.kind === "tip"), `expected tips for ${id}`);
      assert.ok(IDE_CAT_TIPS.some((t) => t.cat === id && t.kind === "praise"), `expected praises for ${id}`);
      assert.ok(IDE_CAT_TIPS.some((t) => t.cat === id && t.kind === "joke"), `expected jokes for ${id}`);
    }
    assert.equal(CATS.socks.palette.paws, "#ffffff");
  });

  it("pickIdeActivity returns both solo toy scenes and two-cat playdates", () => {
    const playdate = pickIdeActivity("luna", () => 0.1);
    assert.ok(playdate.friend && playdate.friend !== "luna");
    assert.ok(playdate.caption.length > 0);

    const solo = pickIdeActivity("socks", () => 0.8);
    assert.equal(solo.friend, undefined);
    assert.ok(solo.caption.length > 0);
  });

  it("pickIdeCatSpot pops up in open sidebars and walks when both are closed", () => {
    assert.equal(pickIdeCatSpot({ showExplorer: true, showIo: true, isMobile: false, rand: () => 0.1 }), "files");
    assert.equal(pickIdeCatSpot({ showExplorer: true, showIo: true, isMobile: false, rand: () => 0.9 }), "io");
    assert.equal(pickIdeCatSpot({ showExplorer: true, showIo: false, isMobile: false }), "files");
    assert.equal(pickIdeCatSpot({ showExplorer: false, showIo: true, isMobile: false }), "io");
    assert.equal(pickIdeCatSpot({ showExplorer: false, showIo: false, isMobile: false }), "walk");
    assert.equal(pickIdeCatSpot({ showExplorer: true, showIo: true, isMobile: true }), "walk");
  });

  it("pickIdeCatTip avoids repeating the previous tip", () => {
    const first = pickIdeCatTip("whiskers", undefined, () => 0);
    const second = pickIdeCatTip("whiskers", first.id, () => 0);
    assert.equal(first.cat, "whiskers");
    assert.equal(second.cat, "whiskers");
    assert.notEqual(first.id, second.id);
  });

  it("pickRandomCat excludes previous cat and pickDisablePrompt wraps cleanly", () => {
    assert.notEqual(pickRandomCat("socks", () => 0.99), "socks");
    assert.equal(pickDisablePrompt(DISABLE_CATS_PROMPTS.length).title, DISABLE_CATS_PROMPTS[0].title);
  });

  it("describeErrorForCat crafts tailored reactions for compiler and runtime errors", () => {
    const semi = describeErrorForCat("luna", { line: 7, message: "expected ';' before '}'" });
    assert.match(semi.text, /line 7/i);
    assert.match(semi.text, /semicolon/i);

    const undef = describeErrorForCat("whiskers", { line: 12, message: "'foo' was not declared in this scope" });
    assert.match(undef.text, /line 12/i);
    assert.match(undef.text, /declared/i);
  });

  it("pickRandomOutfit and pickIdeThemeReaction cover light, dark, Dracula, Nord, and Catppuccin", () => {
    assert.equal(pickRandomOutfit(0.5, () => 0.9), undefined);
    assert.ok(pickRandomOutfit(0.5, () => 0.1));
    assert.equal(pickIdeThemeReaction("luna", { id: "pxl-light", label: "PXL Light", dark: false }, () => 0).outfit, "shades");
    assert.equal(pickIdeThemeReaction("whiskers", { id: "dracula", label: "Dracula", dark: true }, () => 0).outfit, "beanie");
    assert.equal(pickIdeThemeReaction("socks", { id: "nord", label: "Nord", dark: true }, () => 0).outfit, "scarf");
    assert.equal(pickIdeThemeReaction("socks", { id: "pxl-dark", label: "PXL Dark", dark: true }, () => 0).outfit, "bowtie");

    const latte = pickIdeThemeReaction("luna", { id: "catppuccin-latte", label: "Catppuccin Latte", dark: false }, () => 0);
    assert.equal(latte.outfit, "bowtie");
    assert.match(latte.text, /cat/i);

    const mocha = pickIdeThemeReaction("whiskers", { id: "catppuccin-mocha", label: "Catppuccin Mocha", dark: true }, () => 0);
    assert.equal(mocha.outfit, "beanie");
    assert.match(mocha.text, /cat/i);
  });
});
