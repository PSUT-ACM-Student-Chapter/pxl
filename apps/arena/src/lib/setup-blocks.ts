// Pure setup-page (/me) section order rules & metadata.
// Shared by /me, /admin → HOME LAYOUT (SETUP_ORDER.CFG), and unit tests (no DB imports).

export const SETUP_BLOCK_IDS = ["handle", "discord", "apikey", "settings", "notifications"] as const;
export type SetupBlockId = (typeof SETUP_BLOCK_IDS)[number];

const VALID_IDS = new Set<string>(SETUP_BLOCK_IDS);

export const DEFAULT_SETUP_ORDER: SetupBlockId[] = [...SETUP_BLOCK_IDS];

export const SETUP_BLOCK_META: Record<SetupBlockId, { title: string; label: string; hint: string }> = {
  handle: {
    title: "LINK_HANDLE.EXE",
    label: "Codeforces handle",
    hint: "Verify your Codeforces handle to appear on boards & track solves",
  },
  discord: {
    title: "DISCORD.LNK",
    label: "Connect Discord",
    hint: "1-click Discord connect for instant DM alerts & PXL bot commands",
  },
  apikey: {
    title: "PRIVATE_GROUP_SOLVES",
    label: "Codeforces API key",
    hint: "Read-only key for private group & mashup solves (shown after handle is linked)",
  },
  settings: {
    title: "SETTINGS.CFG",
    label: "Profile settings",
    hint: "Intake batch year & visibility",
  },
  notifications: {
    title: "NOTIFICATIONS.CFG",
    label: "Notification preferences",
    hint: "Channels, topics, presets & muted tracks",
  },
};

/** Normalize any stored/untrusted order array, preserving valid unique IDs and appending missing ones. */
export function normalizeSetupOrder(raw: unknown): SetupBlockId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_SETUP_ORDER];
  const seen = new Set<SetupBlockId>();
  const out: SetupBlockId[] = [];
  for (const item of raw) {
    if (typeof item === "string" && VALID_IDS.has(item)) {
      const id = item as SetupBlockId;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  for (const id of DEFAULT_SETUP_ORDER) {
    if (!seen.has(id)) out.push(id);
  }
  return out;
}

/** Strictly validate an admin-submitted permutation of all setup block IDs. */
export function parseSetupOrder(raw: unknown): SetupBlockId[] | null {
  if (!Array.isArray(raw) || raw.length !== SETUP_BLOCK_IDS.length) return null;
  const seen = new Set<SetupBlockId>();
  const out: SetupBlockId[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !VALID_IDS.has(item)) return null;
    const id = item as SetupBlockId;
    if (seen.has(id)) return null;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function moveSetupBlock(order: SetupBlockId[], from: SetupBlockId, to: SetupBlockId): SetupBlockId[] {
  if (from === to) return order;
  const next = order.filter((id) => id !== from);
  const idx = next.indexOf(to);
  if (idx === -1) return order;
  next.splice(idx, 0, from);
  return next;
}

export function shiftSetupBlock(order: SetupBlockId[], id: SetupBlockId, delta: -1 | 1): SetupBlockId[] {
  const idx = order.indexOf(id);
  const target = idx + delta;
  if (idx === -1 || target < 0 || target >= order.length) return order;
  const next = [...order];
  [next[idx], next[target]] = [next[target], next[idx]];
  return next;
}

export function sameSetupOrder(a: SetupBlockId[], b: SetupBlockId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
