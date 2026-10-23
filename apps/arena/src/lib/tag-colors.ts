// A fixed color per Codeforces topic, so "dp" is the same color on every
// chart (site and Discord). Common topics get hand-picked colors from the
// Arena palette; any other topic gets one from the same palette by its name.
// Bars always carry their topic as text too, so color is never the only cue.

const PALETTE = ["#0085ca", "#d7263d", "#2e9e4f", "#e0a020", "#5b4b9a", "#0b1f4b", "#a8956a", "#1a9e8f", "#c2558c", "#7a8a1f"];

const FIXED: Record<string, string> = {
  greedy: "#0085ca",
  math: "#d7263d",
  implementation: "#2e9e4f",
  "constructive algorithms": "#e0a020",
  dp: "#5b4b9a",
  "brute force": "#a8956a",
  "data structures": "#0b1f4b",
  sortings: "#1a9e8f",
  "binary search": "#c2558c",
  "number theory": "#7a8a1f",
  graphs: "#3a6fd8",
  strings: "#b5651d",
  "dfs and similar": "#2a7f62",
  trees: "#6b8e23",
  "two pointers": "#8b4f9e",
  combinatorics: "#b03a48",
  bitmasks: "#4f6d7a",
  geometry: "#9c6b30",
};

export function tagColor(tag: string) {
  if (FIXED[tag]) return FIXED[tag];
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
