import { NextResponse } from "next/server";
import { currentUser, isTestUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { JUDGE_CALLBACK_PATH, mintJudgeHandoffToken, resolveDomjudgeUrl, sanitizeJudgeNext } from "@/lib/judge-auth";
import { currentPolicy } from "@/lib/policy";

// GET /api/judge-auth/login?next=/jury
// Runs on arena.psutacm.com. Checks the caller's Arena session and `judge.access`
// policy capability, then mints a 60-second single-use signed handoff token to
// set the host-only `judge_session` cookie on judge.psutacm.com via Traefik ForwardAuth.

const REDIRECT_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const safeNext = sanitizeJudgeNext(url.searchParams.get("next"));
  const domjudgeOrigin = resolveDomjudgeUrl();
  const arenaBase = await baseUrl();

  if (!domjudgeOrigin) {
    return NextResponse.json(
      { error: "DOMjudge URL is not configured (set DOMJUDGE_URL)." },
      { status: 503, headers: REDIRECT_HEADERS },
    );
  }

  const user = await currentUser();
  if (!user) {
    const loginNext = `/api/judge-auth/login?next=${encodeURIComponent(safeNext)}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(loginNext)}`, arenaBase), {
      headers: REDIRECT_HEADERS,
    });
  }

  if (isTestUser(user)) {
    return NextResponse.redirect(new URL("/admin?section=judge&err=test_account", arenaBase), {
      headers: REDIRECT_HEADERS,
    });
  }

  const policy = await currentPolicy();
  if (!policy.can("judge.access")) {
    return NextResponse.redirect(new URL("/", arenaBase), { headers: REDIRECT_HEADERS });
  }

  const token = mintJudgeHandoffToken({ sub: user.id, sessionVersion: user.sessionVersion });
  const callback = new URL(JUDGE_CALLBACK_PATH, domjudgeOrigin);
  callback.searchParams.set("token", token);
  callback.searchParams.set("next", safeNext);
  return NextResponse.redirect(callback, { headers: REDIRECT_HEADERS });
}
