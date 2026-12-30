import { currentUser } from "@/lib/auth";
import { searchSyncedProblems } from "@/lib/cf-problem-search";
import { createBoundedRateLimiter } from "@/lib/duel-problems";
import { getActiveLockedIcpcContest } from "@/lib/icpc";
import { checkFeature } from "@/lib/policy";

const MAX_RESULTS = 8;
const allowSearch = createBoundedRateLimiter({ maxPerWindow: 40, windowMs: 60_000, maxTracked: 512 });

/**
 * GET /api/duels/problems?q=...
 * Authenticated, policy-gated, rate-limited search over synced Codeforces problems
 * by ID, name, contest ID, or rating.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) {
    return Response.json({ error: "sign in" }, { status: 401 });
  }

  const [gate, lockedIcpc] = await Promise.all([
    checkFeature("duels"),
    getActiveLockedIcpcContest(user).catch(() => null),
  ]);
  if (!gate.visible || lockedIcpc) {
    return Response.json({ error: "unavailable" }, { status: 403 });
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
