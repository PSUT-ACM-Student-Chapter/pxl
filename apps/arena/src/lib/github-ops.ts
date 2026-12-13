// GitHub Actions & repo ops triggered from the Discord ops panel.
// Uses GITHUB_OPS_TOKEN (falls back to GITHUB_ISSUES_TOKEN if that PAT also has Actions/Variables scopes).

import { noPings } from "./github-issues";

export type OpsWorkflow = "arena-prod.yml" | "arena-backup.yml" | "arena-sync.yml";

const env = (k: string) => process.env[k]?.trim() || undefined;
const REPO = () => env("GITHUB_OPS_REPO") ?? env("GITHUB_ISSUES_REPO") ?? "PSUT-ACM-Student-Chapter/pxl";
const API_BASE = () => env("GITHUB_API_BASE") ?? "https://api.github.com";
const opsToken = () => env("GITHUB_OPS_TOKEN") ?? env("GITHUB_ISSUES_TOKEN");

export const githubOpsConfigured = () => Boolean(opsToken());
export const repoUrl = () => `https://github.com/${REPO()}`;
export const workflowRunsUrl = (workflow: OpsWorkflow) => `${repoUrl()}/actions/workflows/${workflow}`;

async function ghFetch(path: string, init: { method?: string; body?: unknown } = {}) {
  const token = opsToken();
  if (!token) throw new Error("GITHUB_OPS_TOKEN is not configured");
  return fetch(`${API_BASE()}/repos/${REPO()}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "PXL Arena (https://arena.psutacm.com, 1)",
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
}

/** Dispatch a workflow_dispatch run on `main`. Returns the workflow's Actions URL. */
export async function dispatchWorkflow(workflow: OpsWorkflow, inputs?: Record<string, string | boolean>) {
  const stringInputs = inputs
    ? Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, String(v)]))
    : undefined;
  const res = await ghFetch(`/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    body: { ref: "main", ...(stringInputs ? { inputs: stringInputs } : {}) },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return workflowRunsUrl(workflow);
}

/** Whether the ARENA_PROD_PAUSED repo variable is set to "true". Missing variable = false. */
export async function getProdPaused(): Promise<boolean> {
  const res = await ghFetch("/actions/variables/ARENA_PROD_PAUSED");
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const data = (await res.json()) as { value?: string };
  return data.value === "true";
}

/** Set the ARENA_PROD_PAUSED repo variable (creates it if it doesn't exist yet). */
export async function setProdPaused(paused: boolean): Promise<void> {
  const value = paused ? "true" : "false";
  const patch = await ghFetch("/actions/variables/ARENA_PROD_PAUSED", {
    method: "PATCH",
    body: { name: "ARENA_PROD_PAUSED", value },
  });
  if (patch.ok) return;
  if (patch.status === 404) {
    const create = await ghFetch("/actions/variables", {
      method: "POST",
      body: { name: "ARENA_PROD_PAUSED", value },
    });
    if (create.ok) return;
    throw new Error(`GitHub answered ${create.status}`);
  }
  throw new Error(`GitHub answered ${patch.status}`);
}

export type ProdAhead =
  | { missing: true }
  | {
      missing: false;
      aheadBy: number;
      commits: { sha: string; message: string }[];
      compareUrl: string;
    };

const SYNC_MERGE_RE = /^Merge (?:remote-tracking )?branch ['"]?(?:origin\/)?main['"]? into /i;

/**
 * Extract a human-readable single-line title from a git commit message.
 * For GitHub PR merge commits ("Merge pull request #N from ...\n\n<PR title>"),
 * uses the actual PR title from the body instead of the raw branch name.
 */
export function commitTitle(raw: string, maxLen = 80): string {
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const first = lines[0] ?? "";
  let title = first;
  const prMatch = first.match(/^Merge pull request (#\d+)\b/i);
  if (prMatch) {
    const bodyTitle = lines.slice(1).find((l) => l.length > 0);
    if (bodyTitle) title = `${prMatch[1]} · ${bodyTitle}`;
  }
  if (!title) return "(no title)";
  return title.length > maxLen ? `${title.slice(0, maxLen - 1)}…` : title;
}

/** Commits on `main` not yet on `arena-prod`. Returns `{ missing: true }` on 404 (no `arena-prod` branch yet). */
export async function compareProdAhead(): Promise<ProdAhead> {
  // per_page=100 so slice(-5) gets the newest 5 commits rather than the oldest 5.
  const res = await ghFetch("/compare/arena-prod...main?per_page=100");
  if (res.status === 404) return { missing: true };
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const data = (await res.json()) as {
    ahead_by?: number;
    html_url?: string;
    commits?: { sha?: string; commit?: { message?: string } }[];
  };
  const all = data.commits ?? [];
  const meaningful = all.filter((c) => !SYNC_MERGE_RE.test((c.commit?.message ?? "").trim()));
  const pool = meaningful.length > 0 ? meaningful : all;
  const commits = pool.slice(-5).reverse().map((c) => ({
    sha: (c.sha ?? "").slice(0, 7),
    message: commitTitle(c.commit?.message ?? ""),
  }));
  return {
    missing: false,
    aheadBy: data.ahead_by ?? 0,
    commits,
    compareUrl: data.html_url ?? `${repoUrl()}/compare/arena-prod...main`,
  };
}

export type WorkflowRunSummary = {
  status: string;
  conclusion: string | null;
  createdAt: string;
  url: string;
  headSha?: string;
  headTitle?: string;
};

/** Latest run of a workflow, or null if none exist. */
export async function latestWorkflowRun(workflow: OpsWorkflow): Promise<WorkflowRunSummary | null> {
  const res = await ghFetch(`/actions/workflows/${workflow}/runs?per_page=1`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const data = (await res.json()) as {
    workflow_runs?: {
      status?: string;
      conclusion?: string | null;
      created_at?: string;
      html_url?: string;
      head_sha?: string;
      head_commit?: { message?: string } | null;
    }[];
  };
  const run = data.workflow_runs?.[0];
  if (!run) return null;
  const headSha = run.head_sha ? run.head_sha.slice(0, 7) : undefined;
  const headTitle = run.head_commit?.message ? commitTitle(run.head_commit.message, 60) : undefined;
  return {
    status: run.status ?? "unknown",
    conclusion: run.conclusion ?? null,
    createdAt: run.created_at ?? "",
    url: run.html_url ?? workflowRunsUrl(workflow),
    ...(headSha ? { headSha } : {}),
    ...(headTitle ? { headTitle } : {}),
  };
}

/** Build a GitHub issue payload from the Discord modal. Neutralizes @mentions. */
export function issueFromDiscord(input: { title: string; body: string; kind: "bug" | "idea"; author: string }) {
  const title = noPings(input.title.trim());
  const body = [noPings(input.body.trim()), "", "---", `Opened from Discord by ${noPings(input.author)}.`].join("\n");
  return { title, body, labels: [input.kind] };
}
