// The IDE's color themes (File → Theme). Each one is a palette in globals.css
// (`:root[data-palette="…"]`) on top of light or dark mode (`data-theme`); the
// PXL ones are the site's own colors. The choice is kept in this browser, and
// the layout's head script applies it before the first paint.

export const THEMES = [
  { id: "pxl-light", label: "PXL Light", dark: false },
  { id: "catppuccin-latte", label: "Catppuccin Latte", dark: false },
  { id: "github-light", label: "GitHub Light", dark: false },
  { id: "one-light", label: "One Light", dark: false },
  { id: "solarized-light", label: "Solarized Light", dark: false },
  { id: "pxl-dark", label: "PXL Dark", dark: true },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", dark: true },
  { id: "github-dark", label: "GitHub Dark", dark: true },
  { id: "one-dark", label: "One Dark", dark: true },
  { id: "dracula", label: "Dracula", dark: true },
  { id: "monokai", label: "Monokai", dark: true },
  { id: "nord", label: "Nord", dark: true },
  { id: "solarized-dark", label: "Solarized Dark", dark: true },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
export const THEME_KEY = "pxl-theme";

const DARK_IDS = THEMES.filter((t) => t.dark).map((t) => t.id);

/**
 * Runs in <head> before the page paints: the saved theme ("light"/"dark" from
 * before there were themes count as the PXL ones), else the device's mode.
 */
export const themeScript = `try{var d=${JSON.stringify(DARK_IDS)},ids=${JSON.stringify(THEMES.map((t) => t.id))},t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")t="pxl-"+t;if(ids.indexOf(t)<0)t=matchMedia("(prefers-color-scheme: dark)").matches?"pxl-dark":"pxl-light";var r=document.documentElement;r.dataset.theme=d.indexOf(t)<0?"light":"dark";r.dataset.palette=t}catch(e){}`;

/** The theme on the page now. */
export function currentTheme(): ThemeId {
  const p = document.documentElement.dataset.palette;
  return THEMES.find((t) => t.id === p)?.id ?? "pxl-light";
}

/** Switch to a theme and remember it in this browser. */
export function applyTheme(id: ThemeId) {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  const root = document.documentElement;
  root.dataset.theme = theme.dark ? "dark" : "light";
  root.dataset.palette = theme.id;
  try {
    localStorage.setItem(THEME_KEY, theme.id);
  } catch {}
  document.dispatchEvent(
    new CustomEvent("pxl:theme", { detail: { id: theme.id, label: theme.label, dark: theme.dark } }),
  );
}
