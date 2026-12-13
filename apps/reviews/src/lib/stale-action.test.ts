import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isStaleDeploymentError,
  STALE_RELOAD_COOLDOWN_MS,
  STALE_RELOAD_KEY,
  tryReloadForStaleDeployment,
} from "./stale-action";

test("isStaleDeploymentError matches Next.js stale Server Action and chunk errors", () => {
  assert.equal(
    isStaleDeploymentError(
      new Error(
        'Server Action "40f10d4fafb500025e021df814c8a892c3ccabee61" was not found on the server. Read more: https://nextjs.org/docs/messages/failed-to-find-server-action',
      ),
    ),
    true,
  );
  assert.equal(
    isStaleDeploymentError(
      new Error('Failed to find Server Action "abc123". This request might be from an older or newer deployment.'),
    ),
    true,
  );
  assert.equal(
    isStaleDeploymentError("Server Reference ID did not match the expected format"),
    true,
  );
  assert.equal(
    isStaleDeploymentError({ name: "ChunkLoadError", message: "Loading chunk 42 failed." }),
    true,
  );
  assert.equal(
    isStaleDeploymentError({ name: "UnrecognizedActionError", message: "custom" }),
    true,
  );
  assert.equal(
    isStaleDeploymentError(new Error("Loading CSS chunk 9 failed.")),
    true,
  );
});

test("isStaleDeploymentError ignores unrelated errors", () => {
  assert.equal(isStaleDeploymentError(new Error("Network error")), false);
  assert.equal(isStaleDeploymentError(new Error("Invalid input")), false);
  assert.equal(isStaleDeploymentError(null), false);
  assert.equal(isStaleDeploymentError(undefined), false);
  assert.equal(isStaleDeploymentError({}), false);
});

test("tryReloadForStaleDeployment reloads once and respects cooldown", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  let reloads = 0;
  const reload = () => {
    reloads += 1;
  };

  assert.equal(tryReloadForStaleDeployment({ storage, reload, now: 100_000 }), true);
  assert.equal(reloads, 1);
  assert.equal(store.get(STALE_RELOAD_KEY), "100000");

  // Within cooldown: do not reload again (prevents infinite reload loop).
  assert.equal(
    tryReloadForStaleDeployment({ storage, reload, now: 100_000 + STALE_RELOAD_COOLDOWN_MS - 1 }),
    false,
  );
  assert.equal(reloads, 1);

  // After cooldown: reloads again.
  assert.equal(
    tryReloadForStaleDeployment({ storage, reload, now: 100_000 + STALE_RELOAD_COOLDOWN_MS }),
    true,
  );
  assert.equal(reloads, 2);

  // Backward clock skew should not permanently block reload.
  assert.equal(tryReloadForStaleDeployment({ storage, reload, now: 50_000 }), true);
  assert.equal(reloads, 3);
});

test("tryReloadForStaleDeployment does not reload when storage is unavailable or throws", () => {
  let reloads = 0;
  const reload = () => {
    reloads += 1;
  };

  assert.equal(tryReloadForStaleDeployment({ storage: null, reload, now: 100_000 }), false);
  assert.equal(
    tryReloadForStaleDeployment({
      storage: {
        getItem: () => {
          throw new Error("SecurityError");
        },
        setItem: () => {
          throw new Error("SecurityError");
        },
      },
      reload,
      now: 100_000,
    }),
    false,
  );
  assert.equal(reloads, 0);
});
