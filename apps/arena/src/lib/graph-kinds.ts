// The charts /api/graph/<kind> can draw (used by the route and the /graph command).
// scope: member (?handle=), club (all of PSUT, no handle) or round (?contest=<id>).
export const GRAPH_KINDS = [
  { id: "rating", label: "Rating history", scope: "member" },
  { id: "perf", label: "Performance per round", scope: "member" },
  { id: "extreme", label: "Extremes: hardest solved, easiest unsolved", scope: "member" },
  { id: "speed", label: "Solve speed in rounds", scope: "member" },
  { id: "difficulty", label: "Solved by difficulty", scope: "member" },
  { id: "scatter", label: "Solves by rating over time", scope: "member" },
  { id: "curve", label: "Total solved over time", scope: "member" },
  { id: "tags", label: "Top topics", scope: "member" },
  { id: "activity", label: "Solves per week", scope: "member" },
  { id: "howgud", label: "Gitgud history", scope: "member" },
  { id: "distrib", label: "PSUT rating distribution", scope: "club" },
  { id: "visualrank", label: "A round: rating change by place", scope: "round" },
] as const;
export type GraphKind = (typeof GRAPH_KINDS)[number]["id"];
export type GraphScope = (typeof GRAPH_KINDS)[number]["scope"];
