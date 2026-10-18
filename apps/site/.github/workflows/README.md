# .github/workflows/

GitHub Actions workflows. See them run under the repo's **Actions** tab.

## `ci.yml`: check every push, deploy `main`

| Job | Runs on | Steps |
| --- | --- | --- |
| `check` | every push to any branch, and "Run workflow" | `npm ci` → `npm run lint` → `npm run typecheck` |
| `deploy` | only `main`, after `check` passes | `vercel deploy --prod` with the Vercel CLI |

- A new push to a branch cancels that branch's older run. On `main` a running deploy is never cancelled: if several
  merges land at once, the newest waits for it and deploys last.
- **Redeploy by hand:** Actions → CI → Run workflow → branch `main`.
- Vercel builds the uploaded code itself, so a failed build there leaves the previous version live.

### Why deploy from Actions?

The repo is a private repo in the `PSUT-ACM-Student-Chapter` organization. Vercel's free Hobby plan can't
auto-deploy those, and it blocks deploys of commits by people outside the Vercel team. Deploying with a token from
Actions avoids both, so any org member with write access can merge and have it go live.

### Secret and IDs

| Name | Where | What |
| --- | --- | --- |
| `VERCEL_TOKEN` | Repo secret (Settings → Secrets and variables → Actions) | A Vercel access token for the team that owns the project. **Expires**: renew it at https://vercel.com/account/settings/tokens and update it with `gh secret set VERCEL_TOKEN -R PSUT-ACM-Student-Chapter/psutacm-site`. The same token is used by `pxl-arena` and `pxl-reviews` |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Written in `ci.yml` | Which Vercel team/project to deploy to. Not secret. Change them only if the project moves to another Vercel team (`vercel link` writes the new ones to `.vercel/project.json`) |
