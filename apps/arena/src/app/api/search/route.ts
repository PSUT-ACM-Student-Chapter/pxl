import { search } from "@/lib/search";

// GET /api/search?q= — the command palette's results.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const q = params.get("q") ?? "";
  const includeMembers = params.get("members") !== "0";
  return Response.json(await search(q, { includeMembers }), { headers: { "cache-control": "private, no-store" } });
}
