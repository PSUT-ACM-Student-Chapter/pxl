import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { THEMES, themeScript } from "./themes";

const REQUIRED_PALETTE_VARS = [
  "--color-page",
  "--color-panel",
  "--color-surface",
  "--color-ink",
  "--color-line",
  "--color-control",
  "--color-title",
  "--color-navy",
  "--color-acm",
  "--code-bg",
  "--code-muted",
  "--code-keyword",
  "--code-type",
  "--code-string",
  "--code-number",
  "--code-comment",
  "--code-function",
  "--code-meta",
  "--code-def",
] as const;

describe("IDE themes", () => {
  it("registers Catppuccin Latte and Mocha with unique theme IDs", () => {
    const ids = THEMES.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length);

    const latte = THEMES.find((t) => t.id === "catppuccin-latte");
    const mocha = THEMES.find((t) => t.id === "catppuccin-mocha");
    assert.deepEqual(latte, { id: "catppuccin-latte", label: "Catppuccin Latte", dark: false });
    assert.deepEqual(mocha, { id: "catppuccin-mocha", label: "Catppuccin Mocha", dark: true });
  });

  it("embeds all theme IDs and dark theme IDs in themeScript", () => {
    const darkMatch = themeScript.match(/var d=(\[[^\]]*\])/);
    const idsMatch = themeScript.match(/ids=(\[[^\]]*\])/);
    assert.ok(darkMatch, "expected dark theme array in themeScript");
    assert.ok(idsMatch, "expected all theme IDs array in themeScript");

    const scriptDarkIds = JSON.parse(darkMatch[1]) as string[];
    const scriptAllIds = JSON.parse(idsMatch[1]) as string[];

    assert.deepEqual(
      scriptAllIds,
      THEMES.map((t) => t.id),
    );
    assert.deepEqual(
      scriptDarkIds,
      THEMES.filter((t) => t.dark).map((t) => t.id),
    );
  });

  it("defines all 19 required CSS variables in globals.css for every non-PXL palette", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

    for (const theme of THEMES) {
      if (theme.id.startsWith("pxl-")) continue;
      const escapedId = theme.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const blockMatch = css.match(new RegExp(`:root\\[data-palette="${escapedId}"\\]\\s*\\{([^}]*)\\}`));
      assert.ok(blockMatch, `missing :root[data-palette="${theme.id}"] block in globals.css`);

      const block = blockMatch[1];
      for (const cssVar of REQUIRED_PALETTE_VARS) {
        assert.match(
          block,
          new RegExp(`${cssVar}\\s*:`),
          `palette "${theme.id}" is missing ${cssVar} in globals.css`,
        );
      }
    }
  });
});
