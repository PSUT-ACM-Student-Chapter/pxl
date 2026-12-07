import { ImageResponse } from "next/og";
import { getWrappedPxlSvgPaths } from "@/app/wrapped/_components/WrappedPxl";
import { currentUser } from "@/lib/auth";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { canViewEdition, getFreshClubWrapped, getWrappedEdition } from "@/lib/wrapped";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ year: string }> }) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return new Response("Not found", { status: 404 });

  const { year: yearStr } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2020 || year > 2040) {
    return new Response("Invalid year", { status: 400 });
  }
  const download = new URL(req.url).searchParams.get("download") === "1";

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  if (!canViewEdition(edition, viewer, policy.can("club.wrapped"))) {
    return new Response("Not found", { status: 404 });
  }

  const club = await getFreshClubWrapped(edition!);
  const t = club?.totals;
  const pxlSvg = getWrappedPxlSvgPaths("eoy", "happy");

  const tiles = [
    {
      label: "PSUT CODERS",
      value: (t?.totalCoders ?? 0).toLocaleString(),
      sub: `${(t?.arenaMembers ?? 0).toLocaleString()} Arena`,
    },
    {
      label: "PROBLEMS SOLVED",
      value: (t?.totalSolves ?? 0).toLocaleString(),
      sub: `${(t?.totalSubmissions ?? 0).toLocaleString()} subs`,
    },
    {
      label: "RATED ROUNDS",
      value: (t?.ratedContestsEntered ?? 0).toLocaleString(),
      sub: `${(t?.uniqueTeams ?? 0).toLocaleString()} ICPC squads`,
    },
    (t?.discordMessages ?? 0) > 0
      ? {
          label: "DISCORD MSGS",
          value: (t?.discordMessages ?? 0).toLocaleString(),
          sub: `${(t?.discordChatters ?? 0).toLocaleString()} chatters`,
        }
      : {
          label: "ARENA DUELS",
          value: (t?.totalDuels ?? 0).toLocaleString(),
          sub: `${(t?.totalQuestsSolved ?? 0).toLocaleString()} Gitguds`,
        },
  ];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#0a1c14",
          backgroundImage: "radial-gradient(rgba(61,220,95,0.20) 2px, transparent 2px)",
          backgroundSize: "24px 24px",
          padding: "40px 50px",
          fontFamily: "monospace",
          color: "#f5f0e3",
        }}
      >
        {/* Retro OS Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "4px solid #3ddc5f",
            paddingBottom: "14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <div style={{ display: "flex", gap: "8px" }}>
              <div style={{ width: "16px", height: "16px", backgroundColor: "#d7263d", border: "2px solid #13162b" }} />
              <div style={{ width: "16px", height: "16px", backgroundColor: "#f2b134", border: "2px solid #13162b" }} />
              <div style={{ width: "16px", height: "16px", backgroundColor: "#3ddc5f", border: "2px solid #13162b" }} />
            </div>
            <span style={{ fontSize: "24px", fontWeight: 900, color: "#3ddc5f", letterSpacing: "2px" }}>
              {`PSUT ACM · PXL REWIND ${year}`}
            </span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              backgroundColor: "#f2b134",
              color: "#13162b",
              padding: "7px 18px",
              fontSize: "17px",
              fontWeight: 900,
              border: "3px solid #13162b",
            }}
          >
            GLOBAL CLUB EDITION
          </div>
        </div>

        {/* Main Card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "22px",
            backgroundColor: "#0f2a1a",
            color: "#f5f0e3",
            border: "6px solid #3ddc5f",
            boxShadow: "12px 12px 0px #000000",
            padding: "28px 36px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "24px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1 }}>
              <span style={{ fontSize: "16px", fontWeight: 900, color: "#f2b134", letterSpacing: "1px" }}>
                PRINCESS SUMAYA UNIVERSITY FOR TECHNOLOGY
              </span>
              <span style={{ fontSize: "42px", fontWeight: 900, color: "#f5f0e3" }}>
                PSUT&apos;s Year in Code &amp; Community
              </span>
              <span style={{ fontSize: "18px", color: "#a7f3d0" }}>
                {`${(club?.champions.length ?? 0).toLocaleString()} PXL Champions · Batch Wars · CP-31 Sheet · Coding Twins`}
              </span>
            </div>

            {/* Real Party-Hat PXL */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "#091b11",
                border: "4px solid #3ddc5f",
                padding: "10px 16px",
              }}
            >
              <svg viewBox="-1 -7 18 26" width={116} height={168}>
                {pxlSvg.bodyPaths.map((bp) => (
                  <path key={bp.fill} d={bp.d} fill={bp.fill} />
                ))}
                {pxlSvg.eyePath && <path d={pxlSvg.eyePath} fill="#3ddc5f" />}
                <path d={pxlSvg.mouthPath} fill="#3ddc5f" />
                {pxlSvg.costumePaths.map((cp) => (
                  <path key={cp.fill} d={cp.d} fill={cp.fill} />
                ))}
              </svg>
            </div>
          </div>

          <div style={{ display: "flex", gap: "16px" }}>
            {tiles.map((b) => (
              <div
                key={b.label}
                style={{
                  flex: 1,
                  backgroundColor: "#091b11",
                  border: "4px solid #3ddc5f",
                  padding: "16px 18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <span style={{ fontSize: "12px", fontWeight: 800, color: "#86efac" }}>{b.label}</span>
                <span style={{ fontSize: "34px", fontWeight: 900, color: "#3ddc5f" }}>{b.value}</span>
                <span style={{ fontSize: "13px", color: "#cfe8f7" }}>{b.sub}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "18px", color: "#86efac" }}>
          <span>{`arena.psutacm.com/wrapped/${year}`}</span>
          <span style={{ color: "#f2b134", fontWeight: 900 }}>🏆 CLAIM YOUR PERSONAL PXL CARD</span>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        "Cache-Control": edition!.status !== "draft" && club != null ? "public, max-age=300" : "private, no-store",
        ...(download ? { "Content-Disposition": `attachment; filename="pxl-rewind-${year}-psut-club.png"` } : {}),
      },
    },
  );
}
