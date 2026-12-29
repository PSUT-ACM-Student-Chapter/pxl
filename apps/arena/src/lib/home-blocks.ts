// Every block on the Arena home page (src/app/page.tsx & _home/TodayRetro.tsx).
// Committee sets the global default order & visibility in kv ("site:home-layout");
// each member can override it in users.home_layout (null = follow global default).

export const HOME_BLOCKS = [
  { id: "hiit", label: "HIIT", hint: "active daily HIIT campaign banner", span: "full" },
  { id: "daily", label: "Daily Gud", hint: "today's 4 problems and reset timer", span: "card" },
  { id: "gitgud", label: "Your Gitgud", hint: "your active quest or roll button", span: "card" },
  { id: "week", label: "This Week", hint: "weekly GP, rank, streak and level", span: "card" },
  { id: "duels", label: "Duels", hint: "active and pending 1v1 challenges", span: "card" },
  { id: "next-round", label: "Next Round", hint: "next Codeforces, AtCoder or Mini Div round", span: "card" },
  { id: "training", label: "Training & Lectures", hint: "your semester track, lectures and recommendations", span: "card" },
  { id: "todo", label: "To-do List", hint: "your study blocks, upcoming exams and open tasks", span: "card" },
  { id: "updates", label: "Latest Updates", hint: "your recent coaching, training, duel and club notifications", span: "full" },
  { id: "live-feed", label: "Live Feed", hint: "recent PSUT solves and badge unlocks", span: "full" },
] as const;

export type HomeBlockId = (typeof HOME_BLOCKS)[number]["id"];

export type HomeLayoutConfig = {
  order: HomeBlockId[];
  hidden: HomeBlockId[];
};

export const HOME_BLOCK_IDS: readonly HomeBlockId[] = HOME_BLOCKS.map((b) => b.id);

export const HOME_BLOCK_META = Object.fromEntries(HOME_BLOCKS.map((b) => [b.id, b])) as Record<
  HomeBlockId,
  (typeof HOME_BLOCKS)[number]
>;

export const DEFAULT_HOME_LAYOUT: HomeLayoutConfig = {
  order: [...HOME_BLOCK_IDS],
  // Calm 3-block default (Daily Gud, Your Gitgud, This Week — plus HIIT banner when active).
  // Secondary blocks are 1 click away in the Home Customize modal; existing custom layouts are preserved.
  hidden: ["duels", "next-round", "training", "todo", "updates", "live-feed"],
};

const VALID_IDS = new Set<string>(HOME_BLOCK_IDS);

export function isHomeBlockId(value: unknown): value is HomeBlockId {
  return typeof value === "string" && VALID_IDS.has(value);
}

/**
 * Turn any stored/untrusted block order into a complete, duplicate-free list
 * of all home blocks. Missing blocks are appended in `fallback` order.
 */
export function normalizeHomeOrder(raw: unknown, fallback: readonly HomeBlockId[] = HOME_BLOCK_IDS): HomeBlockId[] {
  const seen = new Set<HomeBlockId>();
  const out: HomeBlockId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isHomeBlockId(item) && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  for (const id of fallback) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of HOME_BLOCK_IDS) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Deduplicate and filter a list of hidden block ids. */
export function normalizeHiddenBlocks(raw: unknown): HomeBlockId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<HomeBlockId>();
  const out: HomeBlockId[] = [];
  for (const item of raw) {
    if (isHomeBlockId(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/** Normalize any stored/untrusted HomeLayoutConfig against a fallback layout. */
export function normalizeHomeLayout(raw: unknown, fallback: HomeLayoutConfig = DEFAULT_HOME_LAYOUT): HomeLayoutConfig {
  if (!raw || typeof raw !== "object") {
    return { order: [...fallback.order], hidden: [...fallback.hidden] };
  }
  const obj = raw as { order?: unknown; hidden?: unknown };
  const order = normalizeHomeOrder(obj.order, fallback.order);
  if (obj.hidden === undefined) {
    return { order, hidden: [...fallback.hidden] };
  }
  const hidden = normalizeHiddenBlocks(obj.hidden);
  // Newly added blocks absent from a previously saved `order` inherit their hidden-by-default state
  // from `fallback.hidden`, so adding an opt-in card never unhides it on existing custom layouts.
  const known = new Set(Array.isArray(obj.order) ? obj.order.filter(isHomeBlockId) : []);
  const hiddenSet = new Set(hidden);
  for (const id of fallback.hidden) {
    if (!known.has(id) && !hiddenSet.has(id)) {
      hidden.push(id);
      hiddenSet.add(id);
    }
  }
  return { order, hidden };
}

/** Strict validator for writes: order must contain every block id once; hidden must be valid unique ids. */
export function parseHomeLayout(raw: unknown): HomeLayoutConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { order?: unknown; hidden?: unknown };
  if (!Array.isArray(obj.order) || obj.order.length !== HOME_BLOCK_IDS.length) return null;
  const seenOrder = new Set<HomeBlockId>();
  const order: HomeBlockId[] = [];
  for (const item of obj.order) {
    if (!isHomeBlockId(item) || seenOrder.has(item)) return null;
    seenOrder.add(item);
    order.push(item);
  }
  const hiddenRaw = obj.hidden ?? [];
  if (!Array.isArray(hiddenRaw)) return null;
  const seenHidden = new Set<HomeBlockId>();
  const hidden: HomeBlockId[] = [];
  for (const item of hiddenRaw) {
    if (!isHomeBlockId(item) || seenHidden.has(item)) return null;
    seenHidden.add(item);
    hidden.push(item);
  }
  return { order, hidden };
}

/** Move `fromId` to the slot currently occupied by `toId`. */
export function moveHomeBlock(order: readonly HomeBlockId[], fromId: HomeBlockId, toId: HomeBlockId): HomeBlockId[] {
  if (fromId === toId) return [...order];
  const from = order.indexOf(fromId);
  const to = order.indexOf(toId);
  if (from === -1 || to === -1) return [...order];
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, fromId);
  return next;
}

/** Shift a block one slot earlier (-1) or later (+1). */
export function shiftHomeBlock(order: readonly HomeBlockId[], id: HomeBlockId, delta: -1 | 1): HomeBlockId[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= order.length) return [...order];
  const next = [...order];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Toggle a block's presence in the hidden list. */
export function toggleHomeBlock(hidden: readonly HomeBlockId[], id: HomeBlockId): HomeBlockId[] {
  return hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
}

export function sameHomeOrder(a: readonly HomeBlockId[], b: readonly HomeBlockId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export function sameHomeLayout(a: HomeLayoutConfig, b: HomeLayoutConfig): boolean {
  if (!sameHomeOrder(a.order, b.order)) return false;
  if (a.hidden.length !== b.hidden.length) return false;
  const setB = new Set(b.hidden);
  return a.hidden.every((id) => setB.has(id));
}

export const HOME_LAYOUT_PRESETS = [
  {
    id: "calm",
    label: "Calm",
    layout: DEFAULT_HOME_LAYOUT,
  },
  {
    id: "compete",
    label: "Compete",
    layout: {
      order: [
        "hiit",
        "daily",
        "gitgud",
        "duels",
        "next-round",
        "week",
        "training",
        "todo",
        "updates",
        "live-feed",
      ] as HomeBlockId[],
      hidden: ["training", "todo", "updates", "live-feed"] as HomeBlockId[],
    },
  },
  {
    id: "all",
    label: "All cards",
    layout: {
      order: [...HOME_BLOCK_IDS] as HomeBlockId[],
      hidden: [] as HomeBlockId[],
    },
  },
] as const;

export type HomePresetId = (typeof HOME_LAYOUT_PRESETS)[number]["id"];

/** Return a fresh HomeLayoutConfig copy for a named preset. */
export function presetHomeLayout(presetId: HomePresetId): HomeLayoutConfig {
  const preset = HOME_LAYOUT_PRESETS.find((p) => p.id === presetId) ?? HOME_LAYOUT_PRESETS[0];
  return { order: [...preset.layout.order], hidden: [...preset.layout.hidden] };
}

/**
 * Return the matching preset ID when `layout` has the same visible/hidden state and order
 * across `availableIds` (defaults to all block IDs).
 */
export function matchHomePreset(
  layout: HomeLayoutConfig,
  availableIds: readonly HomeBlockId[] = HOME_BLOCK_IDS,
): HomePresetId | null {
  const avail = new Set<HomeBlockId>(availableIds);
  const layoutOrder = layout.order.filter((id) => avail.has(id));
  const layoutHidden = new Set(layout.hidden.filter((id) => avail.has(id)));
  for (const preset of HOME_LAYOUT_PRESETS) {
    const presetOrder = preset.layout.order.filter((id) => avail.has(id));
    if (!sameHomeOrder(layoutOrder, presetOrder)) continue;
    const presetHidden = new Set(preset.layout.hidden.filter((id) => avail.has(id)));
    if (layoutHidden.size !== presetHidden.size) continue;
    let allMatch = true;
    for (const id of layoutHidden) {
      if (!presetHidden.has(id)) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return preset.id;
  }
  return null;
}
