import assert from "node:assert/strict";
import test from "node:test";
import { bannerModal, checkAllowedOpsChannel, extractModalFields, issueModal, opsPanelMessage, parseBannerFields, parseIssueFields, safeOpsError } from "./discord-ops-ui";

test("opsPanelMessage: fits Discord button/row limits and has unique ops: ids", () => {
  const panel = opsPanelMessage();
  assert.equal(panel.embeds.length, 1);
  assert.ok(panel.components.length >= 1 && panel.components.length <= 5);
  const ids = new Set<string>();
  for (const row of panel.components) {
    assert.equal(row.type, 1);
    assert.ok(row.components.length >= 1 && row.components.length <= 5);
    for (const c of row.components as { type: number; custom_id: string }[]) {
      assert.equal(c.type, 2);
      assert.ok(c.custom_id.startsWith("ops:"), `expected ops: prefix on ${c.custom_id}`);
      assert.ok(c.custom_id.length <= 100);
      assert.ok(!ids.has(c.custom_id), `duplicate custom_id ${c.custom_id}`);
      ids.add(c.custom_id);
    }
  }
  // Last row has <= 4 buttons so withArenaButton can append "Open PXL Arena" without adding a 3rd row.
  assert.ok(panel.components.at(-1)!.components.length <= 4);
});

test("issueModal and bannerModal: valid Discord modal structure", () => {
  for (const modal of [issueModal(), bannerModal()]) {
    assert.ok(modal.custom_id.startsWith("ops:"));
    assert.ok(modal.title.length <= 45);
    assert.ok(modal.components.length >= 1 && modal.components.length <= 5);
    for (const row of modal.components) {
      assert.equal(row.type, 1);
      assert.equal(row.components.length, 1);
      assert.equal(row.components[0].type, 4);
      assert.ok(row.components[0].label.length <= 45);
    }
  }
});

test("extractModalFields flattens modal submission rows", () => {
  const fields = extractModalFields([
    { type: 1, components: [{ custom_id: "title", value: "Hello" }] },
    { type: 1, components: [{ custom_id: "body", value: "World" }] },
  ]);
  assert.deepEqual(fields, { title: "Hello", body: "World" });
});

test("parseIssueFields validates kind, title and body", () => {
  assert.deepEqual(parseIssueFields({ kind: "BUG", title: "Crash on /ide", body: "Steps..." }), {
    ok: true,
    kind: "bug",
    title: "Crash on /ide",
    body: "Steps...",
  });
  assert.equal(parseIssueFields({ kind: "feature", title: "Dark mode", body: "Please add" }).ok, true);
  assert.equal(parseIssueFields({ kind: "other", title: "Crash", body: "Details" }).ok, false);
  assert.equal(parseIssueFields({ kind: "bug", title: "Hi", body: "Details" }).ok, false);
  assert.equal(parseIssueFields({ kind: "bug", title: "Valid title", body: "no" }).ok, false);
});

test("parseBannerFields handles clear, valid banner, and rejects bad tone/link", () => {
  assert.deepEqual(parseBannerFields({ text: "   " }), { ok: true, clear: true });
  assert.deepEqual(parseBannerFields({ text: "Contest tonight!", tone: "celebrate", link: "https://arena.psutacm.com/contests" }), {
    ok: true,
    clear: false,
    text: "Contest tonight!",
    tone: "celebrate",
    link: "https://arena.psutacm.com/contests",
  });
  assert.equal(parseBannerFields({ text: "Hi" }).ok, false);
  assert.equal(parseBannerFields({ text: "Valid banner", tone: "danger" }).ok, false);
  assert.equal(parseBannerFields({ text: "Valid banner", tone: "info", link: "http://insecure.example" }).ok, false);
});

test("checkAllowedOpsChannel: enforces env override, saved channel, and guild-checked binding", () => {
  // Env var wins over saved channel
  assert.deepEqual(checkAllowedOpsChannel("111", "111", "222"), { ok: true });
  assert.equal(checkAllowedOpsChannel("222", "111", "222").ok, false);
  // Saved channel enforced when env unset
  assert.deepEqual(checkAllowedOpsChannel("222", undefined, "222"), { ok: true });
  const wrong = checkAllowedOpsChannel("333", undefined, "222");
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.error, /<#222>/);
  // Unconfigured fails closed unless allowBind is true inside the configured guild
  assert.equal(checkAllowedOpsChannel("333", undefined, null, { allowBind: false }).ok, false);
  assert.equal(checkAllowedOpsChannel("333", undefined, null, { allowBind: true }).ok, false); // DM rejected
  assert.equal(checkAllowedOpsChannel("333", undefined, null, { allowBind: true, guildId: "other", configuredGuildId: "club" }).ok, false);
  assert.deepEqual(checkAllowedOpsChannel("333", undefined, null, { allowBind: true, guildId: "club", configuredGuildId: "club" }), { ok: true, bind: "333" });
});

test("safeOpsError: exposes only known operational messages and hides internal errors", () => {
  assert.equal(safeOpsError(new Error("GitHub answered 403")), "⚠ GitHub answered 403");
  assert.equal(safeOpsError(new Error("GITHUB_OPS_TOKEN is not configured")), "⚠ GITHUB_OPS_TOKEN is not configured");
  assert.equal(safeOpsError(new Error("relation \"users\" does not exist at postgres://secret")), "Something went wrong. Try again in a minute.");
  assert.equal(safeOpsError("weird"), "Something went wrong. Try again in a minute.");
});
