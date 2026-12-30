import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCanonicalHandleRedirect,
  collectAliasesToRecord,
  isSameAccountHandleVerification,
  pairBatchUserInfo,
} from "./cf-handles-rules";

describe("pairBatchUserInfo", () => {
  it("pairs renamed handles positionally back to the requesting member", () => {
    const batch = [
      { id: "u1", cfHandle: "alice_old" },
      { id: "u2", cfHandle: "bob" },
      { id: "u3", cfHandle: "charlie_old" },
    ];
    const infos = [
      { handle: "Alice_New", rating: 1650 },
      { handle: "Bob", rating: 1400 },
      { handle: "charlie_2027", rating: 1900 },
    ];

    const paired = pairBatchUserInfo(batch, infos);
    assert.equal(paired.length, 3);
    assert.equal(paired[0].member.id, "u1");
    assert.equal(paired[0].info.handle, "Alice_New");
    assert.equal(paired[1].member.id, "u2");
    assert.equal(paired[1].info.handle, "Bob");
    assert.equal(paired[2].member.id, "u3");
    assert.equal(paired[2].info.handle, "charlie_2027");
  });

  it("falls back to case-insensitive handle match if response length differs", () => {
    const batch = [
      { id: "u1", cfHandle: "alice" },
      { id: "u2", cfHandle: "bob" },
    ];
    const infos = [{ handle: "BOB", rating: 1500 }];

    const paired = pairBatchUserInfo(batch, infos);
    assert.equal(paired.length, 1);
    assert.equal(paired[0].member.id, "u2");
    assert.equal(paired[0].info.handle, "BOB");
  });

  it("returns empty array when batch or infos is empty", () => {
    assert.deepEqual(pairBatchUserInfo([], [{ handle: "a" }]), []);
    assert.deepEqual(pairBatchUserInfo([{ cfHandle: "a" }], []), []);
  });
});

describe("collectAliasesToRecord", () => {
  it("records the previous handle on a normal rename", () => {
    assert.deepEqual(collectAliasesToRecord("OldHandle", "oldhandle", "NewHandle"), [
      { handleLower: "oldhandle", handle: "OldHandle" },
    ]);
  });

  it("records nothing for capitalization-only changes", () => {
    assert.deepEqual(collectAliasesToRecord("oldhandle", "oldhandle", "OldHandle"), []);
  });

  it("recovers drifted cfHandleLower when cfHandle was already updated earlier", () => {
    assert.deepEqual(collectAliasesToRecord("NewHandle", "oldhandle", "NewHandle"), [
      { handleLower: "oldhandle", handle: "oldhandle" },
    ]);
  });

  it("records both prior handles if a drifted row renamed a second time", () => {
    assert.deepEqual(collectAliasesToRecord("MidHandle", "oldhandle", "FinalHandle"), [
      { handleLower: "midhandle", handle: "MidHandle" },
      { handleLower: "oldhandle", handle: "oldhandle" },
    ]);
  });
});

describe("buildCanonicalHandleRedirect", () => {
  it("builds a clean relative canonical path without query params", () => {
    assert.equal(buildCanonicalHandleRedirect("/coach", "New_Handle"), "/coach/New_Handle");
    assert.equal(buildCanonicalHandleRedirect("u/", "New_Handle"), "/u/New_Handle");
  });

  it("preserves string and array query parameters and omits undefined values", () => {
    assert.equal(
      buildCanonicalHandleRedirect("/coach", "NewHandle", {
        tab: "plan",
        topic: "dp",
        empty: undefined,
        tag: ["a", "b"],
      }),
      "/coach/NewHandle?tab=plan&topic=dp&tag=a&tag=b",
    );
  });

  it("URL-encodes handle segments safely", () => {
    assert.equal(
      buildCanonicalHandleRedirect("/u", "weird/handle?x=1"),
      "/u/weird%2Fhandle%3Fx%3D1",
    );
  });

  it("normalizes protocol-relative and backslash basePath inputs to strictly relative paths", () => {
    assert.equal(buildCanonicalHandleRedirect("//coach/", "NewHandle"), "/coach/NewHandle");
    assert.equal(buildCanonicalHandleRedirect("/\\coach\\nested\\", "NewHandle"), "/coach/nested/NewHandle");
  });
});

describe("isSameAccountHandleVerification", () => {
  it("preserves history on a normal verified same-account CF rename", () => {
    assert.equal(
      isSameAccountHandleVerification({
        prevHandle: "AliceOld",
        currentHandle: "AliceOld",
        targetHandle: "AliceNew",
        verifiedSameAccountRename: true,
      }),
      true,
    );
  });

  it("preserves history when background sync already migrated the rename before tx opened", () => {
    assert.equal(
      isSameAccountHandleVerification({
        prevHandle: "AliceOld",
        currentHandle: "AliceNew",
        targetHandle: "alicenew",
        verifiedSameAccountRename: true,
      }),
      true,
    );
  });

  it("returns false when an admin concurrently unlinked the user before tx opened", () => {
    assert.equal(
      isSameAccountHandleVerification({
        prevHandle: "AliceOld",
        currentHandle: null,
        targetHandle: "AliceNew",
        verifiedSameAccountRename: true,
      }),
      false,
    );
  });

  it("returns false when switching to a genuinely different CF account", () => {
    assert.equal(
      isSameAccountHandleVerification({
        prevHandle: "AliceOld",
        currentHandle: "AliceOld",
        targetHandle: "DifferentAccount",
        verifiedSameAccountRename: false,
      }),
      false,
    );
  });
});
