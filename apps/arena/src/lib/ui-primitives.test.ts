import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "@pxl/ui/Button";
import { mergeBlankRel, normalizeMenuDividers, resolveSafeHref } from "@pxl/ui/href";
import { statusStripToneClasses, type StatusStripTone } from "@pxl/ui/StatusStrip";
import { subTabItemClasses } from "@pxl/ui/SubTabs";
import { switchTrackClasses } from "@pxl/ui/Switch";
import { tabCountClasses, tabItemClasses } from "@pxl/ui/Tabs";

const PXL_UI_ROOT = path.resolve(import.meta.dirname, "../../../../packages/pxl-ui");
const ARENA_ROOT = path.resolve(import.meta.dirname, "../..");

describe("Calm Retro @pxl/ui primitives", () => {
  it("builds distinct, non-empty classes for every Button variant and size without !important hacks", () => {
    const variants: ButtonVariant[] = ["primary", "secondary", "selected", "ghost", "danger", "danger-outline"];
    const sizes: ButtonSize[] = ["sm", "md", "icon"];
    for (const variant of variants) {
      for (const size of sizes) {
        const cls = buttonClasses({ variant, size });
        assert.ok(cls.includes("pointer-coarse:min-h-11"), `missing coarse touch target for ${variant}/${size}`);
        assert.ok(cls.includes("motion-reduce:active:translate-none"), `missing reduced-motion guard for ${variant}/${size}`);
        assert.ok(!cls.includes("!"), `unexpected !important override in ${variant}/${size}: ${cls}`);
      }
    }
    assert.ok(buttonClasses({ fullWidth: true }).includes("w-full"));
    assert.ok(buttonClasses({ variant: "primary" }).includes("hover:bg-acm-hover"));
    assert.ok(buttonClasses({ variant: "selected" }).includes("border-acm"));
  });

  it("validates hrefs safely and blocks javascript:, data:, vbscript:, protocol-relative, backslash, and control-char bypasses", () => {
    assert.deepEqual(resolveSafeHref("/daily"), { href: "/daily", external: false });
    assert.deepEqual(resolveSafeHref("#batch"), { href: "#batch", external: false });
    assert.deepEqual(resolveSafeHref("?tab=solves"), { href: "?tab=solves", external: false });
    assert.deepEqual(resolveSafeHref("https://codeforces.com/problemset"), {
      href: "https://codeforces.com/problemset",
      external: true,
    });
    assert.deepEqual(resolveSafeHref("mailto:acm@psut.edu.jo"), {
      href: "mailto:acm@psut.edu.jo",
      external: false,
    });

    for (const bad of [
      "",
      "   ",
      "//evil.example/phish",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/foo\\bar",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "relative-without-slash",
    ]) {
      assert.equal(resolveSafeHref(bad), null, `expected ${JSON.stringify(bad)} to be rejected`);
    }
  });

  it("merges noopener and noreferrer into custom rel strings for _blank links", () => {
    assert.equal(mergeBlankRel(undefined), "noopener noreferrer");
    assert.equal(mergeBlankRel("nofollow"), "nofollow noopener noreferrer");
    assert.equal(mergeBlankRel("noopener external"), "noopener external noreferrer");
  });

  it("collapses leading, trailing, and consecutive menu dividers cleanly", () => {
    const items = [
      { kind: "divider", id: "d0" },
      { kind: "button", id: "a" },
      { kind: "divider", id: "d1" },
      { kind: "divider", id: "d2" },
      { kind: "link", id: "b" },
      { kind: "divider", id: "d3" },
    ];
    assert.deepEqual(
      normalizeMenuDividers(items).map((i) => i.id),
      ["a", "d1", "b"],
    );
    assert.deepEqual(normalizeMenuDividers([{ kind: "divider", id: "only" }]), []);
  });

  it("keeps active and inactive tab helper classes distinct", () => {
    assert.notEqual(tabItemClasses(true), tabItemClasses(false));
    assert.notEqual(tabCountClasses(true), tabCountClasses(false));
    assert.ok(tabItemClasses(true).includes("border-acm"));
  });

  it("defines Calm Retro semantic tokens in @pxl/ui/tokens.css across light mode and both dark-mode blocks", () => {
    const tokensCss = readFileSync(path.join(PXL_UI_ROOT, "src/tokens.css"), "utf8");
    const arenaCss = readFileSync(path.join(ARENA_ROOT, "src/app/globals.css"), "utf8");
    const repoRoot = path.resolve(PXL_UI_ROOT, "../..");
    assert.ok(tokensCss.includes('@source "./";'), "expected @source directive in @pxl/ui/tokens.css for Tailwind v4 scanning");
    for (const app of ["arena", "reviews", "site", "ide", "analytics"]) {
      const appCss = readFileSync(path.join(repoRoot, "apps", app, "src/app/globals.css"), "utf8");
      assert.ok(appCss.includes('@import "@pxl/ui/tokens.css";'), `expected apps/${app}/src/app/globals.css to import @pxl/ui/tokens.css`);
    }
    for (const token of ["--color-subtle:", "--color-line-soft:", "--color-acm-hover:"]) {
      const matches = tokensCss.match(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? [];
      assert.equal(matches.length, 3, `expected ${token} in @theme, [data-theme="dark"], and prefers-color-scheme: dark`);
    }
    assert.ok(arenaCss.includes("@layer components"), "expected .btn/.chip/.window inside @layer components");
  });

  it("keeps @pxl/ui free of runtime dependencies and preserves strict sideEffects & isolated @pxl/ui/pets leaf", () => {
    const pkg = JSON.parse(readFileSync(path.join(PXL_UI_ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      sideEffects?: string[];
      exports?: Record<string, string>;
    };
    assert.equal(
      Object.keys(pkg.dependencies ?? {}).length,
      0,
      "packages/pxl-ui must remain peer-dependency-only so apps/*/.next/standalone/apps/<app> stays self-contained",
    );
    assert.deepEqual(
      pkg.sideEffects,
      ["./src/tokens.css"],
      "packages/pxl-ui sideEffects must remain strictly ['./src/tokens.css'] for tree-shaking",
    );
    assert.ok(pkg.exports?.["./pets"], "expected dedicated ./pets leaf export");
    const barrel = readFileSync(path.join(PXL_UI_ROOT, "src/index.ts"), "utf8");
    assert.ok(!barrel.includes("pets"), "root @pxl/ui barrel must NEVER re-export pets");
    const petsBarrel = readFileSync(path.join(PXL_UI_ROOT, "src/pets/index.ts"), "utf8");
    assert.ok(!petsBarrel.includes('from "./PetToyOverlay"'), "@pxl/ui/pets barrel must stay server-safe and exclude client-only PetToyOverlay");
    assert.ok(!petsBarrel.includes('"use client"'), "@pxl/ui/pets barrel must not include a client directive");
  });

  it("exports ProblemRow from the server-safe @pxl/ui barrel", () => {
    const barrel = readFileSync(path.join(PXL_UI_ROOT, "src/index.ts"), "utf8");
    const problemRow = readFileSync(path.join(PXL_UI_ROOT, "src/ProblemRow.tsx"), "utf8");
    const arenaShim = readFileSync(path.join(ARENA_ROOT, "src/components/ui/index.ts"), "utf8");
    assert.ok(barrel.includes('export { ProblemRow, type ProblemRowProps } from "./ProblemRow";'));
    assert.ok(!barrel.includes('"use client"'), "server-safe barrel must not include a client directive");
    assert.ok(!problemRow.includes('"use client"'), "ProblemRow must remain a server-safe component");
    assert.ok(!arenaShim.includes('"use client"'), "arena ui barrel shim must remain server-safe");
  });

  it("exports Switch, CollapsibleCard, StatusStrip, and SubTabs with distinct accessible classes and server-safe StatusStrip barrel", () => {
    const pkg = JSON.parse(readFileSync(path.join(PXL_UI_ROOT, "package.json"), "utf8")) as {
      exports: Record<string, string>;
    };
    for (const key of ["./Switch", "./CollapsibleCard", "./StatusStrip", "./SubTabs"]) {
      assert.ok(pkg.exports[key], `expected ${key} in packages/pxl-ui/package.json exports`);
    }

    const barrel = readFileSync(path.join(PXL_UI_ROOT, "src/index.ts"), "utf8");
    const statusStripSrc = readFileSync(path.join(PXL_UI_ROOT, "src/StatusStrip.tsx"), "utf8");
    assert.ok(barrel.includes('from "./StatusStrip"'), "StatusStrip should be re-exported from server-safe @pxl/ui barrel");
    assert.ok(!statusStripSrc.includes('"use client"'), "StatusStrip must remain a server-safe component");

    const swOn = switchTrackClasses({ checked: true });
    const swOff = switchTrackClasses({ checked: false });
    const swDisabled = switchTrackClasses({ checked: true, disabled: true });
    assert.notEqual(swOn, swOff);
    assert.ok(swOn.includes("bg-acm"));
    assert.ok(swOff.includes("border-control/75"));
    assert.ok(swOn.includes("pointer-coarse:after:-inset-2.5"));
    assert.ok(swDisabled.includes("cursor-not-allowed"));
    assert.ok(swOn.includes("focus-visible:outline-amber"));

    const subOn = subTabItemClasses(true);
    const subOff = subTabItemClasses(false);
    const subDisabled = subTabItemClasses(false, true);
    assert.notEqual(subOn, subOff);
    assert.ok(subOn.includes("border-acm"));
    assert.ok(subOff.includes("pointer-coarse:min-h-11"));
    assert.ok(subDisabled.includes("cursor-not-allowed"));

    const tones: StatusStripTone[] = ["ok", "warn", "danger", "neutral"];
    const uniqueToneClasses = new Set(tones.map((t) => statusStripToneClasses(t)));
    assert.equal(uniqueToneClasses.size, tones.length, "each StatusStrip tone should have distinct styling");
  });

  it("enforces guardFeatureWrite across every exported coaching server action", () => {
    const src = readFileSync(path.join(ARENA_ROOT, "src/app/coach/actions.ts"), "utf8");
    const exported = src.match(/^export async function /gm) ?? [];
    const guarded = src.match(/guardFeatureWrite\("coaching"\)/g) ?? [];
    assert.ok(exported.length >= 40, "expected coaching actions to exist");
    assert.equal(guarded.length, exported.length, "every exported coaching server action must enforce guardFeatureWrite");
  });
});
