export type ExperimentApp = "arena" | "ide" | "reviews" | "site";

export const EXPERIMENT_APPS: readonly ExperimentApp[] = ["arena", "ide", "reviews", "site"] as const;

export function isExperimentApp(value: string): value is ExperimentApp {
  return (EXPERIMENT_APPS as readonly string[]).includes(value);
}

export type ExperimentStatus = "draft" | "running" | "paused" | "concluded" | "archived";

export const EXPERIMENT_STATUSES: readonly ExperimentStatus[] = [
  "draft",
  "running",
  "paused",
  "concluded",
  "archived",
] as const;

export function isExperimentStatus(value: string): value is ExperimentStatus {
  return (EXPERIMENT_STATUSES as readonly string[]).includes(value);
}

export type ExperimentControlSource = "arena" | "posthog";

export const EXPERIMENT_CONTROL_SOURCES: readonly ExperimentControlSource[] = ["arena", "posthog"] as const;

export function isExperimentControlSource(value: string): value is ExperimentControlSource {
  return (EXPERIMENT_CONTROL_SOURCES as readonly string[]).includes(value);
}

export type ExperimentVariantDef = {
  readonly key: string;
  readonly label: string;
  readonly description: string;
};

export type ExperimentAudienceRule = {
  signedInOnly?: boolean;
  verifiedOnly?: boolean;
  staffOnly?: boolean;
  roles?: string[];
  batches?: number[];
  memberKinds?: string[];
};

export type ExperimentPrerequisite = {
  experimentKey: string;
  variants: string[];
};

export type ExperimentPostHogMetric = {
  readonly name: string;
  readonly event: string;
  readonly math?: "total" | "dau" | "unique_session";
};

export type ExperimentPostHogMetrics = {
  readonly primary: readonly ExperimentPostHogMetric[];
  readonly secondary?: readonly ExperimentPostHogMetric[];
};

/** Metadata recorded when an experiment's code branches have been cleaned up and removed. */
export type ExperimentRetirement = {
  /** ISO date (`YYYY-MM-DD`) when the experiment was retired from live code. */
  readonly at: string;
  /** Shipped/kept variant key (defaults to `defaultVariant` when omitted). */
  readonly winner?: string;
  /** Plain-English summary shown in Admin & Analytics history. */
  readonly outcome: string;
};

export type ExperimentDefinition = {
  readonly key: string;
  readonly app: ExperimentApp;
  readonly label: string;
  readonly description: string;
  readonly defaultVariant: string;
  readonly variants: readonly ExperimentVariantDef[];
  readonly defaultWeights: Readonly<Record<string, number>>;
  readonly defaultRolloutPercent: number;
  readonly defaultAudience?: ExperimentAudienceRule;
  readonly defaultPrerequisite?: ExperimentPrerequisite | null;
  readonly posthogFlagKey?: string;
  /** Declarative PostHog primary/secondary goal metrics auto-attached on 1-click Experiment sync. */
  readonly posthogMetrics?: ExperimentPostHogMetrics;
  /** Present once the experiment's UI/code branches have been removed; keeps history readable in Analytics. */
  readonly retired?: ExperimentRetirement;
};

const NAV_EXPERIMENT_METRICS: ExperimentPostHogMetrics = {
  primary: [{ name: "Navigation Clicks", event: "nav_clicked", math: "total" }],
  secondary: [
    { name: "Arena Pageviews", event: "$pageview", math: "total" },
    { name: "Dead Clicks", event: "$dead_click", math: "total" },
  ],
};

/**
 * Unified cross-app catalog of UI/UX and product experiments.
 * Every active experiment defaults to `draft` until explicitly started in Arena `/admin`
 * (or delegated to PostHog), ensuring zero unintended changes on deploy.
 * Retired experiments stay listed with `retired` metadata so historical Analytics charts
 * remain labeled while evaluation, preview overrides, and PostHog sync skip them automatically.
 */
export const EXPERIMENT_CATALOG: readonly ExperimentDefinition[] = [
  {
    key: "arena_nav_layout",
    app: "arena",
    label: "Arena Navigation Layout",
    description:
      "Compare the current top dropdown bar against ICPC-inspired sidebar, activity rail, slide-over drawer, and hybrid navigation shells.",
    defaultVariant: "control",
    variants: [
      {
        key: "control",
        label: "Top Dropdowns (Default)",
        description: "Current Arena header with 4–5 dropdown menus.",
      },
      {
        key: "rail",
        label: "ICPC Activity Rail",
        description: "Slim left icon rail (like IDE ICPC mode) with an expandable section panel.",
      },
      {
        key: "sidebar",
        label: "Collapsible Sidebar",
        description: "Grouped left sidebar with Pinned & Recent; auto-collapses on pages with their own side menu.",
      },
      {
        key: "drawer",
        label: "Top-Left ☰ Drawer",
        description: "Calm minimal top bar with a slide-over menu drawer (zero permanent side width).",
      },
      {
        key: "hybrid",
        label: "Pinned Strip + ☰ Drawer",
        description: "1-click pinned shortcuts in the header plus a full slide-over drawer behind ☰.",
      },
    ],
    defaultWeights: {
      control: 50,
      rail: 50,
      sidebar: 0,
      drawer: 0,
      hybrid: 0,
    },
    defaultRolloutPercent: 100,
    posthogFlagKey: "arena_nav_layout",
    posthogMetrics: NAV_EXPERIMENT_METRICS,
    retired: {
      at: "2026-12-30",
      winner: "control",
      outcome: "Kept Top Dropdowns as default; moved Collapsible Sidebar into /me Appearance settings.",
    },
  },
  {
    key: "arena_nav_top_mru",
    app: "arena",
    label: "Header Top-3 Recent Strip (MRU)",
    description:
      "Show 3 quick-return chips for the viewer's most recently visited Arena pages right in the top bar alongside sidebar/drawer navigation.",
    defaultVariant: "off",
    variants: [
      {
        key: "off",
        label: "Off (Default)",
        description: "Keep the header clean without recent-page chips.",
      },
      {
        key: "mru_3",
        label: "Top 3 Recent Chips",
        description: "Display up to 3 browser-local recent Arena pages (with smart cold-start defaults) in the header.",
      },
    ],
    defaultWeights: {
      off: 50,
      mru_3: 50,
    },
    defaultRolloutPercent: 100,
    defaultPrerequisite: {
      experimentKey: "arena_nav_layout",
      variants: ["rail", "sidebar", "drawer", "hybrid"],
    },
    posthogFlagKey: "arena_nav_top_mru",
    posthogMetrics: NAV_EXPERIMENT_METRICS,
    retired: {
      at: "2026-12-30",
      winner: "off",
      outcome: "Removed top-bar Recent chips; Favorites & Recent live in the sidebar, Home, and Cmd+K.",
    },
  },
] as const;

export type ExperimentKey = (typeof EXPERIMENT_CATALOG)[number]["key"];

export const EXPERIMENT_KEYS: readonly string[] = EXPERIMENT_CATALOG.map((e) => e.key);

const CATALOG_MAP = new Map<string, ExperimentDefinition>(
  EXPERIMENT_CATALOG.map((e) => [e.key, e]),
);

export function getExperimentDefinition(key: string): ExperimentDefinition | undefined {
  return CATALOG_MAP.get(key);
}

export function isExperimentKey(key: string): boolean {
  return CATALOG_MAP.has(key);
}

export function isExperimentRetired(def: Pick<ExperimentDefinition, "retired">): boolean {
  return Boolean(def.retired);
}

export function activeExperiments(
  catalog: readonly ExperimentDefinition[] = EXPERIMENT_CATALOG,
): readonly ExperimentDefinition[] {
  return catalog.filter((e) => !e.retired);
}

export function retiredExperiments(
  catalog: readonly ExperimentDefinition[] = EXPERIMENT_CATALOG,
): readonly ExperimentDefinition[] {
  return catalog.filter((e) => Boolean(e.retired));
}

export function experimentsForApp(app: ExperimentApp): readonly ExperimentDefinition[] {
  return EXPERIMENT_CATALOG.filter((e) => e.app === app);
}

export function activeExperimentsForApp(
  app: ExperimentApp,
  catalog: readonly ExperimentDefinition[] = EXPERIMENT_CATALOG,
): readonly ExperimentDefinition[] {
  return catalog.filter((e) => e.app === app && !e.retired);
}

export function isVariantOfExperiment(def: ExperimentDefinition, variant: string): boolean {
  return def.variants.some((v) => v.key === variant);
}
