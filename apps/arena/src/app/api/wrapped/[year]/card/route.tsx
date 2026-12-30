import { ImageResponse } from "next/og";
import { and, eq, isNull } from "drizzle-orm";
import {
  defaultCostumeFor,
  getCardTheme,
  getWrappedPxlSvgPaths,
  isValidCostume,
  type PxlCostume,
} from "@/app/wrapped/_components/WrappedPxl";
import { db, users, wrappedSnapshots } from "@/db";
import { currentUser } from "@/lib/auth";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { rankColor } from "@/lib/scoring";
import { canViewEdition, getWrappedEdition } from "@/lib/wrapped";
import { isWrappedShareKind, type WrappedShareKind } from "@/lib/wrapped-share";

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
  const requestedCostume = url.searchParams.get("costume");
  const requestedTheme = url.searchParams.get("theme");
  const rawKind = url.searchParams.get("kind") ?? "overview";
  const kind: WrappedShareKind = isWrappedShareKind(rawKind) ? rawKind : "overview";
  if (!handle) return new Response("Missing handle", { status: 400 });

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  const canManage = policy.can("club.wrapped");
  if (!canViewEdition(edition, viewer, canManage)) {
    return new Response("Not found", { status: 404 });
  }

  const isPrivileged = canManage || Boolean(viewer?.isAdmin || viewer?.isDeveloper);

  let [member] = await db
    .select({ id: users.id, cfHandle: users.cfHandle, hidden: users.hidden })
    .from(users)
    .where(and(eq(users.cfHandleLower, handle.toLowerCase()), eq(users.banned, false), isNull(users.testExpiresAt)))
    .limit(1);
  if (!member) {
    const alias = await findMemberByHandleAlias(handle);
    if (alias && !alias.banned && !alias.testExpiresAt && (!alias.hidden || viewer?.id === alias.id || isPrivileged)) {
      member = { id: alias.id, cfHandle: alias.cfHandle, hidden: alias.hidden };
    }
  }
  if (!member) return new Response("Not found", { status: 404 });

  const [snap] = await db
    .select()
    .from(wrappedSnapshots)
    .where(and(eq(wrappedSnapshots.year, year), eq(wrappedSnapshots.userId, member.id)))
    .limit(1);
  if (!snap) return new Response("Not found", { status: 404 });

  const isOwner = viewer?.id === member.id;
  if (!snap.isPublic && !isOwner && !isPrivileged) {
    return new Response("Private", { status: 403 });
  }

  const p = snap.payload;
  const theme = getCardTheme(requestedTheme);
  const costume: PxlCostume = isValidCostume(requestedCostume)
    ? requestedCostume
    : defaultCostumeFor(p.archetype.id, p.championTitles.length > 0);
  const mood = costume === "silly" ? "silly" : p.archetype.pxlMood;
  const pxlSvg = getWrappedPxlSvgPaths(costume, mood);

  const archetypeAccent = ACCENT_HEX[p.archetype.accent] ?? theme.accent;
  const rawRankColor = rankColor(p.cf.rating);
  const handleColor =
    theme.id === "navy"
      ? rawRankColor === "#000000"
        ? "#0b1f4b"
        : rawRankColor
      : rawRankColor === "#000000" || rawRankColor === "#0000ff"
        ? theme.panelInk
        : rawRankColor;

  const isStory = format === "story";
  const width = isStory ? 1080 : 1200;
  const height = isStory ? 1920 : 630;
  const pxlW = isStory ? 186 : 122;
  const pxlH = Math.round((pxlW * 26) / 18);

  const totalModes = p.cf.modes.practice + p.cf.modes.contestant + p.cf.modes.virtual + p.cf.modes.outOfComp;
  const upsolveCount = p.cf.modes.practice + p.cf.modes.outOfComp;
  const upsolvePct = totalModes > 0 ? Math.round((upsolveCount / totalModes) * 100) : 0;

  const yearPeakRating =
    p.cf.ratedContests > 0 && p.cf.ratingPeak != null
      ? Math.max(p.cf.ratingPeak, p.cf.ratingStart ?? 0)
      : null;

  let headerSub = "PSUT ACM STUDENT CHAPTER · TRADING CARD";
  let primaryBadge = `${p.archetype.icon} ${p.archetype.title}`;
  let tagline = p.archetype.tagline;
  let stats: { label: string; value: string; sub: string }[] = [
    {
      label: "PROBLEMS SOLVED",
      value: p.cf.uniqueSolves.toLocaleString(),
      sub: `${p.cf.activeDays} active days`,
    },
    yearPeakRating != null
      ? {
          label: `${year} PEAK RATING`,
          value: String(yearPeakRating),
          sub: `${p.cf.ratedContests} rated rounds`,
        }
      : p.cf.rating != null
        ? {
            label: "CF RATING",
            value: String(p.cf.rating),
            sub: p.cf.maxRating && p.cf.maxRating > p.cf.rating ? `Peak ${p.cf.maxRating}` : p.cf.rank ?? "Codeforces",
          }
        : p.cf.maxRating != null
          ? {
              label: "MAX RATING",
              value: String(p.cf.maxRating),
              sub: p.cf.rank ?? "Codeforces",
            }
          : {
              label: "UPSOLVE SHARE",
              value: `${upsolvePct}%`,
              sub: `${upsolveCount} practice ACs`,
            },
    {
      label: p.cf.longestStreak >= 3 ? "BEST STREAK" : "1ST-TRY AC",
      value: p.cf.longestStreak >= 3 ? `${p.cf.longestStreak} DAYS` : `${p.cf.firstTryRate}%`,
      sub: p.cf.longestStreak >= 3 ? `${p.cf.firstTryRate}% 1st-try AC` : "clean solves",
    },
    p.discord && p.discord.messageCount > 0
      ? {
          label: "DISCORD MSGS",
          value: p.discord.messageCount.toLocaleString(),
          sub: `${p.discord.reactionsReceived.toLocaleString()} reacts`,
        }
      : p.cp31 && p.cp31.solvedInYear > 0
        ? {
            label: "CP-31 SHEET",
            value: String(p.cp31.solvedInYear),
            sub: `solved in ${year}`,
          }
        : p.arena.gpEarned > 0
          ? {
              label: "GIT GUD GP",
              value: p.arena.gpEarned.toLocaleString(),
              sub: `${p.arena.questsSolved} quests`,
            }
          : {
              label: "SUBMISSIONS",
              value: p.cf.totalSubmissions.toLocaleString(),
              sub: `${p.cf.acceptedSubmissions.toLocaleString()} ACs`,
            },
  ];

  if (kind === "solves") {
    headerSub = "PSUT ACM · SOLVES & STREAK SPOTLIGHT";
    primaryBadge = `✓ SOLVES & STREAK`;
    tagline = `${p.clockArchetype.title} — ${p.clockArchetype.blurb}`;
    stats = [
      { label: "UNIQUE SOLVES", value: p.cf.uniqueSolves.toLocaleString(), sub: `${p.cf.activeDays} active days` },
      { label: "BEST STREAK", value: `${p.cf.longestStreak}D`, sub: `${p.cf.longestWeekendStreak} wknd streak` },
      { label: "1ST-TRY AC", value: `${p.cf.firstTryRate}%`, sub: `${p.cf.firstTrySolves} clean ACs` },
      {
        label: "HARDEST BOSS",
        value: p.cf.hardestSolve?.rating ? String(p.cf.hardestSolve.rating) : "—",
        sub: p.cf.hardestSolve ? p.cf.hardestSolve.name.slice(0, 18) : `${upsolvePct}% upsolves`,
      },
    ];
  } else if (kind === "rating") {
    headerSub = "PSUT ACM · CODEFORCES RATING ARC";
    primaryBadge = `📈 RATING ROLLERCOASTER`;
    tagline = `${p.cf.ratingStart ?? "?"} → ${p.cf.ratingEnd ?? "?"} across ${p.cf.ratedContests} official rounds`;
    const deltaStr = p.cf.ratingDelta != null ? `${p.cf.ratingDelta >= 0 ? "+" : ""}${p.cf.ratingDelta}` : "—";
    stats = [
      { label: "RATED ROUNDS", value: String(p.cf.ratedContests), sub: "official CF" },
      { label: `${year} PEAK`, value: String(yearPeakRating ?? p.cf.rating ?? p.cf.maxRating ?? "—"), sub: p.cf.rank ?? "Codeforces" },
      { label: "NET DELTA", value: deltaStr, sub: `${p.cf.rankUps.length} rank-up${p.cf.rankUps.length === 1 ? "" : "s"}` },
      {
        label: "BIGGEST GAIN",
        value: p.cf.biggestGain ? `+${p.cf.biggestGain.delta}` : "—",
        sub: p.cf.bestRank ? `Best rank #${p.cf.bestRank.rank}` : "single round",
      },
    ];
  } else if (kind === "cp31" && p.cp31) {
    const pct = Math.round((p.cp31.totalAllTime / Math.max(1, p.cp31.totalSheetProblems)) * 100);
    headerSub = "PSUT ACM · TLE CP-31 SHEET SPOTLIGHT";
    primaryBadge = `📘 TLE CP-31 SHEET`;
    tagline = `Conquered ${p.cp31.totalAllTime} of ${p.cp31.totalSheetProblems} CP-31 problems (${pct}% complete)`;
    stats = [
      { label: "TOTAL SOLVED", value: String(p.cp31.totalAllTime), sub: `of ${p.cp31.totalSheetProblems} sheet` },
      { label: `IN ${year}`, value: String(p.cp31.solvedInYear), sub: "fresh solves" },
      { label: "HIGHEST TIER", value: p.cp31.topRating ? String(p.cp31.topRating) : "—", sub: "rating bracket" },
      { label: "FULL CLEARS", value: String(p.cp31.fullClearedRatings.length), sub: "31/31 tiers" },
    ];
  } else if (kind === "twin" && p.codingTwin) {
    headerSub = "PSUT ACM · CODING TWIN MATCH";
    primaryBadge = `👯 PSUT CODING TWIN`;
    tagline = `@${p.handle} × @${p.codingTwin.handle} — ${p.codingTwin.matchPct}% coding wavelength sync!`;
    stats = [
      { label: "CODING TWIN", value: `@${p.codingTwin.handle.slice(0, 12)}`, sub: p.codingTwin.rating ? `Rating ${p.codingTwin.rating}` : "PSUT coder" },
      { label: "SYNC SCORE", value: `${p.codingTwin.matchPct}%`, sub: "wavelength match" },
      { label: "YOUR SOLVES", value: p.cf.uniqueSolves.toLocaleString(), sub: `${p.cf.activeDays} active days` },
      { label: "SHARED VIBE", value: p.codingTwin.reasons[0] ? p.codingTwin.reasons[0].slice(0, 14) : "PSUT", sub: p.codingTwin.reasons[1]?.slice(0, 18) ?? "same grind" },
    ];
  } else if (kind === "arena") {
    headerSub = "PSUT ACM · PXL ARENA BATTLES";
    primaryBadge = `⚔️ ARENA CHRONICLES`;
    tagline = `Best GitGud combo: ${p.arena.bestQuestCombo}× · ${p.arena.badgesUnlocked} badges unlocked`;
    stats = [
      { label: "GIT GUD GP", value: p.arena.gpEarned.toLocaleString(), sub: `${p.arena.questsSolved} quests` },
      { label: "1v1 DUELS", value: `${p.arena.duelWins}W-${p.arena.duelLosses}L`, sub: `Elo ${p.arena.duelRating}` },
      { label: "DAILY GUD", value: String(p.arena.dailySolves), sub: `${p.arena.dailyFirstBloods} First Bloods` },
      { label: "HIIT DAYS", value: String(p.arena.hiitDaysSolved), sub: `${p.arena.ideRuns} IDE runs` },
    ];
  } else if (kind === "bot" && p.discord) {
    const bi = p.discord.botInsights;
    headerSub = "PSUT ACM · LEGACY TLE BOT LORE";
    primaryBadge = `📼 TLE BOT ARCHIVES`;
    tagline = bi?.pxlBotQuote ?? "From semicolon muscle memory to PXL Arena.";
    stats = [
      { label: "BOT COMMANDS", value: p.discord.legacyBotCommands.toLocaleString(), sub: "semicolon era" },
      {
        label: "FOLLOW-THROUGH",
        value: bi && bi.followThroughPct !== null ? `${bi.followThroughPct}%` : "—",
        sub: bi ? `${bi.gotgudCount} got · ${bi.nogudCount} no` : "gitgud rate",
      },
      {
        label: "TOP COMMAND",
        value: p.discord.legacyBotTopCommands[0]?.cmd ?? ";gitgud",
        sub: p.discord.legacyBotTopCommands[0] ? `${p.discord.legacyBotTopCommands[0].count}× used` : "classic",
      },
      {
        label: "DISCORD MSGS",
        value: p.discord.messageCount.toLocaleString(),
        sub: `${p.discord.reactionsReceived.toLocaleString()} reacts`,
      },
    ];
  } else if (kind === "pets" && p.discord?.botInsights) {
    const pets = p.discord.botInsights.pets;
    headerSub = "PSUT ACM · #PETS TAX REPORT";
    primaryBadge = `🐾 #PETS HALL OF FAME`;
    tagline = p.discord.botInsights.pxlPetsQuote;
    stats = [
      { label: "PET POSTS", value: String(pets.posts), sub: "tax paid" },
      { label: "PHOTOS / VIDS", value: String(pets.media), sub: "cuteness drops" },
      { label: "TOTAL AWWS", value: pets.reactions.toLocaleString(), sub: `Top: ${pets.topEmoji ?? "❤️"}` },
      { label: "TOP POST", value: pets.topPost ? `${pets.topPost.reactions}` : "—", sub: "reactions" },
    ];
  }

  const champ = p.championTitles[0] ?? null;
  const badgePill = p.codingTwin
    ? `TWIN: @${p.codingTwin.handle} (${p.codingTwin.matchPct}% SYNC)`
    : p.cp31 && p.cp31.totalAllTime > 0
      ? `CP-31 SHEET: ${p.cp31.totalAllTime} SOLVED`
      : p.cf.hardestSolve?.rating
        ? `HARDEST BOSS: ${p.cf.hardestSolve.rating}`
        : null;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: theme.outerBg,
          backgroundImage: `radial-gradient(${theme.dotColor} 2px, transparent 2px)`,
          backgroundSize: "24px 24px",
          padding: isStory ? "64px 56px" : "36px 46px",
          fontFamily: "monospace",
          color: theme.panelInk,
        }}
      >
        {/* Top Retro OS Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: `4px solid ${theme.border}`,
            paddingBottom: isStory ? "22px" : "14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div style={{ display: "flex", gap: "8px" }}>
              <div style={{ width: "16px", height: "16px", backgroundColor: "#d7263d", border: "2px solid #13162b" }} />
              <div style={{ width: "16px", height: "16px", backgroundColor: "#f2b134", border: "2px solid #13162b" }} />
              <div style={{ width: "16px", height: "16px", backgroundColor: "#3ddc5f", border: "2px solid #13162b" }} />
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: isStory ? "32px" : "22px", fontWeight: 900, letterSpacing: "2px", color: theme.accent }}>
                {`PXL REWIND ${year}`}
              </span>
              <span style={{ fontSize: isStory ? "20px" : "14px", color: theme.footerInk }}>
                {headerSub}
              </span>
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              backgroundColor: theme.accent,
              color: theme.accentInk,
              padding: isStory ? "12px 22px" : "7px 16px",
              fontSize: isStory ? "22px" : "16px",
              fontWeight: 900,
              border: "3px solid #13162b",
            }}
          >
            {`${p.handle.toUpperCase()}_${year}.SAV`}
          </div>
        </div>

        {/* Main Collectible Trading Card Panel */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: isStory ? "34px" : "18px",
            backgroundColor: theme.panelBg,
            color: theme.panelInk,
            border: `6px solid ${theme.border}`,
            boxShadow: "12px 12px 0px #000000",
            padding: isStory ? "48px 44px" : "26px 32px",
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
                padding: isStory ? "10px 20px" : "5px 14px",
                fontSize: isStory ? "22px" : "15px",
                fontWeight: 900,
                alignSelf: "flex-start",
              }}
            >
              {`👑 ${year} PXL CHAMPION · ${champ}`}
            </div>
          )}

          {/* Hero Row: Handle + Archetype + Real Pixel-Art PXL in Costume */}
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "24px",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: isStory ? "12px" : "7px", flex: 1 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: "16px", flexWrap: "wrap" }}>
                <span style={{ fontSize: isStory ? "64px" : "44px", fontWeight: 900, color: handleColor }}>
                  {p.handle}
                </span>
                {p.cf.rating && (
                  <span style={{ fontSize: isStory ? "30px" : "22px", fontWeight: 800, color: theme.panelMuted }}>
                    {`(${p.cf.rating})`}
                  </span>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <span
                  style={{
                    backgroundColor: archetypeAccent,
                    color: "#ffffff",
                    padding: isStory ? "10px 20px" : "5px 14px",
                    fontSize: isStory ? "26px" : "19px",
                    fontWeight: 900,
                    border: "3px solid #13162b",
                  }}
                >
                  {primaryBadge}
                </span>
                {badgePill && (
                  <span
                    style={{
                      backgroundColor: theme.tileBg,
                      color: theme.tileInk,
                      padding: isStory ? "10px 18px" : "5px 12px",
                      fontSize: isStory ? "20px" : "15px",
                      fontWeight: 800,
                      border: `3px solid ${theme.border}`,
                    }}
                  >
                    {badgePill}
                  </span>
                )}
              </div>

              <span style={{ fontSize: isStory ? "26px" : "18px", color: theme.panelMuted, marginTop: "4px" }}>
                {`“${tagline}”`}
              </span>
            </div>

            {/* Framed Real Pixel-Art PXL Mascot */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.tileBg,
                border: `4px solid ${theme.border}`,
                padding: isStory ? "18px 22px 12px" : "10px 14px 6px",
              }}
            >
              <svg viewBox="-1 -7 18 26" width={pxlW} height={pxlH}>
                {pxlSvg.bodyPaths.map((bp) => (
                  <path key={bp.fill} d={bp.d} fill={bp.fill} />
                ))}
                {pxlSvg.eyePath && <path d={pxlSvg.eyePath} fill="#3ddc5f" />}
                <path d={pxlSvg.mouthPath} fill="#3ddc5f" />
                {pxlSvg.costumePaths.map((cp) => (
                  <path key={cp.fill} d={cp.d} fill={cp.fill} />
                ))}
              </svg>
              <span style={{ fontSize: isStory ? "15px" : "11px", fontWeight: 900, color: theme.tileLabel, marginTop: "4px" }}>
                {`PXL · ${costume.toUpperCase()}`}
              </span>
            </div>
          </div>

          {/* 4 High-Signal Stat Boxes */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: isStory ? "22px" : "14px" }}>
            {stats.map((st, idx) => (
              <div
                key={`${st.label}-${idx}`}
                style={{
                  flex: isStory ? "1 1 44%" : "1 1 22%",
                  backgroundColor: theme.tileBg,
                  border: `4px solid ${theme.border}`,
                  padding: isStory ? "26px 22px" : "14px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <span style={{ fontSize: isStory ? "18px" : "12px", fontWeight: 800, color: theme.tileLabel }}>
                  {st.label}
                </span>
                <span style={{ fontSize: isStory ? "50px" : "32px", fontWeight: 900, color: theme.tileInk }}>
                  {st.value}
                </span>
                <span style={{ fontSize: isStory ? "18px" : "12px", color: theme.panelMuted }}>
                  {st.sub}
                </span>
              </div>
            ))}
          </div>

          {/* Story-Only Bonus Strips: Hardest Boss / Coding Twin + Talk-to-Solve */}
          {isStory && (p.cf.hardestSolve || p.codingTwin) && (
            <div style={{ display: "flex", gap: "20px" }}>
              {p.cf.hardestSolve && (
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px",
                    backgroundColor: theme.tileBg,
                    border: `4px solid ${theme.border}`,
                    padding: "22px 24px",
                  }}
                >
                  <span style={{ fontSize: "17px", fontWeight: 800, color: "#d7263d" }}>HARDEST BOSS SLAIN</span>
                  <span style={{ fontSize: "34px", fontWeight: 900, color: theme.tileInk }}>
                    {p.cf.hardestSolve.rating ? `${p.cf.hardestSolve.rating} RATED` : p.cf.hardestSolve.key}
                  </span>
                  <span style={{ fontSize: "19px", color: theme.panelMuted }}>
                    {p.cf.hardestSolve.name.slice(0, 32)}
                  </span>
                </div>
              )}
              {p.codingTwin && (
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px",
                    backgroundColor: theme.tileBg,
                    border: `4px solid ${theme.border}`,
                    padding: "22px 24px",
                  }}
                >
                  <span style={{ fontSize: "17px", fontWeight: 800, color: theme.accent }}>PSUT CODING TWIN</span>
                  <span style={{ fontSize: "34px", fontWeight: 900, color: theme.tileInk }}>
                    {`@${p.codingTwin.handle}`}
                  </span>
                  <span style={{ fontSize: "19px", color: theme.panelMuted }}>
                    {`${p.codingTwin.matchPct}% sync${p.codingTwin.reasons[0] ? ` · ${p.codingTwin.reasons[0].slice(0, 26)}` : ""}`}
                  </span>
                </div>
              )}
            </div>
          )}

          {isStory && p.talkToSolve && (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                backgroundColor: "#0f2a1a",
                color: "#3ddc5f",
                border: `4px solid ${theme.border}`,
                padding: "22px 26px",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <span style={{ fontSize: "18px", color: "#cfe8f7" }}>DISCORD × ARENA RATIO</span>
                <span style={{ fontSize: "32px", fontWeight: 900 }}>{p.talkToSolve.title}</span>
              </div>
              <span style={{ fontSize: "26px", fontWeight: 900 }}>{p.talkToSolve.ratio}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: isStory ? "22px" : "17px",
            color: theme.footerInk,
          }}
        >
          <span>{`arena.psutacm.com/wrapped/${year}/${p.handle}`}</span>
          <span style={{ color: theme.accent, fontWeight: 900 }}>{`PSUT ACM · ${theme.label.toUpperCase()} EDITION`}</span>
        </div>
      </div>
    ),
    {
      width,
      height,
      headers: {
        "Cache-Control": edition!.status !== "draft" && snap.isPublic ? "public, max-age=300" : "private, no-store",
        ...(download
          ? {
              "Content-Disposition": `attachment; filename="pxl-rewind-${year}-${p.handle.replace(/[^a-zA-Z0-9._-]/g, "_")}-${kind !== "overview" ? `${kind}-` : ""}${costume}-${theme.id}-${format}.png"`,
            }
          : {}),
      },
    },
  );
}
