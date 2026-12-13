// Local Draft Auto-Save per Problem in PXL IDE (localStorage keyed by contest + problem + language).

export const ICPC_DRAFT_PREFIX = "pxl-ide:icpc-draft:";
export const MAX_ICPC_DRAFT_CHARS = 128 * 1024;

export type IcpcSavedDraft = {
  code: string;
  updatedAtMs: number;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function getStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function icpcDraftKey(slug: string, problemId: string, language: string): string {
  return `${ICPC_DRAFT_PREFIX}${slug.trim().toLowerCase()}:${problemId.trim()}:${language.trim().toLowerCase()}`;
}

export function icpcContestRootFolder(slug: string): string {
  const clean = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return clean || "icpc";
}

export function icpcProblemFolderPath(slug: string, problemLetter: string): string {
  const cleanLetter = problemLetter
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 12);
  return `${icpcContestRootFolder(slug)}/${cleanLetter || "A"}`;
}

export function saveIcpcDraft(
  slug: string,
  problemId: string,
  language: string,
  code: string,
  nowMs = Date.now(),
  storage?: StorageLike | null,
): boolean {
  const store = getStorage(storage);
  if (!store || !slug || !problemId || !language) return false;
  if (!code.trim() || code.length > MAX_ICPC_DRAFT_CHARS) return false;
  try {
    const payload: IcpcSavedDraft = { code, updatedAtMs: nowMs };
    store.setItem(icpcDraftKey(slug, problemId, language), JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadIcpcDraft(
  slug: string,
  problemId: string,
  language: string,
  storage?: StorageLike | null,
): IcpcSavedDraft | null {
  const store = getStorage(storage);
  if (!store || !slug || !problemId || !language) return null;
  try {
    const raw = store.getItem(icpcDraftKey(slug, problemId, language));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IcpcSavedDraft>;
    if (
      typeof parsed.code === "string" &&
      parsed.code.length > 0 &&
      typeof parsed.updatedAtMs === "number" &&
      Number.isFinite(parsed.updatedAtMs)
    ) {
      return { code: parsed.code, updatedAtMs: parsed.updatedAtMs };
    }
  } catch {
    // ignore malformed or inaccessible storage
  }
  return null;
}

export function clearIcpcDraft(
  slug: string,
  problemId: string,
  language: string,
  storage?: StorageLike | null,
): void {
  const store = getStorage(storage);
  if (!store || !slug || !problemId || !language) return;
  try {
    store.removeItem(icpcDraftKey(slug, problemId, language));
  } catch {
    // ignore
  }
}
