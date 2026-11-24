// Pure: reading what trainers type into the training panel (links, lecture
// times) and showing it back. Tested in track-input.test.ts.

import { ammanMidnight, TIME_ZONE } from "./scoring";

export const TRACK_KINDS = ["lecture", "resource", "announcement"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

export const MAX_LINKS = 8;

export type TrackLink = { label: string; url: string };

/** A safe link: http(s) only, so a "javascript:" URL can never end up on the page. */
export function safeUrl(raw: string) {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Split `"Label | value"` on the last `|`, or return `{ label: "", value: line.trim() }`. */
export function splitLabelled(line: string) {
  const s = line.trim();
  const bar = s.lastIndexOf("|");
  return bar >= 0 ? { label: s.slice(0, bar).trim(), value: s.slice(bar + 1).trim() } : { label: "", value: s };
}

/**
 * One link per line, "Slides | https://…" or just the URL (labelled with its
 * site). Returns the links, or the first line that isn't a valid link.
 */
export function parseLinks(text: string): { links: TrackLink[] } | { error: string } {
  const links: TrackLink[] = [];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const { label, value } = splitLabelled(line);
    const url = safeUrl(value);
    if (!url) return { error: `Not a link: "${line.slice(0, 60)}". Use "Label | https://…" or just the https:// link.` };
    links.push({ label: (label || new URL(url).hostname.replace(/^www\./, "")).slice(0, 60), url });
  }
  if (links.length > MAX_LINKS) return { error: `At most ${MAX_LINKS} links per item.` };
  return { links };
}

/** Links back into the textarea format. */
export function linksText(links: TrackLink[]) {
  return links.map((l) => `${l.label} | ${l.url}`).join("\n");
}

/** A datetime-local value ("2026-11-07T18:30"), read as Amman time. Null when empty or invalid. */
export function ammanDateTime(value: string) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [, day, h, min] = m;
  if (Number(h) > 23 || Number(min) > 59) return null;
  return new Date(ammanMidnight(day).getTime() + (Number(h) * 60 + Number(min)) * 60_000);
}

const localFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** An instant as a datetime-local value in Amman time (to prefill the edit form). */
export function toAmmanInput(d: Date) {
  const p = Object.fromEntries(localFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Codeforces handles from "a, b c;d", lowercased and de-duplicated. */
export function handleList(text: string) {
  return [...new Set(text.split(/[\s,;]+/).map((h) => h.trim().toLowerCase()).filter(Boolean))];
}

/** A semester's URL id from its name: "Fall 2026" → "fall-2026". */
export function semesterSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

/** The PSUT semester after `name` (Fall → Spring → Summer → Fall), to prefill the form; "" if it isn't one of those. */
export function nextSemesterName(name: string) {
  const m = /^(fall|spring|summer)\s+(\d{4})$/i.exec(name.trim());
  if (!m) return "";
  const year = Number(m[2]);
  const season = m[1].toLowerCase();
  return season === "fall" ? `Spring ${year + 1}` : season === "spring" ? `Summer ${year}` : `Fall ${year}`;
}
