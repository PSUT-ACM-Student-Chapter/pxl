// The member's display choices (colors, seasonal effects, Calm / Zen practice): a cookie
// the server reads to render the page right, plus the matching attribute on <html> right away.

export function savePref(name: "pxl-theme" | "pxl-season" | "pxl-zen", value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export function setHtmlData(key: "theme" | "look" | "focusMode", value: string | null) {
  if (value === null) delete document.documentElement.dataset[key];
  else document.documentElement.dataset[key] = value;
}
