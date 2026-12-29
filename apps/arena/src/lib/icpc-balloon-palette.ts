// Pure 20-color high-contrast ICPC balloon palette & duplicate-detection helpers.
// Safe to import from both server persistence and "use client" Admin Studio editors.

export const DEFAULT_BALLOON_PALETTE: ReadonlyArray<readonly [string, string]> = [
  ["#EF4444", "Red"],
  ["#3B82F6", "Blue"],
  ["#10B981", "Green"],
  ["#F59E0B", "Amber"],
  ["#8B5CF6", "Purple"],
  ["#EC4899", "Pink"],
  ["#06B6D4", "Cyan"],
  ["#F97316", "Orange"],
  ["#84CC16", "Lime"],
  ["#6366F1", "Indigo"],
  ["#14B8A6", "Teal"],
  ["#E11D48", "Rose"],
  ["#FACC15", "Yellow"],
  ["#0EA5E9", "Sky"],
  ["#22C55E", "Emerald"],
  ["#D946EF", "Fuchsia"],
  ["#92400E", "Brown"],
  ["#64748B", "Slate"],
  ["#FFFFFF", "White"],
  ["#111827", "Black"],
];

export const VALID_BALLOON_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

export function normalizeBalloonHex(hex: string): string {
  return hex.trim().toUpperCase();
}

export function normalizeBalloonLabel(label: string): string {
  return label.trim().toLowerCase();
}

/**
 * Returns true when a 6-digit hex color is light enough that dark text (#111827)
 * provides better WCAG contrast than white text.
 */
export function isLightBalloonHex(hex: string): boolean {
  const norm = normalizeBalloonHex(hex);
  if (!VALID_BALLOON_HEX_RE.test(norm)) return false;
  const n = Number.parseInt(norm.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 >= 150;
}

export type BalloonEditableProblem = {
  id: string;
  letter: string;
  balloonColor: string;
  balloonLabel: string;
};

export type BalloonDuplicateReport = {
  duplicateColors: Set<string>;
  duplicateLabels: Set<string>;
  colorGroups: Array<{ color: string; letters: string[] }>;
  labelGroups: Array<{ label: string; letters: string[] }>;
};

/**
 * Detect duplicate balloon colors (normalized uppercase hex) or labels (case-insensitive)
 * across a contest's problems so 13+ problem contests never confuse runners or teams.
 */
export function findDuplicateBalloons(
  problems: readonly BalloonEditableProblem[],
): BalloonDuplicateReport {
  const byColor = new Map<string, string[]>();
  const byLabel = new Map<string, string[]>();

  for (const p of problems) {
    const color = normalizeBalloonHex(p.balloonColor);
    if (color) {
      const list = byColor.get(color);
      if (list) list.push(p.letter);
      else byColor.set(color, [p.letter]);
    }
    const label = normalizeBalloonLabel(p.balloonLabel);
    if (label) {
      const list = byLabel.get(label);
      if (list) list.push(p.letter);
      else byLabel.set(label, [p.letter]);
    }
  }

  const duplicateColors = new Set<string>();
  const colorGroups: Array<{ color: string; letters: string[] }> = [];
  for (const [color, letters] of byColor) {
    if (letters.length > 1) {
      duplicateColors.add(color);
      colorGroups.push({ color, letters });
    }
  }

  const duplicateLabels = new Set<string>();
  const labelGroups: Array<{ label: string; letters: string[] }> = [];
  for (const [label, letters] of byLabel) {
    if (letters.length > 1) {
      duplicateLabels.add(label);
      labelGroups.push({ label, letters });
    }
  }

  return { duplicateColors, duplicateLabels, colorGroups, labelGroups };
}

/**
 * Assign 100% distinct colors and names from the 20-color palette in problem order.
 * Supports >20 problems gracefully by appending a numbered suffix when wrapping.
 */
export function buildDistinctBalloonAssignments<T extends { id: string }>(
  problems: readonly T[],
): Array<{ problemId: string; balloonColor: string; balloonLabel: string }> {
  return problems.map((p, idx) => {
    const [color, baseLabel] = DEFAULT_BALLOON_PALETTE[idx % DEFAULT_BALLOON_PALETTE.length];
    const cycle = Math.floor(idx / DEFAULT_BALLOON_PALETTE.length);
    return {
      problemId: p.id,
      balloonColor: color,
      balloonLabel: cycle === 0 ? baseLabel : `${baseLabel} ${cycle + 1}`,
    };
  });
}
