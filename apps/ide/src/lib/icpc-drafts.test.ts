import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clearIcpcDraft,
  icpcContestRootFolder,
  icpcDraftKey,
  icpcProblemFolderPath,
  loadIcpcDraft,
  MAX_ICPC_DRAFT_CHARS,
  saveIcpcDraft,
} from "./icpc-drafts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe("icpc-drafts", () => {
  it("builds clean per-contest and per-problem folder paths", () => {
    assert.equal(icpcContestRootFolder("Winter 2026!"), "winter-2026");
    assert.equal(icpcProblemFolderPath("Winter 2026!", "c"), "winter-2026/C");
    assert.equal(icpcProblemFolderPath("///", ""), "icpc/A");
  });

  it("isolates drafts by contest slug, problem ID, and language", () => {
    const store = memoryStorage();
    assert.equal(icpcDraftKey("Winter-2026", "prob-a", "CPP"), "pxl-ide:icpc-draft:winter-2026:prob-a:cpp");

    assert.equal(saveIcpcDraft("winter-2026", "prob-a", "cpp", "int main() {}", 1000, store), true);
    assert.equal(saveIcpcDraft("winter-2026", "prob-a", "python", "print(1)", 2000, store), true);
    assert.equal(saveIcpcDraft("winter-2026", "prob-b", "cpp", "// B", 3000, store), true);

    assert.deepEqual(loadIcpcDraft("winter-2026", "prob-a", "cpp", store), {
      code: "int main() {}",
      updatedAtMs: 1000,
    });
    assert.deepEqual(loadIcpcDraft("winter-2026", "prob-a", "python", store), {
      code: "print(1)",
      updatedAtMs: 2000,
    });
    assert.deepEqual(loadIcpcDraft("winter-2026", "prob-b", "cpp", store), {
      code: "// B",
      updatedAtMs: 3000,
    });

    clearIcpcDraft("winter-2026", "prob-a", "cpp", store);
    assert.equal(loadIcpcDraft("winter-2026", "prob-a", "cpp", store), null);
    assert.notEqual(loadIcpcDraft("winter-2026", "prob-a", "python", store), null);
  });

  it("ignores empty or oversized drafts and tolerates storage errors", () => {
    const store = memoryStorage();
    assert.equal(saveIcpcDraft("c", "p", "cpp", "   \n ", 1000, store), false);
    assert.equal(saveIcpcDraft("c", "p", "cpp", "a".repeat(MAX_ICPC_DRAFT_CHARS + 1), 1000, store), false);

    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    assert.equal(saveIcpcDraft("c", "p", "cpp", "int x;", 1000, broken), false);
    assert.equal(loadIcpcDraft("c", "p", "cpp", broken), null);
    clearIcpcDraft("c", "p", "cpp", broken);
  });
});
