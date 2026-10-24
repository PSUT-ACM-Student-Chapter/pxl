// Arena level from all-time GIT GUD points: each level needs 100 GP more than
// the one before (level 2 at 100 GP, 3 at 300, 4 at 600, …). Used by the
// arcade design's XP bar and player cards; it never affects scoring.

export function levelFor(gp: number) {
  const total = Math.max(0, Math.floor(gp));
  let level = 1;
  while (50 * (level + 1) * level <= total) level++;
  const floor = 50 * level * (level - 1);
  const next = 50 * (level + 1) * level;
  return { level, into: total - floor, need: next - floor, progress: (total - floor) / (next - floor) };
}

/** Codeforces rank thresholds, for "N points to <next rank>" on player cards. */
const CF_RANKS: [number, string][] = [
  [1200, "Pupil"],
  [1400, "Specialist"],
  [1600, "Expert"],
  [1900, "Candidate Master"],
  [2100, "Master"],
  [2300, "International Master"],
  [2400, "Grandmaster"],
  [2600, "International Grandmaster"],
  [3000, "Legendary Grandmaster"],
];

/** The next Codeforces rank above `rating` and how far it is (null at the top, or unrated). */
export function nextCfRank(rating: number | null) {
  if (rating == null) return null;
  const i = CF_RANKS.findIndex(([at]) => at > rating);
  if (i < 0) return null;
  const from = i === 0 ? 0 : CF_RANKS[i - 1][0];
  const [at, name] = CF_RANKS[i];
  return { name, at, need: at - rating, progress: Math.min(1, Math.max(0, (rating - from) / (at - from))) };
}
