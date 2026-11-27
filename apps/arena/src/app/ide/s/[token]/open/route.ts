import { NextResponse } from "next/server";
import { sharedFile } from "@/lib/ide-files";
import { publicIdeUrl } from "@/lib/ide-share";

/**
 * On-demand redirect from a shared Arena IDE file (/ide/s/<token>/open)
 * to the standalone PXL IDE (#c= compressed hash), so list pages never
 * have to fetch or deflate code payloads during SSR.
 */
export async function GET(_req: Request, { params }: RouteContext<"/ide/s/[token]/open">) {
  const { token } = await params;
  const found = await sharedFile(token);
  if (!found) return new NextResponse("Not found", { status: 404 });
  const { file } = found;
  const url = await publicIdeUrl({ name: file.title, language: file.language, code: file.code, input: file.stdin });
  return NextResponse.redirect(url, 307);
}
