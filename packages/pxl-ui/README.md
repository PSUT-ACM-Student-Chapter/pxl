# `@pxl/ui` — Calm Retro Design System

Shared UI primitives, accessibility hooks, and semantic CSS tokens for PSUT ACM's Next.js 16 / React 19 / Tailwind CSS v4 apps:
- `apps/arena` (`arena.psutacm.com`)
- `apps/reviews` (`reviews.psutacm.com`)
- `apps/site` (`psutacm.com`)
- `apps/ide` (`ide.psutacm.com`)

## Usage in an App

1. Add `"@pxl/ui": "file:../../packages/pxl-ui"` to `package.json`.
2. Add `"@pxl/ui"` to `transpilePackages` (and set repo-root `turbopack.root` / `outputFileTracingRoot`) in `next.config.ts`.
3. Import `@import "@pxl/ui/tokens.css";` right after `@import "tailwindcss";` in `src/app/globals.css` (includes `@source "./";` so Tailwind v4 scans `@pxl/ui` classes automatically).
4. Import server-safe primitives from `@pxl/ui` (or their leaf paths), and import client interactive primitives/hooks **only** from their leaf paths so React Server Components never pull client chunks into server routes.

## Entry Points

| Import | Runtime | Exports |
| --- | --- | --- |
| `@pxl/ui` | Server-safe (RSC & Client) | `Button`, `ButtonLink`, `buttonClasses`, `Badge`, `Card`, `Inset`, `PageHeader`, `Field`, `FilterBar`, `LinkTabs`, `tabItemClasses`, `tabCountClasses`, `ProblemRow`, `resolveSafeHref`, `mergeBlankRel`, `normalizeMenuDividers` (plus their TypeScript prop/variant types) |
| `@pxl/ui/Button` · `./Badge` · `./Card` · `./Form` · `./Inset` · `./PageHeader` · `./ProblemRow` · `./Tabs` · `./href` | Server-safe | Direct leaf imports for individual server-safe primitives and URL/menu helpers |
| `@pxl/ui/ActionMenu` | Client (`"use client"`) | `ActionMenu` — accessible `⋯` overflow menu with keyboard navigation and divider normalization |
| `@pxl/ui/Dialog` | Client (`"use client"`) | `Dialog` — native `<dialog>` modal with `Escape`, backdrop click guard, and focus restoration |
| `@pxl/ui/ClientTabs` | Client (`"use client"`) | `ClientTabs` — WAI-ARIA keyboard-navigable client tabs (`ArrowLeft`/`ArrowRight`/`Home`/`End`) |
| `@pxl/ui/usePopover` | Client (`"use client"`) | `usePopover` — shared popover state + `Escape`, outside-click, route-change close, and `ArrowDown`/`ArrowUp` focus loop |
| `@pxl/ui/tokens.css` | CSS | Calm Retro brand palette, light + dark semantic surface/border/text tokens, pixel shadows, and Tailwind v4 `@source "./";` |

## Light & Dark Mode Tokens (`tokens.css`)

- **Light mode (default):** Applies automatically on `:root` (`--color-page`, `--color-panel`, `--color-surface`, `--color-subtle`, `--color-ink`, `--color-title`, `--color-line`, `--color-line-soft`, `--color-control`, `--color-sky`, `--color-acm`, `--color-signal`, `--color-amber`, `--color-phosphor`, `--color-grape`).
- **Dark mode:** Triggered either explicitly via `<html data-theme="dark">` or automatically via `<html data-theme="system">` under `@media (prefers-color-scheme: dark)`. Apps without a theme toggle omit `data-theme` and stay light.
- **Side effects:** `package.json` declares `"sideEffects": ["./src/tokens.css"]` so bundlers preserve CSS while tree-shaking unused components.

## Calm Retro Principles

1. **Three surface levels:** Level 1 `<Window>` (top-level sections) → Level 2 `<Card>` (flat nested items, no drop shadow) → Level 3 `<Inset>` / `<FilterBar>` (tinted quiet strips).
2. **One primary action:** Max 1 `variant="primary"` button per card or header; use `selected` for active toggles, `secondary`/`ghost` for secondary actions, and `<ActionMenu>` for 3rd+ utility or destructive items.
3. **Badges ≠ Buttons:** Static labels use `<Badge tone="...">`; interactive actions use `<Button>` / `<ButtonLink>`.
4. **Light, dark & mobile parity:** Always use semantic tokens (`bg-panel`, `bg-surface`, `bg-subtle`, `border-line`, `border-line-soft`, `border-control`, `text-title`, `text-ink`, `text-signal`, `bg-sky`) and preserve 44px touch targets (`pointer-coarse:min-h-11`).

## Verification

`@pxl/ui` purity, safe-link helpers, and primitive invariants are covered by `apps/arena/src/lib/ui-primitives.test.ts` (run via `cd apps/arena && npm test`), and every push touching `packages/pxl-ui/**` triggers CI across `arena.yml`, `arena-prod.yml`, `reviews.yml`, `ide.yml`, and `site.yml`.
