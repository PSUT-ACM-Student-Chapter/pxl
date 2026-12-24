# `@pxl/ide-protocol` — Shared Arena ↔ IDE Wire Contracts

Zero-dependency internal workspace package (`"sideEffects": false`) shared exclusively between **PXL Arena** (`apps/arena`) and **PXL IDE** (`apps/ide`). `apps/reviews` and `apps/site` do not depend on it.

## Entry Points

| Import | Contents |
| --- | --- |
| `@pxl/ide-protocol` | Barrel re-exporting all 4 subpaths below |
| `@pxl/ide-protocol/ide` | `LANGUAGES`, `LANGUAGE_IDS`, `Language`, prototype-safe `isLanguage`, `languageFromName`, `parseFileName`, `TEMPLATES`, `LIMITS`, runner wire types (`PublicRunRequest`, `PublicRunInput`, `RunOutput`, `RunResult`, `Verdict`), output diff helpers (`judgeLines`, `firstDiff`, `sameOutput`, `CompareOptions`, `LineDiff`), `downloadName`, `problemFromLink`, and pure stopwatch helpers (`TimerState`, `timerKey`, `timerTotal`, `toggleTimer`, `readTimer`, `currentTimer`) |
| `@pxl/ide-protocol/contest` | Contest Mode restrictions (`IdeContestRestrictions`, `NO_IDE_RESTRICTIONS`, `DEFAULT_IDE_CONTEST_RESTRICTIONS`, `IDE_RESTRICTION_OPTIONS`, `normalizeIdeRestrictions`, `mergeIdeRestrictions`), event/snapshot enums (`IDE_CONTEST_EVENT_TYPES`, `IDE_SNAPSHOT_REASONS`, `IdeContestScope`), and `/api/ide/contest/{active,events}` contracts (`ArenaUser`, `ActiveContestSession`, `ContestPollResult`, `ContestEventPayload`, `ContestSnapshotPayload`, `ContestEventsBatchRequest`, `ContestEventsBatchResponse`, `IdePolicyFeatureWire`, `IdePolicyWirePayload`) |
| `@pxl/ide-protocol/workspace` | Cloud workspace caps (`IDE_WORKSPACE_LIMITS`, `CLOUD_PUT_BUDGET_BYTES`, `MAX_CLOUD_FILES`, `LEGACY_ARCHIVE_FOLDER`), revision/folder helpers (`IDE_REVISION_REASONS`, `isIdeRevisionReason`, `normalizeFolderPath`), and `/api/ide/workspace` wire types (`IdeFile`, `IdeFileRevision`, `IdeLineDelta`, `IdeTemplate`, `TrashItem`, `WorkspaceSnapshot`, `CloudWorkspaceData`, `IdeWorkspacePayload`, `IdeWorkspacePatchPayload`, `IdeWorkspaceGetResponse`, `IdeWorkspaceWriteResponse` incl. `409` conflict shapes) |
| `@pxl/ide-protocol/icpc` | ICPC Contest Cockpit HTTP contracts (`/api/icpc/[slug]/{state,clarifications,scoreboard}`): `IcpcJudgingMode`, `IcpcSample`, `IcpcProblemVerdict`, `IcpcBalloonStatus`, `IcpcProblemInfo`, `IcpcSubmissionInfo`, `IcpcAnnouncementItem`, `IcpcContestState`, `IcpcClarificationItem`, `IcpcClarificationsResponse`, `IcpcScoreboardData` |

## Compile-Time Contract Checking

Arena's route handlers (`public-run`, `contest/active`, `contest/events`, `workspace`, `icpc/[slug]/state`, `clarifications`, `scoreboard`) annotate their responses with these shared types (`satisfies` / typed `reply`), and IDE's clients (`Compiler.tsx`, `CollabRoom.tsx`, `cloud-sync.ts`, `contest-mode.ts`, `icpc-cockpit.ts`) consume the exact same types. Any breaking wire change causes `npm run typecheck` to fail in CI across both `.github/workflows/arena.yml` and `.github/workflows/ide.yml`.

## Boundaries

1. **Zero external dependencies & runtime-agnostic purity.** Only pure TypeScript types and deterministic functions — never import React, Next.js, Drizzle, Postgres, `node:*`, `window`, `document`, `process`, `Buffer`, or `localStorage` (enforced by a unit test in `src/protocol.test.ts`).
2. **Additive wire evolution.** Keep future protocol additions optional (`field?: T`) so rolling Arena/IDE deploys and long-lived IDE browser tabs stay compatible.
3. **Scoped consumers.** Only `apps/arena` and `apps/ide` depend on `@pxl/ide-protocol`. Both apps' `src/lib/ide.ts` files are thin re-exports of `@pxl/ide-protocol/ide`.

## Running Tests

Unit tests live in `src/ide.test.ts` and `src/protocol.test.ts` and run automatically inside both apps' `npm test`:

```bash
cd apps/arena && npm test
cd apps/ide && npm test
```
