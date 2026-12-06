// Pure: who gained, who lost and who changed Codeforces rank in a rated round,
// for the round's post in #contest-announcements and the /ratings page.
// The PSUT TLE bot's "Rank updates" embed, done once on the server.

/** Codeforces ranks, lowest first: the rank is the last one whose `min` ≤ rating. */
export const CF_RANKS = [
  { name: "Newbie", min: -Infinity },
  { name: "Pupil", min: 1200 },
  { name: "Specialist", min: 1400 },
  { name: "Expert", min: 1600 },
  { name: "Candidate Master", min: 1900 },
  { name: "Master", min: 2100 },
  { name: "International Master", min: 2300 },
  { name: "Grandmaster", min: 2400 },
  { name: "International Grandmaster", min: 2600 },
  { name: "Legendary Grandmaster", min: 3000 },
] as const;

/** Rank index for a rating (0 = Newbie), or -1 for "Unrated". */
export function rankIndex(rating: number | null) {
  if (rating == null) return -1;
  let i = 0;
  while (i + 1 < CF_RANKS.length && rating >= CF_RANKS[i + 1].min) i++;
  return i;
}

export function rankName(index: number) {
  return index < 0 ? "Unrated" : CF_RANKS[index].name;
}

export type RoundChange = {
  handle: string;
  /** Place in the round. */
  rank: number;
  oldRating: number;
  newRating: number;
  /** Their first rated round: they were Unrated before it, whatever oldRating says. */
  first: boolean;
};

export type RankMove = RoundChange & { delta: number; from: string; to: string; up: boolean };

/** Everyone's delta (best first), and who changed rank (promotions first, then drops; highest new rating first in each). */
export function roundMoves(changes: RoundChange[]) {
  const all: (RankMove & { moved: boolean })[] = changes
    .map((c) => {
      const from = c.first ? -1 : rankIndex(c.oldRating);
      const to = rankIndex(c.newRating);
      return { ...c, delta: c.newRating - c.oldRating, from: rankName(from), to: rankName(to), up: to > from, moved: to !== from };
    })
    .sort((a, b) => b.delta - a.delta || a.rank - b.rank);
  const moved = all.filter((m) => m.moved).sort((a, b) => Number(b.up) - Number(a.up) || b.newRating - a.newRating);
  const strip = ({ handle, rank, oldRating, newRating, first, delta, from, to, up }: RankMove): RankMove => ({ handle, rank, oldRating, newRating, first, delta, from, to, up });
  return {
    deltas: all.map(strip),
    promotions: moved.filter((m) => m.up).map(strip),
    drops: moved.filter((m) => !m.up).map(strip),
    gained: all.filter((m) => m.delta > 0).length,
    lost: all.filter((m) => m.delta < 0).length,
  };
}

/** "+42", "-7", "±0". */
export function signed(n: number) {
  return n > 0 ? `+${n}` : n < 0 ? `${n}` : "±0";
}

/** Estimate single-round performance (undoes CF's -900 new-account first-round offset). */
export function estimatePerformance(oldRating: number, newRating: number) {
  if (oldRating === 0) {
    const base = newRating <= 1200 ? 1400 : 1500;
    const adjusted = newRating <= 1200 ? newRating + 900 : newRating;
    return base + 4 * (adjusted - base);
  }
  return oldRating + 4 * (newRating - oldRating);
}

