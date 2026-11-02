// The sections GIT GUD lists in its SideMenu, in one place so labels, hints
// and icons stay consistent. `icon` is a glyph on a
// small colored square, like the scoreboard cards.

export type BadgeKey = "quest";

export type SubItem = { id: string; label: string; hint: string; icon: string; color: string; badge?: BadgeKey };

export const GIT_GUD_SECTIONS: SubItem[] = [
  { id: "quest", label: "GITGUD", hint: "roll, solve, earn GP", icon: "!", color: "bg-signal text-white", badge: "quest" },
  { id: "gimme", label: "GIMME", hint: "a problem that fits your filters", icon: "?", color: "bg-sky" },
  { id: "upsolve", label: "UPSOLVE", hint: "contest leftovers and old misses", icon: "↻", color: "bg-beige" },
  { id: "sheet", label: "TLE SHEET", hint: "the CP-31 sheet, 800 to 1900", icon: "#", color: "bg-phosphor" },
];
