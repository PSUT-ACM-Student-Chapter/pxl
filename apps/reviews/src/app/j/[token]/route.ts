import { baseUrl } from "@/lib/base-url";
import { grantPass, lectureForLiveCode, normalizeCode } from "@/lib/live-code";
import { hit, isLimited } from "@/lib/rate-limit";

// QR codes on the projector point here with the current live code.
export async function GET(_request: Request, ctx: RouteContext<"/j/[token]">) {
  const { token } = await ctx.params;
  // Build redirects from the Host header: request.url can be the bind address (0.0.0.0).
  const [base, limited] = await Promise.all([baseUrl(), isLimited("join")]);
  const home = new URL("/", base);
  if (limited) {
    home.searchParams.set("e", "limited");
    return Response.redirect(home, 303);
  }
  const lecture = await lectureForLiveCode(normalizeCode(token));
  if (!lecture) {
    await hit("join");
    home.searchParams.set("e", "expired");
    return Response.redirect(home, 303);
  }
  await grantPass(lecture.id);
  return Response.redirect(new URL(`/r/${lecture.code}`, base), 303);
}
