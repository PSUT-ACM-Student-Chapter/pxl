import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, users } from "@/db";
import { getIcpcContestBySlug, mintTeamSessionToken } from "@/lib/icpc";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { mintIdeToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";
import { evaluateIdePolicyForUser } from "@/lib/ide-policy";

export async function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "POST, OPTIONS");
}

/**
 * POST /api/icpc/[slug]/refresh-token
 *
 * Refreshes an active Bearer-authenticated ICPC IDE session token (12h sliding window)
 * so early-morning lab logins and dress-rehearsal setups never expire mid-contest.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const headers = {
    ...ideCorsHeaders(request.headers.get("origin"), "POST, OPTIONS"),
    "Cache-Control": "no-store",
  };
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return NextResponse.json({ ok: false, error: "Contest not found." }, { status: 404, headers });
  }

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor || actor.authSource !== "bearer") {
    return NextResponse.json({ ok: false, error: "Bearer authentication required." }, { status: 401, headers });
  }
  if (actor.isDisqualified) {
    return NextResponse.json({ ok: false, error: "Team has been disqualified." }, { status: 403, headers });
  }

  let token: string;
  if (actor.teamId && !actor.userId) {
    token = mintTeamSessionToken(contest.id, actor.teamId);
  } else if (actor.userId) {
    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);
    if (!userRow) {
      return NextResponse.json({ ok: false, error: "User not found." }, { status: 401, headers });
    }
    const idePolicy = await evaluateIdePolicyForUser(userRow);
    const claims = idePolicy.caps.length ? { caps: idePolicy.caps } : undefined;
    token = mintIdeToken(userRow, claims);
  } else {
    return NextResponse.json(
      { ok: false, error: "This session type cannot refresh an IDE token." },
      { status: 403, headers },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      token,
      expiresInSec: 12 * 3600,
    },
    { status: 200, headers },
  );
}
