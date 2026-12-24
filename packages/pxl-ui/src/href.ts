const SAFE_EXTERNAL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const INTERNAL_ORIGIN = "https://pxl.invalid";

/**
 * Validate a dynamic href before placing it in `<a href>` / `<Link href>`.
 * Allows internal relative paths (`/`, `#`, `?`, excluding protocol-relative `//`,
 * backslashes, and control characters) and explicit `https:`, `http:`, and `mailto:` URLs.
 */
export function resolveSafeHref(raw: string): { href: string; external: boolean } | null {
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.includes("\\")) return null;
  if (trimmed.startsWith("/") || trimmed.startsWith("#") || trimmed.startsWith("?")) {
    try {
      const parsed = new URL(trimmed, INTERNAL_ORIGIN);
      if (parsed.origin !== INTERNAL_ORIGIN) return null;
      return { href: trimmed, external: false };
    } catch {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) return null;
    return { href: parsed.toString(), external: parsed.protocol !== "mailto:" };
  } catch {
    return null;
  }
}

/** Merge `noopener` and `noreferrer` into a caller-supplied `rel` when opening in `_blank`. */
export function mergeBlankRel(rel?: string): string {
  const tokens = new Set((rel ?? "").split(/\s+/).filter(Boolean));
  tokens.add("noopener");
  tokens.add("noreferrer");
  return [...tokens].join(" ");
}

/** Collapse leading, trailing, and consecutive menu dividers into clean single separators. */
export function normalizeMenuDividers<T extends { kind?: string }>(items: readonly T[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    if (item.kind === "divider") {
      if (out.length === 0 || out[out.length - 1]?.kind === "divider") continue;
    }
    out.push(item);
  }
  while (out.length > 0 && out[out.length - 1]?.kind === "divider") {
    out.pop();
  }
  return out;
}
