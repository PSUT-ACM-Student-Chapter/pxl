import assert from "node:assert/strict";
import { test } from "node:test";
import { contestStandings } from "../cf";

test("non-gym standings are asked for with contestId alone; gyms stay limited to one row", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(new URL(url).search);
    return Response.json({ status: "OK", result: { contest: {}, problems: [] } });
  });
  await contestStandings(1944, { from: 1, count: 1, showUnofficial: true });
  await contestStandings(104114, { from: 1, count: 1 });
  assert.deepEqual(urls, ["?contestId=1944", "?contestId=104114&from=1&count=1"]);
});
