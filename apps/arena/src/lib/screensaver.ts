// PXL Arena Screensaver: mode catalog, persisted preferences, and secret-word detection.
// Pure module (no DOM required except inside the browser storage helpers) so it can be unit-tested.

export const SCREENSAVER_MODES = [
  "cats-bugs",
  "dvd",
  "flying",
  "pong",
  "matrix",
  "maze",
  "starfield",
] as const;

export type ScreensaverMode = (typeof SCREENSAVER_MODES)[number];

export type ModeMeta = {
  id: ScreensaverMode;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
};

export const MODE_CATALOG: readonly ModeMeta[] = [
  {
    id: "cats-bugs",
    label: "Cats & Bugs",
    shortLabel: "Cats & Bugs",
    icon: "🐱",
    description: "Cats bat a yarn ball along the floor while PXL hunts bugs across the screen.",
  },
  {
    id: "dvd",
    label: "DVD Bounce",
    shortLabel: "DVD",
    icon: "📀",
    description: "Classic bouncing PXL with color shifts, corner-hit counter, and confetti.",
  },
  {
    id: "flying",
    label: "Flying PXLs",
    shortLabel: "Flying",
    icon: "🪽",
    description: "Winged PXLs, floppy disks, and ICPC balloons gliding across a starry CRT sky.",
  },
  {
    id: "pong",
    label: "Verdict Pong",
    shortLabel: "Pong",
    icon: "🏓",
    description: "Two PXLs rally through WA, TLE, and MLE bricks. Move mouse or ↑/↓ to play!",
  },
  {
    id: "matrix",
    label: "Phosphor Rain",
    shortLabel: "Matrix",
    icon: "🟩",
    description: "CRT code rain of AC, O(n log n), and 1e9+7 with PXL peeking through.",
  },
  {
    id: "maze",
    label: "Maze Runner",
    shortLabel: "Maze",
    icon: "🧭",
    description: "Live procedural maze solver as PXL races to the AC trophy.",
  },
  {
    id: "starfield",
    label: "Starfield Warp",
    shortLabel: "Stars",
    icon: "✦",
    description: "Retro 3D phosphor warp with zooming balloons and flying PXLs.",
  },
] as const;

export type ScreensaverSpeed = 0.75 | 1 | 1.5;
export type PongPlayMode = "auto" | "1p" | "2p";
export type MazePlayMode = "auto" | "manual";

export type ScreensaverPrefs = {
  /** Global Arena inactivity screensaver (off by default). */
  idleEnabled: boolean;
  /** Inactivity threshold in minutes before the global overlay appears. */
  idleMinutes: number;
  /** Mode launched on inactivity (defaults to Cats & Bugs). */
  idleMode: ScreensaverMode;
  /** Show the interactive ticking clock inside the screensaver. */
  showClock: boolean;
  /** Subtle CRT scanline + vignette overlay. */
  scanlines: boolean;
  /** Automatically cycle modes every 45 seconds. */
  autoShuffle: boolean;
  /** Animation speed multiplier. */
  speed: ScreensaverSpeed;
};

export const DEFAULT_PREFS: ScreensaverPrefs = {
  idleEnabled: false,
  idleMinutes: 5,
  idleMode: "cats-bugs",
  showClock: true,
  scanlines: true,
  autoShuffle: false,
  speed: 1,
};

export const PREFS_STORAGE_KEY = "pxl-screensaver-prefs-v1";
export const PREFS_EVENT = "pxl:screensaver-prefs";

export function isScreensaverMode(value: unknown): value is ScreensaverMode {
  return typeof value === "string" && (SCREENSAVER_MODES as readonly string[]).includes(value);
}

export function sanitizePrefs(raw: unknown): ScreensaverPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
  const r = raw as Record<string, unknown>;
  const idleMinutes =
    typeof r.idleMinutes === "number" && Number.isFinite(r.idleMinutes)
      ? Math.min(30, Math.max(1, Math.round(r.idleMinutes)))
      : DEFAULT_PREFS.idleMinutes;
  const speed: ScreensaverSpeed = r.speed === 0.75 || r.speed === 1 || r.speed === 1.5 ? r.speed : DEFAULT_PREFS.speed;
  return {
    idleEnabled: typeof r.idleEnabled === "boolean" ? r.idleEnabled : DEFAULT_PREFS.idleEnabled,
    idleMinutes,
    idleMode: isScreensaverMode(r.idleMode) ? r.idleMode : DEFAULT_PREFS.idleMode,
    showClock: typeof r.showClock === "boolean" ? r.showClock : DEFAULT_PREFS.showClock,
    scanlines: typeof r.scanlines === "boolean" ? r.scanlines : DEFAULT_PREFS.scanlines,
    autoShuffle: typeof r.autoShuffle === "boolean" ? r.autoShuffle : DEFAULT_PREFS.autoShuffle,
    speed,
  };
}

export function loadScreensaverPrefs(): ScreensaverPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveScreensaverPrefs(next: ScreensaverPrefs): void {
  if (typeof window === "undefined") return;
  const clean = sanitizePrefs(next);
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore private-mode storage quota failures.
  }
  document.dispatchEvent(new CustomEvent<ScreensaverPrefs>(PREFS_EVENT, { detail: clean }));
}

// ---------------------------------------------------------------------------
// Secret easter-egg triggers (typed words + Konami code)
// ---------------------------------------------------------------------------

export type SecretTrigger = "pspsps" | "ac" | "tle" | "wa" | "bo" | "boo" | "konami";

const SECRET_WORDS: readonly { word: string; trigger: Exclude<SecretTrigger, "konami"> }[] = [
  // Longest first so "boo" matches before "bo" if checked in order.
  { word: "pspsps", trigger: "pspsps" },
  { word: "boo", trigger: "boo" },
  { word: "tle", trigger: "tle" },
  { word: "bo", trigger: "bo" },
  { word: "ac", trigger: "ac" },
  { word: "wa", trigger: "wa" },
];

export const KONAMI_SEQUENCE = [
  "ArrowUp",
  "ArrowUp",
  "ArrowDown",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowLeft",
  "ArrowRight",
  "b",
  "a",
] as const;

/**
 * Append a printable character to the rolling buffer and check if it ends in a secret word.
 * Returns the matched trigger (if any) and the trimmed next buffer.
 */
export function matchSecretWord(
  buffer: string,
  key: string,
): { nextBuffer: string; trigger: Exclude<SecretTrigger, "konami"> | null } {
  if (key.length !== 1 || !/[a-z]/i.test(key)) return { nextBuffer: buffer, trigger: null };
  const next = (buffer + key.toLowerCase()).slice(-12);
  // Special case: "bo" should still fire immediately, while typing a second "o" upgrades to "boo".
  if (next.endsWith("boo")) return { nextBuffer: "", trigger: "boo" };
  for (const { word, trigger } of SECRET_WORDS) {
    if (word === "boo") continue;
    if (next.endsWith(word)) {
      // Keep trailing "bo" in buffer so a subsequent "o" can still trigger "boo".
      return { nextBuffer: word === "bo" ? "bo" : "", trigger };
    }
  }
  return { nextBuffer: next, trigger: null };
}

/**
 * Append a key name to the Konami buffer and report whether the full sequence completed.
 */
export function matchKonami(buffer: readonly string[], key: string): { nextBuffer: string[]; matched: boolean } {
  const normalized = key.length === 1 ? key.toLowerCase() : key;
  const next = [...buffer, normalized].slice(-KONAMI_SEQUENCE.length);
  const matched =
    next.length === KONAMI_SEQUENCE.length &&
    KONAMI_SEQUENCE.every((expected, idx) => next[idx] === expected);
  return { nextBuffer: matched ? [] : next, matched };
}

/** Format HH:MM:SS and short date for the interactive clock. */
export function formatClockParts(now: Date): { hours: string; minutes: string; seconds: string; dateLabel: string; isWitchingHour: boolean; isLeetTime: boolean } {
  const h = now.getHours();
  const m = now.getMinutes();
  const s = now.getSeconds();
  const pad = (n: number) => String(n).padStart(2, "0");
  const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return {
    hours: pad(h),
    minutes: pad(m),
    seconds: pad(s),
    dateLabel: `${days[now.getDay()]} ${pad(now.getDate())} ${months[now.getMonth()]}`,
    isWitchingHour: h === 3,
    isLeetTime: h === 13 && m === 37,
  };
}
