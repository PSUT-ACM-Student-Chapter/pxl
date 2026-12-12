import assert from "node:assert/strict";
import test from "node:test";
import {
  arenaLaunchUrl,
  classifyPasteSource,
  hashClipboardText,
  mergeIdeRestrictions,
  parseArenaAuthHash,
  randomId,
} from "./contest-mode";

test("parseArenaAuthHash extracts token and optional join code", () => {
  assert.deepEqual(parseArenaAuthHash("#arena-auth=abc.def&contest=xy1234"), {
    token: "abc.def",
    joinCode: "XY1234",
  });
  assert.equal(parseArenaAuthHash("#v1:something"), null);
});

test("arenaLaunchUrl appends validated return_to origin when provided", () => {
  assert.equal(arenaLaunchUrl("https://arena.psutacm.com"), "https://arena.psutacm.com/api/ide/launch");
  assert.equal(
    arenaLaunchUrl("http://localhost:3100/", "http://localhost:3001/some/path"),
    "http://localhost:3100/api/ide/launch?return_to=http%3A%2F%2Flocalhost%3A3001",
  );
  assert.equal(arenaLaunchUrl("https://arena.psutacm.com", "not-a-url"), "https://arena.psutacm.com/api/ide/launch");
  assert.equal(arenaLaunchUrl("https://arena.psutacm.com", "javascript:alert(1)"), "https://arena.psutacm.com/api/ide/launch");
  assert.equal(arenaLaunchUrl("https://arena.psutacm.com", "data:text/html,hi"), "https://arena.psutacm.com/api/ide/launch");
  assert.equal(arenaLaunchUrl("https://arena.psutacm.com", "file:///etc/passwd"), "https://arena.psutacm.com/api/ide/launch");
  assert.equal(arenaLaunchUrl("https://arena.psutacm.com", "blob:https://ide.psutacm.com/id"), "https://arena.psutacm.com/api/ide/launch");
});

test("classifyPasteSource distinguishes internal, cross-tab IDE, and external pastes", () => {
  const text = "for (int i = 0; i < n; i++) cin >> a[i];";
  const h = hashClipboardText(text);
  const now = 1_000_000;

  assert.equal(
    classifyPasteSource(text, {
      tabId: "tab-1",
      ownHashes: new Set([h]),
      crossTabRecords: [],
      now,
    }),
    "internal_paste",
  );

  assert.equal(
    classifyPasteSource(text, {
      tabId: "tab-2",
      ownHashes: new Set(),
      crossTabRecords: [{ hash: h, tabId: "tab-1", at: now - 5_000 }],
      now,
    }),
    "cross_tab_ide_paste",
  );

  assert.equal(
    classifyPasteSource(text, {
      tabId: "tab-2",
      ownHashes: new Set(),
      crossTabRecords: [],
      now,
    }),
    "external_paste",
  );
});

test("mergeIdeRestrictions combines multiple restriction sources with logical OR", () => {
  assert.deepEqual(mergeIdeRestrictions(null, undefined), {
    disableShare: false,
    disableUpload: false,
    disableDownload: false,
    disableTemplates: false,
    disableExternalPaste: false,
    disablePresent: false,
  });

  assert.deepEqual(
    mergeIdeRestrictions(
      { disableShare: true, disableUpload: false },
      { disableUpload: true, disableExternalPaste: true },
    ),
    {
      disableShare: true,
      disableUpload: true,
      disableDownload: false,
      disableTemplates: false,
      disableExternalPaste: true,
      disablePresent: false,
    },
  );
});

test("randomId returns lowercase hex of expected length without collisions", () => {
  const ids = new Set(Array.from({ length: 100 }, () => randomId()));
  assert.equal(ids.size, 100);
  for (const id of ids) {
    assert.match(id, /^[0-9a-f]{12}$/);
  }
});
