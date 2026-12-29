import { NextResponse } from "next/server";
import { SSO_PAUSE_COOKIE, SSO_PAUSE_MAX_AGE_SEC } from "@pxl/auth/server";
import { endSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { isJudgePortalRequest, resolveRequestHost } from "@/lib/lan-profile";
import { sameOrigin } from "@/lib/origin";
import { resolveTrustedJudgeOrigin } from "@/lib/sso";

export async function POST(request: Request) {
  // Another site can't sign people out by posting a hidden form here.
  if (!sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  await endSession();
  const onJudgePortal = isJudgePortalRequest(resolveRequestHost(request.headers));
  const origin = onJudgePortal
    ? (resolveTrustedJudgeOrigin(request.headers) ?? (await baseUrl()))
    : await baseUrl();
  const response = NextResponse.redirect(new URL("/", origin), 303);
  response.cookies.set("pxl_onboarding_dismissed", "", {
    path: "/",
    maxAge: 0,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  if (onJudgePortal) {
    // Pause silent auto-SSO so Judge staff who explicitly sign out aren't bounced right back in.
    response.cookies.set(SSO_PAUSE_COOKIE, "1", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SSO_PAUSE_MAX_AGE_SEC,
      path: "/",
    });
  }
  return response;
}
