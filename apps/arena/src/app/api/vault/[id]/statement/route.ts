import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, problemVault } from "@/db";
import { currentUser } from "@/lib/auth";
import { getLocalCasStore } from "@/lib/cas";
import { canDownloadVaultStatement } from "@/lib/problem-vault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stream a vault problem's CAS-stored statement PDF to authorized staff or active match players. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid problem ID." }, { status: 400 });
  }

  const user = await currentUser();
  if (!(await canDownloadVaultStatement(id, user))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const [vp] = await db
    .select({ title: problemVault.title, statementPdfHash: problemVault.statementPdfHash })
    .from(problemVault)
    .where(eq(problemVault.id, id))
    .limit(1);

  if (!vp?.statementPdfHash) {
    return NextResponse.json({ error: "No statement PDF stored for this problem." }, { status: 404 });
  }

  const cas = getLocalCasStore();
  const pdfBytes = await cas.get(vp.statementPdfHash);
  if (!pdfBytes) {
    return NextResponse.json({ error: "Statement PDF blob missing from CAS store." }, { status: 404 });
  }

  const safeName = vp.title.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || "statement";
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
