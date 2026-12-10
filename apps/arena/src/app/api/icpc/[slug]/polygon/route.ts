import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { DEFAULT_BALLOON_PALETTE, isSameOriginPost, persistIcpcProblem } from "@/lib/icpc-persist";
import { parseAndNormalizeProblemZip } from "@/lib/icpc-package";
import {
  downloadPolygonLinuxPackage,
  listPolygonContestProblems,
  listPolygonProblemPackages,
  pickLatestReadyLinuxPackage,
  PolygonApiError,
  type PolygonCreds,
} from "@/lib/polygon-client";

// Server-to-server Codeforces Polygon API sync endpoint.
// Supports:
//   - action: "list" -> lists all problems in a Polygon contest + their latest READY Linux package
//   - action: "pull" -> downloads one problem's Linux package directly on the VPS, converts to CDP,
//                       and creates or updates it in Arena + DOMjudge.

const NO_STORE = { "Cache-Control": "no-store" };

function resolveCreds(body: { apiKey?: string; apiSecret?: string }): PolygonCreds | null {
  const apiKey = body.apiKey?.trim() || process.env.POLYGON_API_KEY?.trim() || "";
  const apiSecret = body.apiSecret?.trim() || process.env.POLYGON_API_SECRET?.trim() || "";
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
  }

  const { slug } = await params;
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401, headers: NO_STORE });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return NextResponse.json({ ok: false, error: "Contest not found." }, { status: 404, headers: NO_STORE });
  }
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return NextResponse.json(
      { ok: false, error: "You need icpc.problems.edit permission." },
      { status: 403, headers: NO_STORE },
    );
  }

  let body: {
    action?: "list" | "pull";
    polygonContestId?: number | string;
    polygonProblemId?: number | string;
    packageId?: number | string;
    letter?: string;
    paletteIndex?: number;
    apiKey?: string;
    apiSecret?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  const creds = resolveCreds(body);
  if (!creds) {
    return NextResponse.json(
      {
        ok: false,
        error: "Enter your Polygon API Key and Secret (from polygon.codeforces.com → Settings → API Keys).",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  if (body.action === "list") {
    const contestId = Number(body.polygonContestId);
    if (!Number.isInteger(contestId) || contestId <= 0) {
      return NextResponse.json(
        { ok: false, error: "Enter a valid numeric Polygon Contest ID." },
        { status: 400, headers: NO_STORE },
      );
    }

    try {
      const entries = await listPolygonContestProblems(contestId, creds);
      // Query each problem's packages in parallel (bounded naturally by contest size ~5-20 problems)
      const detailed = await Promise.all(
        entries.map(async ({ letter, problem }) => {
          try {
            const pkgs = await listPolygonProblemPackages(problem.id, creds);
            const linuxPkg = pickLatestReadyLinuxPackage(pkgs);
            return {
              letter,
              polygonProblemId: problem.id,
              name: problem.name,
              revision: problem.revision,
              latestLinuxPackageId: linuxPkg?.id ?? null,
              latestLinuxRevision: linuxPkg?.revision ?? null,
              outdated: Boolean(linuxPkg && linuxPkg.revision < problem.revision),
            };
          } catch {
            return {
              letter,
              polygonProblemId: problem.id,
              name: problem.name,
              revision: problem.revision,
              latestLinuxPackageId: null,
              latestLinuxRevision: null,
              outdated: false,
            };
          }
        }),
      );
      return NextResponse.json({ ok: true, problems: detailed }, { headers: NO_STORE });
    } catch (err) {
      if (err instanceof PolygonApiError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: 400, headers: NO_STORE });
      }
      console.error("[icpc] polygon list failed:", err);
      return NextResponse.json(
        { ok: false, error: "Could not reach polygon.codeforces.com." },
        { status: 502, headers: NO_STORE },
      );
    }
  }

  if (body.action === "pull") {
    const polygonProblemId = Number(body.polygonProblemId);
    const packageId = Number(body.packageId);
    const letter = String(body.letter ?? "A").trim().toUpperCase();
    const paletteIndex = Number.isInteger(body.paletteIndex) ? Number(body.paletteIndex) : 0;

    if (!Number.isInteger(polygonProblemId) || polygonProblemId <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid Polygon problem ID." }, { status: 400, headers: NO_STORE });
    }
    if (!Number.isInteger(packageId) || packageId <= 0) {
      return NextResponse.json(
        { ok: false, error: "No READY Linux (Full) package found. Build a Linux package in Polygon first." },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!/^[A-Z]{1,2}$/.test(letter)) {
      return NextResponse.json({ ok: false, error: "Problem letter must be A–Z." }, { status: 400, headers: NO_STORE });
    }

    try {
      const zipBytes = await downloadPolygonLinuxPackage(polygonProblemId, packageId, creds);
      const parsed = parseAndNormalizeProblemZip(zipBytes, `Problem ${letter}`);
      const [color, label] =
        DEFAULT_BALLOON_PALETTE[Math.abs(paletteIndex) % DEFAULT_BALLOON_PALETTE.length];

      const { updated } = await persistIcpcProblem({
        contestId: contest.id,
        domjudgeContestId: contest.domjudgeContestId,
        userId: user.id,
        letter,
        balloonColor: color,
        balloonLabel: label,
        parsed,
      });

      revalidatePath(`/icpc/${slug}/admin`);
      return NextResponse.json(
        {
          ok: true,
          updated,
          message: `Problem ${letter} (${parsed.title}) ${updated ? "updated" : "imported"} directly from Polygon (${parsed.samples.length} samples, ${parsed.modelSolutions.length} solutions).`,
        },
        { headers: NO_STORE },
      );
    } catch (err) {
      if (err instanceof PolygonApiError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: 400, headers: NO_STORE });
      }
      console.error("[icpc] polygon pull failed:", err);
      return NextResponse.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : "Failed to download or import problem from Polygon.",
        },
        { status: 502, headers: NO_STORE },
      );
    }
  }

  return NextResponse.json({ ok: false, error: "Unknown Polygon action." }, { status: 400, headers: NO_STORE });
}
