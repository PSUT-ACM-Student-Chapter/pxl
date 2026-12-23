import assert from "node:assert/strict";
import test from "node:test";
import {
  DEV_ARENA_ORIGIN,
  JUDGE_ARENA_ORIGIN,
  parseArenaTargetParam,
  resolveArenaEndpoints,
  resolveInitialArenaTarget,
  storageKeysForTarget,
  stripArenaSearchParam,
} from "./arena-target";

test("parseArenaTargetParam reads arena=dev, arena=judge, and arena=prod from hash or search", () => {
  assert.equal(parseArenaTargetParam("?arena=dev", ""), "dev");
  assert.equal(parseArenaTargetParam("?foo=1&arena=DEV", ""), "dev");
  assert.equal(parseArenaTargetParam("?arena=judge", ""), "judge");
  assert.equal(parseArenaTargetParam("", "#icpc=psut&arena=JUDGE"), "judge");
  assert.equal(parseArenaTargetParam("", "#arena-auth=tok&arena=dev"), "dev");
  assert.equal(parseArenaTargetParam("?arena=dev", "#arena=prod"), "default");
  assert.equal(parseArenaTargetParam("?arena=default", ""), "default");
  assert.equal(parseArenaTargetParam("?arena=evil.com", ""), null);
  assert.equal(parseArenaTargetParam("", ""), null);
});

test("resolveInitialArenaTarget prioritizes URL params over sessionStorage", () => {
  assert.equal(resolveInitialArenaTarget("", "", null), "default");
  assert.equal(resolveInitialArenaTarget("", "", "dev"), "dev");
  assert.equal(resolveInitialArenaTarget("", "", "judge"), "judge");
  assert.equal(resolveInitialArenaTarget("?arena=prod", "", "judge"), "default");
  assert.equal(resolveInitialArenaTarget("", "#arena-auth=abc&arena=judge", null), "judge");
  assert.equal(resolveInitialArenaTarget("", "", "other"), "default");
});

test("resolveArenaEndpoints strictly resolves allowlisted origins", () => {
  const prodDefault = "https://arena.psutacm.com/api/ide/public-run";
  assert.deepEqual(resolveArenaEndpoints("default", prodDefault), {
    target: "default",
    arenaOrigin: "https://arena.psutacm.com",
    runUrl: prodDefault,
    isDevArena: false,
    isJudgePortal: false,
  });
  assert.deepEqual(resolveArenaEndpoints("dev", prodDefault), {
    target: "dev",
    arenaOrigin: DEV_ARENA_ORIGIN,
    runUrl: `${DEV_ARENA_ORIGIN}/api/ide/public-run`,
    isDevArena: true,
    isJudgePortal: false,
  });
  assert.deepEqual(resolveArenaEndpoints("judge", prodDefault), {
    target: "judge",
    arenaOrigin: JUDGE_ARENA_ORIGIN,
    runUrl: `${JUDGE_ARENA_ORIGIN}/api/ide/public-run`,
    isDevArena: false,
    isJudgePortal: true,
  });
  // Local dev runner stays intact when target is default.
  assert.deepEqual(resolveArenaEndpoints("default", "http://localhost:3100/api/ide/public-run"), {
    target: "default",
    arenaOrigin: "http://localhost:3100",
    runUrl: "http://localhost:3100/api/ide/public-run",
    isDevArena: false,
    isJudgePortal: false,
  });
});

test("storageKeysForTarget isolates dev-arena and judge-portal localStorage keys from prod", () => {
  const prodKeys = storageKeysForTarget("default");
  const devKeys = storageKeysForTarget("dev");
  const judgeKeys = storageKeysForTarget("judge");
  assert.equal(prodKeys.files, "pxl-ide:files");
  assert.equal(prodKeys.arenaToken, "pxl-ide:arena-token");
  for (const k of Object.keys(prodKeys) as Array<keyof typeof prodKeys>) {
    assert.notEqual(devKeys[k], prodKeys[k], `expected dev key ${k} to differ from prod`);
    assert.ok(devKeys[k].startsWith("pxl-ide:dev:"), `expected dev key ${k} to be namespaced`);
    assert.notEqual(judgeKeys[k], prodKeys[k], `expected judge key ${k} to differ from prod`);
    assert.ok(judgeKeys[k].startsWith("pxl-ide:judge:"), `expected judge key ${k} to be namespaced`);
  }
});

test("stripArenaSearchParam removes only the arena param", () => {
  assert.equal(stripArenaSearchParam(""), "");
  assert.equal(stripArenaSearchParam("?arena=dev"), "");
  assert.equal(stripArenaSearchParam("?arena=judge"), "");
  assert.equal(stripArenaSearchParam("?foo=1&arena=judge&bar=2"), "?foo=1&bar=2");
  assert.equal(stripArenaSearchParam("?foo=1"), "?foo=1");
});
