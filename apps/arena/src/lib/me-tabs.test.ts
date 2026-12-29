import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveMeTab, tabFromHash } from "./me-tabs";

describe("/me Settings tab & hash deep-link resolution", () => {
  it("resolves query parameter aliases into the 3 canonical tabs", () => {
    assert.equal(resolveMeTab(undefined), "profile");
    assert.equal(resolveMeTab("profile"), "profile");
    assert.equal(resolveMeTab("accounts"), "profile");
    assert.equal(resolveMeTab("account"), "profile");
    assert.equal(resolveMeTab("notifications"), "notifications");
    assert.equal(resolveMeTab("discord"), "notifications");
    assert.equal(resolveMeTab("appearance"), "appearance");
    assert.equal(resolveMeTab("privacy"), "appearance");
    assert.equal(resolveMeTab("settings"), "appearance");
    assert.equal(resolveMeTab("preferences"), "appearance");
    assert.equal(resolveMeTab(["appearance", "profile"]), "appearance");
    assert.equal(resolveMeTab("unknown"), "profile");
  });

  it("maps every Settings deep-link hash to the matching tab and anchor", () => {
    assert.deepEqual(tabFromHash("#handle"), { tab: "profile", anchor: "handle" });
    assert.deepEqual(tabFromHash("#batch"), { tab: "profile", anchor: "batch" });
    assert.deepEqual(tabFromHash("#accounts"), { tab: "profile", anchor: "handle" });
    assert.deepEqual(tabFromHash("#discord"), { tab: "notifications", anchor: "discord" });
    assert.deepEqual(tabFromHash("#notifications"), { tab: "notifications", anchor: "notifications" });
    assert.deepEqual(tabFromHash("#appearance"), { tab: "appearance", anchor: "appearance" });
    assert.deepEqual(tabFromHash("#theme"), { tab: "appearance", anchor: "appearance" });
    assert.deepEqual(tabFromHash("#zen"), { tab: "appearance", anchor: "zen" });
    assert.deepEqual(tabFromHash("#privacy"), { tab: "appearance", anchor: "privacy" });
    assert.deepEqual(tabFromHash("#settings"), { tab: "appearance", anchor: "privacy" });
    assert.deepEqual(tabFromHash("#cats"), { tab: "appearance", anchor: "cats" });
    assert.deepEqual(tabFromHash("#tips"), { tab: "appearance", anchor: "tips" });
    assert.deepEqual(tabFromHash("#apikey"), { tab: "appearance", anchor: "apikey" });
    assert.equal(tabFromHash(""), null);
    assert.equal(tabFromHash("#does-not-exist"), null);
  });
});
