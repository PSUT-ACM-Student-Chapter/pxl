import "server-only";

// Upcoming Codeforces / AtCoder rounds and PSUT Mini Divs, read from PXL
// Arena's public calendar feed so this page never needs updating by hand.

export const ARENA_URL = "https://arena.psutacm.com";

export type Upcoming = { title: string; start: Date; url: string | null; site: "codeforces" | "atcoder" | "psut" };

function unfold(ics: string) {
  return ics.replace(/\r\n[ \t]/g, "").replace(/\r\n/g, "\n");
}

function unescape(v: string) {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");
}

function parseDate(v: string) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

export function parseIcs(ics: string): Upcoming[] {
  const out: Upcoming[] = [];
  for (const block of unfold(ics).split("BEGIN:VEVENT").slice(1)) {
    const field = (name: string) => block.match(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, "m"))?.[1]?.trim();
    const title = field("SUMMARY");
    const start = parseDate(field("DTSTART") ?? "");
    const uid = field("UID") ?? "";
    if (!title || !start) continue;
    out.push({
      title: unescape(title),
      start,
      url: field("URL") ?? null,
      site: uid.startsWith("atcoder") ? "atcoder" : uid.startsWith("minidiv") ? "psut" : "codeforces",
    });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export async function upcomingContests(limit = 5): Promise<Upcoming[]> {
  try {
    const res = await fetch(`${ARENA_URL}/api/contests.ics`, { next: { revalidate: 900 }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return [];
    const now = Date.now();
    return parseIcs(await res.text())
      .filter((c) => c.start.getTime() > now)
      .slice(0, limit);
  } catch {
    // The Arena being down must never break the landing page.
    return [];
  }
}
