// Pure Problem Vault types, URL/input parsing (CF, Gym, Group, and safe external https:// links),
// topic tag normalizers, and judging mode badges.

import type { BadgeTone } from "@pxl/ui";
import { parseTournamentProblemInput, type TournamentDifficulty } from "./tournament-engine";

export const VAULT_SOURCE_KINDS = ["polygon", "codeforces", "link"] as const;
export type VaultSourceKind = (typeof VAULT_SOURCE_KINDS)[number];

export const VAULT_JUDGING_MODES = ["native", "cf_poll", "manual"] as const;
export type VaultJudgingMode = (typeof VAULT_JUDGING_MODES)[number];

export const VAULT_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type VaultDifficulty = TournamentDifficulty;

export const MAX_VAULT_TOPICS = 8;
export const MAX_VAULT_TOPIC_LEN = 28;
export const MAX_VAULT_NOTES_LEN = 1000;
export const MAX_VAULT_TITLE_LEN = 120;

export function normalizeVaultDifficulty(raw: unknown, fallback: VaultDifficulty = "medium"): VaultDifficulty {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "easy" || s === "medium" || s === "hard") return s;
  return fallback;
}

export function normalizeVaultSourceKind(raw: unknown, fallback: VaultSourceKind = "codeforces"): VaultSourceKind {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "polygon" || s === "codeforces" || s === "link") return s;
  return fallback;
}

export function defaultJudgingModeForSource(source: VaultSourceKind): VaultJudgingMode {
  switch (source) {
    case "polygon":
      return "native";
    case "codeforces":
      return "cf_poll";
    case "link":
      return "manual";
  }
}

export function judgingModeBadge(mode: VaultJudgingMode): { label: string; tone: BadgeTone } {
  switch (mode) {
    case "native":
      return { label: "Native Worker", tone: "accent" };
    case "cf_poll":
      return { label: "CF Polling", tone: "info" };
    case "manual":
      return { label: "Manual Judge", tone: "warning" };
  }
}

export function vaultDifficultyBadge(diff: VaultDifficulty): { label: string; tone: BadgeTone } {
  switch (diff) {
    case "easy":
      return { label: "Easy", tone: "success" };
    case "medium":
      return { label: "Medium", tone: "warning" };
    case "hard":
      return { label: "Hard", tone: "danger" };
  }
}

/** Normalize comma-separated or array topic tags: lowercase, deduped, trimmed, bounded. */
export function normalizeVaultTopics(raw: string | readonly string[] | null | undefined): string[] {
  if (!raw) return [];
  const items = typeof raw === "string" ? raw.split(/[,;\n]+/) : raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = String(item).replace(/\s+/g, " ").trim().toLowerCase().slice(0, MAX_VAULT_TOPIC_LEN);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_VAULT_TOPICS) break;
  }
  return out;
}

function stableUrlHash(url: string): string {
  // Deterministic 64-bit FNV-1a hex digest (browser- & server-safe without node:crypto).
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 255);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function isNonPublicHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return true;
  // IPv4 private, loopback, link-local, CGNAT (100.64.0.0/10), unspecified
  if (/^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host)) {
    return true;
  }
  // IPv6 loopback, unspecified, link-local, ULA, IPv4-mapped
  if (host.includes(":")) {
    if (
      host === "::" ||
      host === "::1" ||
      host.startsWith("fe80:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }
  return false;
}

/** Validate an external problem URL strictly (public http/https only, blocks credentials & private hosts). */
export function normalizeExternalProblemUrl(raw: string): { url: string; host: string; suggestedTitle: string } | null {
  const s = raw.trim();
  if (!s || s.length > 500) return null;
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (isNonPublicHost(host)) return null;

  const cleanHost = host.replace(/^www\./, "");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const lastSeg = cleanPath.split("/").filter(Boolean).pop() ?? cleanHost;
  let decodedSeg = lastSeg;
  try {
    decodedSeg = decodeURIComponent(lastSeg);
  } catch {
    // Keep raw segment if percent-encoding is malformed.
  }
  const suggestedTitle = `${cleanHost} · ${decodedSeg.slice(0, 60)}`;
  return { url: parsed.toString(), host: cleanHost, suggestedTitle };
}

export type ParsedVaultProblemLink =
  | {
      kind: "codeforces";
      judgingMode: "cf_poll";
      problemKey: string;
      contestId: number;
      problemIndex: string;
      problemUrl: string;
      groupCode: string | null;
      suggestedTitle: string;
    }
  | {
      kind: "link";
      judgingMode: "manual";
      problemKey: string;
      contestId: 0;
      problemIndex: string;
      problemUrl: string;
      groupCode: null;
      suggestedTitle: string;
    };

/**
 * Parse a user-pasted problem line into either a Codeforces/Gym/Group problem (CF polling)
 * or a safe external https:// link (Manual Judge).
 */
export function parseVaultOrTournamentProblemLink(raw: string): ParsedVaultProblemLink | null {
  const cf = parseTournamentProblemInput(raw);
  if (cf) {
    return {
      kind: "codeforces",
      judgingMode: "cf_poll",
      problemKey: cf.problemKey,
      contestId: cf.contestId,
      problemIndex: cf.problemIndex,
      problemUrl: cf.problemUrl,
      groupCode: cf.groupCode,
      suggestedTitle: cf.problemKey,
    };
  }
  const ext = normalizeExternalProblemUrl(raw);
  if (!ext) return null;
  return {
    kind: "link",
    judgingMode: "manual",
    problemKey: `link:${ext.host}:${stableUrlHash(ext.url)}`,
    contestId: 0,
    problemIndex: "EXT",
    problemUrl: ext.url,
    groupCode: null,
    suggestedTitle: ext.suggestedTitle,
  };
}
