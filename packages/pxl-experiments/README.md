# `@pxl/experiments` — Cross-App Experimentation & Rollout Library

Zero-dependency internal workspace package (`"sideEffects": false`) shared across **PXL Arena**, **PXL IDE**, **PXL Reviews**, and **PXL Site**.

## Entry Points

| Import | Runtime | Contents |
| --- | --- | --- |
| `@pxl/experiments` | Universal (browser & Node) | Re-exports `catalog` + `engine` (never pulls `node:crypto` or React into universal bundles) |
| `@pxl/experiments/catalog` | Universal | Cross-app `EXPERIMENT_CATALOG`, variant definitions, status/control-source validators |
| `@pxl/experiments/engine` | Universal | Two-stage deterministic bucketing (`0..9999`), rollout ramping stability, targeting, prerequisites, PostHog bootstrap & exposure payloads |
| `@pxl/experiments/server` | Node.js only (`node:crypto`) | Staff preview override cookie parser/serializer, zero-PII ETag & HMAC-SHA256 snapshot signing/verification (`pxl-experiments-snapshot:v1:`) |
| `@pxl/experiments/react` | React Client (`"use client"`) | `<ExperimentProvider>`, `useExperiment(key)`, `useExperimentVariant(key, fallback)`, `useExperiments()` |

## Evaluation Precedence (3 Tiers)

1. **Staff / QA Preview Override** (`pxl_exp_ovr` cookie for authorized staff) — resolves immediately and sets `isOverride: true` so analytics/exposures are never polluted.
2. **Lifecycle & Kill Switch** (`draft` → default, `paused` → instant kill switch to default, `concluded` → locked `winnerVariant`).
3. **Audience, Prerequisite & Rollout Split** — checks audience rules (`signedInOnly`, `verifiedOnly`, `staffOnly`, `roles`, `batches`, `memberKinds`) and prerequisite experiment variants, then evaluates either via **PostHog local flags** (`controlSource: "posthog"`, with Arena fallback) or **Arena two-stage deterministic bucketing** (independent rollout hash + variant hash so ramping rollout % never flips enrolled users between variants).

## Cross-App Distribution

Arena serves zero-PII ETag-ed experiment config snapshots at `GET /api/experiments/snapshot?app=arena|ide|reviews|site` (with optional HMAC signature when `PXL_SSO_SECRET` is configured). Reviews' `/r/[code]` routes remain strictly anonymous (never store or link PII to experiment buckets).
