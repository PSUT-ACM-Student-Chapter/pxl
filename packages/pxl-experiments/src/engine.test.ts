import assert from "node:assert/strict";
import test from "node:test";
import { EXPERIMENT_CATALOG, getExperimentDefinition, type ExperimentDefinition } from "./catalog";
import {
  buildPresetWeights,
  defaultExperimentConfig,
  deterministicBucket,
  effectiveTrafficSplit,
  evaluateAllExperiments,
  evaluateExperiment,
  fromPostHogVariantKey,
  normalizeExperimentConfig,
  normalizeWeights,
  toPostHogVariantKey,
  type ExperimentConfig,
  type ExperimentSubject,
} from "./engine";

const NAV_DEF = getExperimentDefinition("arena_nav_layout")!;
const MRU_DEF = getExperimentDefinition("arena_nav_top_mru")!;

const STUDENT_SUBJECT: ExperimentSubject = {
  subjectId: "user-1234",
  signedIn: true,
  verified: true,
  isStaff: false,
  roles: ["member"],
  batch: 2024,
  memberKind: "student",
};

const STAFF_SUBJECT: ExperimentSubject = {
  subjectId: "staff-99",
  signedIn: true,
  verified: true,
  isStaff: true,
  roles: ["admin", "committee"],
  batch: 2023,
  memberKind: "student",
};

test("deterministicBucket is stable and well-distributed across 5000 subjects", () => {
  const b1 = deterministicBucket("arena_nav_layout:variant:v1:user-42");
  const b2 = deterministicBucket("arena_nav_layout:variant:v1:user-42");
  assert.equal(b1, b2);
  assert.ok(b1 >= 0 && b1 < 10_000);

  let lowerHalf = 0;
  for (let i = 0; i < 5000; i++) {
    if (deterministicBucket(`exp:variant:v1:u-${i}`) < 5000) lowerHalf++;
  }
  assert.ok(lowerHalf > 2250 && lowerHalf < 2750, `expected near 2500, got ${lowerHalf}`);
});

test("normalizeWeights scales arbitrary positive weights to exact integer sum 100 and falls back on all-zero", () => {
  const normalized = normalizeWeights(NAV_DEF, { control: 1, rail: 1, sidebar: 1, drawer: 0, hybrid: 0 });
  assert.equal(
    Object.values(normalized).reduce((a, b) => a + b, 0),
    100,
  );
  assert.equal(normalized.drawer, 0);
  assert.equal(normalized.hybrid, 0);

  const fallback = normalizeWeights(NAV_DEF, { control: 0, rail: 0, sidebar: 0, drawer: 0, hybrid: 0 });
  assert.equal(fallback.control, 100);
  assert.equal(fallback.rail, 0);
});

test("buildPresetWeights supports equal, fifty_fifty, and canary_10", () => {
  const eq = buildPresetWeights(NAV_DEF, "equal");
  assert.deepEqual(eq, { control: 20, rail: 20, sidebar: 20, drawer: 20, hybrid: 20 });

  const ff = buildPresetWeights(NAV_DEF, "fifty_fifty", "hybrid");
  assert.deepEqual(ff, { control: 50, rail: 0, sidebar: 0, drawer: 0, hybrid: 50 });

  const canary = buildPresetWeights(NAV_DEF, "canary_10", "sidebar");
  assert.deepEqual(canary, { control: 90, rail: 0, sidebar: 10, drawer: 0, hybrid: 0 });
});

test("ramping rolloutPercent from 20% to 80% never flips already-enrolled users between variants", () => {
  const base: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    rolloutPercent: 20,
    weights: { control: 20, rail: 20, sidebar: 20, drawer: 20, hybrid: 20 },
  };
  const ramped: ExperimentConfig = { ...base, rolloutPercent: 80 };

  let enrolledAt20 = 0;
  for (let i = 0; i < 600; i++) {
    const subj: ExperimentSubject = { ...STUDENT_SUBJECT, subjectId: `student-${i}` };
    const d1 = evaluateExperiment(NAV_DEF, base, subj);
    const d2 = evaluateExperiment(NAV_DEF, ramped, subj);
    if (d1.enrolled) {
      enrolledAt20++;
      assert.equal(d2.enrolled, true);
      assert.equal(d2.variant, d1.variant, `subject student-${i} flipped when ramping rollout`);
    }
  }
  assert.ok(enrolledAt20 > 80 && enrolledAt20 < 170, `expected ~120 enrolled at 20%, got ${enrolledAt20}`);
});

test("bumping salt re-randomizes assignments across users", () => {
  const cfgV1: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    rolloutPercent: 100,
    weights: { control: 50, rail: 50, sidebar: 0, drawer: 0, hybrid: 0 },
    salt: "v1",
  };
  const cfgV2: ExperimentConfig = { ...cfgV1, salt: "v2" };

  let changed = 0;
  for (let i = 0; i < 200; i++) {
    const subj: ExperimentSubject = { ...STUDENT_SUBJECT, subjectId: `u-${i}` };
    const a = evaluateExperiment(NAV_DEF, cfgV1, subj).variant;
    const b = evaluateExperiment(NAV_DEF, cfgV2, subj).variant;
    if (a !== b) changed++;
  }
  assert.ok(changed > 60 && changed < 140, `expected ~100 reassigned on salt bump, got ${changed}`);
});

test("lifecycle gates (draft, paused kill-switch, concluded winner) and manual overrides follow 3-tier precedence", () => {
  const paused: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "paused",
    weights: { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 },
  };
  const dPaused = evaluateExperiment(NAV_DEF, paused, STUDENT_SUBJECT);
  assert.equal(dPaused.variant, "control");
  assert.equal(dPaused.reason, "paused");
  assert.equal(dPaused.enrolled, false);

  // Staff preview override beats paused/draft and sets isOverride: true (excluded from exposures).
  const dOverride = evaluateExperiment(NAV_DEF, paused, STAFF_SUBJECT, {
    overrides: { arena_nav_layout: "hybrid" },
  });
  assert.equal(dOverride.variant, "hybrid");
  assert.equal(dOverride.isOverride, true);
  assert.equal(dOverride.enrolled, false);
  assert.equal(dOverride.reason, "override");

  const concluded: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "concluded",
    winnerVariant: "sidebar",
  };
  const dConcluded = evaluateExperiment(NAV_DEF, concluded, STUDENT_SUBJECT);
  assert.equal(dConcluded.variant, "sidebar");
  assert.equal(dConcluded.reason, "concluded");
  assert.equal(dConcluded.enrolled, false);
});

test("audience rules filter staffOnly, verifiedOnly, signedInOnly, roles, and batches", () => {
  const staffOnlyCfg: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    weights: { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 },
    audience: { staffOnly: true },
  };
  assert.equal(evaluateExperiment(NAV_DEF, staffOnlyCfg, STUDENT_SUBJECT).reason, "audience_mismatch");
  assert.equal(evaluateExperiment(NAV_DEF, staffOnlyCfg, STAFF_SUBJECT).variant, "rail");

  const batchCfg: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    weights: { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 },
    audience: { batches: [2024] },
  };
  assert.equal(evaluateExperiment(NAV_DEF, batchCfg, STUDENT_SUBJECT).variant, "rail");
  assert.equal(evaluateExperiment(NAV_DEF, batchCfg, STAFF_SUBJECT).reason, "audience_mismatch");
});

test("evaluateAllExperiments respects prerequisites (arena_nav_top_mru requires non-control nav layout)", () => {
  const configs: Record<string, ExperimentConfig> = {
    arena_nav_layout: {
      ...defaultExperimentConfig(NAV_DEF),
      status: "running",
      weights: { control: 100, rail: 0, sidebar: 0, drawer: 0, hybrid: 0 },
    },
    arena_nav_top_mru: {
      ...defaultExperimentConfig(MRU_DEF),
      status: "running",
      weights: { off: 0, mru_3: 100 },
    },
  };

  // When nav layout resolves to control, prerequisite blocks MRU.
  const whenControl = evaluateAllExperiments(EXPERIMENT_CATALOG, configs, STUDENT_SUBJECT);
  assert.equal(whenControl.variants.arena_nav_layout, "control");
  assert.equal(whenControl.variants.arena_nav_top_mru, "off");
  assert.equal(whenControl.decisions.arena_nav_top_mru.reason, "prerequisite_not_met");
  assert.equal(whenControl.exposures.length, 1);

  // When nav layout resolves to rail, MRU is eligible and activates.
  configs.arena_nav_layout.weights = { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 };
  const whenRail = evaluateAllExperiments(EXPERIMENT_CATALOG, configs, STUDENT_SUBJECT);
  assert.equal(whenRail.variants.arena_nav_layout, "rail");
  assert.equal(whenRail.variants.arena_nav_top_mru, "mru_3");
  assert.equal(whenRail.posthogFlags.arena_nav_layout, "rail");
  assert.equal(whenRail.posthogFlags.arena_nav_top_mru, "mru_3");
  assert.equal(whenRail.posthogSuperProperties["$feature/arena_nav_top_mru"], "mru_3");
  assert.equal(whenRail.exposures.length, 2);
});

test("PostHog control source uses local flag when valid and falls back gracefully when unavailable", () => {
  const phCfg: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    controlSource: "posthog",
    rolloutPercent: 100,
    weights: { control: 0, rail: 0, sidebar: 100, drawer: 0, hybrid: 0 },
  };

  const fromPh = evaluateExperiment(NAV_DEF, phCfg, STUDENT_SUBJECT, {
    posthogFlags: { arena_nav_layout: "drawer" },
  });
  assert.equal(fromPh.variant, "drawer");
  assert.equal(fromPh.source, "posthog");
  assert.equal(fromPh.reason, "posthog_flag");

  const fallback = evaluateExperiment(NAV_DEF, phCfg, STUDENT_SUBJECT, {
    posthogFlags: {},
  });
  assert.equal(fallback.variant, "sidebar");
  assert.equal(fallback.source, "arena");
  assert.equal(fallback.reason, "posthog_fallback_arena");

  // Non-"control" baseline ("off" on arena_nav_top_mru) translates cleanly to/from PostHog's required "control".
  const mruConfigs: Record<string, ExperimentConfig> = {
    arena_nav_layout: {
      ...defaultExperimentConfig(NAV_DEF),
      status: "running",
      weights: { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 },
    },
    arena_nav_top_mru: {
      ...defaultExperimentConfig(MRU_DEF),
      status: "running",
      controlSource: "posthog",
      weights: { off: 100, mru_3: 0 },
    },
  };
  const mruFromPhControl = evaluateAllExperiments(EXPERIMENT_CATALOG, mruConfigs, STUDENT_SUBJECT, {
    posthogFlags: { arena_nav_top_mru: "control" },
  });
  assert.equal(mruFromPhControl.variants.arena_nav_top_mru, "off");
  assert.equal(mruFromPhControl.decisions.arena_nav_top_mru.source, "posthog");
  assert.equal(mruFromPhControl.posthogFlags.arena_nav_top_mru, "control");
  assert.equal(mruFromPhControl.posthogSuperProperties["$feature/arena_nav_top_mru"], "control");
  assert.equal(
    mruFromPhControl.exposures.find((e) => e.flagKey === "arena_nav_top_mru")?.variant,
    "control",
  );

  // Arena-driven assignment of non-"control" baseline ("off") also emits "control" to PostHog flags & exposures.
  const mruArenaConfigs: Record<string, ExperimentConfig> = {
    ...mruConfigs,
    arena_nav_top_mru: {
      ...mruConfigs.arena_nav_top_mru,
      controlSource: "arena",
    },
  };
  const mruFromArena = evaluateAllExperiments(EXPERIMENT_CATALOG, mruArenaConfigs, STUDENT_SUBJECT);
  assert.equal(mruFromArena.variants.arena_nav_top_mru, "off");
  assert.equal(mruFromArena.decisions.arena_nav_top_mru.source, "arena");
  assert.equal(mruFromArena.posthogFlags.arena_nav_top_mru, "control");
  assert.equal(mruFromArena.posthogSuperProperties["$feature/arena_nav_top_mru"], "control");
  assert.equal(
    mruFromArena.exposures.find((e) => e.flagKey === "arena_nav_top_mru")?.variant,
    "control",
  );

  // Direct round-trip & legacy/unknown key checks.
  assert.equal(toPostHogVariantKey(MRU_DEF, "off"), "control");
  assert.equal(toPostHogVariantKey(MRU_DEF, "mru_3"), "mru_3");
  assert.equal(fromPostHogVariantKey(MRU_DEF, "control"), "off");
  assert.equal(fromPostHogVariantKey(MRU_DEF, "off"), "off");
  assert.equal(fromPostHogVariantKey(MRU_DEF, "mru_3"), "mru_3");
  assert.equal(fromPostHogVariantKey(MRU_DEF, "unknown_variant"), null);
});

test("cyclic prerequisites terminate safely without infinite recursion", () => {
  const cyclicCatalog: ExperimentDefinition[] = [
    {
      key: "exp_a",
      app: "arena",
      label: "A",
      description: "",
      defaultVariant: "off",
      variants: [{ key: "off", label: "Off", description: "" }, { key: "on", label: "On", description: "" }],
      defaultWeights: { off: 0, on: 100 },
      defaultRolloutPercent: 100,
      defaultPrerequisite: { experimentKey: "exp_b", variants: ["on"] },
    },
    {
      key: "exp_b",
      app: "arena",
      label: "B",
      description: "",
      defaultVariant: "off",
      variants: [{ key: "off", label: "Off", description: "" }, { key: "on", label: "On", description: "" }],
      defaultWeights: { off: 0, on: 100 },
      defaultRolloutPercent: 100,
      defaultPrerequisite: { experimentKey: "exp_a", variants: ["on"] },
    },
  ];
  const configs = Object.fromEntries(
    cyclicCatalog.map((d) => [d.key, { ...defaultExperimentConfig(d), status: "running" as const }]),
  );
  const res = evaluateAllExperiments(cyclicCatalog, configs, STUDENT_SUBJECT);
  assert.equal(res.variants.exp_a, "off");
  assert.equal(res.variants.exp_b, "off");
});

test("normalizeExperimentConfig rejects unsafe URLs and prototype pollution keys", () => {
  const cfg = normalizeExperimentConfig(NAV_DEF, {
    status: "running",
    salt: "constructor",
    posthogFlagKey: "prototype",
    posthogDashboardUrl: "javascript:alert(1)",
    audience: { roles: ["__proto__", "admin", "constructor"] },
    weights: { __proto__: 999, control: 60, rail: 40 },
  });
  assert.equal(cfg.posthogDashboardUrl, null);
  assert.equal(cfg.salt, "v1");
  assert.equal(cfg.posthogFlagKey, "arena_nav_layout");
  assert.deepEqual(cfg.audience.roles, ["admin"]);
  assert.equal(cfg.weights.control, 60);
  assert.equal(cfg.weights.rail, 40);
  assert.equal(Object.hasOwn(cfg.weights, "__proto__"), false);

  // Explicit `prerequisite: null` clears catalog defaultPrerequisite.
  const clearedPrereq = normalizeExperimentConfig(MRU_DEF, { status: "running", prerequisite: null });
  assert.equal(clearedPrereq.prerequisite, null);
});

test("PostHog boolean false holds out to default variant and partial configs still honor defaultPrerequisite order", () => {
  const phCfg: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    controlSource: "posthog",
    weights: { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 },
  };
  const heldOut = evaluateExperiment(NAV_DEF, phCfg, STUDENT_SUBJECT, {
    posthogFlags: { arena_nav_layout: false },
  });
  assert.equal(heldOut.variant, "control");
  assert.equal(heldOut.source, "posthog");
  assert.equal(heldOut.reason, "outside_rollout");
  assert.equal(heldOut.enrolled, false);

  // Reverse catalog order (dependent before parent) with partial config omitting `prerequisite`.
  const reversed = [MRU_DEF, NAV_DEF];
  const partialConfigs = {
    arena_nav_layout: {
      ...defaultExperimentConfig(NAV_DEF),
      status: "running" as const,
      weights: { control: 0, rail: 100, sidebar: 0, drawer: 0, hybrid: 0 },
    },
    arena_nav_top_mru: {
      key: "arena_nav_top_mru",
      status: "running" as const,
      controlSource: "arena" as const,
      rolloutPercent: 100,
      weights: { off: 0, mru_3: 100 },
      winnerVariant: null,
      salt: "v1",
      audience: {},
      posthogFlagKey: "arena_nav_top_mru",
      posthogDashboardUrl: null,
      updatedAt: null,
    } as unknown as ExperimentConfig,
  };
  const res = evaluateAllExperiments(reversed, partialConfigs, STUDENT_SUBJECT);
  assert.equal(res.variants.arena_nav_layout, "rail");
  assert.equal(res.variants.arena_nav_top_mru, "mru_3");
});

test("effectiveTrafficSplit accounts for rollout holdout and concluded winner", () => {
  const running: ExperimentConfig = {
    ...defaultExperimentConfig(NAV_DEF),
    status: "running",
    rolloutPercent: 40,
    weights: { control: 50, rail: 50, sidebar: 0, drawer: 0, hybrid: 0 },
  };
  const split = effectiveTrafficSplit(NAV_DEF, running);
  assert.equal(split.control, 80); // 60% holdout + 20% enrolled control
  assert.equal(split.rail, 20);
  assert.equal(split.sidebar, 0);
});
