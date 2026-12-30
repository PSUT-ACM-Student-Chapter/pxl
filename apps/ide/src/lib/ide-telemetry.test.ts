import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codeLinesBucket,
  createIdeSessionTracker,
  fileCountBucket,
  findMatchingProblemFile,
  IDE_IDLE_CUTOFF_MS,
  isSubstantialCodeCopy,
} from "./ide-telemetry";

test("codeLinesBucket, fileCountBucket, and substantial copy detection classify safely", () => {
  assert.equal(codeLinesBucket(""), "<20");
  assert.equal(codeLinesBucket("a\n".repeat(10)), "<20");
  assert.equal(codeLinesBucket("a\n".repeat(25)), "20-60");
  assert.equal(codeLinesBucket("a\n".repeat(80)), "61-150");
  assert.equal(codeLinesBucket("a\n".repeat(200)), "150+");

  assert.equal(fileCountBucket(1), "1");
  assert.equal(fileCountBucket(4), "2-5");
  assert.equal(fileCountBucket(8), "6+");

  assert.equal(isSubstantialCodeCopy("int x;", 200), false);
  assert.equal(isSubstantialCodeCopy("a\nb\nc\nd\ne", 500), true);
  assert.equal(isSubstantialCodeCopy("x".repeat(60), 100), true);
});

test("findMatchingProblemFile matches normalized base name case-insensitively", () => {
  const files = [
    { id: "1", name: "main" },
    { id: "2", name: "1950C" },
  ];
  assert.equal(findMatchingProblemFile(files, "1950c")?.id, "2");
  assert.equal(findMatchingProblemFile(files, "1950D"), undefined);
});

test("createIdeSessionTracker tracks wall-clock, 2-min idle active time, runs, and summary", () => {
  const t0 = 1_000_000;
  const tracker = createIdeSessionTracker(t0, IDE_IDLE_CUTOFF_MS);
  tracker.recordFileOpened("f1");

  // User thinks for 45s then makes first edit
  const edit1 = tracker.markFirstEdit(t0 + 45_000);
  assert.equal(edit1.isFirst, true);
  assert.equal(edit1.timeToFirstEditSec, 45);
  assert.equal(tracker.markFirstEdit(t0 + 50_000).isFirst, false);

  // User goes idle for 10 minutes after the 50s mark (only 120s counts as active time -> 50s + 120s = 170s)
  const run1 = tracker.recordRun(t0 + 45_000 + 600_000, "compile-error");
  assert.equal(run1.run_index_in_session, 1);
  assert.equal(run1.time_since_open_sec, 645);
  assert.equal(run1.active_sec_before_run, 170);
  assert.equal(run1.sec_since_prev_run, undefined);

  // Quick 20s debug loop -> run 2 OK
  const run2 = tracker.recordRun(t0 + 45_000 + 620_000, "ok");
  assert.equal(run2.run_index_in_session, 2);
  assert.equal(run2.sec_since_prev_run, 20);
  assert.equal(run2.active_sec_before_run, 190);

  // Hide tab for 5 minutes (0s accrued while hidden)
  tracker.setVisible(false, t0 + 45_000 + 620_000);
  tracker.setVisible(true, t0 + 45_000 + 920_000);
  tracker.markCopied(t0 + 45_000 + 930_000);
  tracker.recordFileOpened("f2");

  const summary = tracker.getSummary(t0 + 45_000 + 930_000);
  assert.equal(summary.active_duration_sec, 200);
  assert.equal(summary.total_duration_sec, 975);
  assert.equal(summary.runs_count, 2);
  assert.equal(summary.edits_occurred, true);
  assert.equal(summary.hit_zero_runs, false);
  assert.equal(summary.last_outcome, "ok");
  assert.equal(summary.copied_code, true);
  assert.equal(summary.files_opened_count, 2);
});
