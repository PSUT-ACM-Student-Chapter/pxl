import { ImageResponse } from "next/og";
import { currentUser } from "@/lib/auth";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { canViewEdition, getFreshClubWrapped, getWrappedEdition } from "@/lib/wrapped";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ year: string }> }) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return new Response("Not found", { status: 404 });

  const { year: yearStr } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2020 || year > 2040) {
    return new Response("Invalid year", { status: 400 });
  }

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  if (!canViewEdition(edition, viewer, policy.can("club.wrapped"))) {
    return new Response("Not found", { status: 404 });
  }

  const club = await getFreshClubWrapped(edition!);
  const t = club?.totals;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#0b1f4b",
          backgroundImage: "radial-gradient(rgba(61,220,95,0.16) 2px, transparent 2px)",
          backgroundSize: "24px 24px",
          padding: "48px 56px",
          fontFamily: "monospace",
          color: "#f5f0e3",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: "28px", fontWeight: 900, color: "#3ddc5f", letterSpacing: "2px" }}>
            PSUT ACM · PXL REWIND {year}
          </span>
          <span style={{ backgroundColor: "#d7263d", color: "#fff", padding: "8px 18px", fontSize: "18px", fontWeight: 900, border: "3px solid #13162b" }}>
            CLUB EDITION
          </span>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "24px",
            backgroundColor: "#f5f0e3",
            color: "#13162b",
            border: "6px solid #13162b",
            boxShadow: "12px 12px 0px #000",
            padding: "36px 40px",
          }}
        >
          <span style={{ fontSize: "44px", fontWeight: 900, color: "#0b1f4b" }}>
            PSUT&apos;s Year in Code &amp; Community
          </span>
          <div style={{ display: "flex", gap: "18px" }}>
            {[
              { label: "PSUT CODERS", value: (t?.totalCoders ?? 0).toLocaleString() },
              { label: "PROBLEMS SOLVED", value: (t?.totalSolves ?? 0).toLocaleString() },
              { label: "DISCORD MSGS", value: (t?.discordMessages ?? 0).toLocaleString() },
              { label: "ARENA DUELS", value: (t?.totalDuels ?? 0).toLocaleString() },
            ].map((b) => (
              <div
                key={b.label}
                style={{
                  flex: 1,
                  backgroundColor: "#ffffff",
                  border: "4px solid #13162b",
                  padding: "18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <span style={{ fontSize: "13px", fontWeight: 800, color: "#005f91" }}>{b.label}</span>
                <span style={{ fontSize: "34px", fontWeight: 900, color: "#0b1f4b" }}>{b.value}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "18px", color: "#cfe8f7" }}>
          <span>arena.psutacm.com/wrapped/{year}</span>
          <span style={{ color: "#f2b134", fontWeight: 900 }}>🏆 PXL CHAMPIONS · BATCH WARS · CLAIM YOUR CARD</span>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        "Cache-Control": edition!.status !== "draft" && club != null ? "public, max-age=300" : "private, no-store",
      },
    },
  );
}
