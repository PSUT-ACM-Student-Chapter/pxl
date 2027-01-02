# PXL IDE for Codeforces (Chrome extension)

Adds a **PXL IDE** button next to the **Examples** heading on Codeforces problem pages. It opens [PXL IDE](https://ide.psutacm.com) with a file
for the problem and all its sample tests, ready for **Run all samples**.

It also **blurs the problem's rating and topics** so they don't spoil it. Press one to show just that one, or the PXL
icon beside **Problem tags** to show or hide them all, until the page is refreshed. Blurring is on by default; switch it off from the extension's icon in Chrome's toolbar.

The toolbar menu also has:
- **Open** the current problem in PXL IDE, or just the IDE on any other page.
- **Duel this problem** (press it, then type a handle) and **Gitgud this problem**: the Arena opens with the problem filled
  in. Both need one more press there, so a link alone never starts anything. Away from a problem, and on gym or group
  problems, they just open those pages.
- A **timer** for each problem, which keeps counting while the menu is closed.
- Two **Arena shortcuts** of your own, picked from a list (`ARENA_PAGES` in `popup.js`).
- **Hide solved counts**, off by default: hides how many people solved each problem on the problemset and contest pages.

The samples travel in the link's `#hash`, never to a server. The extension only runs on Codeforces, and stores
only its settings, links and timers, in Chrome. The IDE reads the link in `packages/pxl-ide-protocol/src/problem.ts`; `apps/ide/src/lib/extension.test.ts`
checks that both sides agree.

## Stats
The extension sends nothing itself. The IDE counts through `@pxl/analytics`: `ide_samples_imported` for each problem opened,
`entry_source: from_extension` on sessions, and `problem_source: codeforces` on runs. Test contents are never sent, and gym
and group problems are recorded as `private`.

## Install
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Press **Load unpacked** and pick this folder (`apps/extension`).
3. Refresh any open Codeforces tabs.

There is no build step: after editing `content.js`, press ↻ on the extension's card.
