import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveMeTab, tabFromHash } from "./me-tabs";

describe("/me Settings tab & hash deep-link resolution", () => {
  it("resolves query parameter aliases cleanly", () => {
    assert.equal(resolveMeTab(undefined), "accounts");
    assert.equal(resolveMeTab("accounts"), "accounts");
    assert.equal(resolveMeTab("account"), "accounts");
    assert.equal(resolveMeTab("profile"), "profile");
    assert.equal(resolveMeTab("settings"), "profile");
    assert.equal(resolveMeTab("preferences"), "profile");
    assert.equal(resolveMeTab("notifications"), "notifications");
    assert.equal(resolveMeTab(["profile", "accounts"]), "profile");
    assert.equal(resolveMeTab("unknown"), "accounts");
  });

  it("maps every Settings deep-link hash to the matching tab and anchor", () => {
    assert.deepEqual(tabFromHash("#handle"), { tab: "accounts", anchor: "handle" });
    assert.deepEqual(tabFromHash("#discord"), { tab: "accounts", anchor: "discord" });
    assert.deepEqual(tabFromHash("#apikey"), { tab: "accounts", anchor: "apikey" });
    assert.deepEqual(tabFromHash("#batch"), { tab: "profile", anchor: "batch" });
    assert.deepEqual(tabFromHash("#settings"), { tab: "profile", anchor: "settings" });
    assert.deepEqual(tabFromHash("#privacy"), { tab: "profile", anchor: "settings" });
    assert.deepEqual(tabFromHash("#cats"), { tab: "profile", anchor: "cats" });
    assert.deepEqual(tabFromHash("#tips"), { tab: "profile", anchor: "tips" });
    assert.deepEqual(tabFromHash("#notifications"), { tab: "notifications", anchor: "notifications" });
    assert.equal(tabFromHash(""), null);
    assert.equal(tabFromHash("#does-not-exist"), null);
  });
});
