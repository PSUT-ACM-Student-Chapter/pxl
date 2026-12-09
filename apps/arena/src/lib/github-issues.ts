// /admin → FEEDBACK: an admin turns a help report into a GitHub issue. Only the
// report's own words go out, never who sent it.

const env = (k: string) => process.env[k]?.trim() || undefined;
// GITHUB_ISSUES_REPO only exists for local testing against a throwaway repo.
const REPO = () => env("GITHUB_ISSUES_REPO") ?? env("GITHUB_OPS_REPO") ?? "PSUT-ACM-Student-Chapter/pxl";
const API_BASE = () => env("GITHUB_API_BASE") ?? "https://api.github.com";
const issueToken = () => env("GITHUB_ISSUES_TOKEN") ?? env("GITHUB_OPS_TOKEN");

export const githubIssuesConfigured = () => Boolean(issueToken());

// A zero-width space after "@" so a member's text can't ping GitHub users.
export const noPings = (s: string) => s.replace(/@(?=\w)/g, "@​");

/** The issue for a report: title, body, page and report id, labeled bug or idea. */
export function issueFor(f: { id: string; kind: "idea" | "bug"; title: string; body: string; page: string | null }) {
  const lines = [noPings(f.body), "", "---"];
  // Only the first part of the path: /coach/<handle> or ?handle=… would say who sent it.
  if (f.page) lines.push(`Page: \`${f.page.replace(/^(\/[^/?#]*).*/, "$1")}\``);
  lines.push(`Arena help report \`${f.id}\` (opened from /admin → FEEDBACK).`);
  return { title: noPings(f.title), body: lines.join("\n"), labels: [f.kind] };
}

/** Create the issue and return its URL. Errors say only the status, never the token. */
export async function openIssue(issue: { title: string; body: string; labels?: string[] }) {
  const token = issueToken();
  if (!token) throw new Error("GitHub token is not configured");
  const res = await fetch(`${API_BASE()}/repos/${REPO()}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "PXL Arena (https://arena.psutacm.com, 1)",
    },
    body: JSON.stringify(issue),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return ((await res.json()) as { html_url: string }).html_url;
}
