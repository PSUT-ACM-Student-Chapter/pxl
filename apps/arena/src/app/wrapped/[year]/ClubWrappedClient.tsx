"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Window } from "@/components/Window";
import { rankInk } from "@/lib/scoring";
import type { ChampionWing, ClubWrappedPayload } from "@/lib/wrapped-types";
import { ArenaRecommendationsGrid, CLUB_RECOMMENDATIONS, PxlQuoteBubble } from "../_components/WrappedExtras";
import { type PxlCostume, WrappedPxl } from "../_components/WrappedPxl";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function cfProblemUrl(key: string): string {
  const [contestId, index] = key.split("-");
  return Number(contestId) >= 100000
    ? `https://codeforces.com/gym/${contestId}/problem/${index}`
    : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
}

function cfTierColor(rating: number): string {
  if (rating < 1200) return "#94a3b8"; // Newbie gray
  if (rating < 1400) return "#3ddc5f"; // Pupil green
  if (rating < 1600) return "#22d3ee"; // Specialist cyan
  if (rating < 1900) return "#3b82f6"; // Expert blue
  if (rating < 2100) return "#a855f7"; // CM violet
  if (rating < 2400) return "#f59e0b"; // Master orange
  return "#ef4444"; // GM red
}

type ChampionTabId = "highlights" | ChampionWing | "all";

const WINGS: { id: ChampionTabId; label: string; icon: string }[] = [
  { id: "highlights", label: "HIGHLIGHTS", icon: "✦" },
  { id: "cf", label: "CODEFORCES", icon: "⚔" },
  { id: "arena", label: "PXL ARENA", icon: "🎮" },
  { id: "discord", label: "DISCORD & PETS", icon: "💬" },
  { id: "impact", label: "IMPACT", icon: "🎓" },
  { id: "all", label: "ALL", icon: "🏆" },
];

const HIGHLIGHT_IDS = new Set([
  "cf-volume",
  "cf-glowup",
  "cf-hardest",
  "arena-gp",
  "discord-voice",
  "discord-petfluencer",
]);

const MEDALS = ["🥇", "🥈", "🥉"] as const;

type GlobalSlide = { id: string; title: string; costume: PxlCostume };

export function ClubWrappedClient({
  club,
  viewerHandle,
  signedIn,
}: {
  club: ClubWrappedPayload;
  viewerHandle: string | null;
  signedIn: boolean;
}) {
  const t = club.totals;
  const hasDiscord = t.discordMessages > 0;

  const slides = useMemo<GlobalSlide[]>(() => {
    const list: GlobalSlide[] = [
      { id: "boot", title: `PSUT_ACM_${club.year}.SAV`, costume: "eoy" },
      { id: "numbers", title: "COLLECTIVE_IMPACT.DAT", costume: "winter" },
      { id: "rhythm", title: "AMMAN_24H_CLOCK.EXE", costume: "owl" },
    ];
    if (club.champions.length > 0) list.push({ id: "champions", title: `PXL_CHAMPIONS_${club.year}.HOF`, costume: "champion" });
    if (club.batchWars.length > 0 || club.topTeams.length > 0) list.push({ id: "wars", title: "BATCH_WARS_&_SQUADS.EXE", costume: "knight" });
    if (hasDiscord || t.legacyBotCommands > 0) list.push({ id: "discord", title: "DISCORD_&_TLE_ERA.LOG", costume: "retro" });
    list.push({ id: "next", title: `LEVEL_UP_${club.year + 1}.EXE`, costume: "spring" });
    return list;
  }, [club, hasDiscord, t.legacyBotCommands]);

  // First visit: opens in Slideshow Mode. After finishing/skipping once, opens directly as the Full Global Page with a Replay Slideshow button!
  const storageKey = `pxl:wrapped:global-done:${club.year}`;
  const [mode, setMode] = useState<"slideshow" | "page">("slideshow");
  const [slideIdx, setSlideIdx] = useState(0);
  const [wing, setWing] = useState<ChampionTabId>("highlights");
  const [champQuery, setChampQuery] = useState("");
  const [globalTab, setGlobalTab] = useState<"overview" | "codeforces" | "community" | "champions" | "all">("overview");
  const selectGlobalTab = (next: "overview" | "codeforces" | "community" | "champions" | "all", scroll = false) => {
    setGlobalTab(next);
    if (scroll) {
      requestAnimationFrame(() => document.getElementById("global-wrapped-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };
  const globalTabs: { id: "overview" | "codeforces" | "community" | "champions" | "all"; label: string }[] = [
    { id: "overview", label: "⚡ OVERVIEW" },
    { id: "codeforces", label: "💻 CODEFORCES & CP-31" },
    ...(hasDiscord || t.legacyBotCommands > 0 ? [{ id: "community" as const, label: "💬 DISCORD & #PETS" }] : []),
    ...(club.champions.length > 0 ? [{ id: "champions" as const, label: `🏆 HALL OF FAME (${club.champions.length})` }] : []),
    { id: "all", label: "▤ ALL" },
  ];

  useEffect(() => {
    const id = setTimeout(() => {
      try {
        if (window.localStorage.getItem(storageKey) === "1") setMode("page");
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => clearTimeout(id);
  }, [storageKey]);

  const finishSlideshow = () => {
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage errors
    }
    setMode("page");
  };

  const cur = slides[Math.min(slideIdx, slides.length - 1)];

  useEffect(() => {
    if (mode !== "slideshow") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        if (slideIdx < slides.length - 1) setSlideIdx((i) => i + 1);
        else finishSlideshow();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, slideIdx, slides.length, storageKey]);

  const highlightChampions = useMemo(() => {
    const picked = club.champions.filter((c) => HIGHLIGHT_IDS.has(c.id));
    if (picked.length >= 4) return picked;
    const out: typeof club.champions = [];
    const seen = new Set<string>();
    for (const w of ["cf", "arena", "discord", "impact"] as ChampionWing[]) {
      for (const c of club.champions.filter((x) => x.wing === w).slice(0, 2)) {
        if (!seen.has(c.id)) {
          seen.add(c.id);
          out.push(c);
        }
      }
    }
    return out.slice(0, 6);
  }, [club.champions]);

  const wingCounts = useMemo<Record<ChampionTabId, number>>(() => {
    const counts: Record<ChampionTabId, number> = {
      highlights: highlightChampions.length,
      cf: 0,
      arena: 0,
      discord: 0,
      impact: 0,
      all: club.champions.length,
    };
    for (const c of club.champions) counts[c.wing] = (counts[c.wing] ?? 0) + 1;
    return counts;
  }, [club.champions, highlightChampions.length]);

  const filteredChampions = useMemo(() => {
    const q = champQuery.trim().toLowerCase();
    if (q) {
      return club.champions.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.subtitle.toLowerCase().includes(q) ||
          c.podium.some((e) => (e.handle ?? e.name).toLowerCase().includes(q)),
      );
    }
    if (wing === "highlights") return highlightChampions;
    if (wing === "all") return club.champions;
    return club.champions.filter((c) => c.wing === wing);
  }, [champQuery, club.champions, highlightChampions, wing]);
  const maxSolveHour = Math.max(1, ...club.solveHourCounts);
  const maxDiscordHour = Math.max(1, ...club.discordHourCounts);
  const maxMonth = Math.max(1, ...club.monthlySolves);
  const maxBatch = Math.max(1, ...club.batchWars.map((b) => b.solves));
  const peakSolveHour = club.solveHourCounts.indexOf(Math.max(...club.solveHourCounts));
  const peakDiscordHour = club.discordHourCounts.indexOf(Math.max(...club.discordHourCounts));
  const fmtHour = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? "AM" : "PM"}`;

  const personalHref = viewerHandle
    ? `/wrapped/${club.year}/${encodeURIComponent(viewerHandle)}`
    : signedIn
      ? "/me"
      : `/auth/google?next=${encodeURIComponent(`/wrapped/${club.year}/me`)}`;
  const personalLabel = viewerHandle ? `▶ OPEN MY ${club.year} REWIND` : signedIn ? "▶ VERIFY HANDLE FOR YOURS" : `▶ SIGN IN FOR YOUR ${club.year} CARD`;

  // -------------------------------------------------------------------------
  // MODE 1: GLOBAL SLIDESHOW (consistent, punchy, funny + motivational)
  // -------------------------------------------------------------------------
  if (mode === "slideshow") {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {/* Top Slideshow Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-pixel text-[9px] text-title">
            PSUT GLOBAL REWIND {club.year} · SLIDE {String(slideIdx + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={personalHref} className="border-2 border-line bg-phosphor px-2.5 py-1 font-pixel text-[8px] text-ink hover:brightness-105">
              {viewerHandle ? "MY PERSONAL REWIND →" : "UNLOCK MY CARD →"}
            </Link>
            <button
              type="button"
              onClick={finishSlideshow}
              className="cursor-pointer border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] hover:bg-sky/40"
            >
              SKIP TO FULL PAGE ▤
            </button>
          </div>
        </div>

        {/* Segmented Progress Bar */}
        <div className="flex gap-1.5" role="tablist" aria-label="Global Rewind slides">
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={i === slideIdx}
              aria-label={`Slide ${i + 1}: ${s.title}`}
              onClick={() => setSlideIdx(i)}
              className={`h-2.5 flex-1 cursor-pointer border border-line transition-colors ${
                i <= slideIdx ? "bg-phosphor" : "bg-surface hover:bg-sky/40"
              }`}
            />
          ))}
        </div>

        {/* Consistent Slideshow Stage */}
        <Window title={cur.title}>
          <div className="flex min-h-[420px] flex-col justify-between gap-6">
            {cur.id === "boot" && (
              <div className="crt flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center sm:p-10">
                <div className="relative z-10 flex flex-col items-center gap-4">
                  <div className="flex items-end gap-3">
                    <WrappedPxl costume="christmas" mood="happy" size={62} />
                    <WrappedPxl costume="eoy" mood="wow" size={102} />
                    <WrappedPxl costume="silly" mood="silly" size={62} />
                  </div>
                  <div className="border-2 border-phosphor bg-crt px-2.5 py-0.5 font-pixel text-[8px] text-phosphor">
                    PSUT ACM STUDENT CHAPTER · GLOBAL REPLAY
                  </div>
                  <h1 className="font-pixel text-xl leading-relaxed text-paper sm:text-3xl">
                    PXL REWIND {club.year}
                  </h1>
                  <p className="max-w-lg font-term text-xl text-glow sm:text-2xl">
                    &gt; {t.totalCoders} PSUT coders. {t.totalSolves.toLocaleString()} Accepted verdicts. {t.discordMessages.toLocaleString()} Discord messages. Ready to replay the year?
                  </p>
                  <button type="button" onClick={() => setSlideIdx(1)} className="btn mt-2 bg-phosphor text-ink">
                    ▶ PRESS START
                  </button>
                </div>
              </div>
            )}

            {cur.id === "numbers" && (
              <>
                <SlideHeader eyebrow="GLOBAL 01 · TOGETHER WE BUILT THIS" title={`${t.totalSolves.toLocaleString()} PROBLEMS SOLVED`} costume="winter" mood="wow" />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatTile label="PSUT CODERS" value={t.totalCoders.toLocaleString()} sub={`${t.arenaMembers} Arena · ${t.rosterHandles} Roster`} accent="bg-acm text-white" />
                  <StatTile label="SUBMISSIONS" value={t.totalSubmissions.toLocaleString()} sub={`${club.verdictTotals.ok.toLocaleString()} ACs`} accent="bg-phosphor text-ink" />
                  <StatTile
                    label="RATED ROUNDS"
                    value={t.ratedContestsEntered.toLocaleString()}
                    sub={
                      club.hardestClubSolve?.rating
                        ? `Hardest boss: ${club.hardestClubSolve.rating} · ${t.uniqueTeams} squads`
                        : `${t.uniqueTeams} ICPC squads`
                    }
                    accent="bg-amber text-ink"
                  />
                  <StatTile label="ARENA BATTLES" value={t.totalDuels.toLocaleString()} sub={`${t.totalQuestsSolved} Gitguds · ${t.totalDailyFirstBloods} FBs`} accent="bg-signal text-white" />
                </div>
                <PxlQuoteBubble
                  tone="phosphor"
                  quote={`Every single red verdict was just plot development. Together, PSUT turned ${t.totalSubmissions.toLocaleString()} submissions into ${t.totalSolves.toLocaleString()} green ACs — pure campus energy!`}
                />
              </>
            )}

            {cur.id === "rhythm" && (
              <>
                <SlideHeader eyebrow="GLOBAL 02 · THE AMMAN HEARTBEAT" title="WHEN PSUT ACTUALLY LOCKS IN" costume="owl" mood="sleep" />
                <div className="space-y-3">
                  <div className="flex h-40 items-end gap-1 border-2 border-line bg-console p-3">
                    {Array.from({ length: 24 }, (_, h) => {
                      const sPct = Math.round(((club.solveHourCounts[h] ?? 0) / maxSolveHour) * 100);
                      const dPct = hasDiscord ? Math.round(((club.discordHourCounts[h] ?? 0) / maxDiscordHour) * 100) : 0;
                      return (
                        <div key={h} className="flex h-full flex-1 items-end gap-[1px]" title={`${h}:00 Amman`}>
                          <div className="w-full bg-phosphor" style={{ height: `${Math.max(3, sPct)}%` }} />
                          {hasDiscord && <div className="w-full bg-acm" style={{ height: `${Math.max(3, dPct)}%` }} />}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-term text-base text-ink/75">00:00 → 06:00 → 12:00 → 18:00 → 23:00 (Amman)</span>
                    <div className="flex gap-3">
                      <span><strong className="text-phosphor">■</strong> Peak Coding: <strong>{fmtHour(peakSolveHour)}</strong></span>
                      {hasDiscord && <span><strong className="text-acm">■</strong> Peak Chat: <strong>{fmtHour(peakDiscordHour)}</strong></span>}
                    </div>
                  </div>
                </div>
                <PxlQuoteBubble
                  tone="amber"
                  quote={`PSUT's circadian rhythm is officially certified chaotic: peak Codeforces solves at ${fmtHour(peakSolveHour)}${hasDiscord ? ` and peak Discord debating Problem C at ${fmtHour(peakDiscordHour)}` : ""}. Sleep is O(1) optional.`}
                />
              </>
            )}

            {cur.id === "champions" && (
              <>
                <SlideHeader eyebrow="GLOBAL 03 · HALL OF FAME" title={`PXL CHAMPIONS OF ${club.year}`} costume="champion" mood="wow" />
                <div className="grid gap-3 sm:grid-cols-2">
                  {club.champions.slice(0, 6).map((cat) => {
                    const winner = cat.podium[0];
                    if (!winner) return null;
                    return (
                      <div key={cat.id} className="flex items-center justify-between gap-3 border-2 border-line bg-surface p-3 shadow-[2px_2px_0_0_var(--color-shadow)]">
                        <div className="min-w-0">
                          <div className="font-pixel text-[8px] text-amber">👑 {cat.icon} {cat.title}</div>
                          <div className="mt-1 truncate text-sm font-bold" style={{ color: rankInk(winner.rating) }}>
                            {winner.handle ?? winner.name}
                          </div>
                          <div className="truncate text-[11px] text-ink/70">{winner.detail}</div>
                        </div>
                        <span className="shrink-0 border-2 border-line bg-amber/25 px-2 py-1 font-pixel text-[8px] text-title">
                          {winner.value}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <PxlQuoteBubble
                  tone="amber"
                  quote={`Bow down to our ${club.champions.length} Champion categories! Full 🥇🥈🥉 podiums across all 4 wings are waiting on the full Global page right after this slideshow.`}
                />
              </>
            )}

            {cur.id === "wars" && (
              <>
                <SlideHeader eyebrow="GLOBAL 04 · CAMPUS RIVALRY & SQUADS" title="BATCH WARS & ICPC TEAMS" costume="knight" mood="happy" />
                <div className="grid gap-4 md:grid-cols-2">
                  {club.batchWars.length > 0 && (
                    <div className="space-y-2 border-2 border-line bg-surface p-3.5">
                      <div className="font-pixel text-[8px] text-title">⚔ BATCH WARS STANDINGS</div>
                      {club.batchWars.slice(0, 4).map((b, idx) => (
                        <div key={b.batch} className="space-y-1 text-xs">
                          <div className="flex justify-between">
                            <span className="font-bold">{idx === 0 ? "👑 " : ""}Batch {b.batch}</span>
                            <span>{b.solves.toLocaleString()} ACs ({b.coders} coders)</span>
                          </div>
                          <div className="h-3 w-full border border-line bg-panel">
                            <div className={idx === 0 ? "h-full bg-amber" : "h-full bg-acm"} style={{ width: `${Math.max(5, Math.round((b.solves / maxBatch) * 100))}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {club.topTeams.length > 0 && (
                    <div className="space-y-2 border-2 border-line bg-surface p-3.5">
                      <div className="font-pixel text-[8px] text-title">🤝 TOP ICPC SQUADS</div>
                      {club.topTeams.slice(0, 3).map((tm, i) => (
                        <div key={tm.teamName} className="flex items-center justify-between border border-ink/15 bg-panel/40 px-2.5 py-1.5 text-xs">
                          <div className="min-w-0">
                            <div className="truncate font-bold">{MEDALS[i]} {tm.teamName}</div>
                            <div className="truncate text-[11px] text-ink/70">{tm.members.join(" · ")}</div>
                          </div>
                          <span className="shrink-0 font-pixel text-[8px] text-acm-dark">{tm.solves} ACs</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <PxlQuoteBubble
                  tone="signal"
                  quote={
                    club.batchWars[0]
                      ? `Batch ${club.batchWars[0].batch} took the crown this year — other batches, you have 365 days to plot your revenge!`
                      : "Solo grinding builds skill; ICPC teams build legends. Grab two friends and run a virtual this semester!"
                  }
                />
              </>
            )}

            {cur.id === "discord" && (
              <>
                <SlideHeader eyebrow="GLOBAL 05 · THE COMMUNITY" title={`${t.discordMessages.toLocaleString()} DISCORD MESSAGES`} costume="retro" mood="happy" />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <MiniTile icon="💬" label="Chatters" value={t.discordChatters.toLocaleString()} />
                  <MiniTile icon="✨" label="Reactions" value={t.discordReactions.toLocaleString()} />
                  <MiniTile
                    icon={club.botAndPets && club.botAndPets.pets.totalMedia > 0 ? "🐾" : "🖼"}
                    label={club.botAndPets && club.botAndPets.pets.totalMedia > 0 ? "Pet Tax Paid" : "Memes / Imgs"}
                    value={
                      club.botAndPets && club.botAndPets.pets.totalMedia > 0
                        ? `${club.botAndPets.pets.totalMedia.toLocaleString()} pets`
                        : t.discordAttachments.toLocaleString()
                    }
                  />
                  <MiniTile icon="📼" label="TLE Bot Cmds" value={t.legacyBotCommands.toLocaleString()} />
                </div>
                {club.botAndPets && club.botAndPets.gitgudEconomy.gitguds > 0 && (
                  <div className="border-2 border-line bg-console p-3 font-term text-lg text-phosphor">
                    &gt; Bot GitGud Economy: <strong>{club.botAndPets.gitgudEconomy.gitguds}</strong> ;gitguds ·{" "}
                    <strong>{club.botAndPets.gitgudEconomy.gotguds}</strong> ;gotguds ·{" "}
                    <strong>{club.botAndPets.gitgudEconomy.noguds}</strong> ;noguds
                    {club.botAndPets.gitgudEconomy.followThroughPct !== null &&
                      ` (${club.botAndPets.gitgudEconomy.followThroughPct}% follow-through)`}
                  </div>
                )}
                {club.topEmojis.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-xs">
                    {club.topEmojis.slice(0, 6).map((e) => (
                      <span key={e.emoji} className="border-2 border-line bg-amber/20 px-2.5 py-1">
                        {e.emoji} <strong>×{e.count.toLocaleString()}</strong>
                      </span>
                    ))}
                  </div>
                )}
                <PxlQuoteBubble
                  tone="grape"
                  quote={
                    club.botAndPets && club.botAndPets.pets.totalPosts > 0
                      ? `${t.legacyBotCommands.toLocaleString()} TLE bot commands, ${club.botAndPets.pets.totalMedia.toLocaleString()} pet photos, and ${club.botAndPets.pets.totalReactions.toLocaleString()} awws — peak PSUT Discord culture.`
                      : t.legacyBotCommands > 0
                        ? `From ${t.legacyBotCommands.toLocaleString()} legacy TLE commands to PXL Arena — this server never stops cooking (or complaining about Problem C).`
                        : "The real rating gain was the Discord friends we made along the way."
                  }
                />
              </>
            )}

            {cur.id === "next" && (
              <>
                <SlideHeader eyebrow={`GLOBAL 06 · WHAT'S NEXT IN ${club.year + 1}`} title="LEVEL UP WITH PSUT ACM" costume="spring" mood="happy" />
                <ArenaRecommendationsGrid
                  items={CLUB_RECOMMENDATIONS}
                  heading="RECOMMENDED ARENA EXPERIENCES FOR NEXT SEMESTER"
                  sub="Coaching, tournaments, daily streaks, and training tracks — all built for PSUT students."
                />
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button type="button" onClick={finishSlideshow} className="btn bg-acm text-white">
                    ▤ EXPLORE FULL GLOBAL DASHBOARD
                  </button>
                  <Link href={personalHref} className="btn bg-phosphor text-ink">
                    {personalLabel}
                  </Link>
                </div>
                <PxlQuoteBubble
                  tone="phosphor"
                  quote={`That's a wrap on ${club.year}, PSUT! Open your personal save file, dress up your PXL, and let's make ${club.year + 1} our strongest ICPC season ever.`}
                />
              </>
            )}
          </div>
        </Window>

        {/* Bottom Slideshow Controls */}
        <div className="flex items-center justify-between gap-3">
          <button type="button" disabled={slideIdx === 0} onClick={() => setSlideIdx((i) => Math.max(0, i - 1))} className="btn disabled:opacity-40">
            ← PREV
          </button>
          <span className="hidden font-term text-base text-ink/65 sm:inline">Use ← / → or Space to navigate</span>
          {slideIdx < slides.length - 1 ? (
            <button type="button" onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))} className="btn bg-acm text-white">
              NEXT →
            </button>
          ) : (
            <button type="button" onClick={finishSlideshow} className="btn bg-phosphor text-ink">
              OPEN FULL GLOBAL PAGE →
            </button>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // MODE 2: FULL GLOBAL DASHBOARD PAGE (all charts, all 4 Champion wings, recs)
  // -------------------------------------------------------------------------
  return (
    <div className="space-y-8">
      {/* Replay Slideshow & Personal CTA Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface px-4 py-2.5">
        <span className="font-pixel text-[9px] text-title">▤ PSUT GLOBAL WRAPPED {club.year} · FULL DASHBOARD</span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setSlideIdx(0);
              setMode("slideshow");
            }}
            className="cursor-pointer border-2 border-line bg-panel px-2.5 py-1 font-pixel text-[8px] hover:bg-sky/40"
          >
            ▶ REPLAY SLIDESHOW
          </button>
          <a
            href={`/api/wrapped/${club.year}/club-card?download=1`}
            download={`pxl-rewind-${club.year}-psut-club.png`}
            className="border-2 border-line bg-amber px-2.5 py-1 font-pixel text-[8px] text-ink hover:bg-amber/90"
          >
            ⬇ CLUB CARD PNG
          </a>
          <Link href={personalHref} className="border-2 border-line bg-phosphor px-2.5 py-1 font-pixel text-[8px] text-ink">
            {personalLabel}
          </Link>
        </div>
      </div>

      {/* 1. Hero Totals Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="PSUT CODERS" value={t.totalCoders.toLocaleString()} sub={`${t.arenaMembers} Arena · ${t.rosterHandles} Roster`} accent="bg-acm text-white" />
        <StatTile label="PROBLEMS SOLVED" value={t.totalSolves.toLocaleString()} sub={`${t.totalSubmissions.toLocaleString()} total submissions`} accent="bg-phosphor text-ink" />
        <StatTile
          label="RATED ROUNDS"
          value={t.ratedContestsEntered.toLocaleString()}
          sub={
            club.hardestClubSolve?.rating
              ? `Hardest boss: ${club.hardestClubSolve.rating} · ${t.uniqueTeams} squads`
              : `${t.uniqueTeams} ICPC squads`
          }
          accent="bg-amber text-ink"
        />
        <StatTile
          label={hasDiscord ? "DISCORD MESSAGES" : "ARENA DUELS"}
          value={hasDiscord ? t.discordMessages.toLocaleString() : t.totalDuels.toLocaleString()}
          sub={hasDiscord ? `${t.discordChatters} chatters · ${t.discordReactions.toLocaleString()} reacts` : `${t.totalQuestsSolved} Gitguds solved`}
          accent="bg-grape text-white"
        />
      </div>

      {/* Retro OS Dashboard Tab Bar */}
      <div
        id="global-wrapped-tabs"
        className="flex flex-wrap items-center gap-1.5 scroll-mt-4 border-2 border-line bg-panel p-2 shadow-[4px_4px_0_0_var(--color-shadow)]"
        role="tablist"
        aria-label="Global Rewind sections"
      >
        {globalTabs.map((tab) => {
          const active = globalTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectGlobalTab(tab.id)}
              className={`cursor-pointer border-2 border-line px-3 py-1.5 font-pixel text-[8px] transition-colors ${
                active
                  ? "bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                  : "bg-surface text-ink hover:bg-sky/30"
              } ${tab.id === "all" ? "ml-auto" : ""}`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Secondary Arena & Community Strip */}
      {(globalTab === "overview" || globalTab === "all") && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <MiniTile icon="⚔" label="1v1 Duels" value={t.totalDuels.toLocaleString()} />
          <MiniTile icon="★" label="Gitguds" value={t.totalQuestsSolved.toLocaleString()} />
          <MiniTile icon="🩸" label="First Bloods" value={t.totalDailyFirstBloods.toLocaleString()} />
          <MiniTile icon="🌙" label="HIIT Solves" value={t.totalHiitSolves.toLocaleString()} />
          <MiniTile icon="💻" label="IDE Runs" value={t.totalIdeRuns.toLocaleString()} />
          <MiniTile icon="🤝" label="ICPC Squads" value={t.uniqueTeams.toLocaleString()} />
        </div>
      )}

      {/* 2. Codeforces Craft, Difficulty Curve, Upsolves & Milestones */}
      {(globalTab === "codeforces" || globalTab === "all") && t.totalSubmissions > 0 && (() => {
        const vt = club.verdictTotals;
        const vTotal = Math.max(1, vt.ok + vt.wa + vt.tle + vt.mle + vt.re + vt.ce);
        const acRate = Math.round((vt.ok / vTotal) * 100);
        const verdictBars = [
          { label: "AC", count: vt.ok, color: "bg-phosphor" },
          { label: "WA", count: vt.wa, color: "bg-signal" },
          { label: "TLE", count: vt.tle, color: "bg-amber" },
          { label: "RE", count: vt.re, color: "bg-grape" },
          { label: "MLE", count: vt.mle, color: "bg-acm" },
          { label: "CE", count: vt.ce, color: "bg-ink/40" },
        ].filter((v) => v.count > 0);

        // CF-rank-colored difficulty histogram (800..2400+)
        const bucketEntries = Object.entries(club.ratingBuckets ?? {})
          .map(([k, count]) => ({ rating: Number(k), count }))
          .filter((b) => Number.isFinite(b.rating) && b.rating >= 800 && b.count > 0)
          .sort((a, b) => a.rating - b.rating);
        const maxBucket = Math.max(1, ...bucketEntries.map((b) => b.count));
        const sweetSpot = bucketEntries.length
          ? bucketEntries.reduce((best, cur) => (cur.count > best.count ? cur : best), bucketEntries[0])
          : null;
        const bosses2000 = bucketEntries.filter((b) => b.rating >= 2000).reduce((s, b) => s + b.count, 0);

        // Upsolves vs Live Contests vs Virtuals
        const mt = club.modeTotals;
        const totalModes = mt ? mt.practice + mt.contestant + mt.virtual + mt.outOfComp : 0;
        const upsolvePct = mt && totalModes > 0 ? Math.round(((mt.practice + mt.outOfComp) / totalModes) * 100) : 0;
        const avgPerCoder = t.totalCoders > 0 ? Math.round(t.totalSolves / t.totalCoders) : 0;

        return (
          <Window title="CODEFORCES_CRAFT_&_MILESTONES.DAT">
            <div className="space-y-4">
              {/* Row 1: PSUT Difficulty Curve (CF-rank colored) + Verdict DNA */}
              <div className="grid gap-4 lg:grid-cols-2">
                {bucketEntries.length > 0 && (
                  <div className="space-y-2.5 border-2 border-line bg-surface p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-title">📈 PSUT DIFFICULTY CURVE</span>
                      <div className="flex flex-wrap gap-1.5">
                        {sweetSpot && (
                          <span className="border border-line bg-panel px-2 py-0.5 font-mono text-[10px] font-bold text-title">
                            Sweet spot: {sweetSpot.rating}
                          </span>
                        )}
                        {bosses2000 > 0 && (
                          <span className="border border-line bg-signal/20 px-2 py-0.5 font-pixel text-[7px] text-title">
                            🐉 {bosses2000}× 2000+
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex h-36 items-end gap-1 border-2 border-line bg-console p-2.5">
                      {bucketEntries.map((b) => {
                        const pct = Math.max(6, Math.round((b.count / maxBucket) * 100));
                        return (
                          <div
                            key={b.rating}
                            className="group flex h-full flex-1 flex-col items-center justify-end"
                            title={`Rating ${b.rating}: ${b.count.toLocaleString()} solves`}
                          >
                            <div
                              className="w-full border border-ink/30 transition-all group-hover:brightness-125"
                              style={{ height: `${pct}%`, backgroundColor: cfTierColor(b.rating) }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-between font-mono text-[10px] text-ink/70">
                      <span>{bucketEntries[0]?.rating}</span>
                      {bucketEntries.length > 2 && (
                        <span>{bucketEntries[Math.floor(bucketEntries.length / 2)]?.rating}</span>
                      )}
                      <span>{bucketEntries[bucketEntries.length - 1]?.rating}</span>
                    </div>
                  </div>
                )}

                <div className="space-y-3 border-2 border-line bg-surface p-3.5 text-xs">
                  {/* Verdict DNA */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-title">🧬 PSUT VERDICT DNA</span>
                      <div className="flex flex-wrap gap-1.5">
                        <span className="border border-line bg-phosphor/25 px-2 py-0.5 font-pixel text-[8px] text-title">
                          {acRate}% AC RATE
                        </span>
                        {club.clubFirstTryRate != null && (
                          <span className="border border-line bg-acm/20 px-2 py-0.5 font-pixel text-[8px] text-title">
                            🎯 {club.clubFirstTryRate}% 1ST-TRY
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex h-4 w-full overflow-hidden border-2 border-line bg-panel">
                      {verdictBars.map((vb) => (
                        <div
                          key={vb.label}
                          className={vb.color}
                          style={{ width: `${(vb.count / vTotal) * 100}%` }}
                          title={`${vb.label}: ${vb.count.toLocaleString()}`}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink/85">
                      {verdictBars.map((vb) => (
                        <span key={vb.label}>
                          <strong className="text-title">{vb.label}</strong> {vb.count.toLocaleString()}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Upsolves vs Live Contests vs Virtuals */}
                  {mt && totalModes > 0 && (
                    <div className="space-y-1.5 border-t-2 border-ink/10 pt-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-pixel text-[8px] text-title">🛠 UPSOLVES VS. CONTESTS</span>
                        <span className="font-mono text-[10px] font-bold text-acm-dark">{upsolvePct}% upsolves/practice</span>
                      </div>
                      <div className="flex h-3.5 w-full overflow-hidden border-2 border-line bg-panel">
                        {mt.practice > 0 && (
                          <div className="bg-phosphor" style={{ width: `${(mt.practice / totalModes) * 100}%` }} title={`Upsolves & Practice: ${mt.practice.toLocaleString()}`} />
                        )}
                        {mt.contestant > 0 && (
                          <div className="bg-acm" style={{ width: `${(mt.contestant / totalModes) * 100}%` }} title={`Live Contest: ${mt.contestant.toLocaleString()}`} />
                        )}
                        {mt.virtual > 0 && (
                          <div className="bg-grape" style={{ width: `${(mt.virtual / totalModes) * 100}%` }} title={`Virtual Contest: ${mt.virtual.toLocaleString()}`} />
                        )}
                        {mt.outOfComp > 0 && (
                          <div className="bg-amber" style={{ width: `${(mt.outOfComp / totalModes) * 100}%` }} title={`Out of Comp: ${mt.outOfComp.toLocaleString()}`} />
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink/80">
                        <span>🟢 <strong>{mt.practice.toLocaleString()}</strong> upsolves</span>
                        <span>🔵 <strong>{mt.contestant.toLocaleString()}</strong> live</span>
                        {mt.virtual > 0 && <span>🟣 <strong>{mt.virtual.toLocaleString()}</strong> virtual</span>}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="border-2 border-line bg-panel px-3 py-1.5">
                      <div className="font-pixel text-xs text-title">{avgPerCoder}</div>
                      <div className="text-[11px] text-ink/80">avg solves / coder</div>
                    </div>
                    <div className="border-2 border-line bg-panel px-3 py-1.5">
                      <div className="font-pixel text-xs text-title">{t.ratedContestsEntered.toLocaleString()}</div>
                      <div className="text-[11px] text-ink/80">rated round entries</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 2: Hardest Problem Cracked + Chapter Rank-Ups + Milestones */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {club.hardestClubSolve && (
                  <span className="border-2 border-line bg-signal/15 px-2.5 py-1 font-semibold text-ink">
                    🐉 Hardest Boss Slain:{" "}
                    <a
                      href={cfProblemUrl(club.hardestClubSolve.key)}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-acm"
                    >
                      {club.hardestClubSolve.name} ({club.hardestClubSolve.rating})
                    </a>{" "}
                    by{" "}
                    <Link
                      href={`/wrapped/${club.year}/${encodeURIComponent(club.hardestClubSolve.handle)}`}
                      className="font-bold underline"
                      style={{ color: rankInk(club.hardestClubSolve.solverRating) }}
                    >
                      {club.hardestClubSolve.handle}
                    </Link>
                  </span>
                )}
                {club.clubRankUps && club.clubRankUps.length > 0 && (
                  <span className="border-2 border-line bg-phosphor/20 px-2.5 py-1 font-semibold text-ink">
                    🚀 Rank-Ups: {club.clubRankUps.map((r) => `${r.rank} ×${r.count}`).join(" · ")}
                  </span>
                )}
                {club.busiestCfDay && (
                  <span className="border-2 border-line bg-amber/20 px-2.5 py-1 font-semibold text-ink">
                    🔥 Peak Day: {club.busiestCfDay.day} ({club.busiestCfDay.solves} solves)
                  </span>
                )}
              </div>
            </div>
          </Window>
        );
      })()}

      {/* 2b. TLE Eliminators CP-31 Sheet Club Progress */}
      {(globalTab === "codeforces" || globalTab === "all") && club.cp31 && club.cp31.totalSolves > 0 && (
        <Window title="TLE_CP31_SHEET.DAT">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-acm-dark">📚 TLE ELIMINATORS CP-31 SHEET · PSUT CHAPTER PROGRESS</div>
                <p className="mt-0.5 text-sm text-ink/80">
                  <strong>{club.cp31.uniqueProblemsSolved} / {club.cp31.totalSheetProblems}</strong> unique CP-31 problems conquered across{" "}
                  <strong>{club.cp31.totalSolves.toLocaleString()}</strong> solves by{" "}
                  <strong>{club.cp31.activeGrinders}</strong> PSUT grinder{club.cp31.activeGrinders === 1 ? "" : "s"}.
                </p>
              </div>
              <Link href="/gitgud?tab=sheet" className="border-2 border-line bg-phosphor px-3 py-1.5 font-pixel text-[8px] text-ink hover:brightness-105">
                OPEN CP-31 SHEET →
              </Link>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {club.cp31.byRating.map((tier) => {
                const pct = Math.round((tier.uniqueCovered / Math.max(1, tier.total)) * 100);
                return (
                  <div key={tier.rating} className="border-2 border-line bg-surface p-2 text-xs">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11px] font-bold" style={{ color: cfTierColor(tier.rating) }}>
                        {tier.rating}
                      </span>
                      <span className="font-mono text-[10px] text-ink/70">
                        {tier.uniqueCovered}/{tier.total}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full border border-line bg-panel">
                      <div
                        className="h-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: cfTierColor(tier.rating) }}
                      />
                    </div>
                    <div className="mt-1 text-[10px] text-ink/65">{tier.solves} ACs</div>
                  </div>
                );
              })}
            </div>

            {club.cp31.topGrinders.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t-2 border-ink/10 pt-3 text-xs">
                <span className="font-pixel text-[8px] text-title">🏆 TOP CP-31 GRINDERS:</span>
                {club.cp31.topGrinders.map((g, i) => (
                  <Link
                    key={g.handle}
                    href={`/wrapped/${club.year}/${encodeURIComponent(g.handle)}`}
                    className="border-2 border-line bg-surface px-2.5 py-1 hover:bg-sky/30"
                  >
                    {MEDALS[i]}{" "}
                    <strong style={{ color: rankInk(g.rating) }}>{g.handle}</strong>{" "}
                    <span className="text-ink/75">({g.solved} CP-31)</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Window>
      )}

      {/* 3. Monthly Momentum & Code vs. Chat 24h Amman Rhythm */}
      {(globalTab === "codeforces" || globalTab === "all") && (
      <div className="grid gap-6 lg:grid-cols-2">
        <Window title={`MONTHLY_MOMENTUM_${club.year}.DAT`}>
          {(() => {
            const peakIdx = club.monthlySolves.indexOf(Math.max(...club.monthlySolves));
            const peakCnt = club.monthlySolves[peakIdx] ?? 0;
            const activeMonths = club.monthlySolves.filter((c) => c > 0).length;
            const avgActive = activeMonths > 0 ? Math.round(t.totalSolves / activeMonths) : 0;
            const h1 = club.monthlySolves.slice(0, 6).reduce((a, b) => a + b, 0);
            const h2 = club.monthlySolves.slice(6, 12).reduce((a, b) => a + b, 0);
            const trendLabel =
              h1 > 0 && h2 > 0
                ? h2 >= h1
                  ? `+${Math.round(((h2 - h1) / h1) * 100)}% H2`
                  : `-${Math.round(((h1 - h2) / h1) * 100)}% H2`
                : h2 > 0
                  ? "Strong H2"
                  : "Strong H1";
            return (
              <div className="space-y-3">
                <p className="text-xs text-ink/80">PSUT problems solved month by month in {club.year}:</p>
                <div className="flex h-36 items-end gap-1.5 border-2 border-line bg-surface p-3">
                  {club.monthlySolves.map((cnt, i) => {
                    const pct = Math.round((cnt / maxMonth) * 100);
                    return (
                      <div key={MONTHS[i]} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${MONTHS[i]} (${String(i + 1).padStart(2, "0")}): ${cnt.toLocaleString()} solves`}>
                        <div
                          className={`w-full border border-line transition-all hover:bg-signal ${i === peakIdx && cnt > 0 ? "bg-phosphor" : "bg-acm"}`}
                          style={{ height: `${Math.max(3, pct)}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="grid grid-cols-12 text-center font-mono text-[11px] font-bold text-ink/75">
                  {MONTHS.map((m, i) => (
                    <span key={m} title={m}>{String(i + 1).padStart(2, "0")}</span>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-xs sm:grid-cols-4">
                  <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                    <div className="font-pixel text-[8px] text-title">
                      {peakCnt > 0 ? `${String(peakIdx + 1).padStart(2, "0")} · ${peakCnt}` : "—"}
                    </div>
                    <div className="text-[10px] text-ink/75">peak month</div>
                  </div>
                  <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                    <div className="font-pixel text-[8px] text-title">{avgActive.toLocaleString()}</div>
                    <div className="text-[10px] text-ink/75">avg / active mo</div>
                  </div>
                  <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                    <div className="font-pixel text-[8px] text-title">{activeMonths} / 12</div>
                    <div className="text-[10px] text-ink/75">active months</div>
                  </div>
                  <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                    <div className="truncate font-pixel text-[8px] text-title">{trendLabel}</div>
                    <div className="text-[10px] text-ink/75">H2 vs H1 pace</div>
                  </div>
                </div>
              </div>
            );
          })()}
        </Window>

        <Window title="AMMAN_CLOCK.EXE — CODE VS. CHAT (24H)">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-ink/80">When PSUT locks in across the 24-hour Amman clock:</span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 border border-line bg-phosphor" /> CF Solves
                </span>
                {hasDiscord && (
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 border border-line bg-acm" /> Discord Msgs
                  </span>
                )}
              </div>
            </div>
            <div className="flex h-36 items-end gap-1 border-2 border-line bg-console p-3">
              {Array.from({ length: 24 }, (_, h) => {
                const sPct = Math.round(((club.solveHourCounts[h] ?? 0) / maxSolveHour) * 100);
                const dPct = hasDiscord ? Math.round(((club.discordHourCounts[h] ?? 0) / maxDiscordHour) * 100) : 0;
                return (
                  <div key={h} className="group relative flex h-full flex-1 items-end gap-[1px]" title={`${h}:00 Amman — ${club.solveHourCounts[h] ?? 0} solves${hasDiscord ? `, ${club.discordHourCounts[h] ?? 0} msgs` : ""}`}>
                    <div className="w-full bg-phosphor transition-all group-hover:brightness-125" style={{ height: `${Math.max(2, sPct)}%` }} />
                    {hasDiscord && (
                      <div className="w-full bg-acm transition-all group-hover:brightness-125" style={{ height: `${Math.max(2, dPct)}%` }} />
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between font-term text-base text-ink/70">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-ink/80">
              {club.busiestCfDay && (
                <span className="border-2 border-line bg-surface px-2 py-1">
                  🔥 Busiest CF day: <strong>{club.busiestCfDay.day}</strong> ({club.busiestCfDay.solves} solves)
                </span>
              )}
              {club.busiestDiscordDay && (
                <span className="border-2 border-line bg-surface px-2 py-1">
                  💬 Busiest Discord day: <strong>{club.busiestDiscordDay.day}</strong> ({club.busiestDiscordDay.messages} msgs)
                </span>
              )}
            </div>
          </div>
        </Window>
      </div>
      )}

      {/* 4. Batch Wars, ICPC Squads & PSUT Grind Intelligence (balanced 2-column grid) */}
      {(globalTab === "codeforces" || globalTab === "champions" || globalTab === "all") && (() => {
        const showGrindCard = globalTab === "codeforces" || globalTab === "all" || club.topTeams.length === 0 || club.batchWars.length === 0;
        const buckets = club.ratingBuckets ?? {};
        let tierFound = 0;
        let tierCore = 0;
        let tierExpert = 0;
        let tierBoss = 0;
        for (const [k, cnt] of Object.entries(buckets)) {
          const r = Number(k);
          if (!Number.isFinite(r) || cnt <= 0) continue;
          if (r < 1200) tierFound += cnt;
          else if (r < 1600) tierCore += cnt;
          else if (r < 2000) tierExpert += cnt;
          else tierBoss += cnt;
        }
        const totalTiered = Math.max(1, tierFound + tierCore + tierExpert + tierBoss);
        const skillTiers = [
          { label: "🌱 Foundations (800–1100)", count: tierFound, color: "#008000" },
          { label: "⚡ Core ICPC (1200–1500)", count: tierCore, color: "#03a89e" },
          { label: "🔥 Expert+ (1600–1900)", count: tierExpert, color: "#aa00aa" },
          { label: "👑 Boss Tier (2000+)", count: tierBoss, color: "#ff8c00" },
        ];
        const totalClockSolves = club.solveHourCounts.reduce((a, b) => a + b, 0);
        const nightOwlSolves =
          (club.solveHourCounts[22] ?? 0) +
          (club.solveHourCounts[23] ?? 0) +
          (club.solveHourCounts[0] ?? 0) +
          (club.solveHourCounts[1] ?? 0) +
          (club.solveHourCounts[2] ?? 0) +
          (club.solveHourCounts[3] ?? 0) +
          (club.solveHourCounts[4] ?? 0);
        const nightOwlPct = totalClockSolves > 0 ? Math.round((nightOwlSolves / totalClockSolves) * 100) : 0;
        const subsPerAc = club.verdictTotals.ok > 0 ? (t.totalSubmissions / club.verdictTotals.ok).toFixed(2) : "—";
        const topLang = club.topLanguages[0] ?? null;
        const totalLangCount = club.topLanguages.reduce((a, l) => a + l.count, 0);
        const topLangPct = topLang && totalLangCount > 0 ? Math.round((topLang.count / totalLangCount) * 100) : null;

        const coachNote =
          tierBoss >= 10
            ? `${tierBoss.toLocaleString()} Boss-tier (2000+) solves — PSUT's Div.1 ceiling is climbing fast!`
            : tierCore + tierExpert >= tierFound
              ? `Over ${Math.round(((tierCore + tierExpert + tierBoss) / totalTiered) * 100)}% of PSUT's rated solves are 1200+ — serious ICPC regional depth!`
              : nightOwlPct >= 35
                ? `${nightOwlPct}% of solves happen after 10 PM Amman — peak PSUT midnight grind culture.`
                : `Strong 800–1100 foundation built in ${club.year} — next milestone: pushing the chapter into 1200–1500 Core ICPC!`;

        const grindWindow = (
          <Window title="PSUT_GRIND_INTELLIGENCE.DAT">
            <div className="space-y-3.5">
              <p className="text-xs text-ink/80">
                Where PSUT&apos;s training depth, efficiency, and coding rhythm landed in {club.year}:
              </p>

              {/* 4 Skill-Band Depth Bars */}
              <div className="space-y-2">
                {skillTiers.map((tier) => {
                  const pct = Math.round((tier.count / totalTiered) * 100);
                  return (
                    <div key={tier.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-title">{tier.label}</span>
                        <span className="font-mono text-[11px] text-ink/80">
                          <strong>{tier.count.toLocaleString()}</strong> ({pct}%)
                        </span>
                      </div>
                      <div className="h-3 w-full border-2 border-line bg-surface">
                        <div
                          className="h-full transition-all"
                          style={{ width: `${tier.count > 0 ? Math.max(3, pct) : 0}%`, backgroundColor: tier.color }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 3 Efficiency & Rhythm Mini-Stats */}
              <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                <div className="border-2 border-line bg-surface px-2.5 py-2">
                  <div className="font-pixel text-[9px] text-title">{subsPerAc}×</div>
                  <div className="mt-0.5 text-[10px] text-ink/75">subs per AC</div>
                </div>
                <div className="border-2 border-line bg-surface px-2.5 py-2">
                  <div className="font-pixel text-[9px] text-title">{nightOwlPct}%</div>
                  <div className="mt-0.5 text-[10px] text-ink/75">after 10 PM</div>
                </div>
                <div className="border-2 border-line bg-surface px-2.5 py-2">
                  <div className="truncate font-pixel text-[9px] text-title">
                    {topLang ? `${topLang.lang}${topLangPct ? ` ${topLangPct}%` : ""}` : `${club.clubFirstTryRate ?? 0}%`}
                  </div>
                  <div className="mt-0.5 text-[10px] text-ink/75">{topLang ? "top language" : "1st-try AC"}</div>
                </div>
              </div>

              {/* PXL Coach Takeaway */}
              <div className="border-2 border-line bg-panel px-3 py-2 text-[11px] text-ink/85">
                <span className="font-pixel text-[7px] text-acm-dark">✦ PXL INSIGHT: </span>
                {coachNote}
              </div>
            </div>
          </Window>
        );

        const hasBatches = club.batchWars.length > 0;
        const hasTeams = club.topTeams.length > 0;
        if (!hasBatches && !hasTeams && !showGrindCard) return null;

        return (
          <div className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-2">
              {hasBatches && (
                <Window title="BATCH_WARS.EXE">
                  <div className="space-y-3">
                    <p className="text-xs text-ink/80">Which PSUT intake batch carried {club.year}?</p>
                    <div className="space-y-2.5">
                      {club.batchWars.map((b, idx) => (
                        <div key={b.batch} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-pixel text-[9px] text-title">
                              {idx === 0 ? "👑 " : ""}BATCH {b.batch}
                            </span>
                            <span>
                              <strong>{b.solves.toLocaleString()}</strong> solves · {b.coders} coders ({b.avgSolves}/coder)
                            </span>
                          </div>
                          <div className="h-4 w-full border-2 border-line bg-surface">
                            <div
                              className={`h-full ${idx === 0 ? "bg-amber" : "bg-acm"}`}
                              style={{ width: `${Math.max(4, Math.round((b.solves / maxBatch) * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </Window>
              )}

              {hasTeams && (
                <Window title="ICPC_SQUADS.DAT">
                  <div className="space-y-2.5">
                    <p className="text-xs text-ink/80">
                      All {club.topTeams.length} PSUT Codeforces &amp; ICPC squads of {club.year}:
                    </p>
                    <div className="max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
                      {club.topTeams.map((tm, idx) => (
                        <div key={`${tm.teamName.toLowerCase()}:${tm.members.join("|")}`} className="flex items-center justify-between gap-3 border-2 border-line bg-surface p-2.5 text-xs">
                          <div className="min-w-0">
                            <div className="truncate font-pixel text-[9px] text-title">
                              {idx < 3 ? `${MEDALS[idx]} ` : ""}{tm.teamName}
                            </div>
                            <div className="truncate text-[11px] text-ink/70">{tm.members.join(" · ")}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-bold text-title">{tm.solves} ACs</div>
                            <div className="text-[11px] text-ink/70">{tm.contests} contests</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </Window>
              )}

              {/* Pair Grind Intelligence directly beside the single card so there is never an empty gap */}
              {showGrindCard && (!hasBatches || !hasTeams) && grindWindow}
            </div>

            {/* If both Batch Wars AND ICPC Squads exist, show Grind Intelligence cleanly below */}
            {showGrindCard && hasBatches && hasTeams && grindWindow}
          </div>
        );
      })()}

      {/* 4a. PSUT Chapter Fun Facts (Codeforces, ICPC Squads, Old TLE Era & Community) */}
      {(globalTab === "overview" || globalTab === "all") && (() => {
        const mt = club.modeTotals;
        const totalModes = mt ? mt.practice + mt.contestant + mt.virtual + mt.outOfComp : 0;
        const upsolvePct = mt && totalModes > 0 ? Math.round(((mt.practice + mt.outOfComp) / totalModes) * 100) : null;
        const topTeam = club.topTeams[0] ?? null;
        const topBatch = club.batchWars[0] ?? null;
        const bp = club.botAndPets;
        const cv = bp?.chatCulture;
        const gg = bp?.gitgudEconomy;
        const tleAvgDelta = bp?.tleHighlights?.avgClubGitgudDelta ?? null;
        const pets = bp?.pets;

        type ChapterFact = {
          tag: string;
          icon: string;
          headline: string;
          detail: string;
          accent: string;
          jumpTab?: "codeforces" | "community" | "champions";
        };
        const facts: ChapterFact[] = [];

        // 1. Codeforces across PSUT (Upsolves / Peak Hour / Hardest Boss)
        if (club.hardestClubSolve) {
          facts.push({
            tag: "CODEFORCES · BOSS SLAIN",
            icon: "👹",
            headline: `${club.hardestClubSolve.rating}-Rated Boss Cleared`,
            detail: `${club.hardestClubSolve.handle} conquered ${club.hardestClubSolve.key.replace("-", "")} (${club.hardestClubSolve.name.slice(0, 28)})${upsolvePct !== null ? ` — while ${upsolvePct}% of PSUT's solves came from upsolving.` : "."}`,
            accent: "bg-signal/15",
            jumpTab: "codeforces",
          });
        } else if (t.totalSolves > 0) {
          facts.push({
            tag: "CODEFORCES · PSUT RHYTHM",
            icon: "⚡",
            headline: `Peak Grind: ${fmtHour(peakSolveHour)} Amman`,
            detail: `${t.totalSolves.toLocaleString()} unique solves across ${t.totalCoders} PSUT coders${club.clubFirstTryRate != null ? ` with a ${club.clubFirstTryRate}% 1st-try AC rate` : ""}.`,
            accent: "bg-phosphor/15",
            jumpTab: "codeforces",
          });
        }

        // 2. ICPC Squads & Batch Wars
        if (topTeam) {
          facts.push({
            tag: "ICPC SQUADS · TEAMWORK",
            icon: "🤝",
            headline: `${t.uniqueTeams} PSUT Squad${t.uniqueTeams === 1 ? "" : "s"} Competed`,
            detail: `Led by "${topTeam.teamName}" (${topTeam.members.join(", ")}) with ${topTeam.solves} team ACs across ${topTeam.contests} contests.`,
            accent: "bg-acm/15",
            jumpTab: "codeforces",
          });
        } else if (topBatch) {
          facts.push({
            tag: "BATCH WARS · CAMPUS PRIDE",
            icon: "🎓",
            headline: `Batch ${topBatch.batch} Carried ${club.year}`,
            detail: `${topBatch.solves.toLocaleString()} solves across ${topBatch.coders} coders — averaging ${topBatch.avgSolves} solves per coder.`,
            accent: "bg-amber/15",
            jumpTab: club.champions.length > 0 ? "champions" : "codeforces",
          });
        }

        // 3. Old TLE Bot Era
        if (t.legacyBotCommands > 0) {
          const egoPart =
            tleAvgDelta != null
              ? ` Avg ;gitgud ego delta: ${tleAvgDelta >= 0 ? "+" : ""}${tleAvgDelta}.`
              : "";
          const followPart =
            gg && gg.followThroughPct != null
              ? ` ${gg.followThroughPct}% ;gitgud follow-through (${gg.gotguds} ;gotgud vs ${gg.noguds} ;nogud).`
              : "";
          facts.push({
            tag: "OLD TLE ERA · ARCHIVE",
            icon: "📼",
            headline: `${t.legacyBotCommands.toLocaleString()} Semicolon Commands`,
            detail: `Before PXL Arena took over, PSUT lived on the legacy TLE bot.${followPart}${egoPart}`,
            accent: "bg-grape/15",
            jumpTab: "community",
          });
        }

        // 4. CP-31 Sheet OR Batch Wars (whichever wasn't used)
        if (club.cp31 && club.cp31.totalSolves > 0) {
          facts.push({
            tag: "TLE CP-31 SHEET",
            icon: "📘",
            headline: `${club.cp31.uniqueProblemsSolved} / ${club.cp31.totalSheetProblems} Sheet Covered`,
            detail: `${club.cp31.activeGrinders} PSUT grinder${club.cp31.activeGrinders === 1 ? "" : "s"} logged ${club.cp31.totalSolves.toLocaleString()} CP-31 solves${club.cp31.topGrinders[0] ? ` — led by ${club.cp31.topGrinders[0].handle}` : ""}.`,
            accent: "bg-acm/15",
            jumpTab: "codeforces",
          });
        } else if (topBatch && topTeam) {
          facts.push({
            tag: "BATCH WARS · CAMPUS PRIDE",
            icon: "🎓",
            headline: `Batch ${topBatch.batch} Took #1`,
            detail: `${topBatch.solves.toLocaleString()} solves across ${topBatch.coders} coders (${topBatch.avgSolves}/coder) led all PSUT intakes.`,
            accent: "bg-amber/15",
            jumpTab: club.champions.length > 0 ? "champions" : "codeforces",
          });
        }

        // 5. Community Culture & Discord Vibes
        if (hasDiscord) {
          const novelPart =
            cv && cv.totalWords > 0
              ? `~${cv.totalWords.toLocaleString()} words (${cv.novelsEquivalent} novels) typed`
              : `${t.discordMessages.toLocaleString()} messages by ${t.discordChatters} chatters`;
          const hypePart =
            cv && (cv.totalWaRants > 0 || cv.totalAcHype > 0)
              ? ` · ${cv.totalWaRants} WA vents vs ${cv.totalAcHype} AC celebrations`
              : club.topChannels[0]
                ? ` · #${club.topChannels[0].name} was the #1 hangout`
                : "";
          facts.push({
            tag: "PSUT COMMUNITY · DISCORD",
            icon: "💬",
            headline: `Peak Chat: ${fmtHour(peakDiscordHour)} Amman`,
            detail: `${novelPart}${hypePart}.`,
            accent: "bg-grape/15",
            jumpTab: "community",
          });
        }

        // 6. #pets Serotonin OR Codeforces Clock/Upsolves
        if (pets && pets.totalPosts > 0) {
          const topSpeciesEntry = pets.speciesCensus
            ? Object.entries(pets.speciesCensus)
                .filter(([, count]) => count > 0)
                .sort((a, b) => b[1] - a[1])[0] ?? null
            : null;
          const speciesLabels: Record<string, string> = { cats: "cats", dogs: "dogs", birds: "birds", other: "other pets" };
          facts.push({
            tag: "COMMUNITY · #PETS TAX",
            icon: "🐾",
            headline: `${pets.totalMedia.toLocaleString()} Pet Drops · ${pets.totalReactions.toLocaleString()} Awws`,
            detail: `PSUT's #pets channel kept morale alive across ${pets.totalPosts} posts${topSpeciesEntry ? ` (${speciesLabels[topSpeciesEntry[0]] ?? topSpeciesEntry[0]} led the census with ${topSpeciesEntry[1]} mentions)` : ""}.`,
            accent: "bg-amber/15",
            jumpTab: "community",
          });
        } else if (upsolvePct !== null && club.hardestClubSolve) {
          facts.push({
            tag: "CODEFORCES · GRIND DNA",
            icon: "📈",
            headline: `${upsolvePct}% Upsolves · ${fmtHour(peakSolveHour)} Peak`,
            detail: `PSUT coders did most of their growth in practice & upsolving${club.clubFirstTryRate != null ? `, nailing ${club.clubFirstTryRate}% of solves on the 1st try` : ""}.`,
            accent: "bg-phosphor/15",
            jumpTab: "codeforces",
          });
        }

        if (facts.length === 0) return null;

        return (
          <Window title={`PSUT_CHAPTER_FACTS_${club.year}.LOG`}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-pixel text-[9px] text-acm-dark">✦ DID YOU KNOW? · PSUT ACM {club.year} SNAPSHOTS</div>
                  <p className="mt-0.5 text-sm text-ink/80">
                    Real highlights from Codeforces, ICPC squads, the old TLE bot era, and PSUT Discord.
                  </p>
                </div>
                <WrappedPxl costume="retro" mood="happy" size={50} />
              </div>

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {facts.slice(0, 6).map((f) => {
                  const jumpLabel =
                    f.jumpTab === "codeforces"
                      ? "💻 EXPLORE CODEFORCES & CP-31 →"
                      : f.jumpTab === "community"
                        ? "💬 EXPLORE DISCORD & #PETS →"
                        : "🏆 OPEN HALL OF FAME →";
                  return (
                    <div
                      key={f.tag}
                      className={`flex flex-col justify-between gap-3 border-2 border-line ${f.accent} p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]`}
                    >
                      <div>
                        <div className="font-pixel text-[7px] text-title">{f.icon} {f.tag}</div>
                        <div className="mt-2 font-pixel text-[11px] leading-snug text-title">{f.headline}</div>
                        <p className="mt-1.5 text-xs leading-relaxed text-ink/85">{f.detail}</p>
                      </div>
                      {f.jumpTab && globalTab !== "all" && (
                        <button
                          type="button"
                          onClick={() => selectGlobalTab(f.jumpTab!, true)}
                          className="w-full cursor-pointer border-2 border-line bg-panel px-2.5 py-1.5 text-left font-pixel text-[7px] text-title transition-colors hover:bg-acm hover:text-white"
                        >
                          {jumpLabel}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </Window>
        );
      })()}

      {/* 4b. PSUT Coding Twins */}
      {(globalTab === "codeforces" || globalTab === "all") &&
        club.codingTwins &&
        club.codingTwins.length > 0 && (
        <Window title="PSUT_CODING_TWINS.EXE">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-grape">👯 PSUT TRAINING TWINS · SYNCHRONIZED DUOS</div>
                <p className="mt-0.5 text-sm text-ink/80">
                  Coders with the closest practice habits — matched by problem difficulty, 24-hour Amman schedule, and topics.
                </p>
              </div>
              <WrappedPxl costume="silly" mood="happy" size={50} />
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {club.codingTwins.map((pair, idx) => (
                <div
                  key={`${pair.a.handle}-${pair.b.handle}`}
                  className="flex flex-col justify-between border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-ink/70">TWIN DUO #{idx + 1}</span>
                      <span className="border border-line bg-phosphor/25 px-2 py-0.5 font-pixel text-[8px] text-title">
                        {pair.matchPct}% SYNC
                      </span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-sm font-bold">
                      <Link
                        href={`/wrapped/${club.year}/${encodeURIComponent(pair.a.handle)}`}
                        className="hover:underline"
                        style={{ color: rankInk(pair.a.rating) }}
                      >
                        {pair.a.handle}
                      </Link>
                      <span className="text-xs text-ink/60">×</span>
                      <Link
                        href={`/wrapped/${club.year}/${encodeURIComponent(pair.b.handle)}`}
                        className="hover:underline"
                        style={{ color: rankInk(pair.b.rating) }}
                      >
                        {pair.b.handle}
                      </Link>
                    </div>
                  </div>
                  <div className="mt-2.5 space-y-1 border-t border-ink/10 pt-2 text-[11px] text-ink/80">
                    {pair.reasons.map((r) => (
                      <div key={r}>✦ {r}</div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Window>
      )}

      {/* 5. PXL CHAMPIONS OF THE YEAR (Highlights default + Wing tabs + Instant Search) */}
      {(globalTab === "overview" || globalTab === "champions" || globalTab === "all") && club.champions.length > 0 && (
        <Window title={`PXL_CHAMPIONS_${club.year}.HALL_OF_FAME`}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink/85">
                Top 3 PSUT standouts across solving, Arena battles, Discord &amp; #pets, and mentorship.
              </p>
              <div className="relative min-w-48 flex-1 sm:max-w-xs">
                <input
                  type="search"
                  value={champQuery}
                  onChange={(e) => setChampQuery(e.target.value)}
                  placeholder="Find a handle or award…"
                  aria-label="Filter Champions by handle or award"
                  className="field w-full py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 border-b-2 border-ink/10 pb-3" role="tablist" aria-label="Champion categories">
              {WINGS.filter((w) => w.id === "all" || w.id === "highlights" || wingCounts[w.id] > 0).map((w) => {
                const active = !champQuery.trim() && wing === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setChampQuery("");
                      setWing(w.id);
                    }}
                    className={`cursor-pointer border-2 border-line px-2.5 py-1.5 font-pixel text-[8px] transition-colors ${
                      active ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/30"
                    }`}
                  >
                    {w.icon} {w.label} <span className="opacity-75">({wingCounts[w.id]})</span>
                  </button>
                );
              })}
            </div>

            {filteredChampions.length === 0 ? (
              <p className="py-4 text-center text-sm text-ink/70">
                No awards matched &ldquo;{champQuery}&rdquo;. Try another handle or switch wings above.
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredChampions.map((cat) => (
                  <div key={cat.id} className="flex flex-col justify-between border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                    <div className="mb-2.5 flex items-center gap-2.5 border-b-2 border-ink/10 pb-2">
                      <span className="grid h-8 w-8 shrink-0 place-items-center border-2 border-line bg-amber/25 text-base" aria-hidden>
                        {cat.icon}
                      </span>
                      <div className="min-w-0">
                        <h3 className="truncate font-pixel text-[9px] text-title">{cat.title}</h3>
                        <p className="truncate text-xs text-ink/70">{cat.subtitle}</p>
                      </div>
                    </div>
                    <ol className="space-y-1.5">
                      {cat.podium.map((entry, idx) => (
                        <li
                          key={`${cat.id}-${idx}`}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs ${
                            idx === 0
                              ? "border-2 border-amber bg-amber/15 font-bold"
                              : "border border-ink/15 bg-panel/60"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0 text-sm" aria-hidden>{MEDALS[idx]}</span>
                            <div className="min-w-0">
                              {entry.handle ? (
                                <Link
                                  href={`/wrapped/${club.year}/${encodeURIComponent(entry.handle)}`}
                                  className="block truncate font-bold hover:underline"
                                  style={{ color: rankInk(entry.rating) }}
                                >
                                  {entry.handle}
                                </Link>
                              ) : (
                                <span className="block truncate font-bold text-ink">{entry.name}</span>
                              )}
                              <div className="truncate text-[11px] font-normal text-ink/70">
                                {entry.url ? (
                                  <a href={entry.url} target="_blank" rel="noreferrer" className="underline hover:text-acm">
                                    {entry.detail} ↗
                                  </a>
                                ) : (
                                  entry.detail
                                )}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-pixel text-[8px] text-title">{entry.value}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            )}

            {wing === "highlights" && !champQuery.trim() && club.champions.length > highlightChampions.length && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => setWing("all")}
                  className="cursor-pointer border-2 border-line bg-surface px-4 py-2 font-pixel text-[8px] text-title hover:bg-sky/30"
                >
                  VIEW ALL {club.champions.length} CHAMPION CATEGORIES ▶
                </button>
              </div>
            )}
          </div>
        </Window>
      )}

      {/* 5. Discord Culture & Legacy TLE Bot Era */}
      {(globalTab === "community" || globalTab === "all") && (hasDiscord || t.legacyBotCommands > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {hasDiscord && (
            <Window title="DISCORD_VIBES.LOG">
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <MiniTile icon="💬" label="Chatters" value={t.discordChatters.toLocaleString()} />
                  <MiniTile icon="✨" label="Reactions" value={t.discordReactions.toLocaleString()} />
                  <MiniTile icon="🖼" label="Attachments" value={t.discordAttachments.toLocaleString()} />
                </div>
                {club.topChannels.length > 0 && (
                  <div>
                    <div className="mb-1.5 font-pixel text-[8px] text-title">TOP HANGOUT CHANNELS</div>
                    <div className="flex flex-wrap gap-1.5">
                      {club.topChannels.slice(0, 6).map((c) => (
                        <span key={c.name} className="border-2 border-line bg-surface px-2 py-1">
                          #{c.name} <strong>({c.count.toLocaleString()})</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {club.topEmojis.length > 0 && (
                  <div>
                    <div className="mb-1.5 font-pixel text-[8px] text-title">SIGNATURE SERVER EMOJIS</div>
                    <div className="flex flex-wrap gap-1.5">
                      {club.topEmojis.slice(0, 6).map((e) => (
                        <span key={e.emoji} className="border-2 border-line bg-amber/20 px-2 py-1">
                          {e.emoji} <strong>×{e.count.toLocaleString()}</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {club.botAndPets?.chatCulture && club.botAndPets.chatCulture.totalWords > 0 && (
                  <div className="space-y-2 border-t-2 border-ink/10 pt-3">
                    <div className="font-pixel text-[8px] text-grape">💬 SERVER CHAT VIBES</div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                        <div className="font-pixel text-[9px] text-title">
                          {club.botAndPets.chatCulture.totalWords.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-ink/75">
                          words{club.botAndPets.chatCulture.novelsEquivalent >= 0.5 ? ` (~${club.botAndPets.chatCulture.novelsEquivalent} novels!)` : " typed"}
                        </div>
                      </div>
                      <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                        <div className="font-pixel text-[9px] text-title">
                          😂 {club.botAndPets.chatCulture.totalLaughs.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-ink/75">laughs shared</div>
                      </div>
                      <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                        <div className="font-pixel text-[9px] text-title">
                          💻 {club.botAndPets.chatCulture.totalCodeBlocks.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-ink/75">code blocks dropped</div>
                      </div>
                      {club.botAndPets.chatCulture.totalAllCaps > 0 && (
                        <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                          <div className="font-pixel text-[9px] text-title">
                            📣 {club.botAndPets.chatCulture.totalAllCaps.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-ink/75">ALL-CAPS hype msgs</div>
                        </div>
                      )}
                      {(club.botAndPets.chatCulture.totalWaRants > 0 || club.botAndPets.chatCulture.totalAcHype > 0) && (
                        <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                          <div className="font-pixel text-[9px] text-title">
                            🔥 {club.botAndPets.chatCulture.totalWaRants} vs 🚀 {club.botAndPets.chatCulture.totalAcHype}
                          </div>
                          <div className="text-[11px] text-ink/75">WA vents vs AC hype</div>
                        </div>
                      )}
                      {club.botAndPets.chatCulture.totalCaffeineTalk > 0 && (
                        <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                          <div className="font-pixel text-[9px] text-title">
                            ☕ {club.botAndPets.chatCulture.totalCaffeineTalk.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-ink/75">coffee &amp; sleep mentions</div>
                        </div>
                      )}
                      {club.botAndPets.chatCulture.totalGgs > 0 && (
                        <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                          <div className="font-pixel text-[9px] text-title">
                            🤝 {club.botAndPets.chatCulture.totalGgs.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-ink/75">good games (gg / wp)</div>
                        </div>
                      )}
                      {club.botAndPets.chatCulture.totalQuestions > 0 && (
                        <div className="border-2 border-line bg-surface px-2.5 py-1.5">
                          <div className="font-pixel text-[9px] text-title">
                            ❓ {club.botAndPets.chatCulture.totalQuestions.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-ink/75">questions asked</div>
                        </div>
                      )}
                    </div>
                    {club.botAndPets.chatCulture.totalWaRants > 0 && club.botAndPets.chatCulture.totalAcHype > 0 && (
                      <div className="border border-line bg-phosphor/15 px-2.5 py-1.5 font-term text-base text-ink">
                        &gt; Hype-to-Pain Ratio:{" "}
                        <strong>
                          {(club.botAndPets.chatCulture.totalAcHype / club.botAndPets.chatCulture.totalWaRants).toFixed(1)}×
                        </strong>{" "}
                        {club.botAndPets.chatCulture.totalAcHype >= club.botAndPets.chatCulture.totalWaRants
                          ? "more AC celebrations than WA vents — immaculate vibes!"
                          : "WA vents outnumbered AC shouts — true character-building season."}
                      </div>
                    )}
                    {club.botAndPets.chatCulture.topSentEmojis.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="font-pixel text-[7px] text-ink/70">TOP SENT EMOTES:</span>
                        {club.botAndPets.chatCulture.topSentEmojis.slice(0, 5).map((e) => (
                          <span key={e.emoji} className="border border-line bg-grape/10 px-2 py-0.5 font-mono text-[11px]">
                            {e.emoji} ×{e.count.toLocaleString()}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Window>
          )}

          {t.legacyBotCommands > 0 && (
            <Window title="LEGACY_TLE_ERA.ARCHIVE">
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-pixel text-[8px] text-acm-dark">📼 SEMICOLON HALL OF LORE</div>
                    <p className="mt-0.5 text-sm text-ink/85">
                      PSUT fired <strong>{t.legacyBotCommands.toLocaleString()}</strong> commands on the TLE bot!
                    </p>
                  </div>
                  <WrappedPxl costume="retro" mood="happy" size={48} />
                </div>

                {club.botAndPets?.tleHighlights && club.botAndPets.tleHighlights.topCommanders.length > 0 && (
                  <div className="space-y-1.5 border-2 border-line bg-surface p-3">
                    <div className="font-pixel text-[8px] text-title">👑 TOP SEMICOLON COMMANDERS</div>
                    <ol className="space-y-1">
                      {club.botAndPets.tleHighlights.topCommanders.map((cmdr, i) => (
                        <li key={`${cmdr.handle ?? cmdr.name}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                          <span>
                            {MEDALS[i]}{" "}
                            {cmdr.handle ? (
                              <Link
                                href={`/wrapped/${club.year}/${encodeURIComponent(cmdr.handle)}`}
                                className="font-bold text-title hover:underline"
                              >
                                {cmdr.handle}
                              </Link>
                            ) : (
                              <strong className="text-title">{cmdr.name}</strong>
                            )}
                          </span>
                          <span className="font-mono font-bold text-acm-dark">{cmdr.count.toLocaleString()} cmds</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {club.botAndPets && club.botAndPets.gitgudEconomy.gitguds > 0 && (
                  <div className="space-y-2 border-2 border-line bg-surface p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-pixel text-[8px] text-title">⚡ BOT GITGUD PSYCHOLOGY</span>
                      {club.botAndPets.tleHighlights?.avgClubGitgudDelta != null && (
                        <span className="border border-line bg-amber/25 px-2 py-0.5 font-mono text-[10px] font-bold text-title">
                          Club avg delta: {club.botAndPets.tleHighlights.avgClubGitgudDelta >= 0 ? "+" : ""}
                          {club.botAndPets.tleHighlights.avgClubGitgudDelta}
                        </span>
                      )}
                    </div>
                    <p className="font-term text-lg text-ink">
                      &gt; <strong>{club.botAndPets.gitgudEconomy.gitguds.toLocaleString()}</strong> ;gitguds ·{" "}
                      <strong className="text-acm-dark">{club.botAndPets.gitgudEconomy.gotguds.toLocaleString()}</strong> ;gotguds ·{" "}
                      <strong className="text-signal">{club.botAndPets.gitgudEconomy.noguds.toLocaleString()}</strong> ;noguds
                      {club.botAndPets.gitgudEconomy.followThroughPct !== null &&
                        ` (${club.botAndPets.gitgudEconomy.followThroughPct}% follow-through)`}
                    </p>
                  </div>
                )}

                {club.botAndPets?.tleHighlights && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {club.botAndPets.tleHighlights.biggestEgoLifter && (
                      <div className="border-2 border-line bg-surface p-2.5">
                        <div className="font-pixel text-[7px] text-amber">🏋️ BIGGEST EGO LIFTER</div>
                        <div className="mt-1 font-bold text-title">
                          {club.botAndPets.tleHighlights.biggestEgoLifter.name}
                        </div>
                        <div className="text-[11px] text-ink/75">
                          Avg ;gitgud +{club.botAndPets.tleHighlights.biggestEgoLifter.avgDelta} ({club.botAndPets.tleHighlights.biggestEgoLifter.count}×)
                        </div>
                      </div>
                    )}
                    {club.botAndPets.tleHighlights.topRetreater && (
                      <div className="border-2 border-line bg-surface p-2.5">
                        <div className="font-pixel text-[7px] text-signal">🏃 TACTICAL RETREAT PRO</div>
                        <div className="mt-1 font-bold text-title">
                          {club.botAndPets.tleHighlights.topRetreater.name}
                        </div>
                        <div className="text-[11px] text-ink/75">
                          {club.botAndPets.tleHighlights.topRetreater.noguds}× ;nogud vs {club.botAndPets.tleHighlights.topRetreater.gotguds}× ;gotgud
                        </div>
                      </div>
                    )}
                    {club.botAndPets.tleHighlights.topSelfStalker && (
                      <div className="border-2 border-line bg-surface p-2.5">
                        <div className="font-pixel text-[7px] text-grape">🪞 SELF-STALKING ICON</div>
                        <div className="mt-1 font-bold text-title">
                          {club.botAndPets.tleHighlights.topSelfStalker.name}
                        </div>
                        <div className="text-[11px] text-ink/75">
                          Admired their own ;stalk {club.botAndPets.tleHighlights.topSelfStalker.count}×
                        </div>
                      </div>
                    )}
                    {club.botAndPets.mostStalked && (
                      <div className="border-2 border-line bg-surface p-2.5">
                        <div className="font-pixel text-[7px] text-acm-dark">👀 MOST STALKED TARGET</div>
                        <div className="mt-1 font-bold text-title">{club.botAndPets.mostStalked.target}</div>
                        <div className="text-[11px] text-ink/75">
                          Looked up {club.botAndPets.mostStalked.count}× with ;stalk
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {club.botAndPets?.serverCommandCounts && (() => {
                  const sc = club.botAndPets.serverCommandCounts;
                  const sum = (keys: string[]) => keys.reduce((acc, k) => acc + (sc[k] ?? 0), 0);
                  const families = [
                    { icon: "🎁", label: ";where (prizes)", count: sum(["where"]) },
                    { icon: "📊", label: ";plot / ;ggplot", count: sum(["plot", "gitgudplot", "ggplot"]) },
                    { icon: "⚔️", label: ";duel / ;relay / ;bracket", count: sum(["duel", "fair_duel", "relay", "bracket"]) },
                    { icon: "⏱", label: ";vc / ;ratedvc / ;mashup", count: sum(["vc", "ratedvc", "mashup", "teamrate", "vcperformance", "vcrating", "vcratings"]) },
                    { icon: "📘", label: ";tle (CP-31)", count: sum(["tle", "tle_handle", "tle_leaderboard"]) },
                    { icon: "🔄", label: ";upsolve / ;retry / ;todo", count: sum(["upsolve", "retry", "fullsolve", "todo"]) },
                    { icon: "🎲", label: ";ask / ;no", count: sum(["ask", "no"]) },
                    { icon: "🎮", label: ";interactive / ;training", count: sum(["interactive", "training"]) },
                  ].filter((f) => f.count > 0);
                  if (families.length === 0) return null;
                  return (
                    <div className="space-y-1.5 border-2 border-line bg-surface p-3">
                      <div className="font-pixel text-[8px] text-title">🕹 OG TLE BOT CULTURE BREAKDOWN</div>
                      <div className="flex flex-wrap gap-1.5">
                        {families.map((f) => (
                          <span key={f.label} className="border border-line bg-panel px-2 py-0.5 text-[11px] font-semibold">
                            {f.icon} {f.label} <strong className="text-acm-dark">×{f.count.toLocaleString()}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {club.legacyBotTopCommands.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {club.legacyBotTopCommands.slice(0, 8).map((c) => (
                      <span key={c.cmd} className="border-2 border-line bg-console px-2 py-0.5 font-term text-base text-phosphor">
                        {c.cmd} ×{c.count.toLocaleString()}
                      </span>
                    ))}
                  </div>
                )}

                {club.botAndPets && club.botAndPets.farewellLore.total > 0 && (
                  <div className="flex flex-wrap items-center gap-3 border-2 border-line bg-phosphor/20 p-3">
                    <WrappedPxl costume="christmas" mood="happy" size={44} />
                    <div className="min-w-40 flex-1">
                      <div className="font-pixel text-[8px] text-title">🎄 PXL CHRISTMAS FAREWELL LORE</div>
                      <p className="mt-0.5 font-term text-lg text-ink">
                        &gt; <strong>{club.botAndPets.farewellLore.farewells}</strong> card signatures ·{" "}
                        <strong>{club.botAndPets.farewellLore.gifts}</strong> gifts ·{" "}
                        <strong>{club.botAndPets.farewellLore.stayBribes}</strong> ;stay bribes ·{" "}
                        <strong>{club.botAndPets.farewellLore.whereispxl}</strong> ;whereispxl checks
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </Window>
          )}
        </div>
      )}

      {/* 5b. Pets Channel Hall of Fame */}
      {(globalTab === "community" || globalTab === "all") && club.botAndPets && club.botAndPets.pets.totalPosts > 0 && (
        <Window title="PETS_HALL_OF_FAME.PAW">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink/10 pb-3">
              <div>
                <div className="font-pixel text-[9px] text-signal">🐾 #PETS CHANNEL · OFFICIAL SEROTONIN REPORT</div>
                <h2 className="mt-1 font-pixel text-sm text-title sm:text-base">
                  {club.botAndPets.pets.totalMedia.toLocaleString()} PET PHOTOS &amp; VIDEOS SHARED
                </h2>
              </div>
              <WrappedPxl costume="spring" mood="wow" size={58} />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MiniTile icon="🐾" label="Pet Posts" value={club.botAndPets.pets.totalPosts.toLocaleString()} />
              <MiniTile icon="📸" label="Photos / Vids" value={club.botAndPets.pets.totalMedia.toLocaleString()} />
              <MiniTile icon="❤️" label="Total Awws" value={club.botAndPets.pets.totalReactions.toLocaleString()} />
              <MiniTile
                icon="📅"
                label="Peak Month"
                value={club.botAndPets.pets.peakMonth !== null ? MONTHS[club.botAndPets.pets.peakMonth] : "—"}
              />
            </div>

            {club.botAndPets.pets.speciesCensus &&
              (club.botAndPets.pets.speciesCensus.cats +
                club.botAndPets.pets.speciesCensus.dogs +
                club.botAndPets.pets.speciesCensus.birds +
                club.botAndPets.pets.speciesCensus.other >
                0 ||
                (club.botAndPets.pets.totalHypeComments ?? 0) > 0) && (
                <div className="flex flex-wrap items-center gap-2 border-2 border-line bg-surface p-3 text-xs">
                  <span className="font-pixel text-[8px] text-title">📊 #PETS CENSUS &amp; VIBES:</span>
                  {club.botAndPets.pets.speciesCensus.cats > 0 && (
                    <span className="border-2 border-line bg-amber/20 px-2 py-0.5 font-semibold">
                      🐱 Cats ×{club.botAndPets.pets.speciesCensus.cats}
                    </span>
                  )}
                  {club.botAndPets.pets.speciesCensus.dogs > 0 && (
                    <span className="border-2 border-line bg-sky/40 px-2 py-0.5 font-semibold">
                      🐶 Dogs ×{club.botAndPets.pets.speciesCensus.dogs}
                    </span>
                  )}
                  {club.botAndPets.pets.speciesCensus.birds > 0 && (
                    <span className="border-2 border-line bg-phosphor/25 px-2 py-0.5 font-semibold">
                      🦜 Birds ×{club.botAndPets.pets.speciesCensus.birds}
                    </span>
                  )}
                  {club.botAndPets.pets.speciesCensus.other > 0 && (
                    <span className="border-2 border-line bg-grape/15 px-2 py-0.5 font-semibold">
                      🐹 Smol/Other ×{club.botAndPets.pets.speciesCensus.other}
                    </span>
                  )}
                  {(club.botAndPets.pets.moods?.sleepy ?? 0) > 0 && (
                    <span className="border border-line bg-panel px-2 py-0.5">
                      😴 Sleepy ×{club.botAndPets.pets.moods?.sleepy}
                    </span>
                  )}
                  {(club.botAndPets.pets.moods?.chaotic ?? 0) > 0 && (
                    <span className="border border-line bg-panel px-2 py-0.5">
                      😈 Chaotic ×{club.botAndPets.pets.moods?.chaotic}
                    </span>
                  )}
                  {(club.botAndPets.pets.moods?.chonk ?? 0) > 0 && (
                    <span className="border border-line bg-panel px-2 py-0.5">
                      🍞 Loaf/Chonk ×{club.botAndPets.pets.moods?.chonk}
                    </span>
                  )}
                  {(club.botAndPets.pets.totalHypeComments ?? 0) > 0 && (
                    <span className="border border-line bg-signal/15 px-2 py-0.5 font-semibold">
                      🫶 {(club.botAndPets.pets.totalHypeComments ?? 0).toLocaleString()} hype comments
                    </span>
                  )}
                </div>
              )}

            {club.botAndPets.pets.topPosts.length > 0 && (
              <div>
                <div className="mb-2 font-pixel text-[8px] text-title">🏆 TOP MOST-LOVED PET POSTS OF {club.year}</div>
                <div className="grid gap-3 md:grid-cols-3">
                  {club.botAndPets.pets.topPosts.map((post, i) => (
                    <div key={post.messageId} className="border-2 border-line bg-surface p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-pixel text-[9px] text-title">{["🥇 #1", "🥈 #2", "🥉 #3"][i] ?? `#${i + 1}`}</span>
                        <span className="border border-line bg-amber/30 px-2 py-0.5 font-pixel text-[8px] text-title">
                          {post.reactions} {post.topEmoji ?? "❤️"}
                        </span>
                      </div>
                      <div className="mt-2 font-bold text-title">{post.authorName}</div>
                      <div className="mt-0.5 font-term text-base text-ink/75">
                        {post.at.slice(0, 10)} · {post.attachmentCount} media
                      </div>
                      <a href={post.url} target="_blank" rel="noreferrer" className="mt-2 inline-block font-pixel text-[8px] text-acm-dark underline">
                        VIEW IN DISCORD ↗
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {club.botAndPets.pets.topEmojis.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-pixel text-[8px] text-ink/70">TOP #PETS REACTIONS:</span>
                {club.botAndPets.pets.topEmojis.map((e) => (
                  <span key={e.emoji} className="border-2 border-line bg-amber/20 px-2 py-0.5">
                    {e.emoji} <strong>×{e.count.toLocaleString()}</strong>
                  </span>
                ))}
              </div>
            )}

            <PxlQuoteBubble
              tone="amber"
              quote={`Confirmed by science: every #pets drop increases PSUT's next Codeforces round performance by at least +15 rating (source: PXL).`}
            />
          </div>
        </Window>
      )}

      {/* 6. Recommendations for Next Year */}
      {(globalTab === "overview" || globalTab === "all") && (
        <Window title={`NEXT_LEVEL_${club.year + 1}.EXE`}>
          <ArenaRecommendationsGrid
            items={CLUB_RECOMMENDATIONS}
            heading="WHAT TO TRY ON PXL ARENA NEXT SEMESTER"
            sub="Level up with PSUT Peer Coaching, 1v1 Duels, HIIT streaks, and Training Tracks."
          />
        </Window>
      )}

      {/* Bottom Section Navigator for Effortless Category Discovery */}
      {globalTab !== "all" && (() => {
        const ordered = globalTabs.filter((tab) => tab.id !== "all");
        const curIdx = ordered.findIndex((tab) => tab.id === globalTab);
        const prevTab = curIdx > 0 ? ordered[curIdx - 1] : null;
        const nextTab = curIdx >= 0 && curIdx < ordered.length - 1 ? ordered[curIdx + 1] : null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel p-3.5 shadow-[4px_4px_0_0_var(--color-shadow)]">
            {prevTab ? (
              <button
                type="button"
                onClick={() => selectGlobalTab(prevTab.id, true)}
                className="btn bg-surface text-ink"
              >
                ← {prevTab.label}
              </button>
            ) : (
              <span className="font-pixel text-[8px] text-ink/60">KEEP EXPLORING PSUT {club.year} →</span>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {nextTab ? (
                <button
                  type="button"
                  onClick={() => selectGlobalTab(nextTab.id, true)}
                  className="btn bg-acm text-white"
                >
                  NEXT: {nextTab.label} →
                </button>
              ) : (
                <Link href={personalHref} className="btn bg-phosphor text-ink">
                  {personalLabel}
                </Link>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function SlideHeader({
  eyebrow,
  title,
  costume,
  mood,
}: {
  eyebrow: string;
  title: string;
  costume: PxlCostume;
  mood: "idle" | "happy" | "think" | "wow" | "sleep" | "silly";
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink/10 pb-3">
      <div>
        <div className="font-pixel text-[8px] text-acm-dark">{eyebrow}</div>
        <h2 className="mt-1 font-pixel text-base text-title sm:text-xl">{title}</h2>
      </div>
      <WrappedPxl costume={costume} mood={mood} size={68} />
    </div>
  );
}

function StatTile({ label, value, sub, accent }: { label: string; value: string; sub: string; accent: string }) {
  return (
    <div className="border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
      <div className={`border-b-2 border-line px-3 py-1 font-pixel text-[8px] ${accent}`}>{label}</div>
      <div className="p-3">
        <div className="font-pixel text-lg text-title sm:text-xl">{value}</div>
        <div className="mt-1 text-[11px] text-ink/70">{sub}</div>
      </div>
    </div>
  );
}

function MiniTile({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <div className="border-2 border-line bg-surface p-2.5 text-center">
      <div className="text-base" aria-hidden>{icon}</div>
      <div className="font-pixel text-xs text-title">{value}</div>
      <div className="text-[11px] text-ink/70">{label}</div>
    </div>
  );
}
