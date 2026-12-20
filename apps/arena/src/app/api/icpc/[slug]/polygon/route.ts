import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { DomjudgeApiError } from "@/lib/icpc-client";
import {
  DEFAULT_BALLOON_PALETTE,
  formatDomjudgeError,
  isSameOriginPost,
  persistIcpcProblem,
  VALID_PROBLEM_LETTER_RE,
} from "@/lib/icpc-persist";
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
//   - action: "list" -> lists active problems in a Polygon contest + their latest READY Linux package
//   - action: "pull" -> downloads one problem's Linux package directly on the VPS, converts to CDP,
//                       and creates or updates it in Arena + DOMjudge.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" };

function polygonErrorStatus(err: PolygonApiError): number {
  if (err.status >= 500) return 502;
  if (err.status === 413) return 413;
  return 400;
}

function describeUpstreamFailure(err: unknown, fallback: string): string {
  if (err instanceof DomjudgeApiError) {
    return formatDomjudgeError(err);
  }
  if (err instanceof Error) {
    if (err.name === "AbortError" || err.name === "TimeoutError") {
      return `${fallback} (timed out).`;
    }
    const code = (err as Error & { cause?: { code?: string }; code?: string }).cause?.code ??
      (err as Error & { code?: string }).code;
    if (code) {
      return `${fallback} (${code}).`;
    }
  }
  return fallback;
}

function resolveCreds(body: { apiKey?: string; apiSecret?: string }, allowServerEnv: boolean): PolygonCreds | null {
  const userKey = body.apiKey?.trim() || "";
  const userSecret = body.apiSecret?.trim() || "";
  if (userKey || userSecret) {
    return userKey && userSecret ? { apiKey: userKey, apiSecret: userSecret } : null;
  }
  if (!allowServerEnv) return null;
  const envKey = process.env.POLYGON_API_KEY?.trim() || "";
  const envSecret = process.env.POLYGON_API_SECRET?.trim() || "";
  return envKey && envSecret ? { apiKey: envKey, apiSecret: envSecret } : null;
}

/** Run async work with bounded concurrency and optional pacing to stay under Polygon's ~5 req/s rate limit. */
async function mapBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
  delayMs = 0,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      out[cur] = await fn(items[cur]);
      if (delayMs > 0 && idx < items.length) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return out;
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

  // Only global admins may use shared server-side POLYGON_API_KEY/SECRET env fallback.
  const creds = resolveCreds(body, Boolean(user.isAdmin));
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
      const entries = (await listPolygonContestProblems(contestId, creds)).filter((e) => !e.problem.deleted);
      const detailed = await mapBounded(
        entries,
        2,
        async ({ letter, problem }) => {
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
              outdated: Boolean(problem.modified || (linuxPkg && linuxPkg.revision < problem.revision)),
              fetchError: null as string | null,
            };
          } catch (err) {
            return {
              letter,
              polygonProblemId: problem.id,
              name: problem.name,
              revision: problem.revision,
              latestLinuxPackageId: null,
              latestLinuxRevision: null,
              outdated: false,
              fetchError: err instanceof PolygonApiError ? err.message : "Could not check packages",
            };
          }
        },
        250,
      );
      return NextResponse.json({ ok: true, problems: detailed }, { headers: NO_STORE });
    } catch (err) {
      if (err instanceof PolygonApiError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: polygonErrorStatus(err), headers: NO_STORE });
      }
      console.error("[icpc] polygon list failed:", err);
      return NextResponse.json(
        { ok: false, error: describeUpstreamFailure(err, "Could not reach polygon.codeforces.com") },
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
    if (!VALID_PROBLEM_LETTER_RE.test(letter)) {
      return NextResponse.json(
        { ok: false, error: "Problem index must be 1–2 characters starting with A–Z (e.g. A, B, D1)." },
        { status: 400, headers: NO_STORE },
      );
    }

    let zipBytes: Uint8Array | null;
    try {
      zipBytes = await downloadPolygonLinuxPackage(polygonProblemId, packageId, creds);
    } catch (err) {
      if (err instanceof PolygonApiError) {
        return NextResponse.json({ ok: false, error: err.message }, { status: polygonErrorStatus(err), headers: NO_STORE });
      }
      console.error("[icpc] polygon download failed:", err);
      return NextResponse.json(
        {
          ok: false,
          error: describeUpstreamFailure(err, "Could not download package from polygon.codeforces.com"),
        },
        { status: 502, headers: NO_STORE },
      );
    }

    const [color, label] =
      DEFAULT_BALLOON_PALETTE[Math.abs(paletteIndex) % DEFAULT_BALLOON_PALETTE.length];

    let parsed;
    try {
      parsed = parseAndNormalizeProblemZip(zipBytes, `Problem ${letter}`, {
        shortName: letter,
        balloonColor: color,
      });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : "Failed to parse Polygon Linux package." },
        { status: 400, headers: NO_STORE },
      );
    } finally {
      // Allow GC to reclaim the downloaded Polygon archive before uploading CDP ZIP to DOMjudge.
      zipBytes = null;
    }

    try {
      const { updated } = await persistIcpcProblem({
        contestId: contest.id,
        domjudgeContestId: contest.domjudgeContestId,
        userId: user.id,
        letter,
        balloonColor: color,
        balloonLabel: label,
        parsed,
        cdpNormalized: true,
      });

      revalidatePath(`/icpc/${slug}/admin`, "layout");
      return NextResponse.json(
        {
          ok: true,
          updated,
          message: `Problem ${letter} (${parsed.title}) ${updated ? "updated" : "imported"} directly from Polygon (${parsed.samples.length} samples, ${parsed.modelSolutions.length} solutions).`,
        },
        { headers: NO_STORE },
      );
    } catch (err) {
      console.error("[icpc] polygon persist failed:", err);
      const status = err instanceof DomjudgeApiError && err.status >= 400 && err.status < 500 ? 422 : 502;
      return NextResponse.json(
        {
          ok: false,
          error: describeUpstreamFailure(err, "Downloaded from Polygon, but failed to save or sync to DOMjudge"),
        },
        { status, headers: NO_STORE },
      );
    }
  }

  return NextResponse.json({ ok: false, error: "Unknown Polygon action." }, { status: 400, headers: NO_STORE });
}
