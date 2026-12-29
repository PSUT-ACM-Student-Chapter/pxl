import assert from "node:assert/strict";
import test from "node:test";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin, resolveAllowedIdeOrigin } from "./ide-cors";

test("resolveAllowedIdeOrigin and ideCorsHeaders strictly allow configured IDE origins and set credential/no-store headers", () => {
  assert.equal(resolveAllowedIdeOrigin("https://ide.psutacm.com"), "https://ide.psutacm.com");
  assert.equal(resolveAllowedIdeOrigin("https://evil.psutacm.com"), null);
  assert.equal(resolveAllowedIdeOrigin(null), null);
  assert.equal(isAllowedIdeOrigin("https://ide.psutacm.com"), true);
  assert.equal(isAllowedIdeOrigin("https://evil.example"), false);

  const allowed = ideCorsHeaders("https://ide.psutacm.com", "POST, OPTIONS", { credentials: true, noStore: true });
  assert.equal(allowed["Access-Control-Allow-Origin"], "https://ide.psutacm.com");
  assert.equal(allowed["Access-Control-Allow-Credentials"], "true");
  assert.equal(allowed["Cache-Control"], "no-store");
  assert.equal(allowed.Vary, "Origin");

  const blocked = ideCorsHeaders("https://evil.example", "POST, OPTIONS", { credentials: true, noStore: true });
  assert.equal(blocked["Access-Control-Allow-Origin"], undefined);
  assert.equal(blocked["Access-Control-Allow-Credentials"], undefined);
  assert.equal(blocked["Cache-Control"], "no-store");
  assert.equal(blocked.Vary, "Origin");
});

test("ideOptionsResponse returns 204 for allowed origin and 403 for disallowed/missing origin", () => {
  const okRes = ideOptionsResponse(
    new Request("https://arena.psutacm.com/api/ide/session", {
      method: "OPTIONS",
      headers: { origin: "https://ide.psutacm.com" },
    }),
    "POST, OPTIONS",
    { credentials: true, noStore: true },
  );
  assert.equal(okRes.status, 204);
  assert.equal(okRes.headers.get("Access-Control-Allow-Credentials"), "true");

  const badRes = ideOptionsResponse(
    new Request("https://arena.psutacm.com/api/ide/session", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example" },
    }),
    "POST, OPTIONS",
    { credentials: true, noStore: true },
  );
  assert.equal(badRes.status, 403);
  assert.equal(badRes.headers.get("Access-Control-Allow-Origin"), null);
});
