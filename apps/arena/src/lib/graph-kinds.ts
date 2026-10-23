// The charts /api/graph/<kind> can draw (used by the route and the /graph command).
export const GRAPH_KINDS = [
  { id: "rating", label: "Rating history" },
  { id: "difficulty", label: "Solved by difficulty" },
  { id: "tags", label: "Top topics" },
  { id: "activity", label: "Solves per week" },
] as const;
export type GraphKind = (typeof GRAPH_KINDS)[number]["id"];
