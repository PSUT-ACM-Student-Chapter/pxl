# `src/components/ui/` — Calm Retro `@pxl/ui` Compatibility Re-Exports

Thin re-exports of the shared [`packages/pxl-ui`](../../../../packages/pxl-ui/README.md) (`@pxl/ui`) Calm Retro design system used across PXL Arena, Reviews, Site, and IDE.

- Edit primitives, tokens (`tokens.css`), and design rules in [`packages/pxl-ui/`](../../../../packages/pxl-ui/README.md) so all four apps stay in sync.
- Import server-safe primitives from `@pxl/ui` (or `@/components/ui`) and client interactive primitives (`ActionMenu`, `Dialog`, `ClientTabs`) from their leaf modules (`@pxl/ui/ActionMenu`, `@pxl/ui/Dialog`, `@pxl/ui/ClientTabs`).
- **Arena Policy Engine rule:** Always gate staff UI & server actions via `@/lib/policy` (`policy.can`, `requireCapability`, `requireAnyCapability`, `checkFeature`, `guardFeatureWrite`) — never hardcode `user.isAdmin`.
