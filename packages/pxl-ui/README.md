# `@pxl/ui` — Calm Retro Design System

Shared UI primitives and semantic CSS tokens for PSUT ACM's Next.js 16 / React 19 / Tailwind CSS v4 apps:
- `apps/arena` (`arena.psutacm.com`)
- `apps/reviews` (`reviews.psutacm.com`)
- `apps/site` (`psutacm.com`)
- `apps/ide` (`ide.psutacm.com`)

## Usage in an App

1. Add `"@pxl/ui": "file:../../packages/pxl-ui"` to `package.json`.
2. Add `transpilePackages: ["@pxl/ui"]` (and repo-root `turbopack.root` / `outputFileTracingRoot`) to `next.config.ts`.
3. Import `@import "@pxl/ui/tokens.css";` right after `@import "tailwindcss";` in `src/app/globals.css`.
4. Import server-safe primitives from `@pxl/ui`, and client interactive primitives from their leaf paths so RSC routes never drag client chunks into server components:

| Import | Server-safe? | Exports |
| --- | --- | --- |
| `@pxl/ui` | Yes | `Button`, `ButtonLink`, `buttonClasses`, `Badge`, `Card`, `Inset`, `PageHeader`, `Field`, `FilterBar`, `LinkTabs`, `tabItemClasses`, `tabCountClasses`, `ProblemRow`, `resolveSafeHref`, `mergeBlankRel`, `normalizeMenuDividers` |
| `@pxl/ui/ActionMenu` | Client | `ActionMenu` (accessible `⋯` overflow menu) |
| `@pxl/ui/Dialog` | Client | `Dialog` (native `<dialog>` modal with Escape, backdrop guard, focus restoration) |
| `@pxl/ui/ClientTabs` | Client | `ClientTabs` (WAI-ARIA keyboard-navigable client tabs) |
| `@pxl/ui/tokens.css` | CSS | Calm Retro palette + semantic surface/border tokens (light + both dark-mode blocks) + Tailwind v4 `@source` |

## Calm Retro Principles

1. **Three surface levels**: Level 1 `<Window>` (top-level sections) → Level 2 `<Card>` (flat nested items, no drop shadow) → Level 3 `<Inset>` / `<FilterBar>` (tinted quiet strips).
2. **One primary action**: Max 1 `variant="primary"` button per card or header; use `selected` for active toggles, `secondary`/`ghost` for secondary actions, and `<ActionMenu>` for 3rd+ utility/destructive items.
3. **Badges ≠ Buttons**: Static labels use `<Badge tone="...">`; interactive actions use `<Button>` / `<ButtonLink>`.
4. **Light, dark & mobile parity**: Always use semantic tokens (`bg-panel`, `bg-surface`, `bg-subtle`, `border-line`, `border-line-soft`, `border-control`, `text-title`, `text-ink`, `text-signal`, `bg-sky`) and preserve 44px touch targets (`pointer-coarse:min-h-11`).
