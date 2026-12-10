import assert from "node:assert/strict";
import test from "node:test";
import { commitTitle, compareProdAhead, dispatchWorkflow, getProdPaused, issueFromDiscord, latestWorkflowRun, setProdPaused } from "./github-ops";

test("commitTitle: extracts PR title from GitHub merge commits and truncates cleanly", () => {
  assert.equal(
    commitTitle("Merge pull request #289 from PSUT-ACM-Student-Chapter/user_click_heatmap_metrics\n\nfeat(arena,ide): add PostHog heatmaps"),
    "#289 · feat(arena,ide): add PostHog heatmaps",
  );
  assert.equal(commitTitle("Merge pull request #42 from org/branch"), "Merge pull request #42 from org/branch");
  assert.equal(commitTitle("fix(arena): handle edge case\n\nbody details"), "fix(arena): handle edge case");
  assert.equal(commitTitle(""), "(no title)");
  assert.equal(commitTitle("a".repeat(100), 10), "aaaaaaaaa…");
});

test("issueFromDiscord: formats title, body, label and neutralizes @mentions", () => {
  const issue = issueFromDiscord({ title: "Fix @admin crash", body: "Ping @everyone please", kind: "bug", author: "@ali" });
  assert.deepEqual(issue.labels, ["bug"]);
  assert.doesNotMatch(issue.title + issue.body, /@\w/);
  assert.match(issue.body, /Opened from Discord by @​ali\./);
});

async function withMockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  fn: () => Promise<void>,
) {
  const prevFetch = globalThis.fetch;
  const prevToken = process.env.GITHUB_OPS_TOKEN;
  const prevRepo = process.env.GITHUB_OPS_REPO;
  process.env.GITHUB_OPS_TOKEN = "ghp_secret_token_never_leak";
  process.env.GITHUB_OPS_REPO = "org/repo";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init)) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.GITHUB_OPS_TOKEN;
    else process.env.GITHUB_OPS_TOKEN = prevToken;
    if (prevRepo === undefined) delete process.env.GITHUB_OPS_REPO;
    else process.env.GITHUB_OPS_REPO = prevRepo;
  }
}

test("dispatchWorkflow: posts ref=main with stringified inputs and returns runs URL", async () => {
  let seenUrl = "";
  let seenBody = "";
  await withMockFetch(
    (url, init) => {
      seenUrl = url;
      seenBody = String(init?.body ?? "");
      return new Response(null, { status: 204 });
    },
    async () => {
      const url = await dispatchWorkflow("arena-prod.yml", { force: true, skip_dev_health: false });
      assert.equal(url, "https://github.com/org/repo/actions/workflows/arena-prod.yml");
      assert.equal(seenUrl, "https://api.github.com/repos/org/repo/actions/workflows/arena-prod.yml/dispatches");
      assert.deepEqual(JSON.parse(seenBody), { ref: "main", inputs: { force: "true", skip_dev_health: "false" } });
    },
  );
});

test("dispatchWorkflow: error never leaks token", async () => {
  await withMockFetch(
    () => new Response("forbidden", { status: 403 }),
    async () => {
      await assert.rejects(() => dispatchWorkflow("arena-backup.yml"), (err: Error) => {
        assert.match(err.message, /403/);
        assert.doesNotMatch(err.message, /ghp_secret/);
        return true;
      });
    },
  );
});

test("getProdPaused: handles 404, true, and false", async () => {
  await withMockFetch(() => new Response(null, { status: 404 }), async () => {
    assert.equal(await getProdPaused(), false);
  });
  await withMockFetch(() => Response.json({ value: "true" }), async () => {
    assert.equal(await getProdPaused(), true);
  });
  await withMockFetch(() => Response.json({ value: "false" }), async () => {
    assert.equal(await getProdPaused(), false);
  });
});

test("setProdPaused: falls back to POST create when PATCH returns 404", async () => {
  const methods: string[] = [];
  await withMockFetch(
    (_url, init) => {
      methods.push(init?.method ?? "GET");
      if (init?.method === "PATCH") return new Response(null, { status: 404 });
      return new Response(null, { status: 201 });
    },
    async () => {
      await setProdPaused(true);
      assert.deepEqual(methods, ["PATCH", "POST"]);
    },
  );
});

test("compareProdAhead: handles 404 and slices newest 5 commits", async () => {
  await withMockFetch(() => new Response(null, { status: 404 }), async () => {
    assert.deepEqual(await compareProdAhead(), { missing: true });
  });
  await withMockFetch(
    () =>
      Response.json({
        ahead_by: 6,
        html_url: "https://github.com/org/repo/compare/arena-prod...main",
        commits: [1, 2, 3, 4, 5, 6].map((n) => ({ sha: `${n}abcdef1234`, commit: { message: `commit ${n}\nextra line` } })),
      }),
    async () => {
      const res = await compareProdAhead();
      assert.equal(res.missing, false);
      if (res.missing) return;
      assert.equal(res.aheadBy, 6);
      assert.equal(res.commits.length, 5);
      assert.equal(res.commits[0].sha, "6abcdef");
      assert.equal(res.commits[0].message, "commit 6");
    },
  );
});

test("latestWorkflowRun: parses run with head commit title or returns null when empty", async () => {
  await withMockFetch(() => Response.json({ workflow_runs: [] }), async () => {
    assert.equal(await latestWorkflowRun("arena-prod.yml"), null);
  });
  await withMockFetch(
    () =>
      Response.json({
        workflow_runs: [
          {
            status: "completed",
            conclusion: "success",
            created_at: "2026-12-07T00:00:00Z",
            html_url: "https://github.com/org/repo/actions/runs/1",
            head_sha: "a9b5bf9123456",
            head_commit: { message: "Merge pull request #280 from org/branch\n\nPrepopulate batch" },
          },
        ],
      }),
    async () => {
      const run = await latestWorkflowRun("arena-prod.yml");
      assert.deepEqual(run, {
        status: "completed",
        conclusion: "success",
        createdAt: "2026-12-07T00:00:00Z",
        url: "https://github.com/org/repo/actions/runs/1",
        headSha: "a9b5bf9",
        headTitle: "#280 · Prepopulate batch",
      });
    },
  );
});
