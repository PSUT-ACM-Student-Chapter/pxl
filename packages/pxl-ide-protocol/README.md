# `@pxl/ide-protocol`

Shared zero-dependency wire contracts and deterministic helpers for HTTP communication between **PXL Arena** (`apps/arena`) and **PXL IDE** (`apps/ide`).

## Modules

- `@pxl/ide-protocol/ide` — Supported languages (`LANGUAGES`, `Language`, `isLanguage`), starter `TEMPLATES`, runner `LIMITS`, execution wire types (`PublicRunRequest`, `RunOutput`, `RunResult`, `Verdict`), judge output comparison (`judgeLines`, `firstDiff`, `sameOutput`, `CompareOptions`), filename/problem helpers (`parseFileName`, `downloadName`, `problemFromLink`), and pure per-file stopwatch helpers (`TimerState`, `timerKey`, `timerTotal`, `toggleTimer`, `readTimer`, `currentTimer`).
- `@pxl/ide-protocol/contest` — Contest Mode restrictions (`IdeContestRestrictions`, `NO_IDE_RESTRICTIONS`, `DEFAULT_IDE_CONTEST_RESTRICTIONS`, `IDE_RESTRICTION_OPTIONS`, `normalizeIdeRestrictions`, `mergeIdeRestrictions`), event types (`IDE_CONTEST_EVENT_TYPES`), and `/api/ide/contest/*` request/response contracts (`ArenaUser`, `ActiveContestSession`, `ContestPollResult`, `ContestEventPayload`, `ContestSnapshotPayload`, `ContestEventsBatchRequest`, `ContestEventsBatchResponse`).
- `@pxl/ide-protocol/workspace` — Cloud workspace limits (`IDE_WORKSPACE_LIMITS`, `CLOUD_PUT_BUDGET_BYTES`, `MAX_CLOUD_FILES`, `LEGACY_ARCHIVE_FOLDER`) and `/api/ide/workspace` wire types (`IdeFile`, `IdeFileRevision`, `IdeLineDelta`, `IdeTemplate`, `TrashItem`, `WorkspaceSnapshot`, `CloudWorkspaceData`, `IdeWorkspacePayload`, `IdeWorkspaceGetResponse`, `IdeWorkspaceWriteResponse`).
- `@pxl/ide-protocol/icpc` — ICPC Contest Cockpit HTTP contracts (`/api/icpc/[slug]/state`, `/clarifications`, `/scoreboard`): `IcpcContestState`, `IcpcProblemInfo`, `IcpcSubmissionInfo`, `IcpcAnnouncementItem`, `IcpcClarificationItem`, `IcpcScoreboardData`, and related types.

## Boundaries

1. **Zero external dependencies.** Only pure TypeScript types and deterministic functions — never import React, Next.js, Drizzle, Postgres, `node:*`, `window`, or `localStorage`.
2. **Additive wire evolution.** Keep future protocol additions optional so rolling Arena/IDE deploys and long-lived IDE browser tabs never break.
3. **Scoped consumers.** Only `apps/arena` and `apps/ide` depend on `@pxl/ide-protocol`. `apps/reviews` and `apps/site` stay untouched.
