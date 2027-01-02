import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { isDevSite } from "@/lib/env";
import {
  findOrLinkIcpcTeamForUser,
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  mintTeamSessionToken,
} from "@/lib/icpc";
import {
  ensureIcpcContestModeSession,
  findSessionForTarget,
  mintIdeToken,
} from "@/lib/ide-contest";
import { resolveAllowedIdeOrigin } from "@/lib/ide-cors";
import { isJudgePortalRequest, resolveRequestHost } from "@/lib/lan-profile";
import { getContestDayMode } from "@/lib/contest-lockdown";
import { evaluateIdePolicyForUser } from "@/lib/ide-policy";
import { checkFeature } from "@/lib/policy";
import {
  analyticsProblemKey,
  buildIdeProblemHashParams,
  normalizeIdeProblemContext,
} from "@pxl/ide-protocol/problem";
import { trackServer } from "@/lib/posthog-server";
import { normalizeIdeRoomId } from "@/lib/team-rules";
import { resolveTeamIdeRoomForLaunch } from "@/lib/teams";

// GET /api/ide/launch — seamless, verified Arena -> PXL IDE handoff.
// Supports standard Arena users (`#arena-auth=<token>`), practice problem handoff
// (`?from=gitgud&problem=1950C`, including anonymous pass-through on public pages),
// shared team rooms (`?room=<roomId>` -> `/r/<roomId>#arena-auth=<token>`), and ICPC
// contests (`?icpc=<slug>` -> `#icpc=<slug>&icpc-token=<token>`), including standalone
// lab-PC team sessions with zero Google OAuth required.

const IDE_URL = (process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com").replace(/\/+$/, "");
const DEV_ARENA_HOST = "dev-arena.psutacm.com";
const NO_STORE = { "Cache-Control": "no-store" };

function isDevArenaOrigin(origin: string): boolean {
  try {
    return new URL(origin).hostname === DEV_ARENA_HOST;
  } catch {
    return false;
  }
}

function resolveIdeOrigin(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return resolveAllowedIdeOrigin(parsed.origin);
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) ?? "";
  const icpcSlug = url.searchParams.get("icpc")?.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 64) ?? "";
  const icpcProblem =
    url.searchParams.get("problem")?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) ?? "";
  const room = normalizeIdeRoomId(url.searchParams.get("room"));
  const problemCtx = !icpcSlug
    ? normalizeIdeProblemContext({
        source: url.searchParams.get("from"),
        key: url.searchParams.get("problem"),
        label: url.searchParams.get("label"),
        url: url.searchParams.get("url"),
        track: url.searchParams.get("track"),
        isPrivate: url.searchParams.get("private"),
      })
    : null;
  const returnOrigin = resolveIdeOrigin(url.searchParams.get("return_to"));
  const targetOrigin = returnOrigin ?? IDE_URL;
  const origin = await baseUrl();
  const reqHost = resolveRequestHost(request.headers);
  const arenaFlag = isJudgePortalRequest(reqHost)
    ? "arena=judge"
    : isDevSite() || isDevArenaOrigin(origin)
      ? "arena=dev"
      : "arena=default";

  const [user, teamSession] = await Promise.all([currentUser(), getCurrentIcpcTeamSession()]);

  // ICPC contest launch path (supports standalone lab team cookie OR Arena teammate/staff).
  if (icpcSlug) {
    const contest = await getIcpcContestBySlug(icpcSlug);
    if (!contest) {
      return new NextResponse("Contest not found.", { status: 404, headers: NO_STORE });
    }

    // 1. Standalone lab-PC team cookie: verify team still exists, and NEVER attach a leftover
    //    `arena-auth` token from another user on a shared lab machine.
    //    (IDE restrictions are still enforced via IcpcCockpit's /state poll.)
    if (teamSession && teamSession.contestId === contest.id) {
      const [existingTeam] = await db
        .select({ id: icpcTeams.id })
        .from(icpcTeams)
        .where(and(eq(icpcTeams.id, teamSession.teamId), eq(icpcTeams.contestId, contest.id)))
        .limit(1);
      if (existingTeam) {
        const icpcToken = mintTeamSessionToken(contest.id, existingTeam.id);
        let contestModeCode = code;
        if (!contestModeCode && contest.status === "running" && contest.endsAt.getTime() > Date.now()) {
          try {
            const linked = await findSessionForTarget({ icpcContestId: contest.id });
            if (linked && linked.status === "active") {
              contestModeCode = linked.joinCode;
            } else {
              const ensured = await ensureIcpcContestModeSession(contest, contest.createdBy);
              contestModeCode = ensured.joinCode;
            }
          } catch {
            // Non-fatal: still launch IDE cockpit even if Contest Mode lookup fails
          }
        }
        const hashParts = [
          `icpc=${encodeURIComponent(contest.slug)}`,
          `icpc-token=${encodeURIComponent(icpcToken)}`,
          arenaFlag,
        ];
        if (icpcProblem) hashParts.push(`icpc-problem=${encodeURIComponent(icpcProblem)}`);
        if (contestModeCode) hashParts.push(`contest=${encodeURIComponent(contestModeCode)}`);
        return NextResponse.redirect(`${targetOrigin}/#${hashParts.join("&")}`, { headers: NO_STORE });
      }
    }

    // 2. Linked Arena teammate or contest staff
    if (user) {
      const idePolicy = await evaluateIdePolicyForUser(user);
      const ideTokenClaims = idePolicy.caps.length ? { caps: idePolicy.caps } : undefined;
      let icpcToken: string | null = null;
      const isStaff = await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contest.id);
      if (isStaff) {
        // IDE user token preserves BOTH staff privileges and any linked test-team membership.
        icpcToken = mintIdeToken(user, ideTokenClaims);
      } else {
        const team = await findOrLinkIcpcTeamForUser(contest.id, user);
        if (team) icpcToken = mintTeamSessionToken(contest.id, team.id);
      }

      if (icpcToken) {
        let contestModeCode = code;
        if (!isStaff && !contestModeCode && contest.status === "running" && contest.endsAt.getTime() > Date.now()) {
          try {
            const linked = await findSessionForTarget({ icpcContestId: contest.id });
            if (linked && linked.status === "active") {
              contestModeCode = linked.joinCode;
            } else {
              const ensured = await ensureIcpcContestModeSession(contest, contest.createdBy);
              contestModeCode = ensured.joinCode;
            }
          } catch {
            // Non-fatal: still launch IDE cockpit even if Contest Mode lookup fails
          }
        }
        const hashParts = [
          `icpc=${encodeURIComponent(contest.slug)}`,
          `icpc-token=${encodeURIComponent(icpcToken)}`,
          `arena-auth=${encodeURIComponent(mintIdeToken(user, ideTokenClaims))}`,
          arenaFlag,
        ];
        if (icpcProblem) hashParts.push(`icpc-problem=${encodeURIComponent(icpcProblem)}`);
        if (contestModeCode && !isStaff) hashParts.push(`contest=${encodeURIComponent(contestModeCode)}`);
        const dayMode = await getContestDayMode().catch(() => null);
        if (!dayMode?.enabled || !dayMode.pausePostHog) {
          trackServer(
            user.id,
            "ide_launched_from_arena",
            { target: "icpc", contest_slug: contest.slug, is_staff: isStaff, signed_in: true },
            { isTestAccount: Boolean(user.testExpiresAt) },
          );
        }
        return NextResponse.redirect(`${targetOrigin}/#${hashParts.join("&")}`, { headers: NO_STORE });
      }
    }

    return NextResponse.redirect(new URL(`/c/${contest.shortCode}`, origin), { headers: NO_STORE });
  }

  if (!user) {
    // Allow anonymous visitors on public Arena pages (/training, /contests/vault, /daily)
    // to launch directly into PXL IDE with problem context (no auth token minted).
    if (problemCtx && !code && !room) {
      const anonHashParts = [...buildIdeProblemHashParams(problemCtx), arenaFlag];
      return NextResponse.redirect(`${targetOrigin}/#${anonHashParts.join("&")}`, { headers: NO_STORE });
    }
    const nextParams = new URLSearchParams();
    if (code) nextParams.set("code", code);
    if (room) nextParams.set("room", room);
    if (problemCtx) {
      nextParams.set("from", problemCtx.source);
      nextParams.set("problem", problemCtx.key);
      if (problemCtx.track) nextParams.set("track", problemCtx.track);
      if (problemCtx.isPrivate) nextParams.set("private", "1");
    }
    if (returnOrigin) nextParams.set("return_to", returnOrigin);
    const qs = nextParams.toString();
    const next = `/api/ide/launch${qs ? `?${qs}` : ""}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, origin), { headers: NO_STORE });
  }

  const idePolicy = await evaluateIdePolicyForUser(user);
  const ideTokenClaims = idePolicy.caps.length ? { caps: idePolicy.caps } : undefined;

  let resolvedRoom = room;
  let roomSecret: string | null = null;
  if (room) {
    const gate = await checkFeature("teams");
    if (!gate.visible || !idePolicy.feature("ide.collab").visible) {
      return NextResponse.redirect(new URL("/teams", origin), { headers: NO_STORE });
    }
    const check = await resolveTeamIdeRoomForLaunch(user, room);
    if (!check.allowed) {
      return NextResponse.redirect(new URL("/teams", origin), { headers: NO_STORE });
    }
    resolvedRoom = check.roomId;
    roomSecret = check.roomSecret;
  }

  const token = mintIdeToken(user, ideTokenClaims);
  const hashParts = [`arena-auth=${encodeURIComponent(token)}`];
  if (code) hashParts.push(`contest=${encodeURIComponent(code)}`);
  if (roomSecret) hashParts.push(`room-key=${encodeURIComponent(roomSecret)}`);
  if (problemCtx && !resolvedRoom) {
    hashParts.push(...buildIdeProblemHashParams(problemCtx));
  }
  hashParts.push(arenaFlag);
  const targetPath = resolvedRoom ? `/r/${encodeURIComponent(resolvedRoom)}` : "/";
  const problemKey = analyticsProblemKey(problemCtx);
  const dayMode = await getContestDayMode().catch(() => null);
  if (!dayMode?.enabled || !dayMode.pausePostHog) {
    trackServer(
      user.id,
      "ide_launched_from_arena",
      {
        target: resolvedRoom ? "team_room" : code ? "contest_mode" : problemCtx ? "problem" : "standalone",
        signed_in: true,
        ...(problemCtx ? { problem_source: problemCtx.source } : {}),
        ...(problemKey ? { problem_key: problemKey } : {}),
      },
      { isTestAccount: Boolean(user.testExpiresAt) },
    );
  }
  return NextResponse.redirect(`${targetOrigin}${targetPath}#${hashParts.join("&")}`, { headers: NO_STORE });
}
