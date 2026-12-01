// Parsing for AtCoder's contest list page (pure, no server imports: unit-tested).

export type AtCoderContest = { id: string; name: string; start: number; durationSec: number; kind: "ABC" | "ARC" | "AGC" | "AHC" | "other"; rated: string };

function kindOf(id: string): AtCoderContest["kind"] {
  const m = /^(abc|arc|agc|ahc)\d/.exec(id);
  return m ? (m[1].toUpperCase() as AtCoderContest["kind"]) : "other";
}

function decode(text: string) {
  return text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

/** AtCoder writes rated ranges as "- 1999", "2000 -", "1600 - 2999" or "All". */
export function ratedRange(text: string) {
  const t = text.replace(/\s+/g, " ").trim();
  if (/^-\s*\d+$/.test(t)) return `≤ ${t.replace(/[^\d]/g, "")}`;
  if (/^\d+\s*-$/.test(t)) return `≥ ${t.replace(/[^\d]/g, "")}`;
  return t.replace(/\s*-\s*/, "–") || "-";
}

/** Only ABC, ARC and AGC (the Codeforces-style rounds) are our focus: the rest are never listed. */
export const isMainRound = (c: AtCoderContest) => c.kind === "ABC" || c.kind === "ARC" || c.kind === "AGC";

/** Parse the upcoming-contests table (exported for tests). */
export function parseUpcoming(html: string): AtCoderContest[] {
  const start = html.indexOf('id="contest-table-upcoming"');
  if (start < 0) return [];
  const end = html.indexOf("</table>", start);
  const table = html.slice(start, end < 0 ? undefined : end);
  const out: AtCoderContest[] = [];
  for (const row of table.split("<tr").slice(1)) {
    const time = /<time class=['"]fixtime[^>]*>([^<]+)<\/time>/.exec(row)?.[1];
    const link = /<a href="\/contests\/([A-Za-z0-9_-]+)">([^<]+)<\/a>/.exec(row);
    const cells = [...row.matchAll(/<td class="text-center">([^<]*)<\/td>/g)].map((m) => m[1].trim());
    const duration = cells.find((c) => /^\d+:\d{2}$/.test(c));
    if (!time || !link || !duration) continue;
    // "2026-10-17 21:00:00+0900" → ISO
    const iso = time.trim().replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
    const startMs = Date.parse(iso);
    const [h, m] = duration.split(":").map(Number);
    if (!Number.isFinite(startMs)) continue;
    out.push({
      id: link[1],
      name: decode(link[2]),
      start: startMs,
      durationSec: h * 3600 + m * 60,
      kind: kindOf(link[1]),
      rated: ratedRange(cells[cells.length - 1] ?? ""),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

