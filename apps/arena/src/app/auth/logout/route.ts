import { endSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";

export async function POST() {
  await endSession();
  return Response.redirect(new URL("/", await baseUrl()), 303);
}
