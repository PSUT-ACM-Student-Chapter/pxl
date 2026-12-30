import type { InfraSubTab, ProblemsSubTab, SettingsSubTab, StudioTab, TeamsSubTab } from "./icpc-studio-flow";

export type StudioPresetId = "simple" | "infra" | "compact";

export const STUDIO_WIDGETS = [
  {
    id: "queues",
    label: "Live Queues & Pending Actions",
    hint: "Clarifications, balloons, print jobs, and pending judge requests.",
  },
  {
    id: "health",
    label: "Infrastructure Health Strip",
    hint: "1-line judge engine, worker count, and live polling status.",
  },
  {
    id: "attendance",
    label: "Team Attendance & Check-In",
    hint: "Live signed-in count and expandable missing-teams list.",
  },
  {
    id: "announcements",
    label: "Broadcast Announcements",
    hint: "Post and manage live contest-wide notices.",
  },
  {
    id: "projector",
    label: "Hall Projector & TV Link",
    hint: "Secret hall scoreboard URL and rotation controls.",
  },
  {
    id: "workersSummary",
    label: "Workers & Queue Summary",
    hint: "Compact pinned worker fleet and judging backend readout.",
  },
  {
    id: "safeguards",
    label: "Safeguards & Day Mode Card",
    hint: "Quick readout of Contest Day Mode, Lockdown, and deploy pause.",
  },
] as const;

export type StudioWidgetId = (typeof STUDIO_WIDGETS)[number]["id"];
export const STUDIO_WIDGET_IDS: readonly StudioWidgetId[] = STUDIO_WIDGETS.map((w) => w.id);

export const STUDIO_STATIONS = [
  { id: "hub", label: "Contest Hub", labOnly: false },
  { id: "lab_login", label: "Lab Login (/c/CODE)", labOnly: true },
  { id: "judge", label: "Judge Console", labOnly: false },
  { id: "balloons", label: "Balloon Runner", labOnly: true },
  { id: "print_queue", label: "Print Queue", labOnly: true },
  { id: "print_packets", label: "Print Packets", labOnly: true },
  { id: "seat_map", label: "Lab Seat Map", labOnly: true },
  { id: "resolver", label: "Ceremony Resolver", labOnly: false },
  { id: "contest_mode", label: "Contest Mode Report", labOnly: false },
  { id: "domjudge", label: "DOMjudge Jury UI", labOnly: false },
  { id: "load_test", label: "Load-Test Studio", labOnly: false },
] as const;

export type StudioStationId = (typeof STUDIO_STATIONS)[number]["id"];
export const STUDIO_STATION_IDS: readonly StudioStationId[] = STUDIO_STATIONS.map((s) => s.id);
const LAB_ONLY_STATION_SET = new Set<StudioStationId>(
  STUDIO_STATIONS.filter((s) => s.labOnly).map((s) => s.id),
);

export type StudioPresetDef = {
  id: StudioPresetId;
  label: string;
  shortLabel: string;
  description: string;
  compactDensity: boolean;
  hiddenWidgets: readonly StudioWidgetId[];
  hiddenStations: readonly StudioStationId[];
};

export const STUDIO_PRESETS: readonly StudioPresetDef[] = [
  {
    id: "simple",
    label: "Simple (Contest Director)",
    shortLabel: "Simple",
    description: "Clean Control Room with live queues, 1-line health strip, attendance, announcements, and projector.",
    compactDensity: false,
    hiddenWidgets: ["workersSummary", "safeguards"],
    hiddenStations: [],
  },
  {
    id: "infra",
    label: "Infra / Operations",
    shortLabel: "Infra / Ops",
    description: "Pins compact Workers & Safeguards summaries onto Control Room alongside live monitoring.",
    compactDensity: false,
    hiddenWidgets: [],
    hiddenStations: [],
  },
  {
    id: "compact",
    label: "Compact (Contest Day)",
    shortLabel: "Compact",
    description: "Tighter spacing that keeps live queues, status, and announcements above the fold.",
    compactDensity: true,
    hiddenWidgets: ["projector", "workersSummary", "safeguards"],
    hiddenStations: ["print_packets", "seat_map"],
  },
] as const;

export const STUDIO_PRESET_MAP: Record<StudioPresetId, StudioPresetDef> = {
  simple: STUDIO_PRESETS[0]!,
  infra: STUDIO_PRESETS[1]!,
  compact: STUDIO_PRESETS[2]!,
};

export type StudioWorkspacePrefs = {
  preset: StudioPresetId;
  hiddenWidgets: StudioWidgetId[];
  hiddenStations: StudioStationId[];
  compactDensity: boolean;
  /** null = follow smart context-aware default (hidden on solo/online contests, shown on lab/team contests). */
  showLabToolsOverride: boolean | null;
};

export function createPresetWorkspacePrefs(preset: StudioPresetId = "simple"): StudioWorkspacePrefs {
  const def = STUDIO_PRESET_MAP[preset] ?? STUDIO_PRESET_MAP.simple;
  return {
    preset: def.id,
    hiddenWidgets: [...def.hiddenWidgets],
    hiddenStations: [...def.hiddenStations],
    compactDensity: def.compactDensity,
    showLabToolsOverride: null,
  };
}

export const DEFAULT_STUDIO_WORKSPACE_PREFS: StudioWorkspacePrefs = createPresetWorkspacePrefs("simple");

const VALID_PRESETS = new Set<string>(["simple", "infra", "compact"]);
const VALID_WIDGETS = new Set<string>(STUDIO_WIDGET_IDS);
const VALID_STATIONS = new Set<string>(STUDIO_STATION_IDS);

function dedupeValid<T extends string>(raw: unknown, allowed: Set<string>, fallback: readonly T[]): T[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of raw) {
    if (typeof item === "string" && allowed.has(item) && !seen.has(item as T)) {
      seen.add(item as T);
      out.push(item as T);
    }
  }
  return out;
}

/** Parse and validate untrusted stored workspace prefs from localStorage. */
export function parseStudioWorkspacePrefs(raw: unknown): StudioWorkspacePrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return createPresetWorkspacePrefs("simple");
  }
  const obj = raw as Record<string, unknown>;
  const preset: StudioPresetId =
    typeof obj.preset === "string" && VALID_PRESETS.has(obj.preset)
      ? (obj.preset as StudioPresetId)
      : "simple";
  const base = STUDIO_PRESET_MAP[preset];
  const hiddenWidgets = dedupeValid<StudioWidgetId>(obj.hiddenWidgets, VALID_WIDGETS, base.hiddenWidgets);
  const hiddenStations = dedupeValid<StudioStationId>(obj.hiddenStations, VALID_STATIONS, base.hiddenStations);
  const compactDensity =
    typeof obj.compactDensity === "boolean" ? obj.compactDensity : base.compactDensity;
  const showLabToolsOverride =
    typeof obj.showLabToolsOverride === "boolean" ? obj.showLabToolsOverride : null;
  return {
    preset,
    hiddenWidgets,
    hiddenStations,
    compactDensity,
    showLabToolsOverride,
  };
}

export function toggleStudioWidget(prefs: StudioWorkspacePrefs, id: StudioWidgetId): StudioWorkspacePrefs {
  const hidden = new Set(prefs.hiddenWidgets);
  if (hidden.has(id)) hidden.delete(id);
  else hidden.add(id);
  return { ...prefs, hiddenWidgets: Array.from(hidden) };
}

export function toggleStudioStation(prefs: StudioWorkspacePrefs, id: StudioStationId): StudioWorkspacePrefs {
  const hidden = new Set(prefs.hiddenStations);
  if (hidden.has(id)) hidden.delete(id);
  else hidden.add(id);
  return { ...prefs, hiddenStations: Array.from(hidden) };
}

export function isStudioWidgetVisible(prefs: StudioWorkspacePrefs, id: StudioWidgetId): boolean {
  return !prefs.hiddenWidgets.includes(id);
}

/** True when current widget/station/density settings exactly match the active preset defaults. */
export function matchesStudioPreset(prefs: StudioWorkspacePrefs): boolean {
  const def = STUDIO_PRESET_MAP[prefs.preset];
  if (!def) return false;
  if (prefs.compactDensity !== def.compactDensity) return false;
  if (prefs.hiddenWidgets.length !== def.hiddenWidgets.length) return false;
  if (prefs.hiddenStations.length !== def.hiddenStations.length) return false;
  const widgetSet = new Set<StudioWidgetId>(prefs.hiddenWidgets);
  if (!def.hiddenWidgets.every((w) => widgetSet.has(w))) return false;
  const stationSet = new Set<StudioStationId>(prefs.hiddenStations);
  return def.hiddenStations.every((s) => stationSet.has(s));
}

/** Compute zero-config context-aware visibility defaults for onsite lab tools. */
export function resolveStudioContextVisibility(input: {
  participantMode: "team" | "solo" | "both";
  hasAssignedLabsOrSeats: boolean;
  showLabToolsOverride: boolean | null;
}): {
  isSoloOnlineDefault: boolean;
  showLabTools: boolean;
} {
  const isSoloOnlineDefault = input.participantMode === "solo" && !input.hasAssignedLabsOrSeats;
  const showLabTools = input.showLabToolsOverride ?? !isSoloOnlineDefault;
  return {
    isSoloOnlineDefault,
    showLabTools,
  };
}

/** Return the Live Station IDs that are available for the given contest capabilities. */
export function getAvailableStudioStationIds(input: {
  contestModeSessionId: string | null;
  canOpenDomjudge: boolean;
  judgeBackend: "native" | "domjudge" | "shadow";
  isNonProd: boolean;
}): StudioStationId[] {
  const ids: StudioStationId[] = [
    "hub",
    "lab_login",
    "judge",
    "balloons",
    "print_queue",
    "print_packets",
    "seat_map",
    "resolver",
  ];
  if (input.contestModeSessionId) ids.push("contest_mode");
  if (input.canOpenDomjudge && input.judgeBackend !== "native") ids.push("domjudge");
  if (input.isNonProd) ids.push("load_test");
  return ids;
}

/** True when a Live Station link should appear in the sidebar given user pins and context visibility. */
export function isStudioStationVisible(
  prefs: StudioWorkspacePrefs,
  id: StudioStationId,
  showLabTools: boolean,
): boolean {
  if (LAB_ONLY_STATION_SET.has(id) && !showLabTools) return false;
  return !prefs.hiddenStations.includes(id);
}

export type QuickJumpTarget =
  | { kind: "tab"; tab: StudioTab; anchorId?: string; sub?: InfraSubTab | ProblemsSubTab | TeamsSubTab | SettingsSubTab }
  | { kind: "link"; href: string; external?: boolean }
  | { kind: "action"; actionId: "customize" | "walk_in" | "freeze_or_lifecycle" | "health_check" | "toggle_lab_tools" };

export type QuickJumpItem = {
  id: string;
  group: "Sections" | "Live Stations" | "Quick Actions";
  icon: string;
  label: string;
  hint: string;
  keywords: string;
  target: QuickJumpTarget;
};

/** Build capability- and context-aware Quick Jump items scoped to the current contest studio. */
export function buildQuickJumpItems(input: {
  slug: string;
  shortCode: string;
  contestStatus: "draft" | "scheduled" | "running" | "ended" | "archived";
  effectiveFrozen: boolean;
  judgeBackend: "native" | "domjudge" | "shadow";
  canGlobalManage: boolean;
  canOpenDomjudge: boolean;
  showLabTools: boolean;
  contestModeSessionId: string | null;
  isNonProd: boolean;
}): QuickJumpItem[] {
  const enc = encodeURIComponent(input.slug);
  const items: QuickJumpItem[] = [
    // Sections & sub-tabs
    {
      id: "tab:overview",
      group: "Sections",
      icon: "🎛",
      label: "Control Room",
      hint: "Status, live queues, attendance, announcements",
      keywords: "overview home live status clock",
      target: { kind: "tab", tab: "overview" },
    },
    {
      id: "tab:problems:problemset",
      group: "Sections",
      icon: "📚",
      label: "Problems · Problemset",
      hint: "Manage imported problems, limits, and model solutions",
      keywords: "problems list edit limits models",
      target: { kind: "tab", tab: "problems", sub: "problemset", anchorId: "studio-problems-list" },
    },
    {
      id: "tab:problems:import",
      group: "Sections",
      icon: "⚡",
      label: "Problems · Import (Polygon / ZIP)",
      hint: "Pull from Codeforces Polygon or upload ZIP packages",
      keywords: "polygon zip upload import sync",
      target: { kind: "tab", tab: "problems", sub: "import", anchorId: "studio-problems-import" },
    },
    {
      id: "tab:teams:roster",
      group: "Sections",
      icon: "📋",
      label: "Teams · Roster",
      hint: "View teams, passcodes, seats, and DOMjudge sync",
      keywords: "teams roster list credentials",
      target: { kind: "tab", tab: "teams", sub: "roster", anchorId: "studio-teams-roster" },
    },
    {
      id: "tab:teams:import",
      group: "Sections",
      icon: "➕",
      label: "Teams · Add / Import",
      hint: "Import from Arena Form, CSV, or register a team",
      keywords: "import form csv register teams",
      target: { kind: "tab", tab: "teams", sub: "import", anchorId: "studio-teams-import" },
    },
    ...(input.showLabTools
      ? [
          {
            id: "tab:teams:checkin",
            group: "Sections" as const,
            icon: "🪑",
            label: "Teams · Lab Check-In",
            hint: "Live lab check-in desk grid",
            keywords: "checkin desk lab attendance",
            target: { kind: "tab" as const, tab: "teams" as const, sub: "checkin" as const, anchorId: "studio-checkin" },
          },
        ]
      : []),
    {
      id: "tab:roles",
      group: "Sections",
      icon: "🔑",
      label: "Roles & Staff",
      hint: "Staff roster, judge/runner invites, permissions & notifications",
      keywords: "roles staff judges runners permissions notifications matrix",
      target: { kind: "tab", tab: "roles" },
    },
    {
      id: "tab:infra:engine",
      group: "Sections",
      icon: "⚡",
      label: "Infra · Engine & Workers",
      hint: "Native judge engine and connected worker fleet",
      keywords: "infra workers judge engine native",
      target: { kind: "tab", tab: "infra", sub: "engine", anchorId: "studio-native-engine" },
    },
    {
      id: "tab:infra:topology",
      group: "Sections",
      icon: "🗺",
      label: "Infra · Live Topology",
      hint: "Live topology canvas and cluster telemetry",
      keywords: "topology canvas cluster nodes",
      target: { kind: "tab", tab: "infra", sub: "topology", anchorId: "studio-topology" },
    },
    {
      id: "tab:infra:ops",
      group: "Sections",
      icon: "🧪",
      label: "Infra · Testcases & Rejudge",
      hint: "Testcase previews, CAS pre-warm, and batch rejudge",
      keywords: "rejudge testcases cas prewarm",
      target: { kind: "tab", tab: "infra", sub: "ops", anchorId: "studio-native-ops" },
    },
    ...(input.canGlobalManage || input.judgeBackend !== "native"
      ? [
          {
            id: "tab:infra:safeguards",
            group: "Sections" as const,
            icon: "🛡",
            label: "Infra · Safeguards & Limits",
            hint: "Contest Day Mode, lockdown, scaling limits, DOMjudge ops",
            keywords: "safeguards day mode lockdown scaling limits waf",
            target: { kind: "tab" as const, tab: "infra" as const, sub: "safeguards" as const, anchorId: "studio-safeguards" },
          },
        ]
      : []),
    {
      id: "tab:ceremony",
      group: "Sections",
      icon: "🏆",
      label: "Ceremony & Exports",
      hint: "Medals, resolver exports, upsolving, and code archive",
      keywords: "ceremony awards medals resolver export ghost upsolving code",
      target: { kind: "tab", tab: "ceremony" },
    },
    {
      id: "tab:settings:general",
      group: "Sections",
      icon: "🗓",
      label: "Settings · General & Schedule",
      hint: "Title, short code, start time, duration, and freeze schedule",
      keywords: "settings schedule time extend freeze duration",
      target: { kind: "tab", tab: "settings", sub: "general", anchorId: "studio-schedule" },
    },
    {
      id: "tab:settings:registration",
      group: "Sections",
      icon: "📝",
      label: "Settings · Registration & Format",
      hint: "Team/Solo mode, linked Arena Form, and top banner",
      keywords: "registration format team solo form banner",
      target: { kind: "tab", tab: "settings", sub: "registration", anchorId: "studio-format-registration" },
    },
    {
      id: "tab:settings:policy",
      group: "Sections",
      icon: "⚖",
      label: "Settings · Penalties & Policy",
      hint: "Balloon rules, team adjustments, IDE policy, cooldown",
      keywords: "policy penalties balloon rules dq ide cooldown domjudge",
      target: { kind: "tab", tab: "settings", sub: "policy", anchorId: "studio-balloon-rules" },
    },
    {
      id: "tab:settings:audit",
      group: "Sections",
      icon: "📜",
      label: "Settings · Audit Log & Danger",
      hint: "Contest audit trail and contest deletion",
      keywords: "audit log history delete danger",
      target: { kind: "tab", tab: "settings", sub: "audit", anchorId: "studio-audit-log" },
    },

    // Live Stations
    {
      id: "station:hub",
      group: "Live Stations",
      icon: "🌐",
      label: "Open Contest Hub",
      hint: `/icpc/${input.slug}`,
      keywords: "contest hub public scoreboard",
      target: { kind: "link", href: `/icpc/${enc}` },
    },
    {
      id: "station:judge",
      group: "Live Stations",
      icon: "⚖",
      label: "Open Judge Console",
      hint: "Review submissions and answer clarifications",
      keywords: "judge console clarifications submissions",
      target: { kind: "link", href: `/icpc/${enc}/judge` },
    },
    {
      id: "station:resolver",
      group: "Live Stations",
      icon: "🎬",
      label: "Open Ceremony Resolver",
      hint: "Animated closing-ceremony standings reveal",
      keywords: "resolver ceremony standings reveal",
      target: { kind: "link", href: `/icpc/${enc}/resolver` },
    },
    ...(input.showLabTools
      ? [
          {
            id: "station:balloons",
            group: "Live Stations" as const,
            icon: "🎈",
            label: "Open Balloon Runner",
            hint: "Live balloon pickup & delivery queue",
            keywords: "balloons runner delivery",
            target: { kind: "link" as const, href: `/icpc/${enc}/balloons` },
          },
          {
            id: "station:print_queue",
            group: "Live Stations" as const,
            icon: "🖨",
            label: "Open Print Queue",
            hint: "Lab source code printing queue",
            keywords: "print queue lab",
            target: { kind: "link" as const, href: `/icpc/${enc}/print-queue` },
          },
          {
            id: "station:seat_map",
            group: "Live Stations" as const,
            icon: "🗺",
            label: "Open Lab Seat Map",
            hint: "Interactive lab seating layout",
            keywords: "seat map lab desks",
            target: { kind: "link" as const, href: `/icpc/${enc}/seat-map` },
          },
          {
            id: "station:print_packets",
            group: "Live Stations" as const,
            icon: "📄",
            label: "Open Print Packets",
            hint: "Printable desk credential sheets",
            keywords: "print packets credentials desks",
            target: { kind: "link" as const, href: `/icpc/${enc}/print`, external: true },
          },
          {
            id: "station:lab_login",
            group: "Live Stations" as const,
            icon: "💻",
            label: `Lab Login (/c/${input.shortCode})`,
            hint: "Desk login page for lab PCs",
            keywords: "lab login short code desk",
            target: { kind: "link" as const, href: `/c/${encodeURIComponent(input.shortCode)}`, external: true },
          },
        ]
      : []),
    ...(input.contestModeSessionId
      ? [
          {
            id: "station:contest_mode",
            group: "Live Stations" as const,
            icon: "📊",
            label: "Open Contest Mode Report",
            hint: "IDE proctoring & integrity audit",
            keywords: "contest mode ide integrity audit report",
            target: {
              kind: "link" as const,
              href: `/contest-mode/${encodeURIComponent(input.contestModeSessionId)}`,
              external: true,
            },
          },
        ]
      : []),
    ...(input.canOpenDomjudge && input.judgeBackend !== "native"
      ? [
          {
            id: "station:domjudge",
            group: "Live Stations" as const,
            icon: "🏛",
            label: "Open DOMjudge Jury UI",
            hint: "External DOMjudge administration console",
            keywords: "domjudge jury external",
            target: { kind: "link" as const, href: "/api/judge-auth/login?next=/jury", external: true },
          },
        ]
      : []),
    ...(input.isNonProd
      ? [
          {
            id: "station:load_test",
            group: "Live Stations" as const,
            icon: "🔥",
            label: "Open Load-Test Studio",
            hint: "Staging judge load-testing harness",
            keywords: "load test stress staging",
            target: { kind: "link" as const, href: `/icpc/${enc}/admin/load-test` },
          },
        ]
      : []),

    // Quick Actions
    {
      id: "action:customize",
      group: "Quick Actions",
      icon: "⚙",
      label: "Customize Studio Workspace",
      hint: "Switch presets (Simple / Infra / Compact) & pin widgets",
      keywords: "customize preset simple infra compact layout widgets",
      target: { kind: "action", actionId: "customize" },
    },
    {
      id: "action:walk_in",
      group: "Quick Actions",
      icon: "➕",
      label: input.showLabTools ? "Add Walk-In Team & Print" : "Quick Add Participant",
      hint: input.showLabTools
        ? "Create desk credentials and open printable sheet"
        : "Create credentials for a late registration",
      keywords: "walk-in walkin add team participant quick print",
      target: { kind: "action", actionId: "walk_in" },
    },
    ...(input.contestStatus !== "archived"
      ? [
          {
            id: "action:lifecycle",
            group: "Quick Actions" as const,
            icon: input.contestStatus === "running" && !input.effectiveFrozen ? "❄" : "▶",
            label:
              input.contestStatus === "draft" || input.contestStatus === "scheduled"
                ? "Pre-Flight & Go Live"
                : input.contestStatus === "running" && !input.effectiveFrozen
                  ? "Freeze Scoreboard Now"
                  : input.contestStatus === "running"
                    ? "End Contest"
                    : input.effectiveFrozen
                      ? "Unfreeze & Open Resolver"
                      : "Open Resolver",
            hint: "Primary contest lifecycle action",
            keywords: "freeze unfreeze start launch end contest go live",
            target: { kind: "action" as const, actionId: "freeze_or_lifecycle" as const },
          },
        ]
      : []),
    {
      id: "action:health",
      group: "Quick Actions",
      icon: "🩺",
      label: "Run Fresh Health Check",
      hint: "Ping judge backend & workers right now",
      keywords: "health check ping status diagnostic",
      target: { kind: "action", actionId: "health_check" },
    },
    {
      id: "action:toggle_lab",
      group: "Quick Actions",
      icon: "🎈",
      label: input.showLabTools ? "Hide Onsite Lab Tools" : "Show Onsite Lab Tools",
      hint: "Toggle Lab Check-In, Balloons, Seat Map, and Print stations",
      keywords: "lab tools solo online balloons seat map print toggle",
      target: { kind: "action", actionId: "toggle_lab_tools" },
    },
  ];

  return items;
}

/** Case-insensitive multi-token filter with label-prefix priority ranking. */
export function filterQuickJumpItems(items: readonly QuickJumpItem[], rawQuery: string): QuickJumpItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [...items];
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: QuickJumpItem; score: number }> = [];

  for (const item of items) {
    const labelLower = item.label.toLowerCase();
    const haystack = `${labelLower} ${item.hint.toLowerCase()} ${item.keywords.toLowerCase()} ${item.group.toLowerCase()}`;
    if (!tokens.every((t) => haystack.includes(t))) continue;

    let score = 1;
    if (labelLower.startsWith(q)) score += 100;
    else if (labelLower.includes(q)) score += 50;
    else if (tokens.every((t) => labelLower.includes(t))) score += 25;
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}
