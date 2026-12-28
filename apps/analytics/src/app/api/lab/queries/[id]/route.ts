import { NextResponse } from "next/server";
import { requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { deleteSavedQuery } from "@/lib/query-lab";

const NO_STORE = { "Cache-Control": "no-store" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.sql_lab");
  if (!auth.ok) return auth.response;

  if (!auth.user.access.featuresEnabled["analytics.sql_lab"]) {
    return NextResponse.json(
      { error: "Query Lab is currently disabled by chapter policy." },
      { status: 403, headers: NO_STORE },
    );
  }

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid saved query ID." }, { status: 400, headers: NO_STORE });
  }

  const ok = await deleteSavedQuery(id, auth.user);
  if (!ok) {
    return NextResponse.json({ error: "Saved query not found or delete forbidden." }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
