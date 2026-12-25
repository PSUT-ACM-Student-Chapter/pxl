import { NextResponse } from "next/server";
import { MAX_SNAPSHOT_TOKEN_BYTES, safeCompare } from "@pxl/policy/tokens";
import { applyPushedPolicyToken, reviewsPolicyPushAuthToken } from "@/lib/policy-sync";

// POST /api/policy/sync
// Receives an HMAC-signed, versioned PolicySnapshot token pushed from Arena
// whenever roles, assignments, or feature toggles change.
// Verifies a domain-separated Authorization Bearer token BEFORE reading the
// body so unauthenticated floods allocate zero body memory, then stream-reads
// with a strict running byte cap.

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = MAX_SNAPSHOT_TOKEN_BYTES + 4_096;

function parseBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

async function readBoundedText(request: Request, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, error: "Payload too large." };
  }

  const body = request.body;
  if (!body) return { ok: false, status: 400, error: "Missing request body." };

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "Payload too large." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Failed to read request body." };
  }

  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

export async function POST(request: Request) {
  const expectedAuth = reviewsPolicyPushAuthToken();
  if (!expectedAuth) {
    return NextResponse.json({ error: "Policy sync secret is not configured." }, { status: 503, headers: NO_STORE });
  }
  const provided = parseBearerToken(request.headers.get("authorization"));
  if (!provided || !safeCompare(provided, expectedAuth)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }

  const read = await readBoundedText(request, MAX_BODY_BYTES);
  if (!read.ok) {
    return NextResponse.json({ error: read.error }, { status: read.status, headers: NO_STORE });
  }

  let parsed: { token?: unknown };
  try {
    parsed = JSON.parse(read.text) as { token?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400, headers: NO_STORE });
  }

  if (typeof parsed?.token !== "string" || !parsed.token) {
    return NextResponse.json({ error: "Missing signed snapshot token." }, { status: 400, headers: NO_STORE });
  }

  const res = await applyPushedPolicyToken(parsed.token);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, version: res.version }, { status: 200, headers: NO_STORE });
}
