import assert from "node:assert/strict";
import { test } from "node:test";
import { decrypt, encrypt } from "./crypto";

// crypto.ts reads APP_SECRET when called, so setting it here is enough.
process.env.APP_SECRET ??= "test-secret-test-secret-test-secret-42";

test("API keys round-trip through AES-GCM and are tamper-evident", () => {
  const box = encrypt(JSON.stringify({ key: "abc123", secret: "s3cret" }));
  assert.ok(!box.includes("s3cret"));
  assert.deepEqual(JSON.parse(decrypt(box)), { key: "abc123", secret: "s3cret" });
  const [iv, tag, data] = box.split(".");
  const flipped = data.slice(0, -2) + (data.at(-2) === "A" ? "B" : "A") + data.at(-1);
  assert.throws(() => decrypt([iv, tag, flipped].join(".")));
});
