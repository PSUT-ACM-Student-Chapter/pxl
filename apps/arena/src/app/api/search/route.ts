import { currentUser } from "@/lib/auth";
import { search } from "@/lib/search";

// GET /api/search?q= — the command palette's results (your files only when signed in).
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const user = await currentUser();
  return Response.json(await search(q, user?.id ?? null), { headers: { "cache-control": "private, no-store" } });
}
