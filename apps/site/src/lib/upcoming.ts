import "server-only";

import { ARENA_URL } from "@/data/site";

// Upcoming Codeforces / AtCoder rounds and PSUT Mini Divs, read from PXL
// Arena's public calendar feed (an .ics file) so this page never needs
// updating by hand.

export type Upcoming = { title: string; start: Date; url: string | null; site: "codeforces" | "atcoder" | "psut" };

/** Undoes iCalendar line folding: long lines are split with CRLF + a space or tab. */
function unfold(ics: string) {
  return ics.replace(/\r\n[ \t]/g, "").replace(/\r\n/g, "\n");
}

/** Undoes iCalendar text escaping: an escaped newline becomes a space, escaped , ; and \ become plain. */
function unescape(v: string) {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");
}

// Links from the feed end up in hrefs. Only allow https links to the sites we
// expect, so a tampered feed can't inject javascript: or phishing URLs.
const LINK_HOSTS = new Set(["codeforces.com", "atcoder.jp", "arena.psutacm.com"]);

/** Returns `v` if it is an https link to an allowed host, otherwise null. */
export function safeUrl(v: string | undefined): string | null {
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && LINK_HOSTS.has(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

/** Parses a UTC iCalendar timestamp like 20261018T163000Z. */
function parseDate(v: string) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

/** Reads every VEVENT in the feed, sorted by start time. Events without a title or a valid start are skipped. */
export function parseIcs(ics: string): Upcoming[] {
  const out: Upcoming[] = [];
  for (const block of unfold(ics).split("BEGIN:VEVENT").slice(1)) {
    const field = (name: string) => block.match(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, "m"))?.[1]?.trim();
    const title = field("SUMMARY");
    const start = parseDate(field("DTSTART") ?? "");
    const uid = field("UID") ?? "";
    if (!title || !start) continue;
    out.push({
      title: unescape(title).slice(0, 120),
      start,
      url: safeUrl(field("URL")),
      // The Arena prefixes each event UID with its source.
      site: uid.startsWith("atcoder") ? "atcoder" : uid.startsWith("minidiv") ? "psut" : "codeforces",
    });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * The next `limit` contests that haven't started yet. Returns [] if the Arena
 * is slow (5 s timeout) or down; the response is cached for 15 minutes.
 */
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
