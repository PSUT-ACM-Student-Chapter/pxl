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

function draftScopeSuffix(scopeToken?: string | null): string {
  const t = scopeToken?.trim();
  if (!t) return "";
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `:${(h >>> 0).toString(36)}`;
}

export function icpcDraftKey(
  slug: string,
  problemId: string,
  language: string,
  scopeToken?: string | null,
): string {
  return `${ICPC_DRAFT_PREFIX}${slug.trim().toLowerCase()}${draftScopeSuffix(scopeToken)}:${problemId.trim()}:${language.trim().toLowerCase()}`;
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
  scopeToken?: string | null,
): boolean {
  const store = getStorage(storage);
  if (!store || !slug || !problemId || !language) return false;
  if (!code.trim() || code.length > MAX_ICPC_DRAFT_CHARS) return false;
  try {
    const payload: IcpcSavedDraft = { code, updatedAtMs: nowMs };
    store.setItem(icpcDraftKey(slug, problemId, language, scopeToken), JSON.stringify(payload));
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
  scopeToken?: string | null,
): IcpcSavedDraft | null {
  const store = getStorage(storage);
  if (!store || !slug || !problemId || !language) return null;
  try {
    const raw = store.getItem(icpcDraftKey(slug, problemId, language, scopeToken));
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
  scopeToken?: string | null,
): void {
  const store = getStorage(storage);
  if (!store || !slug || !problemId || !language) return;
  try {
    store.removeItem(icpcDraftKey(slug, problemId, language, scopeToken));
  } catch {
    // ignore
  }
}

type EnumerableStorage = StorageLike & Pick<Storage, "length" | "key">;

/**
 * Migrate all locally saved drafts for a contest from one scope key to another
 * (e.g. when a 12h ICPC session token refreshes or resolves to a stable team scope).
 */
export function migrateIcpcDrafts(
  slug: string,
  fromScope: string | null | undefined,
  toScope: string | null | undefined,
  storage?: EnumerableStorage | null,
): number {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (!store || !slug) return 0;
  const fromSuffix = draftScopeSuffix(fromScope);
  const toSuffix = draftScopeSuffix(toScope);
  if (fromSuffix === toSuffix) return 0;

  const cleanSlug = slug.trim().toLowerCase();
  const oldPrefix = `${ICPC_DRAFT_PREFIX}${cleanSlug}${fromSuffix}:`;
  const newPrefix = `${ICPC_DRAFT_PREFIX}${cleanSlug}${toSuffix}:`;

  const matches: Array<{ oldKey: string; newKey: string; value: string }> = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k || !k.startsWith(oldPrefix)) continue;
      const tail = k.slice(oldPrefix.length);
      // Avoid matching unscoped keys when migrating from an unscoped prefix (which has only 2 segments: problemId:lang).
      if (!fromSuffix && tail.split(":").length > 2) continue;
      const val = store.getItem(k);
      if (val !== null) {
        matches.push({ oldKey: k, newKey: `${newPrefix}${tail}`, value: val });
      }
    }
    for (const m of matches) {
      if (store.getItem(m.newKey) === null) {
        store.setItem(m.newKey, m.value);
      }
      store.removeItem(m.oldKey);
    }
  } catch {
    // ignore storage errors
  }
  return matches.length;
}
