// Pure Stage Mode rules: custom slide sanitization, deterministic draw sequencing,
// slot-machine reel candidates, and auto-generated contest hype slide deck builder.

export type StageContestKind = "tournament" | "icpc" | "minidiv";

export type StageSlidePlacement = "after_welcome" | "after_rules" | "after_draw";

export type StageCustomSlide = {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  body: string;
  imageUrl?: string;
  placement: StageSlidePlacement;
};

export type StageParticipant = {
  id: string;
  label: string;
  sublabel?: string | null;
  seed?: number | null;
  rating?: number | null;
  tierLabel?: string | null;
  tierKey?: "easy" | "medium" | "hard" | null;
  seatLabel?: string | null;
  isChampion?: boolean;
};

export type StageMatchup = {
  id: string;
  roundLabel: string;
  labelA: string;
  labelB: string;
  seedA?: number | null;
  seedB?: number | null;
  seatA?: string | null;
  seatB?: string | null;
  tierLabel?: string | null;
};

export type StageRuleCard = {
  label: string;
  value: string;
  detail?: string;
};

export type StagePodiumEntry = {
  rank: number;
  label: string;
  metric?: string | null;
};

export type StageContestSnapshot = {
  kind: StageContestKind;
  id: string;
  title: string;
  description?: string | null;
  status: string;
  deliveryMode: "online" | "onsite" | "hybrid";
  venue?: string | null;
  startsAtIso?: string | null;
  endsAtIso?: string | null;
  joinUrl: string;
  joinPath: string;
  shortCode?: string | null;
  liveActionUrl: string;
  liveActionLabel: string;
  secondaryActionUrl?: string | null;
  secondaryActionLabel?: string | null;
  registeredCount: number;
  maxParticipants?: number | null;
  participantNoun: "teams" | "players";
  rules: StageRuleCard[];
  participants: StageParticipant[];
  lockedMatchups: StageMatchup[];
  podium: StagePodiumEntry[];
  drawSeed: string;
  drawLocked: boolean;
  drawModeLabel: string;
  drawRevealCount: number;
  customSlides: StageCustomSlide[];
};

export type StageDrawMode = "matchups" | "seats" | "spotlight";

export type StageDrawCard = {
  id: string;
  index: number;
  badge: string;
  headline: string;
  leftLabel: string;
  leftMeta?: string | null;
  rightLabel?: string | null;
  rightMeta?: string | null;
  footer?: string | null;
};

export type StageDeckSlide =
  | { id: string; kind: "welcome"; navLabel: string }
  | { id: string; kind: "rules"; navLabel: string }
  | { id: string; kind: "roster"; navLabel: string }
  | { id: string; kind: "draw"; navLabel: string }
  | { id: string; kind: "custom"; navLabel: string; slide: StageCustomSlide }
  | { id: string; kind: "action"; navLabel: string };

export const MAX_CUSTOM_SLIDES = 12;
export const MAX_SLIDE_TITLE_LEN = 90;
export const MAX_SLIDE_SUBTITLE_LEN = 140;
export const MAX_SLIDE_BADGE_LEN = 32;
export const MAX_SLIDE_BODY_LEN = 1200;
export const MAX_SLIDE_IMAGE_URL_LEN = 500;
export const MAX_STAGE_REVEAL_COUNT = 500;

function stripControlChars(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isPrivateIpv6(bare: string): boolean {
  const lower = bare.toLowerCase();
  if (lower === "::" || lower === "::1" || lower === "0:0:0:0:0:0:0:0" || lower === "0:0:0:0:0:0:0:1") {
    return true;
  }
  // Unique-local fc00::/7 and link-local fe80::/10
  if (/^f[cd][0-9a-f]{0,2}:/.test(lower) || /^fe[89ab][0-9a-f]{0,1}:/.test(lower)) {
    return true;
  }
  // IPv4-mapped IPv6 ::ffff:a.b.c.d or ::ffff:xxxx:yyyy
  const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(lower);
  if (mappedDotted) return isPrivateIpv4(mappedDotted[1]!);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16);
    const lo = parseInt(mappedHex[2]!, 16);
    return isPrivateIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
  }
  // Block any other non-global/zero-prefix IPv6 literals conservatively
  if (lower.startsWith("::ffff:")) return true;
  return false;
}

/**
 * Validate optional custom slide image URL: only public https:// URLs are allowed
 * (blocks javascript:, data:, file:, localhost/trailing-dot, IPv4/IPv6 private literals,
 * while permitting legitimate public domains such as fcdn.example.com).
 */
export function normalizeStageImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = stripControlChars(raw).trim();
  if (!trimmed || trimmed.length > MAX_SLIDE_IMAGE_URL_LEN) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username || parsed.password) return undefined;

  const rawHost = parsed.hostname.toLowerCase();
  const isBracketed = rawHost.startsWith("[") && rawHost.endsWith("]");
  const bare = (isBracketed ? rawHost.slice(1, -1) : rawHost).replace(/\.+$/, "");
  if (!bare) return undefined;

  if (
    bare === "localhost" ||
    bare.endsWith(".localhost") ||
    bare.endsWith(".local") ||
    bare.endsWith(".internal")
  ) {
    return undefined;
  }
  if (bare.includes(":")) {
    if (isPrivateIpv6(bare)) return undefined;
  } else if (/^\d+$/.test(bare) || isPrivateIpv4(bare)) {
    return undefined;
  }
  return parsed.toString();
}

export function normalizeStagePlacement(raw: unknown): StageSlidePlacement {
  if (raw === "after_welcome" || raw === "after_rules" || raw === "after_draw") return raw;
  return "after_rules";
}

export function isStageFinishedStatus(status: string): boolean {
  return status === "finished" || status === "ended" || status === "archived";
}

/** Whether a contest's live draw seed is locked and must not be rerolled. */
export function isStageDrawLocked(input: {
  kind: StageContestKind;
  status: string;
  hasLockedSeed?: boolean;
}): boolean {
  if (input.status === "running" || input.status === "cancelled" || isStageFinishedStatus(input.status)) {
    return true;
  }
  if (input.kind === "tournament" && input.hasLockedSeed) return true;
  return false;
}

export function normalizeCustomSlides(raw: unknown): StageCustomSlide[] {
  if (!Array.isArray(raw)) return [];
  const out: StageCustomSlide[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.length && out.length < MAX_CUSTOM_SLIDES; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title = stripControlChars(String(rec.title ?? "")).trim().slice(0, MAX_SLIDE_TITLE_LEN);
    const body = stripControlChars(String(rec.body ?? "")).trim().slice(0, MAX_SLIDE_BODY_LEN);
    if (!title && !body) continue;

    const subtitle = stripControlChars(String(rec.subtitle ?? "")).trim().slice(0, MAX_SLIDE_SUBTITLE_LEN) || undefined;
    const badge = stripControlChars(String(rec.badge ?? "")).trim().slice(0, MAX_SLIDE_BADGE_LEN) || undefined;
    const imageUrl = normalizeStageImageUrl(rec.imageUrl);
    const placement = normalizeStagePlacement(rec.placement);

    let id = stripControlChars(String(rec.id ?? ""))
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 32);
    if (!id || seenIds.has(id)) {
      id = `slide-${out.length + 1}`;
      while (seenIds.has(id)) id = `${id}x`;
    }
    seenIds.add(id);

    out.push({
      id,
      title: title || "Announcement",
      ...(subtitle ? { subtitle } : {}),
      ...(badge ? { badge } : {}),
      body,
      ...(imageUrl ? { imageUrl } : {}),
      placement,
    });
  }
  return out;
}

/** Deterministic PRNG (Mulberry32 seeded by FNV-1a) so projector reloads never alter a draw. */
function seededStageRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = (h || 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle<T>(items: readonly T[], seedStr: string): T[] {
  const rng = seededStageRng(seedStr);
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Available draw modes for a given contest snapshot (always non-empty). */
export function availableStageDrawModes(snapshot: Pick<StageContestSnapshot, "lockedMatchups" | "participants">): StageDrawMode[] {
  const modes: StageDrawMode[] = [];
  if (snapshot.lockedMatchups.length > 0 || snapshot.participants.length >= 2) {
    modes.push("matchups");
  }
  if (snapshot.participants.some((p) => Boolean(p.seatLabel))) {
    modes.push("seats");
  }
  modes.push("spotlight");
  return modes;
}

/**
 * Build deterministic, refresh-safe draw reveal cards for the Interactive Live Draw slide.
 * - `matchups`: locked bracket matchups when available, otherwise deterministic seeded pairs from `drawSeed`.
 * - `seats`: participant-to-seat reveal cards when onsite seats are assigned.
 * - `spotlight`: deterministic hype order of participants / teams.
 */
export function buildStageDrawCards(
  snapshot: Pick<StageContestSnapshot, "lockedMatchups" | "participants" | "drawSeed" | "drawLocked" | "participantNoun">,
  mode: StageDrawMode,
  overrideSeed?: string,
): StageDrawCard[] {
  const seed = overrideSeed ?? snapshot.drawSeed;

  if (mode === "seats") {
    const seated = [...snapshot.participants]
      .filter((p) => Boolean(p.seatLabel))
      .sort((a, b) => compareAscii(a.id, b.id));
    const ordered = deterministicShuffle(seated, `${seed}:seats`);
    return ordered.map((p, idx) => ({
      id: `seat-${p.id}`,
      index: idx,
      badge: overrideSeed ? `REHEARSAL SEAT #${idx + 1}` : `SEAT DRAW #${idx + 1}`,
      headline: p.seatLabel ?? "Assigned Seat",
      leftLabel: p.label,
      leftMeta: p.tierLabel ?? (p.seed ? `Seed #${p.seed}` : null),
      rightLabel: `🪑 ${p.seatLabel}`,
      rightMeta: p.sublabel ?? null,
    }));
  }

  if (mode === "matchups") {
    if (snapshot.lockedMatchups.length > 0 && !overrideSeed) {
      return snapshot.lockedMatchups.map((m, idx) => ({
        id: `match-${m.id}`,
        index: idx,
        badge: `${m.roundLabel.toUpperCase()} · MATCH ${idx + 1}`,
        headline: `${m.labelA} vs ${m.labelB}`,
        leftLabel: m.labelA,
        leftMeta: [m.seedA ? `#${m.seedA}` : null, m.seatA ? `🪑 ${m.seatA}` : null].filter(Boolean).join(" · ") || null,
        rightLabel: m.labelB,
        rightMeta: [m.seedB ? `#${m.seedB}` : null, m.seatB ? `🪑 ${m.seatB}` : null].filter(Boolean).join(" · ") || null,
        footer: m.tierLabel ? `Tier: ${m.tierLabel}` : null,
      }));
    }

    const canonical = [...snapshot.participants].sort((a, b) => compareAscii(a.id, b.id));
    const shuffled = deterministicShuffle(canonical, `${seed}:matchups`);
    const cards: StageDrawCard[] = [];
    for (let i = 0; i < shuffled.length; i += 2) {
      const a = shuffled[i]!;
      const b = shuffled[i + 1] ?? null;
      const idx = cards.length;
      cards.push({
        id: `draw-pair-${a.id}-${b?.id ?? "bye"}`,
        index: idx,
        badge: overrideSeed ? `REHEARSAL DRAW · PAIR ${idx + 1}` : `DRAW · MATCH ${idx + 1}`,
        headline: b ? `${a.label} vs ${b.label}` : `${a.label} · BYE`,
        leftLabel: a.label,
        leftMeta: [a.tierLabel, a.seatLabel ? `🪑 ${a.seatLabel}` : null].filter(Boolean).join(" · ") || null,
        rightLabel: b ? b.label : "BYE",
        rightMeta: b ? [b.tierLabel, b.seatLabel ? `🪑 ${b.seatLabel}` : null].filter(Boolean).join(" · ") || null : "Auto-advance",
      });
    }
    return cards;
  }

  // Spotlight / random draw order
  const canonical = [...snapshot.participants].sort((a, b) => compareAscii(a.id, b.id));
  const shuffled = deterministicShuffle(canonical, `${seed}:spotlight`);
  return shuffled.map((p, idx) => ({
    id: `spot-${p.id}`,
    index: idx,
    badge: overrideSeed
      ? `REHEARSAL SPOTLIGHT #${idx + 1}`
      : `${snapshot.participantNoun === "teams" ? "TEAM" : "PLAYER"} SPOTLIGHT #${idx + 1}`,
    headline: p.label,
    leftLabel: p.label,
    leftMeta: [p.seed ? `Seed #${p.seed}` : null, p.tierLabel, p.rating ? `CF ${p.rating}` : null]
      .filter(Boolean)
      .join(" · ") || null,
    rightLabel: p.seatLabel ? `🪑 ${p.seatLabel}` : null,
    rightMeta: p.sublabel ?? null,
  }));
}

/** Build deterministic slot-machine reel labels that spin and land on `targetLabel`. */
export function buildReelSequence(pool: readonly string[], targetLabel: string, seedStr: string, steps = 10): string[] {
  const unique = [...new Set(pool.filter(Boolean))];
  if (unique.length <= 1) return [targetLabel];
  const rng = seededStageRng(`${seedStr}:reel`);
  const seq: string[] = [];
  for (let i = 0; i < Math.max(2, steps - 1); i++) {
    seq.push(unique[Math.floor(rng() * unique.length)]!);
  }
  seq.push(targetLabel);
  return seq;
}

/** Build the ordered slide deck combining live auto-generated slides + custom organizer slides. */
export function buildContestStageDeck(
  snapshot: Pick<StageContestSnapshot, "customSlides" | "participants" | "lockedMatchups" | "podium" | "status">,
): StageDeckSlide[] {
  const slides: StageDeckSlide[] = [{ id: "welcome", kind: "welcome", navLabel: "Welcome" }];

  for (const cs of snapshot.customSlides.filter((s) => s.placement === "after_welcome")) {
    slides.push({ id: `custom-${cs.id}`, kind: "custom", navLabel: cs.badge || cs.title, slide: cs });
  }

  slides.push({ id: "rules", kind: "rules", navLabel: "Format & Rules" });

  for (const cs of snapshot.customSlides.filter((s) => s.placement === "after_rules")) {
    slides.push({ id: `custom-${cs.id}`, kind: "custom", navLabel: cs.badge || cs.title, slide: cs });
  }

  slides.push({ id: "roster", kind: "roster", navLabel: "Roster" });
  slides.push({ id: "draw", kind: "draw", navLabel: "Live Draw" });

  for (const cs of snapshot.customSlides.filter((s) => s.placement === "after_draw")) {
    slides.push({ id: `custom-${cs.id}`, kind: "custom", navLabel: cs.badge || cs.title, slide: cs });
  }

  slides.push({
    id: "action",
    kind: "action",
    navLabel: snapshot.podium.length > 0 && isStageFinishedStatus(snapshot.status) ? "Podium" : "Go Live",
  });

  return slides;
}

export type StageBodyBlock =
  | { type: "bullet"; text: string }
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string };

/** Parse plain-text organizer slide body into safe structured blocks (zero raw HTML). */
export function parseStageBodyBlocks(body: string): StageBodyBlock[] {
  const lines = stripControlChars(body)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const blocks: StageBodyBlock[] = [];
  for (const line of lines) {
    if (line.startsWith("## ") || line.startsWith("# ")) {
      blocks.push({ type: "heading", text: line.replace(/^#{1,3}\s+/, "") });
    } else if (line.startsWith("- ") || line.startsWith("* ") || line.startsWith("• ")) {
      blocks.push({ type: "bullet", text: line.replace(/^[-*•]\s+/, "") });
    } else {
      blocks.push({ type: "paragraph", text: line });
    }
  }
  return blocks;
}

export function clampRevealCount(count: number, maxCards: number): number {
  if (!Number.isFinite(count)) return 0;
  const safeMax = Number.isFinite(maxCards)
    ? Math.max(0, Math.min(MAX_STAGE_REVEAL_COUNT, Math.floor(maxCards)))
    : MAX_STAGE_REVEAL_COUNT;
  return Math.max(0, Math.min(safeMax, Math.floor(count)));
}
