import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, minidivProblems, minidivs } from "@/db";
import { currentUser } from "@/lib/auth";
import { getLocalCasStore } from "@/lib/cas";
import { canUsePolygonProblems } from "@/lib/contest-policy";
import { canViewMinidivStatement, isValidMinidivLetter } from "@/lib/minidiv-polygon-rules";
import { checkFeature } from "@/lib/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stream a Polygon Mini Div problem's CAS-stored statement PDF.
 * Strictly returns 403 before the Mini Div enters `running` status (except for the host or `contests.polygon` staff).
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string; letter: string }> },
) {
  const { id, letter: rawLetter } = await ctx.params;
  const letter = rawLetter.trim().toUpperCase();
  if (!UUID_RE.test(id) || !isValidMinidivLetter(letter)) {
    return NextResponse.json({ error: "Invalid Mini Div or problem letter." }, { status: 400 });
  }

  const [gate, user] = await Promise.all([checkFeature("minidiv"), currentUser()]);
  if (!gate.visible) {
    return NextResponse.json({ error: "Mini Div is currently unavailable." }, { status: 403 });
  }
  if (!user) {
    return NextResponse.json({ error: "Sign in to view contest statements." }, { status: 403 });
  }

  const [md] = await db
    .select({ id: minidivs.id, status: minidivs.status, hostId: minidivs.hostId, problemSource: minidivs.problemSource })
    .from(minidivs)
    .where(eq(minidivs.id, id))
    .limit(1);
  if (!md || md.problemSource !== "polygon") {
    return NextResponse.json({ error: "Problem statement not found." }, { status: 404 });
  }

  const isHost = md.hostId === user.id;
  const canUsePolygon = md.status === "running" || md.status === "finished" ? false : await canUsePolygonProblems(user);
  if (
    !canViewMinidivStatement({
      signedIn: true,
      status: md.status,
      isHost,
      canUsePolygon,
    })
  ) {
    return NextResponse.json({ error: "Statements are hidden until the Mini Div starts." }, { status: 403 });
  }

  const [prob] = await db
    .select({ problemName: minidivProblems.problemName, statementPdfHash: minidivProblems.statementPdfHash })
    .from(minidivProblems)
    .where(and(eq(minidivProblems.minidivId, md.id), eq(minidivProblems.letter, letter)))
    .limit(1);

  if (!prob?.statementPdfHash) {
    return NextResponse.json({ error: "No statement PDF stored for this problem." }, { status: 404 });
  }

  const cas = getLocalCasStore();
  const pdfBytes = await cas.get(prob.statementPdfHash);
  if (!pdfBytes) {
    return NextResponse.json({ error: "Statement PDF blob missing from CAS store." }, { status: 404 });
  }

  const safeName = `${letter}_${prob.problemName}`.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || `problem_${letter}`;
  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${safeName}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
