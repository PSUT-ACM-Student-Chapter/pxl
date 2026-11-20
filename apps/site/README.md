# psutacm.com

The landing page of the **ACM PSUT Student Chapter** (Princess Sumaya University for Technology, Amman), live at
**https://psutacm.com**. It introduces the chapter, its programs, results, history and committees, and links to the
chapter's two apps, which share the same PXL pixel-art style:

- [PXL Arena](https://arena.psutacm.com): Codeforces scoreboards, duels and contests (repo `pxl-arena`).
- [PXL Reviews](https://reviews.psutacm.com): anonymous lecture reviews (repo `pxl-reviews`).

Its content was carried over from the chapter's previous website, [psutsc.acm.org](https://psutsc.acm.org/), which is
hosted by ACM and can't be changed from here.

This README is the handbook for whoever looks after the site next. **If you only want to update the
committee, timeline or other content, jump to [Updating content each year](#updating-content-each-year).**

## Contents

- [Stack](#stack)
- [How the page is built](#how-the-page-is-built)
- [Repo map](#repo-map)
- [Run it locally](#run-it-locally)
- [Making a change (branch → PR → merge → live)](#making-a-change-branch--pr--merge--live)
- [Deploys and CI](#deploys-and-ci)
- [Security headers](#security-headers)
- [Domain and DNS](#domain-and-dns)
- [Accounts and hand-over checklist](#accounts-and-hand-over-checklist)
- [Updating content each year](#updating-content-each-year)
- [Troubleshooting](#troubleshooting)

## Stack

| Part | What | Version |
| --- | --- | --- |
| Framework | [Next.js](https://nextjs.org) App Router, TypeScript | `next` 16.3.8 |
| UI | React | 19.2.8 |
| Styling | Tailwind CSS v4 (theme tokens in `src/app/globals.css`) | 4 |
| Fonts | Press Start 2P (pixel titles), VT323 (terminal text), IBM Plex Mono (body), self-hosted by `next/font` | |
| Data | None. All content is in `src/data/`, plus a live read of the Arena's public contest calendar | |
| Hosting | Vercel, Hobby (free) plan | |
| CI / deploys | GitHub Actions (`.github/workflows/site.yml` (repo root)) | Node 24 |
| Domain | `psutacm.com`, registered at Porkbun | |

There is **no database, no login and no secrets** in this repo. That keeps it cheap, fast and hard to break.

> **Note for coding agents and new devs:** Next.js 16 changed some APIs. Check `node_modules/next/dist/docs/`
> before relying on older Next.js knowledge (see `AGENTS.md`).

## How the page is built

The whole site is **one page**, `src/app/page.tsx`, prerendered as static HTML and served from Vercel's CDN.
It renders these sections in order. Each one is a component in `src/components/sections/`:

| # | Section | Component | Anchor | Content comes from |
| --- | --- | --- | --- | --- |
| 1 | Hero, stats bar, highlights ticker | `Hero.tsx` | | `STATS`, `TICKER` in `src/data/site.ts` |
| 2 | Who we are | `About.tsx` | `#about` | `STORY`, `MISSION` in `site.ts` |
| 3 | What we do | `Programs.tsx` | `#programs` | `PROGRAMS` in `site.ts` |
| 4 | Our apps + next rounds | `Apps.tsx` | `#apps` | the Arena's calendar feed (below) |
| 5 | Hall of fame | `HallOfFame.tsx` | `#fame` | `HIGH_SCORES` in `src/data/timeline.ts`, photos in `public/photos/` |
| 6 | Our story | `Story.tsx` → `Storyline.tsx` | `#story` | `TIMELINE` in `timeline.ts` |
| 7 | Committee | `Team.tsx` → `Committees.tsx` | `#team` | `src/data/committees.json`, `public/committee/` |
| 8 | Contest archive | `ContestArchive.tsx` | `#archive` | `src/data/contests.json` |
| 9 | Join + FAQ | `Join.tsx` | `#join` | `FAQ` and `SOCIAL` in `site.ts` |
| 10 | Say hi | `Contact.tsx` | `#contact` | `SOCIAL`, `MAP_URL` in `site.ts` |

The header, footer and `<head>` metadata (title, description, social preview image) are in `src/app/layout.tsx`.

**"Next rounds" is live.** `src/lib/upcoming.ts` downloads `https://arena.psutacm.com/api/contests.ics` (the Arena's
public calendar of Codeforces, AtCoder and PSUT Mini Div rounds) and shows the next five. The page has
`revalidate = 900`, so Vercel rebuilds it in the background at most every 15 minutes. Two safety rules:

- If the Arena is down or takes more than 5 seconds, the list is simply empty, and the page still works.
- Links from the feed are only used if they are `https://` links to `codeforces.com`, `atcoder.jp` or
  `arena.psutacm.com` (`safeUrl` in `upcoming.ts`). Titles are cut to 120 characters. So even a tampered feed can't
  inject a bad link.

Everything else is static: change a data file, merge, and the site is rebuilt with the new content.

## Repo map

| Path | What's in it |
| --- | --- |
| [`src/`](src/README.md) | All the code and content |
| [`src/app/`](src/app/README.md) | The page, layout, global CSS, icons, `robots.txt` and `sitemap.xml` |
| [`src/components/`](src/components/README.md) | Reusable pieces (window, PXL mascot, cards) and the page sections |
| [`src/data/`](src/data/README.md) | **The content.** Edit these files to change what the site says |
| [`src/lib/`](src/lib/README.md) | The Arena calendar reader |
| [`public/`](public/README.md) | Photos, logos and `security.txt`, served as-is |
| [`.github/workflows/`](../../.github/workflows/README.md) | CI: checks every push, deploys `main` |
| `next.config.ts` | Security headers (CSP etc.), see [Security headers](#security-headers) |
| `package.json` | Dependencies and scripts |
| `AGENTS.md`, `CLAUDE.md` | Notes for AI coding agents |
| `eslint.config.mjs`, `postcss.config.mjs`, `tsconfig.json` | Tooling config, rarely needs changes |

## Run it locally

You need [Node.js](https://nodejs.org) 24 (or 22+) and git.

```bash
git clone https://github.com/PSUT-ACM-Student-Chapter/psutacm-site.git
cd psutacm-site
npm install
npm run dev            # http://localhost:3000, reloads as you edit
```

Before you push, run the same checks CI runs:

```bash
npm run lint           # ESLint
npm run typecheck      # generates Next's route types, then tsc --noEmit
npm run build          # optional: a full production build
```

No `.env` file is needed. The site has no secrets.

## Making a change (branch → PR → merge → live)

1. Create a branch: `git checkout -b update-committee-2026`.
2. Make the change, check it with `npm run dev`, then commit and push the branch.
3. GitHub Actions checks the branch (lint + types). The result shows on the commit and on the pull request.
4. Open a pull request into `main` and ask another committee member to look at it.
5. **Merge.** The CI workflow checks `main` again and deploys it. The site updates about 1–2 minutes after the merge.

Small content fixes can also be made straight in GitHub's web editor (pencil icon on a file → "Commit changes" →
choose "create a new branch" → open the pull request).

If a deploy fails, the live site keeps serving the previous version, so a bad merge can't take the site down.
Fix forward with another PR, or use **Instant Rollback** in the Vercel dashboard.

## Deploys and CI

Everything is in [`.github/workflows/site.yml` (repo root)](../../.github/workflows/README.md):

| Event | What runs |
| --- | --- |
| Push to any branch | `check` job: `npm ci`, `npm run lint`, `npm run typecheck` |
| Push or merge to `main` | `check`, then `deploy`: `vercel deploy --prod` with the Vercel CLI |
| "Run workflow" button (Actions tab) | Same as a push to the chosen branch. On `main` it redeploys |

**Why GitHub Actions and not Vercel's own GitHub integration?** The repo is private and owned by the
`PSUT-ACM-Student-Chapter` GitHub organization. Vercel's free Hobby plan can't auto-deploy private repos owned by an
organization, and it also blocks deploys from commits by people who aren't on the Vercel team. Uploading with the
Vercel CLI from Actions avoids both, so **any member with write access can merge and the site updates**. Vercel still
builds the code itself.

The workflow needs one **repository secret**, `VERCEL_TOKEN` (Settings → Secrets and variables → Actions). It's a
Vercel access token for the Vercel team that owns the project. The Vercel team and project IDs are written in the
workflow file itself; they aren't secret.

**The token expires.** The current one was created in October 2026; check its expiry date at
https://vercel.com/account/settings/tokens and put it in the committee calendar. When deploys start failing with an
authentication error, create a new token there (scope: the team that owns the `psutacm-site` project) and replace the secret:

```bash
gh secret set VERCEL_TOKEN -R PSUT-ACM-Student-Chapter/psutacm-site   # paste the token when asked
```

The same token is also used by the `pxl-arena` and `pxl-reviews` repos, so update it there too.

## Security headers

`next.config.ts` sends strict security headers on every response:

- a **Content Security Policy** that only allows scripts, styles, images, fonts and connections from this site
  itself (`'self'`), and blocks forms, plugins and being shown inside another site's frame;
- HSTS (always HTTPS, including subdomains), `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, and a
  `Permissions-Policy` that turns off camera, microphone, location and payments;
- `X-Powered-By` is turned off.

`'unsafe-inline'` is allowed for scripts and styles because the page is static, so Next.js can't use per-request
nonces. That's acceptable because nothing a visitor or a third party controls is ever rendered as HTML (the
reasoning is written at the top of `next.config.ts`).

**If you add something from another website** (an embedded YouTube video, a Google Form, an analytics script, an image
hosted elsewhere, a web font from a CDN), the browser will block it until you add that origin to the matching
directive in `next.config.ts`, e.g. `img-src 'self' data: https://i.ytimg.com` or `frame-src https://www.youtube.com`.
Add the narrowest origin that works, never `*`. Prefer putting files in `public/` instead. After the change, open
the site and check the browser console for "Refused to load" errors.

Security reports go to the contacts in `public/.well-known/security.txt`.

## Domain and DNS

`psutacm.com` is registered at **Porkbun**, and the DNS records are managed there:

| Name | Type | Points to | Used by |
| --- | --- | --- | --- |
| `psutacm.com` (apex) | A | `216.198.79.1` and `64.29.17.1` | this site on Vercel |
| `www` | CNAME | Vercel (`ef40077a8fc752e1.vercel-dns-017.com`) | Vercel redirects `www.psutacm.com` to `psutacm.com` |
| `arena` | CNAME | Vercel | PXL Arena |
| `reviews` | CNAME | Vercel | PXL Reviews |
| apex | MX | `fwd1.porkbun.com`, `fwd2.porkbun.com` | Porkbun email forwarding |
| apex | TXT | `v=spf1 include:_spf.porkbun.com ~all` | SPF for the forwarded mail |

Vercel issues and renews the HTTPS certificates automatically. In the Vercel project the domains are under
Settings → Domains. Still recommended: a `_dmarc` TXT record `v=DMARC1; p=reject;` (stops others sending mail as
`@psutacm.com`), and **auto-renew + domain lock** turned on at Porkbun. If the domain lapses, all three sites go down.

## Accounts and hand-over checklist

The site depends on these accounts. Each new president or technical lead should check they have access, and the
outgoing one should hand it over **before** they graduate:

- [ ] **GitHub:** owner of the `PSUT-ACM-Student-Chapter` organization. New committee members get added to the org
      and to a team with write access to this repo.
- [ ] **Vercel:** member of the Vercel team that owns the `psutacm-site`, `pxl-arena` and `pxl-reviews` projects
      (currently a personal Hobby team; moving it to a club-owned account is recommended).
- [ ] **Porkbun:** login for the `psutacm.com` domain, with auto-renew on and a payment method that won't expire.
- [ ] **`VERCEL_TOKEN`** secret: note its expiry date in the committee calendar.
- [ ] **`security.txt`** expiry (see below).
- [ ] Social accounts linked from the site (`SOCIAL` in `src/data/site.ts`).

## Updating content each year

All content lives in [`src/data/`](src/data/README.md) and [`public/`](public/README.md). You don't need to touch any
component to update it. Make the change on a branch, check it with `npm run dev`, then open a PR (see
[Making a change](#making-a-change-branch--pr--merge--live)).

### New committee

1. **Member photos:** square JPGs, **320 × 320 px**, named `public/committee/{year}-{first}-{last}.jpg` in lower-case
   with dashes, e.g. `public/committee/2026-sara-haddad.jpg`. Crop to the face; keep each file small (under ~60 KB).
   On a Mac: `sips -Z 320 photo.jpg` after cropping square.
2. **Group photo:** a wide JPG, about **1368 × 600 px**, saved as `public/photos/committee-{year}.jpg`
   (e.g. `committee-2026.jpg`), plus a WebP copy next to it, which is what the page shows (about half the size):
   `cwebp -q 80 committee-2026.jpg -o committee-2026.webp` (`brew install webp`). The Team section picks it by year.
3. **`src/data/committees.json`:** add a new object **at the end** of the list. The last entry is always shown as
   the current committee; all earlier ones move to PAST_COMMITTEES.LOG automatically.

   ```json
   {
     "year": 2026,
     "members": [
       { "name": "Sara Haddad", "role": "President", "photo": "/committee/2026-sara-haddad.jpg", "linkedin": "https://www.linkedin.com/in/..." },
       { "name": "Omar Khaled", "role": "Vice President" }
     ]
   }
   ```

   `photo` and `linkedin` are optional. Without a photo the card shows initials; without LinkedIn it isn't a link.
   `year` is the year the term **starts**, so `2026` shows as "2026–27".

### New story year (timeline)

In `src/data/timeline.ts`, add a year **at the top** of `TIMELINE` (newest first). Its moments are also newest
first:

```ts
{
  year: 2026,
  moments: [
    { month: "October", star: true, title: "JCPC champions", text: "Team “X” won the JCPC.", list: ["1st: Team X", "5th: Team Y"] },
    { month: "May", title: "Coding Marathon XIII", text: "…", photo: "/photos/marathon-2026.webp" },
  ],
},
```

`star: true` marks a highlight (★). `list` and `photo` are optional. Photos go in `public/photos/` as WebP (about
1368 × 600; `cwebp -q 80 photo.jpg -o photo.webp`).

### Hall of fame

`HIGH_SCORES` in `src/data/timeline.ts`: one row per result (`rank`, `who`, `what`, `year`). The first row is shown
in amber, so keep the best result first. Big results can also go in `TICKER` and `STATS` in `src/data/site.ts`.

### Contest archive

Add an entry to `src/data/contests.json`:

```json
{ "section": "Marathons", "name": "PSUT Coding Marathon XIII", "year": "2026", "url": "https://codeforces.com/..." }
```

`section` must be exactly one of `Marathons`, `Mini Marathons`, `Contests`, `Groups`. `year` is a string, and `""`
means no year (listed last). The first "PSUT " in a name is left out on the page. Each `url` must be unique.

### Stats, ticker, programs, FAQ, social links

All in `src/data/site.ts`, as plain lists. Keep `STATS` at four items (it's a 4-column grid), and keep Instagram
first in `SOCIAL` (the "Follow us" step links to the first entry).

### security.txt (once a year)

`public/.well-known/security.txt` has an `Expires:` line (currently `2027-10-17`). Before it passes, set it to about
a year ahead and check the contacts are still right.

### Before you merge

Run `npm run dev` and look at the section you changed on a phone-sized window too. `npm run lint` and
`npm run typecheck` catch most typos in the data files, e.g. a missing comma or quote.

## Troubleshooting

| Problem | Likely cause |
| --- | --- |
| CI check fails on `typecheck` or `lint` | A typo in a data file, often a missing comma, quote or bracket. The log names the file and line |
| Deploy job fails with an auth/token error | `VERCEL_TOKEN` expired or was deleted. See [Deploys and CI](#deploys-and-ci) |
| Deploy succeeded but the site didn't change | Hard-refresh (Cmd/Ctrl + Shift + R). Check the latest deployment under Vercel → Deployments |
| "Next rounds" is empty | The Arena is down or has no upcoming contests. The page still works and refreshes within 15 minutes |
| An image or embed doesn't show, console says "Refused to load" | The CSP blocks other origins. See [Security headers](#security-headers) |
| A committee photo is missing | The `photo` path in `committees.json` doesn't match the file name in `public/committee/` (case matters) |
| The site is down for everyone | Check the domain hasn't expired at Porkbun and the DNS records above are unchanged |
