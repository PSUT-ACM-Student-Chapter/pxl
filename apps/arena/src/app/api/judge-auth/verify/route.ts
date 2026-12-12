import { NextResponse } from "next/server";
import { verifyAuthorizedJudgeUser } from "@/lib/judge-access";
import {
  buildClearJudgeSessionCookie,
  buildJudgeSessionCookie,
  consumeHandoffNonce,
  diagnoseForwardAuthFailure,
  extractForwardAuthSecrets,
  isHtmlNavigationRequest,
  JUDGE_CALLBACK_PATH,
  JUDGE_SESSION_COOKIE,
  JUDGE_SESSION_TTL_SEC,
  parseCookieHeader,
  resolveArenaUrl,
  resolveDomjudgeUrl,
  sanitizeJudgeNext,
  signJudgeSession,
  verifyForwardAuthSecret,
  verifyJudgeHandoffToken,
  verifyJudgeSession,
} from "@/lib/judge-auth";

// GET /api/judge-auth/verify?secret=<JUDGE_FORWARDAUTH_SECRET>
// Internal Traefik ForwardAuth endpoint for judge.psutacm.com.
// Requires `JUDGE_FORWARDAUTH_SECRET` (query param or `X-Judge-ForwardAuth-Secret` header)
// so public requests to arena.psutacm.com/api/judge-auth/verify are always rejected (403).

const NO_STORE = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

function loginRedirectUrl(arenaOrigin: string | null, domjudgeOrigin: string, safeNext: string): URL | null {
  if (!arenaOrigin || arenaOrigin === domjudgeOrigin) return null;
  const loginUrl = new URL("/api/judge-auth/login", arenaOrigin);
  loginUrl.searchParams.set("next", safeNext);
  return loginUrl;
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const candidates = extractForwardAuthSecrets(reqUrl, request.headers.get("x-judge-forwardauth-secret"));
  if (!candidates.some((secret) => verifyForwardAuthSecret(secret))) {
    console.warn("[judge-auth/verify] 403 Forbidden:", diagnoseForwardAuthFailure(candidates));
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: NO_STORE });
  }

  const domjudgeOrigin = resolveDomjudgeUrl();
  if (!domjudgeOrigin) {
    return NextResponse.json({ error: "DOMjudge URL is not configured" }, { status: 503, headers: NO_STORE });
  }

  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https";
  const forwardedUri = request.headers.get("x-forwarded-uri") ?? "/jury";
  const forwardedMethod = (request.headers.get("x-forwarded-method") ?? "GET").toUpperCase();
  const secure = forwardedProto === "https" || process.env.NODE_ENV === "production";

  let parsedUri: URL;
  try {
    parsedUri = new URL(forwardedUri, domjudgeOrigin);
  } catch {
    parsedUri = new URL("/jury", domjudgeOrigin);
  }

  // 1. Handoff callback from Arena -> verify 60s single-use token, set host-only `judge_session`, redirect to `next`.
  if (parsedUri.pathname === JUDGE_CALLBACK_PATH) {
    const token = parsedUri.searchParams.get("token");
    const safeNext = sanitizeJudgeNext(parsedUri.searchParams.get("next"));
    const payload = verifyJudgeHandoffToken(token);
    const user =
      payload && consumeHandoffNonce(payload.nonce, payload.exp)
        ? await verifyAuthorizedJudgeUser(payload.sub, payload.sv)
        : null;

    if (!user) {
      const loginUrl = loginRedirectUrl(resolveArenaUrl(), domjudgeOrigin, safeNext);
      const res = loginUrl
        ? NextResponse.redirect(loginUrl, { status: 302, headers: NO_STORE })
        : NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
      res.headers.set("Set-Cookie", buildClearJudgeSessionCookie(secure));
      return res;
    }

    const expiresMs = Date.now() + JUDGE_SESSION_TTL_SEC * 1000;
    const cookieVal = signJudgeSession(user.id, payload!.sv, expiresMs);
    const res = NextResponse.redirect(new URL(safeNext, domjudgeOrigin), { status: 302, headers: NO_STORE });
    res.headers.set("Set-Cookie", buildJudgeSessionCookie(cookieVal, JUDGE_SESSION_TTL_SEC, secure));
    return res;
  }

  // 2. Normal request to judge.psutacm.com -> verify `judge_session` against cached live policy.
  const rawCookie = parseCookieHeader(request.headers.get("cookie"), JUDGE_SESSION_COOKIE);
  const session = verifyJudgeSession(rawCookie);
  const user = session ? await verifyAuthorizedJudgeUser(session.id, session.version) : null;

  if (user) {
    return new NextResponse(null, {
      status: 200,
      headers: {
        ...NO_STORE,
        "X-Forwarded-User": user.cfHandle ?? user.email,
        "X-Arena-User-Email": user.email,
        "X-Arena-User-Id": user.id,
      },
    });
  }

  // Unauthorized: redirect only top-level browser HTML navigations; return 401 for AJAX/CORS/static/POST.
  if (isHtmlNavigationRequest(request.headers, forwardedMethod)) {
    const safeNext = sanitizeJudgeNext(`${parsedUri.pathname}${parsedUri.search}`);
    const loginUrl = loginRedirectUrl(resolveArenaUrl(), domjudgeOrigin, safeNext);
    if (loginUrl) {
      const res = NextResponse.redirect(loginUrl, { status: 302, headers: NO_STORE });
      if (rawCookie) res.headers.set("Set-Cookie", buildClearJudgeSessionCookie(secure));
      return res;
    }
  }

  const res = NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  if (rawCookie) res.headers.set("Set-Cookie", buildClearJudgeSessionCookie(secure));
  return res;
}
