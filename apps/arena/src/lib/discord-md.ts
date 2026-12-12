/**
 * Escape Discord markdown in names and handles (a_b_c would turn italic).
 * Only escapes characters Discord actually parses as markdown — escaping `-`, `(`, `)`, `#` or `>`
 * mid-line makes Discord render literal backslashes (e.g. `Banh\-mi`, `\(Div. 1\)`).
 */
export function md(text: string): string {
  return text
    .replace(/([\\*_~`|[\]])/g, "\\$1")
    .replace(/^(\s*)(#{1,3}(?= )|(?:>|>>>)(?= )|-(?= |# ))/gm, "$1\\$2");
}
