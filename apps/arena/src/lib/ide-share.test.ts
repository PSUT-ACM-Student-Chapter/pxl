import assert from "node:assert/strict";
import test from "node:test";
import { extractShareTokens, publicIdeUrl } from "./ide-share";

test("extractShareTokens finds unique 16-char tokens across links and prose", () => {
  const t1 = "AbCdEfGhIjKlMnOp";
  const t2 = "0123456789_-abcd";
  const out = extractShareTokens(
    `Check https://arena.psutacm.com/ide/s/${t1} and also /ide/s/${t2}!`,
    `Duplicate https://arena.psutacm.com/ide/s/${t1} and too short /ide/s/abc and too long /ide/s/${t1}X`,
    null,
  );
  assert.deepEqual(out, [t1, t2]);
});

test("publicIdeUrl produces a valid #c= deflate-raw link", async () => {
  const url = await publicIdeUrl({ name: "bfs", language: "cpp", code: "int main(){}", input: "5\n" }, "https://ide.psutacm.com");
  assert.ok(url.startsWith("https://ide.psutacm.com/#c="));
  const b64 = url.split("#c=")[1].replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  const parsed = JSON.parse(new TextDecoder().decode(raw));
  assert.deepEqual(parsed, { n: "bfs", l: "cpp", c: "int main(){}", i: "5\n" });
});
