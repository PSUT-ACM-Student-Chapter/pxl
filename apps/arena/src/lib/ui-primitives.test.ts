import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "@/components/ui/Button";
import { mergeBlankRel, normalizeMenuDividers, resolveSafeHref } from "@/components/ui/href";
import { tabCountClasses, tabItemClasses } from "@/components/ui/Tabs";

describe("Calm Retro @pxl/ui primitives", () => {
  it("builds distinct, non-empty classes for every Button variant and size without !important hacks", () => {
    const variants: ButtonVariant[] = ["primary", "secondary", "ghost", "danger", "danger-outline"];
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

  it("defines Calm Retro semantic tokens in light mode and both dark-mode blocks", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    for (const token of ["--color-subtle:", "--color-line-soft:", "--color-acm-hover:"]) {
      const matches = css.match(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? [];
      assert.equal(matches.length, 3, `expected ${token} in @theme, [data-theme="dark"], and prefers-color-scheme: dark`);
    }
    assert.ok(css.includes("@layer components"), "expected .btn/.chip/.window inside @layer components");
  });

  it("exports ProblemRow from the server-safe @/components/ui barrel", () => {
    const barrel = readFileSync(path.join(process.cwd(), "src/components/ui/index.ts"), "utf8");
    const problemRow = readFileSync(path.join(process.cwd(), "src/components/ui/ProblemRow.tsx"), "utf8");
    assert.ok(barrel.includes('export { ProblemRow, type ProblemRowProps } from "./ProblemRow";'));
    assert.ok(!barrel.includes('"use client"'), "server-safe barrel must not include a client directive");
    assert.ok(!problemRow.includes('"use client"'), "ProblemRow must remain a server-safe component");
  });

  it("enforces guardFeatureWrite across every exported coaching server action", () => {
    const src = readFileSync(path.join(process.cwd(), "src/app/coach/actions.ts"), "utf8");
    const exported = src.match(/^export async function /gm) ?? [];
    const guarded = src.match(/guardFeatureWrite\("coaching"\)/g) ?? [];
    assert.ok(exported.length >= 40, "expected coaching actions to exist");
    assert.equal(guarded.length, exported.length, "every exported coaching server action must enforce guardFeatureWrite");
  });
});
