import { currentUser } from "@/lib/auth";
import { searchSyncedProblems } from "@/lib/cf-problem-search";
import { createBoundedRateLimiter } from "@/lib/duel-problems";
import { canManageHiit } from "@/lib/hiit";
import { checkFeature } from "@/lib/policy";

const MAX_RESULTS = 8;
const allowSearch = createBoundedRateLimiter({ maxPerWindow: 45, windowMs: 60_000, maxTracked: 256 });

/**
 * GET /api/hiit/problems?q=...
 * Live Codeforces problem search for HIIT leads, co-leads, and authors,
 * sharing the cached in-memory problem index with Duels.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) {
    return Response.json({ error: "sign in" }, { status: 401 });
  }

  const [gate, allowed] = await Promise.all([checkFeature("hiit"), canManageHiit(user)]);
  if (!gate.visible || !allowed) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  if (!allowSearch(user.id)) {
    return Response.json({ error: "too many requests" }, { status: 429 });
  }

  const raw = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80);
  if (raw.length < 2) {
    return Response.json({ problems: [] }, { headers: { "cache-control": "private, no-store" } });
  }

  const out = await searchSyncedProblems(raw, MAX_RESULTS);
  return Response.json(
    { problems: out },
    { headers: { "cache-control": "private, max-age=30" } },
  );
}
