// Pure ICPC Closing-Ceremony Awards & Slides configuration (stored per-contest in `kv`).

import type { MedalConfig } from "./icpc-resolver";

export type SpecialPrizeKind = "first_blood" | "first_to_solve" | "custom";
export type SpecialPrizeAccent = "amber" | "sky" | "emerald" | "fuchsia" | "rose";

export type CeremonySpecialPrize = {
  id: string;
  title: string;
  subtitle: string | null;
  kind: SpecialPrizeKind;
  /** Problem letter (e.g. "A") when kind === "first_to_solve". */
  problemLetter: string | null;
  /** Registered contest team ID when kind === "custom". */
  teamId: string | null;
  /** Optional custom winner label (used when teamId is unset or for non-team winners). */
  winnerName: string | null;
  accent: SpecialPrizeAccent;
};

export type IcpcCeremonyConfig = {
  medals: MedalConfig;
  showMedalSlides: boolean;
  showSpecialPrizeSlides: boolean;
  specialPrizes: CeremonySpecialPrize[];
};

export const DEFAULT_MEDAL_CONFIG: MedalConfig = {
  enabled: true,
  gold: 1,
  silver: 2,
  bronze: 3,
};

export const DEFAULT_CEREMONY_CONFIG: IcpcCeremonyConfig = {
  medals: { ...DEFAULT_MEDAL_CONFIG },
  showMedalSlides: true,
  showSpecialPrizeSlides: true,
  specialPrizes: [
    {
      id: "first-blood",
      title: "First Blood",
      subtitle: "First accepted submission of the contest",
      kind: "first_blood",
      problemLetter: null,
      teamId: null,
      winnerName: null,
      accent: "rose",
    },
  ],
};

const VALID_KINDS = new Set<SpecialPrizeKind>(["first_blood", "first_to_solve", "custom"]);
const VALID_ACCENTS = new Set<SpecialPrizeAccent>(["amber", "sky", "emerald", "fuchsia", "rose"]);
const MAX_MEDALS_PER_TIER = 50;
const MAX_SPECIAL_PRIZES = 30;

export function ceremonyConfigKvKey(contestId: string): string {
  return `icpc:ceremony:${contestId}`;
}

function clampMedalCount(raw: unknown, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(MAX_MEDALS_PER_TIER, Math.floor(n)));
}

export function validateCeremonyConfig(
  input: unknown,
): { ok: true; config: IcpcCeremonyConfig } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Invalid ceremony configuration." };
  }
  const obj = input as Record<string, unknown>;
  const rawMedals =
    obj.medals && typeof obj.medals === "object" && !Array.isArray(obj.medals)
      ? (obj.medals as Record<string, unknown>)
      : {};

  const medals: MedalConfig = {
    enabled: rawMedals.enabled !== undefined ? Boolean(rawMedals.enabled) : true,
    gold: clampMedalCount(rawMedals.gold, DEFAULT_MEDAL_CONFIG.gold),
    silver: clampMedalCount(rawMedals.silver, DEFAULT_MEDAL_CONFIG.silver),
    bronze: clampMedalCount(rawMedals.bronze, DEFAULT_MEDAL_CONFIG.bronze),
  };

  const showMedalSlides = obj.showMedalSlides !== undefined ? Boolean(obj.showMedalSlides) : true;
  const showSpecialPrizeSlides =
    obj.showSpecialPrizeSlides !== undefined ? Boolean(obj.showSpecialPrizeSlides) : true;

  const rawPrizes = Array.isArray(obj.specialPrizes) ? obj.specialPrizes : [];
  if (rawPrizes.length > MAX_SPECIAL_PRIZES) {
    return { ok: false, error: `Maximum ${MAX_SPECIAL_PRIZES} special prizes allowed.` };
  }

  const seenIds = new Set<string>();
  const specialPrizes: CeremonySpecialPrize[] = [];

  for (let i = 0; i < rawPrizes.length; i++) {
    const item = rawPrizes[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;

    const rawKind = typeof p.kind === "string" ? p.kind : "custom";
    const kind: SpecialPrizeKind = VALID_KINDS.has(rawKind as SpecialPrizeKind)
      ? (rawKind as SpecialPrizeKind)
      : "custom";

    const rawTitle = typeof p.title === "string" ? p.title.trim().slice(0, 100) : "";
    if (!rawTitle) {
      return { ok: false, error: `Special prize #${i + 1} needs a title.` };
    }

    const rawSubtitle = typeof p.subtitle === "string" ? p.subtitle.trim().slice(0, 200) : "";
    const rawLetter =
      typeof p.problemLetter === "string" ? p.problemLetter.trim().toUpperCase().slice(0, 4) : "";
    const rawTeamId = typeof p.teamId === "string" ? p.teamId.trim().slice(0, 80) : "";
    const rawWinner = typeof p.winnerName === "string" ? p.winnerName.trim().slice(0, 120) : "";

    const rawAccent = typeof p.accent === "string" ? p.accent : "amber";
    const accent: SpecialPrizeAccent = VALID_ACCENTS.has(rawAccent as SpecialPrizeAccent)
      ? (rawAccent as SpecialPrizeAccent)
      : "amber";

    let id =
      typeof p.id === "string" && p.id.trim().length > 0
        ? p.id.trim().slice(0, 64)
        : `prize-${i + 1}`;
    while (seenIds.has(id)) id = `${id}-${i + 1}`;
    seenIds.add(id);

    specialPrizes.push({
      id,
      title: rawTitle,
      subtitle: rawSubtitle || null,
      kind,
      problemLetter: kind === "first_to_solve" ? rawLetter || null : null,
      teamId: kind === "custom" ? rawTeamId || null : null,
      winnerName: kind === "custom" ? rawWinner || null : null,
      accent,
    });
  }

  return {
    ok: true,
    config: {
      medals,
      showMedalSlides,
      showSpecialPrizeSlides,
      specialPrizes,
    },
  };
}

export function parseCeremonyConfig(raw: string | null | undefined): IcpcCeremonyConfig {
  if (!raw) {
    return {
      medals: { ...DEFAULT_CEREMONY_CONFIG.medals },
      showMedalSlides: DEFAULT_CEREMONY_CONFIG.showMedalSlides,
      showSpecialPrizeSlides: DEFAULT_CEREMONY_CONFIG.showSpecialPrizeSlides,
      specialPrizes: DEFAULT_CEREMONY_CONFIG.specialPrizes.map((p) => ({ ...p })),
    };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    const res = validateCeremonyConfig(parsed);
    return res.ok ? res.config : parseCeremonyConfig(null);
  } catch {
    return parseCeremonyConfig(null);
  }
}
