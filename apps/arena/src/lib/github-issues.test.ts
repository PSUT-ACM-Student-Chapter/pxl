import assert from "node:assert/strict";
import test from "node:test";
import { issueFor } from "./github-issues";

const report = { id: "5f0c", kind: "bug" as const, title: "Run button @ali stuck", body: "It spins.\nPing @committee", page: "/ide/abc", userId: "u1", reply: "thanks", status: "new" };

test("issueFor: title, body, kind label, page and report id", () => {
  const issue = issueFor(report);
  assert.deepEqual(issue.labels, ["bug"]);
  assert.match(issue.body, /It spins\./);
  assert.match(issue.body, /`\/ide`/);
  assert.match(issue.body, /5f0c/);
  assert.equal(issueFor({ ...report, kind: "idea", page: null }).labels[0], "idea");
  assert.doesNotMatch(issueFor({ ...report, page: null }).body, /Page/);
});

test("issueFor: nothing about the sender, and @mentions can't ping anyone", () => {
  const issue = issueFor(report);
  const text = issue.title + issue.body;
  assert.doesNotMatch(text, /u1|thanks/);
  assert.doesNotMatch(text, /@\w/);
  assert.match(issue.title, /@​ali/);
  const coach = issueFor({ ...report, page: "/coach/ali?handle=ali" }).body;
  assert.match(coach, /`\/coach`/);
  assert.doesNotMatch(coach, /ali/);
});
