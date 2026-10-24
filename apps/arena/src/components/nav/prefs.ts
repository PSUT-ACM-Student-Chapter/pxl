// The member's color choice: a cookie the server reads to render the page in
// the right colors, plus the matching attribute on <html> right away.

export function savePref(name: "pxl-theme", value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export function setHtmlData(key: "theme", value: string) {
  document.documentElement.dataset[key] = value;
}
