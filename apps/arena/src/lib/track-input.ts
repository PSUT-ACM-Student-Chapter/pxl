// Pure: reading what trainers type into the training panel (links, lecture
// times) and showing it back. Tested in track-input.test.ts.

import { ammanMidnight, TIME_ZONE } from "./scoring";

export const TRACK_KINDS = ["lecture", "resource", "announcement"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

export const TRACK_STATUSES = ["draft", "scheduled", "live", "published"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

export const RESOURCE_CATEGORIES = ["slides", "video", "article", "sheet", "template", "book", "other"] as const;
export type ResourceCategory = (typeof RESOURCE_CATEGORIES)[number];

export const PROBLEM_ROLES = ["in_class", "homework", "bonus"] as const;
export type ProblemRole = (typeof PROBLEM_ROLES)[number];

export const MAX_LINKS = 12;
export const MAX_TOPICS = 8;
export const MAX_HINTS = 5;
export const MAX_PROBLEMS_PER_IMPORT = 30;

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

export type ParsedProblemUrl = {
  kind: "cf" | "gym" | "group" | "external";
  url: string;
  problemKey: string | null;
  contestId: number | null;
  index: string | null;
  groupCode: string | null;
  fallbackTitle: string;
};

const CF_HOSTS = new Set(["codeforces.com", "www.codeforces.com", "m1.codeforces.com", "m2.codeforces.com", "m3.codeforces.com", "mirror.codeforces.com"]);

const CF_SHORTHAND_RE = /^(\d{1,7})\s*[-]?\s*([A-Za-z][A-Za-z0-9]{0,2})$/;

/**
 * Parse a question link or Codeforces/Gym shorthand ID (`1950C`, `1950-C`, `104114K`)
 * into Codeforces metadata (public CF, Gym, or Private Group) or treat it as an
 * external judge link. Returns null for invalid inputs.
 */
export function parseProblemUrl(raw: string): ParsedProblemUrl | null {
  const trimmed = raw.trim();
  const short = CF_SHORTHAND_RE.exec(trimmed);
  if (short) {
    const contestId = Number(short[1]);
    const index = short[2].toUpperCase();
    if (Number.isSafeInteger(contestId) && contestId > 0 && contestId <= 10_000_000) {
      if (contestId >= 100_000) {
        return {
          kind: "gym",
          url: `https://codeforces.com/gym/${contestId}/problem/${index}`,
          problemKey: `${contestId}-${index}`,
          contestId,
          index,
          groupCode: null,
          fallbackTitle: `Gym ${contestId}${index}`,
        };
      }
      return {
        kind: "cf",
        url: `https://codeforces.com/problemset/problem/${contestId}/${index}`,
        problemKey: `${contestId}-${index}`,
        contestId,
        index,
        groupCode: null,
        fallbackTitle: `${contestId}${index}`,
      };
    }
  }

  const url = safeUrl(trimmed);
  if (!url) return null;
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, "");

  if (CF_HOSTS.has(host)) {
    // /group/<groupCode>/contest/<contestId>/problem/<index>
    const grp = /^\/group\/([A-Za-z0-9_-]+)\/contest\/(\d+)\/problem\/([A-Za-z][A-Za-z0-9]*)$/i.exec(path);
    if (grp) {
      const groupCode = grp[1];
      const contestId = Number(grp[2]);
      const index = grp[3].toUpperCase();
      if (!Number.isSafeInteger(contestId) || contestId < 100_000 || contestId > 10_000_000) return null;
      return { kind: "group", url, problemKey: `${contestId}-${index}`, contestId, index, groupCode, fallbackTitle: `Group ${contestId}${index}` };
    }
    // /gym/<contestId>/problem/<index>
    const gym = /^\/gym\/(\d+)\/problem\/([A-Za-z][A-Za-z0-9]*)$/i.exec(path);
    if (gym) {
      const contestId = Number(gym[1]);
      const index = gym[2].toUpperCase();
      if (!Number.isSafeInteger(contestId) || contestId < 100_000 || contestId > 10_000_000) return null;
      return { kind: "gym", url, problemKey: `${contestId}-${index}`, contestId, index, groupCode: null, fallbackTitle: `Gym ${contestId}${index}` };
    }
    // /contest/<contestId>/problem/<index> or /problemset/problem/<contestId>/<index>
    const pub = /^\/(?:contest\/(\d+)\/problem|problemset\/problem\/(\d+))\/([A-Za-z][A-Za-z0-9]*)$/i.exec(path);
    if (pub) {
      const contestId = Number(pub[1] ?? pub[2]);
      const index = pub[3].toUpperCase();
      if (!Number.isSafeInteger(contestId) || contestId <= 0 || contestId > 10_000_000) return null;
      return { kind: "cf", url, problemKey: `${contestId}-${index}`, contestId, index, groupCode: null, fallbackTitle: `${contestId}${index}` };
    }
  }

  const tail = path.split("/").filter(Boolean).at(-1) ?? "";
  const cleanHost = host.replace(/^www\./, "");
  return {
    kind: "external",
    url,
    problemKey: null,
    contestId: null,
    index: null,
    groupCode: null,
    fallbackTitle: (tail ? `${cleanHost} · ${tail}` : cleanHost).slice(0, 80),
  };
}

export type ParsedBulkProblem = ParsedProblemUrl & {
  customTitle: string | null;
  role: ProblemRole;
  note: string | null;
};

function normalizeRole(raw: string): ProblemRole | null {
  const clean = raw.toLowerCase().replace(/[\s-]+/g, "_");
  if (clean === "training" || clean === "practice") return "homework";
  if ((PROBLEM_ROLES as readonly string[]).includes(clean)) return clean as ProblemRole;
  return null;
}

export const XP_IN_CLASS = 25;
export const XP_TRAINING = 50;
export const XP_CLEAR_BONUS = 100;

/** XP value for solving one lecture problem. */
export function problemXp(role: ProblemRole): number {
  return role === "in_class" ? XP_IN_CLASS : XP_TRAINING;
}

/** Total earned & possible XP for a lecture's problem set (including full-clear bonus). */
export function lectureXp(problems: { role: ProblemRole; solved: boolean }[]) {
  if (!problems.length) return { earned: 0, possible: 0, cleared: false };
  let earned = 0;
  let possible = XP_CLEAR_BONUS;
  let solvedCount = 0;
  for (const p of problems) {
    const xp = problemXp(p.role);
    possible += xp;
    if (p.solved) {
      earned += xp;
      solvedCount++;
    }
  }
  const cleared = solvedCount === problems.length;
  if (cleared) earned += XP_CLEAR_BONUS;
  return { earned, possible, cleared };
}

/** Fun retro rank title for a student's overall progress on a track. */
export function trackRank(solved: number, total: number): { label: string; color: string } {
  if (total === 0 || solved === 0) return { label: "ROOKIE", color: "bg-beige" };
  const pct = (solved / total) * 100;
  if (pct >= 100) return { label: "LEGEND ★", color: "bg-phosphor" };
  if (pct >= 75) return { label: "MASTER", color: "bg-grape text-white" };
  if (pct >= 50) return { label: "CHALLENGER", color: "bg-sky" };
  if (pct >= 25) return { label: "EXPLORER", color: "bg-amber" };
  return { label: "APPRENTICE", color: "bg-beige" };
}

/**
 * Bulk-paste problems, one per line:
 *   https://codeforces.com/problemset/problem/1754/A
 *   Custom Title | https://codeforces.com/group/.../problem/B
 *   in_class | Warmup | https://codeforces.com/contest/1234/problem/A
 *   training | Practice | https://codeforces.com/contest/1234/problem/B
 */
export function parseProblemsBulk(text: string, defaultRole: ProblemRole = "homework"): { problems: ParsedBulkProblem[] } | { error: string } {
  const out: ParsedBulkProblem[] = [];
  for (const rawLine of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const parts = rawLine.split("|").map((p) => p.trim());
    let role: ProblemRole = defaultRole;
    let customTitle: string | null = null;
    let urlPart = rawLine;

    if (parts.length === 2) {
      const maybeRole = normalizeRole(parts[0]);
      if (maybeRole) {
        role = maybeRole;
      } else if (parts[0]) {
        customTitle = parts[0].slice(0, 120);
      }
      urlPart = parts[1];
    } else if (parts.length >= 3) {
      const maybeRole = normalizeRole(parts[0]);
      if (maybeRole) {
        role = maybeRole;
        customTitle = parts[1] ? parts[1].slice(0, 120) : null;
        urlPart = parts[2];
      } else {
        customTitle = parts[0] ? parts[0].slice(0, 120) : null;
        urlPart = parts[1];
      }
    }

    const parsed = parseProblemUrl(urlPart);
    if (!parsed) return { error: `Not a valid problem link: "${rawLine.slice(0, 70)}".` };
    out.push({ ...parsed, customTitle, role, note: null });
  }
  if (!out.length) return { error: "Paste at least one problem link." };
  if (out.length > MAX_PROBLEMS_PER_IMPORT) return { error: `Add at most ${MAX_PROBLEMS_PER_IMPORT} problems at once.` };
  return { problems: out };
}

/** Comma-separated topic tags, lowercased and de-duplicated. */
export function parseTopics(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",").map((t) => t.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean)) {
    const clean = part.slice(0, 32);
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= MAX_TOPICS) break;
    }
  }
  return out;
}

/** Hints separated by blank lines or `---` (or one per line if no separators). */
export function parseHints(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const chunks = trimmed.includes("\n---\n") || trimmed.includes("\n\n")
    ? trimmed.split(/\n\s*---\s*\n|\n{2,}/)
    : trimmed.split("\n");
  return chunks
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, MAX_HINTS)
    .map((h) => h.slice(0, 500));
}

export function hintsText(hints: string[]): string {
  return hints.join("\n---\n");
}

export type SafeEmbed = { kind: "youtube" | "slides"; src: string; title: string };

/** Convert a YouTube or Google Slides link into a safe iframe embed URL, or null. */
export function embedForUrl(raw: string, label?: string): SafeEmbed | null {
  const url = safeUrl(raw);
  if (!url) return null;
  const u = new URL(url);
  const host = u.hostname.toLowerCase();

  // YouTube
  let ytId: string | null = null;
  if (host === "youtu.be") {
    ytId = u.pathname.slice(1).split("/")[0] || null;
  } else if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") {
    if (u.pathname === "/watch") ytId = u.searchParams.get("v");
    else if (u.pathname.startsWith("/embed/")) ytId = u.pathname.slice(7).split("/")[0] || null;
    else if (u.pathname.startsWith("/live/")) ytId = u.pathname.slice(6).split("/")[0] || null;
  }
  if (ytId && /^[A-Za-z0-9_-]{11}$/.test(ytId)) {
    return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${ytId}`, title: label || "Lecture recording" };
  }

  // Google Slides
  if (host === "docs.google.com") {
    const m = /^\/presentation\/d\/([A-Za-z0-9_-]+)/.exec(u.pathname);
    if (m) {
      return { kind: "slides", src: `https://docs.google.com/presentation/d/${m[1]}/embed?start=false&loop=false`, title: label || "Lecture slides" };
    }
  }

  return null;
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
