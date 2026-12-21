import assert from "node:assert/strict";
import test from "node:test";
import { isChromelessArenaRoute } from "./route-chrome";

test("isChromelessArenaRoute matches ICPC judge console routes only", () => {
  assert.equal(isChromelessArenaRoute("/icpc/spring-2026/judge"), true);
  assert.equal(isChromelessArenaRoute("/icpc/spring-2026/judge/"), true);
  assert.equal(isChromelessArenaRoute("/icpc/spring-2026/judge/queue"), true);

  assert.equal(isChromelessArenaRoute("/"), false);
  assert.equal(isChromelessArenaRoute("/login"), false);
  assert.equal(isChromelessArenaRoute("/icpc"), false);
  assert.equal(isChromelessArenaRoute("/icpc/spring-2026"), false);
  assert.equal(isChromelessArenaRoute("/icpc/spring-2026/admin"), false);
  assert.equal(isChromelessArenaRoute("/icpc/spring-2026/judge-notes"), false);
  assert.equal(isChromelessArenaRoute("/icpc/judge"), false);
  assert.equal(isChromelessArenaRoute(""), false);
  assert.equal(isChromelessArenaRoute(null), false);
  assert.equal(isChromelessArenaRoute(undefined), false);
});
