import type { StudioTab } from "./icpc-studio-flow";

export const STUDIO_SECTION_KEYS = [
  "forms",
  "audit",
  "ceremony",
  "roles",
  "infra",
  "domjudge",
] as const;

export type StudioSectionKey = (typeof STUDIO_SECTION_KEYS)[number];

const STUDIO_SECTION_SET = new Set<string>(STUDIO_SECTION_KEYS);

export function parseStudioSectionKey(raw: string | null | undefined): StudioSectionKey | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return STUDIO_SECTION_SET.has(trimmed) ? (trimmed as StudioSectionKey) : null;
}

/**
 * Pure Native contests run entirely on Arena's built-in workers and never need
 * automatic DOMjudge health/queue/balloon polling. Shadow and DOMjudge contests
 * actively use DOMjudge and continue polling it.
 */
export function shouldPollDomjudgeForBackend(judgeBackend: string | null | undefined): boolean {
  return judgeBackend !== "native";
}

/**
 * Returns the trimmed DOMjudge contest ID for automatic syncs, or `null` when
 * running on pure Native PXL (`judgeBackend === "native"`) where DOMjudge is an
 * optional backup and automatic syncs must be skipped.
 */
export function effectiveDomjudgeContestId(contest: {
  judgeBackend?: string | null;
  domjudgeContestId?: string | null;
}): string | null {
  if (contest.judgeBackend === "native") return null;
  return contest.domjudgeContestId?.trim() || null;
}

/**
 * Decide which optional Studio sections should be eagerly loaded during SSR
 * for a given initial tab & anchor. Everything else is fetched on demand via
 * `/api/icpc/[slug]/admin/section?section=...` when the admin opens that tab.
 */
export function getInitialSectionsForStudioTab(
  tab: StudioTab,
  opts: {
    initialAnchor?: string | null;
    canManageForms: boolean;
    hasLinkedForm: boolean;
  },
): StudioSectionKey[] {
  const sections: StudioSectionKey[] = [];
  if (tab === "teams" && opts.canManageForms && opts.initialAnchor === "studio-teams-import") {
    sections.push("forms");
  } else if (tab === "settings") {
    if (opts.canManageForms && !opts.hasLinkedForm) sections.push("forms");
    if (opts.initialAnchor === "studio-audit-log") sections.push("audit");
  } else if (tab === "ceremony") {
    sections.push("ceremony");
  } else if (tab === "roles") {
    sections.push("roles");
  } else if (tab === "infra") {
    sections.push("infra");
  }
  return sections;
}

/**
 * When `router.refresh()` delivers a new SSR snapshot, only sections included in
 * `ssrSections` are freshly hydrated from the server. Any previously lazy-loaded
 * non-SSR sections must be evicted so they re-fetch fresh data instead of staying stale.
 */
export function computeLoadedSectionsAfterRefresh(
  ssrSections: readonly StudioSectionKey[],
): Partial<Record<StudioSectionKey, boolean>> {
  const next: Partial<Record<StudioSectionKey, boolean>> = {};
  for (const s of ssrSections) {
    next[s] = true;
  }
  return next;
}
