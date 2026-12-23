# `src/components/ui/` — Calm Retro `@pxl/ui` Foundation

Shared, strict UI primitives for PXL Arena (designed to stay free of Arena business logic so they extract cleanly into `packages/pxl-ui` for `reviews`, `site`, and `ide`).

## Design Rules ("Calm Retro")

1. **Three-level surface hierarchy** (stop wrapping everything in `<Window>`):
   - **Level 1 (`<Window>`)**: major top-level sections only (cream/panel body, 2px `border-line`, subtle pixel shadow).
   - **Level 2 (`<Card>`)**: flat nested items, list rows, and sub-cards inside a section (`border-line-soft`, `bg-surface`, **zero** drop shadow).
   - **Level 3 (`<Inset>` / `<FilterBar>`)**: tinted quiet strips for search/filter bars, callouts, and inline hints (`bg-subtle/75`).
2. **Strict action budget**:
   - Maximum **1 `primary` `<Button>`** per screen or card.
   - Use `secondary` or `ghost` for secondary actions.
   - Put 3rd+ utility, admin, or destructive actions inside **`<ActionMenu>` (`⋯`)** instead of rendering 5–7 inline chips.
3. **Never mix badges and buttons**:
   - Interactive actions use `<Button>` / `<ButtonLink>` (or `<SubmitButton>` / `<ConfirmButton>`).
   - Non-interactive status, rating, or role pills use `<Badge tone="...">` — never `.chip`.
4. **One modal & one tab system**:
   - Use `<Dialog>` for interactive modals (and `<RouteDialog>` for URL-backed modals) — never ad-hoc `fixed inset-0` overlays.
   - Use `<LinkTabs>` (or `@/components/Tabs`) for bookmarkable page tabs and `<ClientTabs>` (or `@/components/PanelTabs`) for client-state panels. Never nest tabs inside tabs inside windows.
5. **Plain-English headings & playful charm**:
   - Use clear plain-English headings in `<PageHeader>` and `<Window>` (avoid `.EXE`/`.CFG`/`.LOG` suffixes on functional workflows).
   - Keep PXL's palette, mascot, cats, screensaver, and seasonal looks intact—just keep core task surfaces calm and scannable.
6. **Light, dark & mobile parity**:
   - Always use semantic tokens (`bg-panel`, `bg-surface`, `bg-subtle`, `border-line`, `border-line-soft`, `text-title`, `text-ink`, `text-signal`, `bg-sky`).
   - Stretching inputs in wrapping flex rows must use `<Field grow>` (`min-w-48 flex-1`, never `min-w-0 flex-1`).

## Primitives Inventory

Import server-safe primitives from `@/components/ui` (or their leaf path), and import client-only primitives (`ActionMenu`, `Dialog`, `ClientTabs`) directly from their leaf modules so RSC routes never pull client chunks unnecessarily.

| Import | Server-safe? | Purpose |
| --- | --- | --- |
| `@/components/ui` (`Button`, `ButtonLink`, `buttonClasses`) | Yes | Unified buttons & link buttons (`primary`, `secondary`, `ghost`, `danger`, `danger-outline`; `sm`, `md`, `icon`) with `resolveSafeHref` URL validation |
| `@/components/ui` (`Badge`) | Yes | Non-interactive status/rating/role pill (`neutral`, `info`, `success`, `warning`, `danger`, `accent`, `live`) |
| `@/components/ui/ActionMenu` (`ActionMenu`) | Client | Accessible `⋯` overflow menu with keyboard nav, Escape, outside-click close, dividers, danger items |
| `@/components/ui` (`PageHeader`) | Yes | Standard top-of-page header: breadcrumbs, title, badge, 1-line subtitle, right-aligned CTA + staff slot |
| `@/components/ui` (`Card`) | Yes | Level 2 flat nested card (`default`, `interactive`, `highlight`, `warning`, `danger`) |
| `@/components/ui` (`Inset`) | Yes | Level 3 quiet tinted strip (`neutral`, `info`, `warning`, `danger`, `success`) |
| `@/components/ui/Dialog` (`Dialog`) | Client | Native `<dialog>` modal with backdrop guard, Escape, focus restoration, sticky header/footer, scrollable body |
| `@/components/ui` (`LinkTabs`) | Yes | URL-driven tab bar (powers `@/components/Tabs`) |
| `@/components/ui/ClientTabs` (`ClientTabs`) | Client | Client-state tab bar with WAI-ARIA keyboard nav matching `LinkTabs` (powers `@/components/PanelTabs`) |
| `@/components/ui` (`Field`, `FilterBar`) | Yes | Consistent form field wrapper (`label`/`hint`/`error`/`grow`) and Level 3 filter strip |

## Policy & Permissions Rule (for Contributors & Agents)

- **Always gate UI & mutations via the Policy Engine (`@/lib/policy`)**:
  - Check permissions with `policy.can("...")` / `requireCapability("...")` / `requireAnyCapability([...])` — never hardcode `user.isAdmin` in new pages, routes, or server actions.
  - Check feature availability with `checkFeature("...")` and enforce read-only / disabled mode on mutations with `guardFeatureWrite("...")`.
  - Keep student views free of staff chrome: expose management links via the unified staff entry point or a single capability-gated header button.
