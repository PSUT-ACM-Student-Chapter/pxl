// Remembered choices (colors, design preview): a cookie the server reads to
// render the page right, plus the matching attribute on <html> right away.

export function savePref(name: "pxl-theme" | "pxl-design", value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export function setHtmlData(key: "theme" | "focus", value: string) {
  document.documentElement.dataset[key] = value;
}
