import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanPathname,
  isChromelessArenaRoute,
  isPracticeFocusRoute,
  shouldPreApplyPracticeFocus,
} from "./route-chrome";

describe("route-chrome focus & chromeless route helpers", () => {
  it("normalizes pathnames safely without stripping root slashes", () => {
    assert.equal(cleanPathname(""), "");
    assert.equal(cleanPathname(null), "");
    assert.equal(cleanPathname("/"), "/");
    assert.equal(cleanPathname("///"), "/");
    assert.equal(cleanPathname("/daily///"), "/daily");
    assert.equal(cleanPathname("/daily/?day=2026-04-01#top"), "/daily");
  });

  it("matches chromeless judge and live stage routes and rejects lookalikes", () => {
    assert.equal(isChromelessArenaRoute("/icpc/jcpc-2026/judge"), true);
    assert.equal(isChromelessArenaRoute("/icpc/jcpc-2026/judge/"), true);
    assert.equal(isChromelessArenaRoute("/icpc/jcpc-2026/judge/queue"), true);
    assert.equal(isChromelessArenaRoute("/contests/123/stage"), true);
    assert.equal(isChromelessArenaRoute("/contests/123/stage/board"), true);

    assert.equal(isChromelessArenaRoute(""), false);
    assert.equal(isChromelessArenaRoute(null), false);
    assert.equal(isChromelessArenaRoute(undefined), false);
    assert.equal(isChromelessArenaRoute("/"), false);
    assert.equal(isChromelessArenaRoute("/icpc/judge"), false);
    assert.equal(isChromelessArenaRoute("/icpc/spring-2026/admin"), false);
    assert.equal(isChromelessArenaRoute("/icpc/spring-2026/judge-notes"), false);
    assert.equal(isChromelessArenaRoute("/daily"), false);
  });

  it("matches Practice Focus routes and excludes track index & training staff routes", () => {
    assert.equal(isPracticeFocusRoute("/daily"), true);
    assert.equal(isPracticeFocusRoute("/daily///"), true);
    assert.equal(isPracticeFocusRoute("/hiit/"), true);
    assert.equal(isPracticeFocusRoute("/gitgud?tab=quest"), true);
    assert.equal(isPracticeFocusRoute("/training/level-1/lecture/abc-123"), true);

    assert.equal(isPracticeFocusRoute("///"), false);
    assert.equal(isPracticeFocusRoute("/training"), false);
    assert.equal(isPracticeFocusRoute("/training/level-1"), false);
    assert.equal(isPracticeFocusRoute("/training/announce"), false);
    assert.equal(isPracticeFocusRoute("/training/level-1/manage"), false);
    assert.equal(isPracticeFocusRoute("/training/level-1/resources"), false);
    assert.equal(isPracticeFocusRoute("/hiit/manage"), false);
    assert.equal(isPracticeFocusRoute("/"), false);
  });

  it("guards SSR Zen Practice pre-application against unfocused sub-views", () => {
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/daily", search: "", hasCfHandle: true }), true);
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/daily", search: "?day=2026-04-01", hasCfHandle: true }), false);
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/gitgud", search: "", hasCfHandle: true }), true);
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/gitgud", search: "?tab=quest", hasCfHandle: true }), true);
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/gitgud", search: "?tab=sheet", hasCfHandle: true }), false);
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/gitgud", search: "?tab=gimme", hasCfHandle: true }), false);
    assert.equal(shouldPreApplyPracticeFocus({ pathname: "/gitgud", search: "", hasCfHandle: false }), false);
    assert.equal(
      shouldPreApplyPracticeFocus({ pathname: "/training/level-1/lecture/abc", search: "", hasCfHandle: false }),
      true,
    );
  });
});
