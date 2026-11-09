import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeShare, encodeShare } from "./share";

test("a share link round-trips", async () => {
  const s = { name: "a+b", language: "cpp" as const, code: "#include <bits/stdc++.h>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}\n// ü ✓", input: "2 3\n" };
  const hash = await encodeShare(s);
  assert.match(hash, /^c=[A-Za-z0-9_-]+$/);
  assert.deepEqual(await decodeShare(`#${hash}`), s);
});

test("broken or foreign hashes give null", async () => {
  assert.equal(await decodeShare(""), null);
  assert.equal(await decodeShare("#c=not-really"), null);
  assert.equal(await decodeShare("#section-2"), null);
});
