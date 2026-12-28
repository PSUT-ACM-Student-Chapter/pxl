import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/db";

export const dynamic = "force-dynamic";

/** Lightweight Coolify healthcheck (polled every 30s — zero heavy DB or upstream queries). */
export function GET() {
  return NextResponse.json(
    {
      ok: true,
      app: "analytics",
      dbConfigured: isDatabaseConfigured(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
