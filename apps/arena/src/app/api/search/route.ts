import { currentUser } from "@/lib/auth";
import { search } from "@/lib/search";

// GET /api/search?q= — the command palette's results (your files only when signed in).
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const q = params.get("q") ?? "";
  const includeMembers = params.get("members") !== "0";
  const user = await currentUser();
  return Response.json(await search(q, user?.id ?? null, { includeMembers }), { headers: { "cache-control": "private, no-store" } });
}
