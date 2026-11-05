// Topics offered by the GIT GUD picker (Codeforces tag names).
export const GIT_GUD_TAGS = [
  "greedy",
  "math",
  "implementation",
  "constructive algorithms",
  "dp",
  "brute force",
  "sortings",
  "binary search",
  "number theory",
  "strings",
  "graphs",
  "trees",
  "data structures",
  "dfs and similar",
  "two pointers",
  "bitmasks",
  "combinatorics",
  "geometry",
] as const;

// Divisions, for Gimme's filter and the gitgud picker's BY LETTER mode
// (matched against the contest's name).
export const DIVISIONS = [
  { id: "div1", label: "Div. 1", re: "Div\\. ?1" },
  { id: "div2", label: "Div. 2", re: "Div\\. ?2" },
  { id: "div3", label: "Div. 3", re: "Div\\. ?3" },
  { id: "div4", label: "Div. 4", re: "Div\\. ?4" },
  { id: "edu", label: "Educational", re: "Educational" },
] as const;
export type DivisionId = (typeof DIVISIONS)[number]["id"];

/** Problem letters for BY LETTER ("D" also covers D1 and D2). */
export const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
export type Letter = (typeof LETTERS)[number];

/** A BY LETTER gitgud is stored with its topic set to "@div2:D" (so a reroll keeps the division and letter). */
export function positionTag(div: DivisionId, letter: Letter) {
  return `@${div}:${letter}`;
}

export function parsePosition(tag: string | null): { div: DivisionId; letter: Letter } | null {
  const m = tag ? /^@(div1|div2|div3|div4|edu):([A-H])$/.exec(tag) : null;
  return m ? { div: m[1] as DivisionId, letter: m[2] as Letter } : null;
}

/** "Div. 2 D" for a BY LETTER gitgud. */
export function positionLabel(p: { div: DivisionId; letter: Letter }) {
  return `${DIVISIONS.find((d) => d.id === p.div)!.label} ${p.letter}`;
}
