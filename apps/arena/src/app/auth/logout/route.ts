import { endSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { isJudgePortalRequest, resolveRequestHost } from "@/lib/lan-profile";
import { sameOrigin } from "@/lib/origin";
import { resolveTrustedJudgeOrigin } from "@/lib/sso";

export async function POST(request: Request) {
  // Another site can't sign people out by posting a hidden form here.
  if (!sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  await endSession();
  const origin = isJudgePortalRequest(resolveRequestHost(request.headers))
    ? (resolveTrustedJudgeOrigin(request.headers) ?? (await baseUrl()))
    : await baseUrl();
  return Response.redirect(new URL("/", origin), 303);
}
