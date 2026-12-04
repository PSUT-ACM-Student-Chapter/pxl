import { ImageResponse } from "next/og";
import { and, eq, isNull } from "drizzle-orm";
import { db, users, wrappedSnapshots } from "@/db";
import { currentUser } from "@/lib/auth";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { rankColor } from "@/lib/scoring";
import { canViewEdition, getWrappedEdition } from "@/lib/wrapped";

export const runtime = "nodejs";

const ACCENT_HEX: Record<string, string> = {
  signal: "#d7263d",
  acm: "#0085ca",
  phosphor: "#3ddc5f",
  amber: "#f2b134",
  grape: "#7c6bc4",
};

export async function GET(req: Request, { params }: { params: Promise<{ year: string }> }) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return new Response("Not found", { status: 404 });

  const { year: yearStr } = await params;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2020 || year > 2040) {
    return new Response("Invalid year", { status: 400 });
  }

  const url = new URL(req.url);
  const handle = url.searchParams.get("handle")?.trim();
  const format = url.searchParams.get("format") === "story" ? "story" : "og";
  const download = url.searchParams.get("download") === "1";
  if (!handle) return new Response("Missing handle", { status: 400 });

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  const canManage = policy.can("club.wrapped");
  if (!canViewEdition(edition, viewer, canManage)) {
    return new Response("Not found", { status: 404 });
  }

  const [member] = await db
    .select({ id: users.id, cfHandle: users.cfHandle, hidden: users.hidden })
    .from(users)
    .where(and(eq(users.cfHandleLower, handle.toLowerCase()), eq(users.banned, false), isNull(users.testExpiresAt)))
    .limit(1);
  if (!member) return new Response("Not found", { status: 404 });

  const [snap] = await db
    .select()
    .from(wrappedSnapshots)
    .where(and(eq(wrappedSnapshots.year, year), eq(wrappedSnapshots.userId, member.id)))
    .limit(1);
  if (!snap) return new Response("Not found", { status: 404 });

  const isOwner = viewer?.id === member.id;
  const isPrivileged = canManage || Boolean(viewer?.isAdmin || viewer?.isDeveloper);
  if (!snap.isPublic && !isOwner && !isPrivileged) {
    return new Response("Private", { status: 403 });
  }

  const p = snap.payload;
  const accent = ACCENT_HEX[p.archetype.accent] ?? "#0085ca";
  const rColor = rankColor(p.cf.rating);
  const isStory = format === "story";
  const width = isStory ? 1080 : 1200;
  const height = isStory ? 1920 : 630;

  const stats = [
    { label: "PROBLEMS SOLVED", value: String(p.cf.uniqueSolves) },
    {
      label: p.cf.ratingDelta != null ? "CF RATING DELTA" : "PEAK RATING",
      value:
        p.cf.ratingDelta != null
          ? `${p.cf.ratingDelta >= 0 ? "+" : ""}${p.cf.ratingDelta}`
          : p.cf.maxRating
            ? String(p.cf.maxRating)
            : "UNRATED",
    },
    {
      label: p.cf.longestStreak >= 3 ? "BEST STREAK" : "FIRST-TRY AC",
      value: p.cf.longestStreak >= 3 ? `${p.cf.longestStreak} DAYS` : `${p.cf.firstTryRate}%`,
    },
    p.discord && p.discord.messageCount > 0
      ? { label: "DISCORD MSGS", value: p.discord.messageCount.toLocaleString() }
      : p.arena.gpEarned > 0
        ? { label: "GIT GUD GP", value: p.arena.gpEarned.toLocaleString() }
        : { label: "ACTIVE DAYS", value: String(p.cf.activeDays) },
  ];

  const topTag = p.cf.topTags[0]?.tag ?? null;
  const champ = p.championTitles[0] ?? null;

  const img = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#0b1f4b",
          backgroundImage: "radial-gradient(rgba(0,133,202,0.22) 2px, transparent 2px)",
          backgroundSize: "24px 24px",
          padding: isStory ? "72px 64px" : "44px 52px",
          fontFamily: "monospace",
          color: "#f5f0e3",
        }}
      >
        {/* Top OS Bar */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "4px solid #3ddc5f",
            paddingBottom: "20px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: isStory ? "56px" : "44px",
                height: isStory ? "56px" : "44px",
                backgroundColor: "#d9c9a0",
                border: "4px solid #13162b",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  width: "70%",
                  height: "65%",
                  backgroundColor: "#0f2a1a",
                  color: "#3ddc5f",
                  fontSize: isStory ? "22px" : "18px",
                  fontWeight: 900,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                ^_^
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: isStory ? "32px" : "24px", fontWeight: 900, letterSpacing: "2px", color: "#3ddc5f" }}>
                PXL REWIND {year}
              </span>
              <span style={{ fontSize: isStory ? "22px" : "16px", color: "#cfe8f7" }}>PSUT ACM STUDENT CHAPTER</span>
            </div>
          </div>
          <div
            style={{
              backgroundColor: accent,
              color: "#ffffff",
              padding: isStory ? "12px 24px" : "8px 18px",
              fontSize: isStory ? "24px" : "18px",
              fontWeight: 900,
              border: "3px solid #13162b",
            }}
          >
            {p.handle.toUpperCase()}_{year}.SAV
          </div>
        </div>

        {/* Main Card Body */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: isStory ? "36px" : "20px",
            backgroundColor: "#f5f0e3",
            color: "#13162b",
            border: "6px solid #13162b",
            boxShadow: "12px 12px 0px #000000",
            padding: isStory ? "56px 48px" : "32px 36px",
          }}
        >
          {champ && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                backgroundColor: "#f2b134",
                color: "#13162b",
                border: "3px solid #13162b",
                padding: isStory ? "12px 20px" : "6px 14px",
                fontSize: isStory ? "24px" : "16px",
                fontWeight: 900,
                alignSelf: "flex-start",
              }}
            >
              👑 {year} PXL CHAMPION · {champ}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: "18px", flexWrap: "wrap" }}>
              <span style={{ fontSize: isStory ? "68px" : "48px", fontWeight: 900, color: rColor === "#000000" ? "#0b1f4b" : rColor }}>
                {p.handle}
              </span>
              {p.cf.rating && (
                <span style={{ fontSize: isStory ? "32px" : "24px", fontWeight: 800, color: "#0b1f4b" }}>
                  ({p.cf.rating})
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "14px", marginTop: "6px" }}>
              <span
                style={{
                  backgroundColor: accent,
                  color: "#ffffff",
                  padding: isStory ? "10px 22px" : "6px 16px",
                  fontSize: isStory ? "30px" : "22px",
                  fontWeight: 900,
                  border: "3px solid #13162b",
                }}
              >
                {p.archetype.icon} {p.archetype.title}
              </span>
              {topTag && (
                <span
                  style={{
                    backgroundColor: "#cfe8f7",
                    color: "#0b1f4b",
                    padding: isStory ? "10px 18px" : "6px 14px",
                    fontSize: isStory ? "24px" : "18px",
                    fontWeight: 800,
                    border: "3px solid #13162b",
                  }}
                >
                  #1 TAG: {topTag.toUpperCase()}
                </span>
              )}
            </div>
            <span style={{ fontSize: isStory ? "28px" : "20px", color: "#334155", marginTop: "8px" }}>
              “{p.archetype.tagline}”
            </span>
          </div>

          {/* 4 Stat Boxes */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: isStory ? "24px" : "16px", marginTop: "8px" }}>
            {stats.map((st) => (
              <div
                key={st.label}
                style={{
                  flex: isStory ? "1 1 44%" : "1 1 22%",
                  backgroundColor: "#ffffff",
                  border: "4px solid #13162b",
                  padding: isStory ? "28px 24px" : "16px 18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <span style={{ fontSize: isStory ? "20px" : "13px", fontWeight: 800, color: "#005f91" }}>{st.label}</span>
                <span style={{ fontSize: isStory ? "52px" : "34px", fontWeight: 900, color: "#0b1f4b" }}>{st.value}</span>
              </div>
            ))}
          </div>

          {isStory && p.talkToSolve && (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                backgroundColor: "#0f2a1a",
                color: "#3ddc5f",
                border: "4px solid #13162b",
                padding: "24px 28px",
                marginTop: "12px",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <span style={{ fontSize: "20px", color: "#cfe8f7" }}>DISCORD × ARENA RATIO</span>
                <span style={{ fontSize: "34px", fontWeight: 900 }}>{p.talkToSolve.title}</span>
              </div>
              <span style={{ fontSize: "26px", fontWeight: 900 }}>{p.talkToSolve.ratio}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: isStory ? "24px" : "18px", color: "#cfe8f7" }}>
          <span>arena.psutacm.com/wrapped/{year}/{p.handle}</span>
          <span style={{ color: "#3ddc5f", fontWeight: 900 }}>PSUT ACM · {year}</span>
        </div>
      </div>
    ),
    {
      width,
      height,
      headers: {
        "Cache-Control": edition!.status !== "draft" && snap.isPublic ? "public, max-age=300" : "private, no-store",
        ...(download ? { "Content-Disposition": `attachment; filename="pxl-rewind-${year}-${p.handle}-${format}.png"` } : {}),
      },
    },
  );

  return img;
}
