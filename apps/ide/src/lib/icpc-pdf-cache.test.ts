import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPdfViewerSrc,
  clampProblemPaneWidth,
  createBlobUrlLru,
  createValueLru,
  nextProblemPanePresetWidth,
  PROBLEM_PANE_MIN_WIDTH,
} from "./icpc-pdf-cache";

describe("createBlobUrlLru", () => {
  it("keeps recently accessed blob URLs and revokes only evicted or replaced entries", () => {
    const revoked: string[] = [];
    const cache = createBlobUrlLru(2, (u) => revoked.push(u));

    cache.set("a:v1", "blob:a1");
    cache.set("b:v1", "blob:b1");
    assert.equal(cache.size(), 2);

    // Access a:v1 so b:v1 becomes least-recently-used.
    assert.equal(cache.get("a:v1"), "blob:a1");

    // Inserting c:v1 evicts & revokes b:v1 only.
    cache.set("c:v1", "blob:c1");
    assert.deepEqual(revoked, ["blob:b1"]);
    assert.equal(cache.get("b:v1"), null);
    assert.equal(cache.get("a:v1"), "blob:a1");
    assert.equal(cache.get("c:v1"), "blob:c1");

    // Replacing a:v1 with a new blob revokes the old blob.
    cache.set("a:v1", "blob:a2");
    assert.deepEqual(revoked, ["blob:b1", "blob:a1"]);

    // Deleting and clearing revokes remaining entries cleanly.
    cache.delete("c:v1");
    assert.deepEqual(revoked, ["blob:b1", "blob:a1", "blob:c1"]);
    cache.clear();
    assert.deepEqual(revoked, ["blob:b1", "blob:a1", "blob:c1", "blob:a2"]);
    assert.equal(cache.size(), 0);
  });

  it("does not revoke when re-setting the identical URL for the same key", () => {
    const revoked: string[] = [];
    const cache = createBlobUrlLru(2, (u) => revoked.push(u));
    cache.set("a:v1", "blob:a1");
    cache.set("a:v1", "blob:a1");
    assert.deepEqual(revoked, []);
    assert.equal(cache.size(), 1);
  });
});

describe("createValueLru", () => {
  it("evicts least-recently-used entries beyond capacity", () => {
    const cache = createValueLru<string>(2);
    cache.set("p1", "one");
    cache.set("p2", "two");
    assert.equal(cache.get("p1"), "one");
    cache.set("p3", "three");
    assert.equal(cache.get("p2"), null);
    assert.equal(cache.get("p1"), "one");
    assert.equal(cache.get("p3"), "three");
    cache.clear();
    assert.equal(cache.size(), 0);
  });
});

describe("buildPdfViewerSrc", () => {
  it("appends FitH and navpanes=0 parameters cleanly", () => {
    assert.equal(
      buildPdfViewerSrc("blob:https://ide.psutacm.com/1234"),
      "blob:https://ide.psutacm.com/1234#view=FitH&navpanes=0",
    );
    assert.equal(
      buildPdfViewerSrc("blob:https://ide.psutacm.com/1234#page=2", { view: "Fit", navpanes: true }),
      "blob:https://ide.psutacm.com/1234#view=Fit&navpanes=1",
    );
  });
});

describe("problem pane width helpers", () => {
  it("clamps width within viewport bounds and toggles between standard and wide presets", () => {
    assert.equal(clampProblemPaneWidth(100, 1440), PROBLEM_PANE_MIN_WIDTH);
    assert.equal(clampProblemPaneWidth(1200, 1440), Math.round(1440 * 0.6));
    assert.equal(clampProblemPaneWidth(1200, 2000), 920);

    const wide = nextProblemPanePresetWidth(480, 1440);
    assert.equal(wide, 680);
    const back = nextProblemPanePresetWidth(wide, 1440);
    assert.equal(back, 480);
  });

  it("handles NaN and non-positive LRU/width bounds safely", () => {
    const revoked: string[] = [];
    const blobLru = createBlobUrlLru(Number.NaN, (u) => revoked.push(u));
    for (let i = 0; i < 15; i++) blobLru.set(`k${i}`, `blob:${i}`);
    assert.equal(blobLru.size(), 12);
    assert.equal(revoked.length, 3);

    const minLru = createValueLru<number>(0);
    minLru.set("a", 1);
    minLru.set("b", 2);
    assert.equal(minLru.size(), 1);
    assert.equal(minLru.get("b"), 2);

    assert.equal(clampProblemPaneWidth(Number.NaN, 1440), 480);
    assert.equal(nextProblemPanePresetWidth(Number.NaN, 1440), 680);
  });
});
