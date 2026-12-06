"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Window } from "@/components/Window";
import { rankInk } from "@/lib/scoring";
import type { ChampionWing, ClubWrappedPayload } from "@/lib/wrapped-types";
import { ArenaRecommendationsGrid, CLUB_RECOMMENDATIONS, PxlQuoteBubble } from "../_components/WrappedExtras";
import { type PxlCostume, WrappedPxl } from "../_components/WrappedPxl";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const WINGS: { id: "all" | ChampionWing; label: string; icon: string }[] = [
  { id: "all", label: "ALL CHAMPIONS", icon: "🏆" },
  { id: "cf", label: "CODEFORCES", icon: "⚔" },
  { id: "arena", label: "PXL ARENA", icon: "🎮" },
  { id: "discord", label: "DISCORD", icon: "💬" },
  { id: "impact", label: "IMPACT", icon: "🎓" },
];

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
  const [wing, setWing] = useState<"all" | ChampionWing>("all");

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

  const filteredChampions = wing === "all" ? club.champions : club.champions.filter((c) => c.wing === wing);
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
                  <StatTile label="NET CF RATING" value={`${t.netRatingDelta >= 0 ? "+" : ""}${t.netRatingDelta.toLocaleString()}`} sub={`${t.ratedContestsEntered} rated rounds`} accent="bg-amber text-ink" />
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
          label="NET CF RATING"
          value={`${t.netRatingDelta >= 0 ? "+" : ""}${t.netRatingDelta.toLocaleString()}`}
          sub={`${t.ratedContestsEntered.toLocaleString()} rated entries`}
          accent="bg-amber text-ink"
        />
        <StatTile
          label={hasDiscord ? "DISCORD MESSAGES" : "ARENA DUELS"}
          value={hasDiscord ? t.discordMessages.toLocaleString() : t.totalDuels.toLocaleString()}
          sub={hasDiscord ? `${t.discordChatters} chatters · ${t.discordReactions.toLocaleString()} reacts` : `${t.totalQuestsSolved} Gitguds solved`}
          accent="bg-grape text-white"
        />
      </div>

      {/* Secondary Arena & Community Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MiniTile icon="⚔" label="1v1 Duels" value={t.totalDuels.toLocaleString()} />
        <MiniTile icon="★" label="Gitguds" value={t.totalQuestsSolved.toLocaleString()} />
        <MiniTile icon="🩸" label="First Bloods" value={t.totalDailyFirstBloods.toLocaleString()} />
        <MiniTile icon="🌙" label="HIIT Solves" value={t.totalHiitSolves.toLocaleString()} />
        <MiniTile icon="💻" label="IDE Runs" value={t.totalIdeRuns.toLocaleString()} />
        <MiniTile icon="🤝" label="ICPC Squads" value={t.uniqueTeams.toLocaleString()} />
      </div>

      {/* 2. PXL CHAMPIONS OF THE YEAR */}
      {club.champions.length > 0 && (
        <Window title={`PXL_CHAMPIONS_${club.year}.HALL_OF_FAME`}>
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink/85">
                The top 3 PSUT standouts across solving, Arena battles, Discord community, and chapter mentorship.
              </p>
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Champion categories">
                {WINGS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    role="tab"
                    aria-selected={wing === w.id}
                    onClick={() => setWing(w.id)}
                    className={`cursor-pointer border-2 border-line px-2.5 py-1.5 font-pixel text-[8px] transition-colors ${
                      wing === w.id ? "bg-title text-paper" : "bg-surface text-ink hover:bg-sky/40"
                    }`}
                  >
                    {w.icon} {w.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {filteredChampions.map((cat) => (
                <div key={cat.id} className="border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                  <div className="mb-2.5 flex items-center justify-between gap-2 border-b-2 border-ink/10 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="grid h-8 w-8 place-items-center border-2 border-line bg-amber/30 text-base" aria-hidden>
                        {cat.icon}
                      </span>
                      <div>
                        <h3 className="font-pixel text-[9px] text-title">{cat.title}</h3>
                        <p className="text-xs text-ink/70">{cat.subtitle}</p>
                      </div>
                    </div>
                  </div>
                  <ol className="space-y-2">
                    {cat.podium.map((entry, idx) => (
                      <li
                        key={`${cat.id}-${idx}`}
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 text-xs ${
                          idx === 0 ? "border-2 border-amber bg-amber/15 font-bold" : "border border-ink/10 bg-panel/40"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 text-sm" aria-hidden>{MEDALS[idx]}</span>
                          <div className="min-w-0">
                            {entry.handle ? (
                              <Link
                                href={`/wrapped/${club.year}/${encodeURIComponent(entry.handle)}`}
                                className="truncate font-bold hover:underline"
                                style={{ color: rankInk(entry.rating) }}
                              >
                                {entry.handle}
                              </Link>
                            ) : (
                              <span className="truncate font-bold text-ink">{entry.name}</span>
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
          </div>
        </Window>
      )}

      {/* 3. Code vs. Chat 24h Amman Rhythm & Monthly Momentum */}
      <div className="grid gap-6 lg:grid-cols-2">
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

        <Window title={`MONTHLY_MOMENTUM_${club.year}.DAT`}>
          <div className="space-y-3">
            <p className="text-xs text-ink/80">PSUT problems solved month by month in {club.year}:</p>
            <div className="flex h-36 items-end gap-1.5 border-2 border-line bg-surface p-3">
              {club.monthlySolves.map((cnt, i) => {
                const pct = Math.round((cnt / maxMonth) * 100);
                return (
                  <div key={MONTHS[i]} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${MONTHS[i]}: ${cnt.toLocaleString()} solves`}>
                    <div className="w-full border border-line bg-acm transition-all hover:bg-signal" style={{ height: `${Math.max(3, pct)}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-12 text-center font-term text-sm text-ink/75">
              {MONTHS.map((m) => (
                <span key={m}>{m.slice(0, 1)}</span>
              ))}
            </div>
            {club.topTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {club.topTags.slice(0, 8).map((tg) => (
                  <span key={tg.tag} className="border-2 border-line bg-panel px-2 py-0.5 text-xs">
                    #{tg.tag} <span className="text-ink/65">({tg.count})</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </Window>
      </div>

      {/* 4. Batch Wars & Top ICPC Squads */}
      <div className="grid gap-6 lg:grid-cols-2">
        {club.batchWars.length > 0 && (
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

        {club.topTeams.length > 0 && (
          <Window title="ICPC_SQUADS.DAT">
            <div className="space-y-2.5">
              <p className="text-xs text-ink/80">
                All {club.topTeams.length} PSUT Codeforces &amp; ICPC squads of {club.year}:
              </p>
              <div className="max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
                {club.topTeams.map((tm, idx) => (
                  <div key={tm.teamName.toLowerCase()} className="flex items-center justify-between gap-3 border-2 border-line bg-surface p-2.5 text-xs">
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
      </div>

      {/* 5. Discord Culture & Legacy TLE Bot Era */}
      {(hasDiscord || t.legacyBotCommands > 0) && (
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
              </div>
            </Window>
          )}

          {t.legacyBotCommands > 0 && (
            <Window title="LEGACY_TLE_ERA.ARCHIVE">
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm text-ink/85">
                    PSUT fired <strong>{t.legacyBotCommands.toLocaleString()}</strong> commands on the TLE bot! 📼
                  </p>
                  <WrappedPxl costume="retro" mood="happy" size={48} />
                </div>

                {club.legacyBotTopCommands.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {club.legacyBotTopCommands.map((c) => (
                      <span key={c.cmd} className="border-2 border-line bg-console px-2.5 py-1 font-term text-base text-phosphor">
                        {c.cmd} ×{c.count.toLocaleString()}
                      </span>
                    ))}
                  </div>
                )}

                {club.botAndPets && club.botAndPets.gitgudEconomy.gitguds > 0 && (
                  <div className="border-2 border-line bg-surface p-3 space-y-1">
                    <div className="font-pixel text-[8px] text-title">⚡ BOT GITGUD ECONOMY</div>
                    <p className="font-term text-lg text-ink">
                      &gt; <strong>{club.botAndPets.gitgudEconomy.gitguds.toLocaleString()}</strong> ;gitguds ·{" "}
                      <strong className="text-acm-dark">{club.botAndPets.gitgudEconomy.gotguds.toLocaleString()}</strong> ;gotguds ·{" "}
                      <strong className="text-signal">{club.botAndPets.gitgudEconomy.noguds.toLocaleString()}</strong> ;noguds
                      {club.botAndPets.gitgudEconomy.followThroughPct !== null &&
                        ` (${club.botAndPets.gitgudEconomy.followThroughPct}% follow-through)`}
                    </p>
                    {club.botAndPets.mostStalked && (
                      <p className="font-term text-base text-ink/75">
                        &gt; 👀 Most stalked in the server: <strong>{club.botAndPets.mostStalked.target}</strong> ({club.botAndPets.mostStalked.count}× ;stalk)
                      </p>
                    )}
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
      {club.botAndPets && club.botAndPets.pets.totalPosts > 0 && (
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
      <Window title={`NEXT_LEVEL_${club.year + 1}.EXE`}>
        <ArenaRecommendationsGrid
          items={CLUB_RECOMMENDATIONS}
          heading="WHAT TO TRY ON PXL ARENA NEXT SEMESTER"
          sub="Level up with PSUT Peer Coaching, 1v1 Duels, HIIT streaks, and Training Tracks."
        />
      </Window>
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
