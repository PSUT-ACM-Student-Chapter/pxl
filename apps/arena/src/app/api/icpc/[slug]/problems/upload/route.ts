import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { importProblemArchive, isSameOriginPost, VALID_PROBLEM_LETTER_RE } from "@/lib/icpc-persist";
import { effectiveDomjudgeContestId } from "@/lib/icpc-studio-sections";

// Dedicated multipart upload endpoint for small (<= 8 MB) Polygon/CDP problem ZIPs.
// Large files (> 8 MB) automatically use /api/icpc/[slug]/problems/upload/chunk.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_UPLOAD_BYTES = 95 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json({ ok: false, error: "Cross-origin upload rejected." }, { status: 403, headers: NO_STORE });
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

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Could not read multipart upload. File may be too large or incomplete." },
      { status: 400, headers: NO_STORE },
    );
  }

  const file = formData.get("zip");
  const letter = String(formData.get("letter") ?? "A").trim().toUpperCase();
  const rawColor = String(formData.get("balloonColor") ?? "#3B82F6").trim();
  const balloonColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#3B82F6";
  const balloonLabel = String(formData.get("balloonLabel") ?? "Blue").trim().slice(0, 40) || "Blue";

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { ok: false, error: "Please attach a Polygon Linux or ICPC CDP .zip package." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { ok: false, error: `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB (use chunked upload).` },
      { status: 413, headers: NO_STORE },
    );
  }
  if (!VALID_PROBLEM_LETTER_RE.test(letter)) {
    return NextResponse.json(
      { ok: false, error: "Problem letter must be 1–2 characters starting with A–Z." },
      { status: 400, headers: NO_STORE },
    );
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const result = await importProblemArchive({
    slug,
    contestId: contest.id,
    domjudgeContestId: effectiveDomjudgeContestId(contest),
    userId: user.id,
    rawBytes,
    letter,
    balloonColor,
    balloonLabel,
  });

  if (result.ok) {
    return NextResponse.json({ ok: true, message: result.message }, { status: 200, headers: NO_STORE });
  }
  return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: NO_STORE });
}
