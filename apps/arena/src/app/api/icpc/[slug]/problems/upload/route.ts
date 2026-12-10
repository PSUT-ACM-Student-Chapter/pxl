import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { DEFAULT_BALLOON_PALETTE, isSameOriginPost, persistIcpcProblem } from "@/lib/icpc-persist";
import { parsePolygonContestOrProblemZip } from "@/lib/icpc-package";

// Dedicated multipart upload endpoint for Polygon/CDP problem ZIPs and full Polygon contest ZIPs.
// Avoids Next.js Server Action body-size crashes (`error.tsx`) and always returns structured JSON.

const MAX_UPLOAD_BYTES = 95 * 1024 * 1024; // 95 MB (just under Cloudflare's 100 MB cap)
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
      {
        ok: false,
        error: `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB (max 95 MB per problem).`,
      },
      { status: 413, headers: NO_STORE },
    );
  }
  if (!/^[A-Z]{1,2}$/.test(letter)) {
    return NextResponse.json({ ok: false, error: "Problem letter must be A–Z." }, { status: 400, headers: NO_STORE });
  }

  let bundle;
  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    bundle = parsePolygonContestOrProblemZip(rawBytes, `Problem ${letter}`);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Invalid problem ZIP package." },
      { status: 400, headers: NO_STORE },
    );
  }

  const imported: string[] = [];
  try {
    if (bundle.kind === "contest") {
      for (let i = 0; i < bundle.problems.length; i++) {
        const entry = bundle.problems[i];
        const [color, label] = DEFAULT_BALLOON_PALETTE[i % DEFAULT_BALLOON_PALETTE.length];
        await persistIcpcProblem({
          contestId: contest.id,
          domjudgeContestId: contest.domjudgeContestId,
          userId: user.id,
          letter: entry.letter,
          balloonColor: color,
          balloonLabel: label,
          parsed: entry.pkg,
        });
        imported.push(entry.letter);
      }
      return NextResponse.json(
        {
          ok: true,
          message: `Imported ${imported.length} problems (${imported.join(", ")}) from Polygon contest package.`,
        },
        { headers: NO_STORE },
      );
    }

    const parsed = bundle.problem;
    const { updated } = await persistIcpcProblem({
      contestId: contest.id,
      domjudgeContestId: contest.domjudgeContestId,
      userId: user.id,
      letter,
      balloonColor,
      balloonLabel,
      parsed,
    });
    imported.push(letter);
    return NextResponse.json(
      {
        ok: true,
        message: `Problem ${letter} (${parsed.title}) ${updated ? "updated" : "imported"} from ${parsed.format.toUpperCase()} (${parsed.samples.length} samples, ${parsed.modelSolutions.length} solutions).`,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error("[icpc] problem upload persistence failed:", err);
    const partial = imported.length > 0 ? ` (already imported: ${imported.join(", ")})` : "";
    return NextResponse.json(
      { ok: false, error: `Failed to save or sync problem to DOMjudge${partial}.` },
      { status: 502, headers: NO_STORE },
    );
  } finally {
    if (imported.length > 0) {
      revalidatePath(`/icpc/${slug}/admin`);
    }
  }
}
