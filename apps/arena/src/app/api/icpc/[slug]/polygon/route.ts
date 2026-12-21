import crypto from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, icpcProblems } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, icpcStorageRoot } from "@/lib/icpc";
import { DomjudgeApiError } from "@/lib/icpc-client";
import {
  DEFAULT_BALLOON_PALETTE,
  formatDomjudgeError,
  isSameOriginPost,
  persistIcpcProblemFromFile,
  VALID_PROBLEM_LETTER_RE,
} from "@/lib/icpc-persist";
import { parseAndNormalizeProblemZipFile } from "@/lib/icpc-package";
import {
  downloadPolygonLinuxPackageToFile,
  listPolygonContestProblems,
  listPolygonProblemPackages,
  pickLatestReadyLinuxPackage,
  PolygonApiError,
  type PolygonCreds,
} from "@/lib/polygon-client";

// Server-to-server Codeforces Polygon API sync endpoint.
// Supports:
//   - action: "list" -> lists active problems in a Polygon contest + their latest READY Linux package
//   - action: "pull" -> streams one problem's Linux package directly to disk on the VPS, converts to CDP
//                       without holding full archives in RAM, and creates or updates it in Arena + DOMjudge.
//                       When `stream: true`, emits NDJSON progress & keepalive pings so reverse proxies
//                       (Traefik / Cloudflare) never time out on large archives.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" };
const NDJSON_HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
};

type PullStageEvent =
  | { type: "progress"; stage: "downloading"; downloadedBytes: number; totalBytes: number | null }
  | { type: "progress"; stage: "converting" | "syncing_domjudge" | "saving" }
  | { type: "ping" }
  | { type: "done"; ok: true; updated: boolean; message: string }
  | { type: "done"; ok: false; status: number; error: string };

type PullOutcome =
  | { ok: true; status: 200; updated: boolean; message: string }
  | { ok: false; status: number; error: string };

function polygonErrorStatus(err: PolygonApiError): number {
  if (err.status >= 500) return 502;
  if (err.status === 413) return 413;
  if (err.status === 429) return 429;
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

function resolveCreds(
  body: { apiKey?: string; apiSecret?: string; pin?: string },
  allowServerEnv: boolean,
): PolygonCreds | null {
  const userKey = body.apiKey?.trim() || "";
  const userSecret = body.apiSecret?.trim() || "";
  const pin = body.pin?.trim() || undefined;
  if (userKey || userSecret) {
    return userKey && userSecret ? { apiKey: userKey, apiSecret: userSecret, pin } : null;
  }
  if (!allowServerEnv) return null;
  const envKey = process.env.POLYGON_API_KEY?.trim() || "";
  const envSecret = process.env.POLYGON_API_SECRET?.trim() || "";
  return envKey && envSecret ? { apiKey: envKey, apiSecret: envSecret, pin } : null;
}

/** Run async work with bounded concurrency and optional pacing to stay under Polygon's API rate limit. */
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

/** Best-effort sweep of abandoned Polygon temp files older than 1 hour. */
async function cleanupStalePolygonTmp(tmpDir: string): Promise<void> {
  try {
    const names = await readdir(tmpDir);
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const name of names) {
      if (!name.startsWith("polygon-")) continue;
      const full = path.join(tmpDir, name);
      const info = await stat(full).catch(() => null);
      if (info && info.mtimeMs < cutoff) {
        await rm(full, { force: true }).catch(() => {});
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

async function executePolygonPull(opts: {
  slug: string;
  contestId: string;
  domjudgeContestId: string | null;
  userId: string;
  polygonProblemId: number;
  packageId: number;
  letter: string;
  paletteIndex: number;
  creds: PolygonCreds;
  signal?: AbortSignal;
  onEvent?: (event: PullStageEvent) => void;
}): Promise<PullOutcome> {
  const {
    slug,
    contestId,
    domjudgeContestId,
    userId,
    polygonProblemId,
    packageId,
    letter,
    paletteIndex,
    creds,
    signal,
    onEvent,
  } = opts;

  const tmpDir = path.join(icpcStorageRoot(), ".tmp");
  await mkdir(tmpDir, { recursive: true });
  void cleanupStalePolygonTmp(tmpDir);

  const token = crypto.randomBytes(8).toString("hex");
  const rawZipPath = path.join(tmpDir, `polygon-raw-${token}.zip`);
  const cdpZipPath = path.join(tmpDir, `polygon-cdp-${token}.zip`);

  try {
    const [existing] = await db
      .select({ balloonColor: icpcProblems.balloonColor })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.contestId, contestId), eq(icpcProblems.letter, letter)))
      .limit(1);

    const [defaultColor, label] =
      DEFAULT_BALLOON_PALETTE[Math.abs(paletteIndex) % DEFAULT_BALLOON_PALETTE.length];
    const effectiveColor = existing?.balloonColor || defaultColor;

    onEvent?.({ type: "progress", stage: "downloading", downloadedBytes: 0, totalBytes: null });
    try {
      await downloadPolygonLinuxPackageToFile(polygonProblemId, packageId, creds, rawZipPath, {
        signal,
        onProgress: ({ downloadedBytes, totalBytes }) => {
          onEvent?.({ type: "progress", stage: "downloading", downloadedBytes, totalBytes });
        },
      });
    } catch (err) {
      if (err instanceof PolygonApiError) {
        return { ok: false, status: polygonErrorStatus(err), error: err.message };
      }
      console.error("[icpc] polygon download failed:", err);
      return {
        ok: false,
        status: 502,
        error: describeUpstreamFailure(err, "Could not download package from polygon.codeforces.com"),
      };
    }

    onEvent?.({ type: "progress", stage: "converting" });
    let parsed;
    try {
      parsed = await parseAndNormalizeProblemZipFile(rawZipPath, cdpZipPath, `Problem ${letter}`, {
        shortName: letter,
        balloonColor: effectiveColor,
      });
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : "Failed to parse Polygon Linux package.",
      };
    } finally {
      // Delete the raw Polygon archive as soon as CDP conversion finishes to keep disk usage low.
      await rm(rawZipPath, { force: true }).catch(() => {});
    }

    try {
      const { updated } = await persistIcpcProblemFromFile({
        contestId,
        domjudgeContestId,
        userId,
        letter,
        balloonColor: effectiveColor,
        balloonLabel: label,
        parsed,
        onStage: (stage) => onEvent?.({ type: "progress", stage }),
      });

      revalidatePath(`/icpc/${slug}/admin`, "layout");
      revalidatePath(`/icpc/${slug}`);
      return {
        ok: true,
        status: 200,
        updated,
        message: `Problem ${letter} (${parsed.title}) ${updated ? "updated" : "imported"} directly from Polygon (${parsed.samples.length} samples, ${parsed.modelSolutions.length} solutions).`,
      };
    } catch (err) {
      console.error("[icpc] polygon persist failed:", err);
      const status = err instanceof DomjudgeApiError && err.status >= 400 && err.status < 500 ? 422 : 502;
      return {
        ok: false,
        status,
        error: describeUpstreamFailure(err, "Downloaded from Polygon, but failed to save or sync to DOMjudge"),
      };
    }
  } finally {
    await rm(rawZipPath, { force: true }).catch(() => {});
    await rm(cdpZipPath, { force: true }).catch(() => {});
  }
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
    stream?: boolean;
    polygonContestId?: number | string;
    polygonProblemId?: number | string;
    packageId?: number | string;
    letter?: string;
    paletteIndex?: number;
    apiKey?: string;
    apiSecret?: string;
    pin?: string;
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
      const entries = (await listPolygonContestProblems(contestId, creds, { signal: request.signal })).filter(
        (e) => !e.problem.deleted,
      );
      // Run sequentially with polite pacing so 12+ problem contests don't trip Polygon's rate limiter.
      const detailed = await mapBounded(
        entries,
        1,
        async ({ letter, problem }) => {
          try {
            const pkgs = await listPolygonProblemPackages(problem.id, creds, { signal: request.signal });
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

    if (body.stream === true) {
      const encoder = new TextEncoder();
      let closed = false;
      let pingTimer: ReturnType<typeof setInterval> | null = null;

      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (ev: PullStageEvent) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
            } catch {
              closed = true;
            }
          };

          pingTimer = setInterval(() => send({ type: "ping" }), 8_000);
          try {
            const outcome = await executePolygonPull({
              slug,
              contestId: contest.id,
              domjudgeContestId: contest.domjudgeContestId,
              userId: user.id,
              polygonProblemId,
              packageId,
              letter,
              paletteIndex,
              creds,
              signal: request.signal,
              onEvent: send,
            });
            if (outcome.ok) {
              send({ type: "done", ok: true, updated: outcome.updated, message: outcome.message });
            } else {
              send({ type: "done", ok: false, status: outcome.status, error: outcome.error });
            }
          } catch (err) {
            console.error("[icpc] polygon pull stream unexpected error:", err);
            send({
              type: "done",
              ok: false,
              status: 502,
              error: describeUpstreamFailure(err, "Unexpected error while syncing from Polygon"),
            });
          } finally {
            if (pingTimer) {
              clearInterval(pingTimer);
              pingTimer = null;
            }
            if (!closed) {
              closed = true;
              try {
                controller.close();
              } catch {
                // already closed
              }
            }
          }
        },
        cancel() {
          closed = true;
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
        },
      });

      return new Response(stream, { status: 200, headers: NDJSON_HEADERS });
    }

    const outcome = await executePolygonPull({
      slug,
      contestId: contest.id,
      domjudgeContestId: contest.domjudgeContestId,
      userId: user.id,
      polygonProblemId,
      packageId,
      letter,
      paletteIndex,
      creds,
      signal: request.signal,
    });
    if (outcome.ok) {
      return NextResponse.json(
        { ok: true, updated: outcome.updated, message: outcome.message },
        { status: 200, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { ok: false, error: outcome.error },
      { status: outcome.status, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: false, error: "Unknown Polygon action." }, { status: 400, headers: NO_STORE });
}
