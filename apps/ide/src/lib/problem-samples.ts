import type { IdeProblemSample } from "@pxl/ide-protocol/problem";

const KEY = "pxl-ide:problem-samples";
// shortcut: samples stay in this browser, for the newest 50 files; move onto IdeFile if they must follow cloud sync.
const MAX_FILES_WITH_SAMPLES = 50;

/** Sample tests per file id, as sent by the PXL browser extension. */
export function loadSamples(): Record<string, IdeProblemSample[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** Re-reads storage first so two open IDE tabs don't drop each other's samples. */
export function saveSamples(fileId: string, samples: IdeProblemSample[]): Record<string, IdeProblemSample[]> {
  const others = Object.entries(loadSamples()).filter(([id]) => id !== fileId);
  const next = Object.fromEntries([...others, [fileId, samples] as const].slice(-MAX_FILES_WITH_SAMPLES));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  return next;
}
