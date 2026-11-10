import { endSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { sameOrigin } from "@/lib/origin";

export async function POST(request: Request) {
  // Another site can't sign people out by posting a hidden form here.
  if (!sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  await endSession();
  return Response.redirect(new URL("/", await baseUrl()), 303);
}
