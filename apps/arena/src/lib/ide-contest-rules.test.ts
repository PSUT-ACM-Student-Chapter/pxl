import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyEvent,
  compressAuditArchive,
  computeCodeSimilarity,
  decompressAuditArchive,
  DEFAULT_IDE_CONTEST_RESTRICTIONS,
  evaluateParticipantAudit,
  findSimilarFinalCodes,
  isRealContestFile,
  normalizeIdeRestrictions,
  type ArchivedAuditBundle,
} from "./ide-contest-rules";

test("normal contest workflow stays green", () => {
  const res = evaluateParticipantAudit([
    { type: "session_join" },
    { type: "template_insert", meta: { templateName: "C++ Fast IO", chars: 450 } },
    { type: "tab_switch", meta: { awayMs: 12_000 } },
    { type: "tab_switch", meta: { awayMs: 8_000 } },
    { type: "internal_paste", meta: { chars: 180, lines: 8 } },
    { type: "code_run" },
    { type: "code_run" },
  ]);
  assert.equal(res.verdict, "green");
  assert.equal(res.score, 0);
  assert.equal(res.runCount, 2);
});

test("tab switching alone never turns an honest student red", () => {
  const switches = Array.from({ length: 40 }, () => ({ type: "tab_switch" as const, meta: { awayMs: 5_000 } }));
  const res = evaluateParticipantAudit(switches);
  assert.equal(res.verdict, "green");
  assert.ok(res.score <= 20, `expected <= 20, got ${res.score}`);
});

test("external paste right after tab switch is flagged heavily", () => {
  const res = evaluateParticipantAudit([
    { type: "tab_switch", meta: { awayMs: 22_000 } },
    { type: "external_paste", meta: { chars: 320, lines: 14, blurGapMs: 3_500, snippet: "int main() { ... }" } },
  ]);
  assert.equal(res.verdict, "red");
  assert.ok(res.score >= 55);
  assert.equal(res.blurCorrelatedPastes, 1);
  assert.ok(res.reasons.some((r) => r.includes("external paste")));
});

test("cross-tab PXL IDE paste is flagged as yellow/red depending on size", () => {
  const single = evaluateParticipantAudit([
    { type: "cross_tab_ide_paste", meta: { chars: 150, lines: 6 } },
  ]);
  assert.equal(single.verdict, "yellow");
  assert.ok(single.score >= 30);

  const repeated = evaluateParticipantAudit([
    { type: "cross_tab_ide_paste", meta: { chars: 150, lines: 6 } },
    { type: "cross_tab_ide_paste", meta: { chars: 180, lines: 7 } },
  ]);
  assert.equal(repeated.verdict, "red");
});

test("multi-device token sharing flags immediately", () => {
  const res = evaluateParticipantAudit([{ type: "code_run" }], { deviceCount: 2 });
  assert.equal(res.verdict, "yellow");
  assert.ok(res.reasons[0].includes("2 devices"));

  const res3 = evaluateParticipantAudit([{ type: "code_run" }], { deviceCount: 3 });
  assert.equal(res3.verdict, "red");
});

test("code burst (non-clipboard injection) and upload attempts score properly", () => {
  const burst = classifyEvent({ type: "code_burst", meta: { chars: 240, lines: 10 } });
  assert.equal(burst.severity, "critical");
  assert.ok(burst.points >= 35);

  const combined = evaluateParticipantAudit([
    { type: "upload_attempt", meta: { fileName: "sol.cpp" } },
    { type: "code_burst", meta: { chars: 240, lines: 10 } },
  ]);
  assert.equal(combined.verdict, "red");
});

test("gzip archive round-trips cleanly and compresses", () => {
  const summary = evaluateParticipantAudit([
    { type: "external_paste", meta: { chars: 160, lines: 7, blurGapMs: 2000 } },
  ]);
  const bundle: ArchivedAuditBundle = {
    v: 1,
    sessionId: "00000000-0000-0000-0000-000000000001",
    title: "Weekly Contest #12",
    archivedAt: "2026-11-28T00:00:00.000Z",
    participants: Array.from({ length: 10 }, (_, i) => ({
      userId: `u-${i}`,
      handle: `student_${i}`,
      name: `Student ${i}`,
      email: `s${i}@std.psut.edu.jo`,
      deviceCount: 1,
      joinedAt: "2026-11-28T00:00:00.000Z",
      lastSeenAt: "2026-11-28T01:00:00.000Z",
      score: summary.score,
      verdict: summary.verdict,
      summary,
      reviewStatus: "pending",
      reviewNote: null,
      events: [
        {
          type: "external_paste",
          severity: "high",
          points: 40,
          meta: { chars: 160, lines: 7, blurGapMs: 2000 },
          at: "2026-11-28T00:15:00.000Z",
        },
      ],
    })),
  };
  const { payloadGzip, rawBytes, compressedBytes } = compressAuditArchive(bundle);
  assert.ok(compressedBytes < rawBytes, `expected compressed (${compressedBytes}) < raw (${rawBytes})`);
  const decoded = decompressAuditArchive(payloadGzip);
  assert.deepEqual(decoded, bundle);
});

test("isRealContestFile rejects trivial stubs and accepts real solutions", () => {
  assert.equal(isRealContestFile(""), false);
  assert.equal(isRealContestFile("#include <bits/stdc++.h>\nint main(){}"), false);
  assert.equal(
    isRealContestFile(
      `#include <bits/stdc++.h>
using namespace std;
int main() {
  int n; cin >> n;
  vector<int> a(n);
  for (int i = 0; i < n; i++) cin >> a[i];
  sort(a.begin(), a.end());
  cout << a.back() - a.front() << "\\n";
}`,
    ),
    true,
  );
});

test("computeCodeSimilarity catches renamed variables & comments, rejects unrelated code", () => {
  const solA = `#include <bits/stdc++.h>
using namespace std;
int main() {
  int n; cin >> n;
  vector<long long> arr(n);
  for (int i = 0; i < n; i++) cin >> arr[i];
  sort(arr.begin(), arr.end());
  long long total = 0;
  for (int i = 0; i < n; i++) total += arr[i] * (i + 1);
  cout << total << "\\n";
  return 0;
}`;
  const solB = `// completely different comments!
#include <bits/stdc++.h>
using namespace std;
int main() {
  int count; cin >> count;
  vector<long long> nums(count);
  for (int idx = 0; idx < count; idx++) cin >> nums[idx];
  sort(nums.begin(), nums.end());
  long long answer = 0;
  for (int idx = 0; idx < count; idx++) answer += nums[idx] * (idx + 1);
  cout << answer << "\\n";
  return 0;
}`;
  const unrelated = `#include <bits/stdc++.h>
using namespace std;
int gcd_rec(int x, int y) { return y == 0 ? x : gcd_rec(y, x % y); }
int main() {
  string s; cin >> s;
  map<char, int> freq;
  for (char c : s) freq[c]++;
  int best = 0;
  for (auto &[k, v] : freq) best = gcd_rec(best, v);
  if (best > 1) cout << "YES\\n"; else cout << "NO\\n";
}`;

  const simSame = computeCodeSimilarity(solA, solB);
  assert.ok(simSame >= 95, `expected renamed clone >= 95%, got ${simSame}%`);
  const simDiff = computeCodeSimilarity(solA, unrelated);
  assert.ok(simDiff < 45, `expected unrelated code < 45%, got ${simDiff}%`);

  const pairs = findSimilarFinalCodes([
    { userId: "u1", handle: "alice", name: "Alice", fileName: "A.cpp", language: "cpp", code: solA },
    { userId: "u1", handle: "alice", name: "Alice", fileName: "A_copy.cpp", language: "cpp", code: solA },
    { userId: "u2", handle: "bob", name: "Bob", fileName: "A.cpp", language: "cpp", code: solB },
    { userId: "u3", handle: "carol", name: "Carol", fileName: "A.cpp", language: "cpp", code: unrelated },
    { userId: "u4", handle: "dave", name: "Dave", fileName: "A.py", language: "python", code: solA },
  ]);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].userA.handle, "alice");
  assert.equal(pairs[0].userB.handle, "bob");
  assert.ok(pairs[0].similarity >= 95);
});

test("normalizeIdeRestrictions fills missing fields from defaults and preserves overrides", () => {
  assert.deepEqual(normalizeIdeRestrictions(null), DEFAULT_IDE_CONTEST_RESTRICTIONS);
  assert.deepEqual(
    normalizeIdeRestrictions({ disableShare: false, disableExternalPaste: true, disableDownload: true }),
    {
      disableShare: false,
      disableUpload: true,
      disableDownload: true,
      disableTemplates: false,
      disableExternalPaste: true,
      disablePresent: false,
    },
  );
});
