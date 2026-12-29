"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CopyButton } from "@/components/CopyButton";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { rankInk } from "@/lib/scoring";
import { GOAL_PLEDGES, verdictRoast } from "@/lib/wrapped-archetypes";
import { availableShareKinds, buildDiscordCopyText, buildDiscordShareEmbed, type WrappedShareKind } from "@/lib/wrapped-share";
import type { PersonalWrappedPayload } from "@/lib/wrapped-types";
import { ArenaRecommendationsGrid, buildPersonalRecommendations, PxlQuoteBubble } from "../../_components/WrappedExtras";
import { CARD_THEMES, type CardThemeId, defaultCostumeFor, getCardTheme, PXL_COSTUMES, type PxlCostume, WrappedPxl } from "../../_components/WrappedPxl";
import { refreshMyWrappedAction, saveGoalPledgeAction, shareWrappedToDiscordAction, toggleWrappedPublicAction } from "../actions";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function cfProblemUrl(key: string): string {
  const [contestId, index] = key.split("-");
  return Number(contestId) >= 100000
    ? `https://codeforces.com/gym/${contestId}/problem/${index}`
    : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
}

const ACCENT_BG: Record<string, string> = {
  signal: "bg-signal text-white",
  acm: "bg-acm text-white",
  phosphor: "bg-phosphor text-ink",
  amber: "bg-amber text-ink",
  grape: "bg-grape text-white",
};

type SlideDef = {
  id: string;
  title: string;
  mood: "idle" | "happy" | "think" | "wow" | "sleep";
};

export function PersonalWrappedClient({
  payload: p,
  isOwner,
  isPublic,
  goalPledge,
  shareUrl,
}: {
  payload: PersonalWrappedPayload;
  isOwner: boolean;
  isPublic: boolean;
  goalPledge: string | null;
  shareUrl: string;
}) {
  const slides = useMemo<SlideDef[]>(() => {
    const list: SlideDef[] = [
      { id: "boot", title: `${p.handle.toUpperCase()}_${p.year}.SAV`, mood: "happy" },
      { id: "overview", title: "THE_BIG_PICTURE.DAT", mood: "wow" },
    ];
    if (p.cf.uniqueSolves > 0) {
      list.push({ id: "clock", title: "AMMAN_CODING_CLOCK.EXE", mood: p.clockArchetype.peakHour < 5 ? "sleep" : "think" });
      list.push({ id: "boss", title: "BOSS_FIGHT_&_PAIN.LOG", mood: "wow" });
      list.push({ id: "arsenal", title: "UPSOLVES_&_MILESTONES.DAT", mood: "think" });
    }
    if (p.cf.teams.length > 0) {
      list.push({ id: "teams", title: "ICPC_SQUAD.DAT", mood: "happy" });
    }
    if (p.cf.ratedContests > 0) {
      list.push({ id: "rating", title: "RATING_ROLLERCOASTER.SVG", mood: (p.cf.ratingDelta ?? 0) >= 0 ? "wow" : "think" });
    }
    list.push({
      id: "arena",
      title: p.arena.isArenaActive ? "ARENA_CHRONICLES.EXE" : "ENTER_THE_ARENA.EXE",
      mood: p.arena.isArenaActive ? "wow" : "happy",
    });
    if (p.discord) {
      list.push({ id: "discord", title: "DISCORD_X_ARENA.LOG", mood: "happy" });
      if (p.discord.botInsights && p.discord.botInsights.topCommands.length > 0) {
        list.push({ id: "bot-lore", title: "TLE_BOT_LORE.EXE", mood: "happy" });
      }
      if (p.discord.botInsights && (p.discord.botInsights.pets.posts > 0 || (p.discord.botInsights.pets.hypeComments ?? 0) >= 3)) {
        list.push({ id: "pets", title: "PETS_TAX_REPORT.PAW", mood: "wow" });
      }
    }
    if (p.arena.lecturesTaught > 0 || p.arena.traineesCoached > 0 || p.arena.lecturesDone > 0 || p.arena.coachStudyMin > 0) {
      list.push({ id: "impact", title: "COMMUNITY_IMPACT.DAT", mood: "happy" });
    }
    list.push({ id: "card", title: `TRADING_CARD_${p.year}.PNG`, mood: p.archetype.pxlMood });
    list.push({ id: "recs", title: `NEXT_LEVEL_${p.year + 1}.EXE`, mood: "happy" });
    return list;
  }, [p]);

  const recommendations = useMemo(() => buildPersonalRecommendations(p), [p]);

  const defaultCostume = useMemo<PxlCostume>(
    () => defaultCostumeFor(p.archetype.id, p.championTitles.length > 0),
    [p.archetype.id, p.championTitles.length],
  );

  const router = useRouter();
  const storageKey = `pxl:wrapped:personal-done:${p.year}:${p.handle.toLowerCase()}`;
  const [idx, setIdx] = useState(0);
  const [summaryMode, setSummaryMode] = useState(false);
  const [isFirstRun, setIsFirstRun] = useState(true);
  const [cardCostume, setCardCostume] = useState<PxlCostume>(defaultCostume);
  const [cardTheme, setCardTheme] = useState<CardThemeId>("crt");
  const [personalTab, setPersonalTab] = useState<"card" | "codeforces" | "community" | "next" | "all">("card");
  const selectPersonalTab = (next: "card" | "codeforces" | "community" | "next" | "all", scroll = false) => {
    setPersonalTab(next);
    if (scroll) {
      requestAnimationFrame(() => document.getElementById("personal-wrapped-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };
  const shareKinds = useMemo(() => availableShareKinds(p), [p]);
  const [shareKind, setShareKind] = useState<WrappedShareKind>("overview");
  const siteBaseUrl = useMemo(() => shareUrl.replace(/\/wrapped\/.*$/, "") || "https://arena.psutacm.com", [shareUrl]);
  const shareStyle = useMemo(() => ({ costume: cardCostume, theme: cardTheme }), [cardCostume, cardTheme]);
  const discordPreviewEmbed = useMemo(
    () => buildDiscordShareEmbed(p, shareKind, siteBaseUrl, shareStyle),
    [p, shareKind, siteBaseUrl, shareStyle],
  );
  const discordCopyText = useMemo(
    () => buildDiscordCopyText(p, shareKind, siteBaseUrl, shareStyle),
    [p, shareKind, siteBaseUrl, shareStyle],
  );

  const [pledgeState, pledgeAction] = useActionState(saveGoalPledgeAction, undefined);
  const [publicState, publicAction] = useActionState(toggleWrappedPublicAction, undefined);
  const [refreshState, refreshAction] = useActionState(refreshMyWrappedAction, undefined);
  const [discordShareState, discordShareAction] = useActionState(shareWrappedToDiscordAction, undefined);

  useEffect(() => {
    const id = setTimeout(() => {
      try {
        if (window.localStorage.getItem(storageKey) === "1") {
          setIsFirstRun(false);
          setSummaryMode(true);
        }
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => clearTimeout(id);
  }, [storageKey]);

  const markPersonalDone = () => {
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage errors
    }
    setIsFirstRun(false);
  };

  const openFullPage = () => {
    markPersonalDone();
    setSummaryMode(true);
  };

  const continueToGlobal = () => {
    markPersonalDone();
    router.push(`/wrapped/${p.year}`);
  };

  const cur = slides[Math.min(idx, slides.length - 1)];

  useEffect(() => {
    if (summaryMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        if (idx < slides.length - 1) setIdx((i) => i + 1);
        else if (isFirstRun) continueToGlobal();
        else openFullPage();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [idx, isFirstRun, slides.length, summaryMode, storageKey]);

  const renderSlide = (slide: SlideDef) => {
    switch (slide.id) {
      case "boot":
        return (
          <div className="crt flex min-h-[380px] flex-col items-center justify-center gap-5 p-6 text-center sm:p-10">
            <div className="relative z-10 flex flex-col items-center gap-4">
              <WrappedPxl costume="eoy" mood="happy" size={116} />
              <div className="font-pixel text-[9px] text-phosphor">
                &gt; LOADING {p.handle.toUpperCase()}_{p.year}.SAV ... OK
              </div>
              <h1 className="font-pixel text-xl leading-relaxed text-paper sm:text-2xl">
                {p.handle}&apos;s {p.year} REWIND
              </h1>
              <p className="max-w-md font-term text-xl text-glow">
                {p.cf.uniqueSolves > 0
                  ? `${p.cf.uniqueSolves} problems solved, ${p.cf.activeDays} active days, and a whole lot of PSUT memories.`
                  : `Welcome to PXL Arena! Let's replay your ${p.year} journey and set up your ${p.year + 1} breakout.`}
              </p>
              {p.championTitles.length > 0 && (
                <div className="border-2 border-amber bg-amber px-3 py-1 font-pixel text-[9px] text-ink">
                  👑 {p.year} PXL CHAMPION ({p.championTitles.length} {p.championTitles.length === 1 ? "TITLE" : "TITLES"})
                </div>
              )}
              {!summaryMode && (
                <button type="button" onClick={() => setIdx(1)} className="btn mt-2 bg-phosphor text-ink">
                  ▶ INSERT COIN / START
                </button>
              )}
            </div>
          </div>
        );

      case "overview": {
        const maxMonth = Math.max(1, ...p.cf.monthlySolves);
        const peakMonthIdx = p.cf.monthlySolves.indexOf(Math.max(...p.cf.monthlySolves));
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-acm-dark">CHAPTER 01 · YOUR YEAR IN NUMBERS</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">
                  {p.cf.uniqueSolves > 0 ? `${p.cf.uniqueSolves} PROBLEMS CRUSHED` : "A FRESH SAVE FILE"}
                </h2>
              </div>
              <WrappedPxl costume="winter" mood="wow" size={68} />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <BigStat label="UNIQUE SOLVES" value={String(p.cf.uniqueSolves)} sub={`${p.cf.totalSubmissions} submissions`} />
              <BigStat label="ACTIVE DAYS" value={String(p.cf.activeDays)} sub={`Peak: ${MONTHS[peakMonthIdx] ?? "—"}`} />
              <BigStat label="BEST STREAK" value={`${p.cf.longestStreak}d`} sub={`${p.cf.longestWeekendStreak} wknds`} />
              <BigStat
                label="FIRST-TRY AC"
                value={`${p.cf.firstTryRate}%`}
                sub={`${p.cf.firstTrySolves} sniper solves`}
              />
            </div>

            {/* 12-month momentum bar chart */}
            <div className="border-2 border-line bg-surface p-3.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-pixel text-[8px] text-title">MONTHLY MOMENTUM</span>
                {p.cf.busiestDay && (
                  <span className="text-ink/75">
                    Marathon day: <strong>{p.cf.busiestDay.day}</strong> ({p.cf.busiestDay.solves} ACs!)
                  </span>
                )}
              </div>
              <div className="flex h-24 items-end gap-1.5">
                {p.cf.monthlySolves.map((cnt, i) => (
                  <div key={MONTHS[i]} className="flex h-full flex-1 flex-col items-center justify-end" title={`${MONTHS[i]}: ${cnt} solves`}>
                    <div
                      className={`w-full border border-line ${i === peakMonthIdx && cnt > 0 ? "bg-phosphor" : "bg-acm"}`}
                      style={{ height: `${Math.max(4, Math.round((cnt / maxMonth) * 100))}%` }}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1 grid grid-cols-12 text-center font-mono text-[11px] font-bold text-ink/75">
                {MONTHS.map((m, i) => (
                  <span key={m} title={m}>{String(i + 1).padStart(2, "0")}</span>
                ))}
              </div>
            </div>

            {(p.cf.firstSolve || p.cf.lastSolve) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {p.cf.firstSolve && (
                  <div className="border-2 border-line bg-surface p-3 text-xs">
                    <div className="font-pixel text-[8px] text-acm-dark">FIRST SOLVE OF {p.year}</div>
                    <div className="mt-1 font-bold text-title">{p.cf.firstSolve.name}</div>
                    <div className="text-ink/70">{p.cf.firstSolve.key}{p.cf.firstSolve.rating ? ` · ${p.cf.firstSolve.rating}` : ""}</div>
                  </div>
                )}
                {p.cf.lastSolve && p.cf.lastSolve.key !== p.cf.firstSolve?.key && (
                  <div className="border-2 border-line bg-surface p-3 text-xs">
                    <div className="font-pixel text-[8px] text-grape">LATEST SOLVE OF {p.year}</div>
                    <div className="mt-1 font-bold text-title">{p.cf.lastSolve.name}</div>
                    <div className="text-ink/70">{p.cf.lastSolve.key}{p.cf.lastSolve.rating ? ` · ${p.cf.lastSolve.rating}` : ""}</div>
                  </div>
                )}
              </div>
            )}
            {p.codingTwin && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-grape/15 p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="space-y-1">
                  <div className="font-pixel text-[8px] text-grape">
                    👯 YOUR {p.year} PSUT TRAINING TWIN · {p.codingTwin.matchPct}% SYNC
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-pixel text-sm text-title" style={{ color: rankInk(p.codingTwin.rating) }}>
                      @{p.codingTwin.handle}
                    </span>
                    {p.codingTwin.rating && <span className="font-mono text-xs text-ink/75">({p.codingTwin.rating})</span>}
                  </div>
                  <div className="text-xs text-ink/80">{p.codingTwin.reasons.join(" · ")}</div>
                </div>
                <Link
                  href={`/wrapped/${p.year}/${encodeURIComponent(p.codingTwin.handle)}`}
                  className="btn bg-grape text-white"
                >
                  VIEW TWIN&apos;S REWIND →
                </Link>
              </div>
            )}
          </div>
        );
      }

      case "clock": {
        const maxH = Math.max(1, ...p.cf.hourCounts);
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-acm-dark">CHAPTER 02 · AMMAN CODING CLOCK</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">{p.clockArchetype.title}</h2>
                <p className="mt-1 text-sm text-ink/80">{p.clockArchetype.blurb}</p>
              </div>
              <WrappedPxl costume="owl" mood={p.clockArchetype.peakHour < 5 ? "sleep" : "think"} size={68} />
            </div>

            <div className="border-2 border-line bg-console p-4">
              <div className="flex h-36 items-end gap-1">
                {p.cf.hourCounts.map((cnt, h) => (
                  <div key={h} className="flex h-full flex-1 items-end" title={`${h}:00 Amman — ${cnt} solves`}>
                    <div
                      className={`w-full ${h === p.clockArchetype.peakHour ? "bg-amber" : "bg-phosphor"}`}
                      style={{ height: `${Math.max(3, Math.round((cnt / maxH) * 100))}%` }}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex justify-between font-term text-base text-glow">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:00</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <BigStat label="LIVE CONTEST" value={String(p.cf.modes.contestant)} sub="solves" />
              <BigStat label="VIRTUALS" value={String(p.cf.modes.virtual)} sub="solves" />
              <BigStat label="PRACTICE" value={String(p.cf.modes.practice)} sub="solves" />
            </div>
          </div>
        );
      }

      case "boss": {
        const v = p.cf.verdicts;
        const totalV = Math.max(1, v.ok + v.wa + v.tle + v.mle + v.re + v.ce);
        const bars = [
          { label: "AC", count: v.ok, color: "bg-phosphor" },
          { label: "WA", count: v.wa, color: "bg-signal" },
          { label: "TLE", count: v.tle, color: "bg-amber" },
          { label: "RE", count: v.re, color: "bg-grape" },
          { label: "MLE", count: v.mle, color: "bg-acm" },
          { label: "CE", count: v.ce, color: "bg-beige-dark" },
        ].filter((b) => b.count > 0);

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-signal">CHAPTER 03 · BOSS FIGHTS &amp; VERDICT DNA</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">BLOOD, SWEAT &amp; ACCEPTED</h2>
              </div>
              <WrappedPxl costume="wizard" mood="wow" size={68} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {p.cf.hardestSolve && (
                <div className="border-2 border-line bg-surface p-3.5">
                  <div className="font-pixel text-[8px] text-amber">👑 CROWN JEWEL (HARDEST SOLVE)</div>
                  <div className="mt-1.5 font-pixel text-lg text-title">{p.cf.hardestSolve.rating}</div>
                  <div className="mt-0.5 text-sm font-bold">{p.cf.hardestSolve.name}</div>
                  <div className="text-xs text-ink/70">
                    {p.cf.hardestSolve.key}
                    {p.cf.avgSolvedRating ? ` · your avg solved: ${p.cf.avgSolvedRating}` : ""}
                  </div>
                </div>
              )}

              {p.cf.mostPersistent && (
                <div className="border-2 border-line bg-surface p-3.5">
                  <div className="font-pixel text-[8px] text-signal">🛡 MOST PERSISTENT BOSS FIGHT</div>
                  <div className="mt-1.5 text-sm font-bold text-title">{p.cf.mostPersistent.name}</div>
                  {/* RPG Boss HP Bar */}
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between font-pixel text-[7px]">
                      <span className="text-signal">{p.cf.mostPersistent.wrongAttempts} WRONG ATTEMPTS</span>
                      <span className="text-phosphor">DEFEATED (AC!)</span>
                    </div>
                    <div className="flex h-4 w-full overflow-hidden border-2 border-line bg-console">
                      <div className="h-full bg-signal" style={{ width: "82%" }} />
                      <div className="h-full bg-phosphor" style={{ width: "18%" }} />
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-ink/70">
                    {p.cf.mostPersistent.spanDays > 0 ? `Span: ${p.cf.mostPersistent.spanDays} days of grit.` : "Locked in and refused to give up."}
                  </div>
                </div>
              )}
            </div>

            {(p.cf.heartbreak || p.cf.longestGrudge) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {p.cf.heartbreak && (
                  <div className="border-2 border-line bg-signal/10 p-3 text-xs">
                    <div className="font-pixel text-[8px] text-signal">💔 HEARTBREAK OF THE YEAR</div>
                    <div className="mt-1 font-bold text-title">
                      {p.cf.heartbreak.verdict.replace(/_/g, " ")} on Test {p.cf.heartbreak.passedTests + 1}
                    </div>
                    <div className="text-ink/75">{p.cf.heartbreak.name} ({p.cf.heartbreak.key})</div>
                  </div>
                )}
                {p.cf.longestGrudge && (
                  <div className="border-2 border-line bg-grape/10 p-3 text-xs">
                    <div className="font-pixel text-[8px] text-grape">⏳ LONGEST GRUDGE SETTLED</div>
                    <div className="mt-1 font-bold text-title">
                      Returned {p.cf.longestGrudge.spanDays} days later → AC!
                    </div>
                    <div className="text-ink/75">{p.cf.longestGrudge.name}</div>
                  </div>
                )}
              </div>
            )}

            {/* Verdict Pain Chart */}
            <div className="border-2 border-line bg-surface p-3.5">
              <div className="mb-2 font-pixel text-[8px] text-title">VERDICT PAIN CHART</div>
              <div className="flex h-5 w-full overflow-hidden border-2 border-line">
                {bars.map((b) => (
                  <div
                    key={b.label}
                    className={b.color}
                    style={{ width: `${Math.max(2, (b.count / totalV) * 100)}%` }}
                    title={`${b.label}: ${b.count}`}
                  />
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                {bars.map((b) => (
                  <span key={b.label} className="inline-flex items-center gap-1">
                    <span className={`inline-block h-2.5 w-2.5 border border-line ${b.color}`} />
                    <strong>{b.label}</strong> {b.count}
                  </span>
                ))}
              </div>
              <p className="mt-2 font-term text-lg text-acm-dark">&gt; PXL says: {verdictRoast(p.cf)}</p>
            </div>
          </div>
        );
      }

      case "arsenal": {
        const modes = p.cf.modes;
        const totalModeAcs = modes.practice + modes.contestant + modes.virtual + modes.outOfComp;
        const upsolvePct = totalModeAcs > 0 ? Math.round(((modes.practice + modes.outOfComp) / totalModeAcs) * 100) : 0;

        // Group ratingBuckets into 4 meaningful difficulty tiers
        const tiers = [
          { label: "800–1100", color: "bg-phosphor", count: 0 },
          { label: "1200–1500", color: "bg-acm", count: 0 },
          { label: "1600–1900", color: "bg-grape", count: 0 },
          { label: "2000+", color: "bg-signal", count: 0 },
        ];
        for (const [bucket, cnt] of Object.entries(p.cf.ratingBuckets)) {
          const r = Number(bucket);
          if (!Number.isFinite(r) || cnt <= 0) continue;
          if (r < 1200) tiers[0].count += cnt;
          else if (r < 1600) tiers[1].count += cnt;
          else if (r < 2000) tiers[2].count += cnt;
          else tiers[3].count += cnt;
        }
        const maxTier = Math.max(1, ...tiers.map((t) => t.count));
        const hasTiers = tiers.some((t) => t.count > 0);

        // Dynamic CF milestone badges unlocked this year
        const milestones: { icon: string; label: string; tone: string }[] = [];
        if (p.cf.uniqueSolves >= 500) milestones.push({ icon: "🏆", label: "500+ SOLVE LEGEND", tone: "bg-amber/30" });
        else if (p.cf.uniqueSolves >= 250) milestones.push({ icon: "🔥", label: "250+ GRINDER", tone: "bg-amber/25" });
        else if (p.cf.uniqueSolves >= 100) milestones.push({ icon: "💯", label: "100+ CLUB", tone: "bg-phosphor/25" });
        else if (p.cf.uniqueSolves >= 50) milestones.push({ icon: "⭐", label: "50+ SOLVES", tone: "bg-sky/40" });
        if ((p.cf.hardestSolve?.rating ?? 0) >= 2000) milestones.push({ icon: "🐉", label: "2000+ BOSS SLAIN", tone: "bg-signal/20" });
        else if ((p.cf.hardestSolve?.rating ?? 0) >= 1600) milestones.push({ icon: "⚔", label: "1600+ CRACKED", tone: "bg-grape/20" });
        if (p.cf.firstTryRate >= 60 && p.cf.uniqueSolves >= 10) milestones.push({ icon: "🎯", label: `${p.cf.firstTryRate}% 1ST-TRY SNIPER`, tone: "bg-phosphor/25" });
        if (p.cf.longestStreak >= 14) milestones.push({ icon: "🔥", label: `${p.cf.longestStreak}-DAY STREAK`, tone: "bg-amber/25" });
        if (p.cf.longestWeekendStreak >= 3) milestones.push({ icon: "🗓", label: `${p.cf.longestWeekendStreak} WEEKEND RUN`, tone: "bg-sky/40" });
        if (modes.practice >= 30 && upsolvePct >= 65) milestones.push({ icon: "🛠", label: "UPSOLVE MACHINE", tone: "bg-phosphor/20" });
        if (modes.virtual >= 10) milestones.push({ icon: "⏱", label: "VIRTUAL GRINDER", tone: "bg-grape/15" });
        if (p.cf.rankUps.length > 0) milestones.push({ icon: "🚀", label: `${p.cf.rankUps.length} RANK-UP${p.cf.rankUps.length === 1 ? "" : "S"}`, tone: "bg-amber/30" });

        const fmtMinSec = (sec: number) => `${Math.floor(sec / 60)}m ${sec % 60}s`;

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-acm-dark">CHAPTER 04 · CODEFORCES CRAFT</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">UPSOLVES, MILESTONES &amp; DIFFICULTY</h2>
              </div>
              <WrappedPxl costume="wizard" mood="happy" size={64} />
            </div>

            {/* Upsolves vs Live Contests vs Virtuals */}
            {totalModeAcs > 0 && (
              <div className="space-y-2.5 border-2 border-line bg-surface p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-pixel text-[8px] text-title">🛠 UPSOLVES VS. LIVE CONTESTS</div>
                  <span className="border border-line bg-phosphor/25 px-2 py-0.5 font-pixel text-[8px] text-title">
                    {upsolvePct}% UPSOLVE / PRACTICE
                  </span>
                </div>
                <div className="flex h-4 w-full overflow-hidden border-2 border-line bg-panel">
                  {modes.practice > 0 && (
                    <div className="bg-phosphor" style={{ width: `${(modes.practice / totalModeAcs) * 100}%` }} title={`Upsolves & Practice: ${modes.practice}`} />
                  )}
                  {modes.contestant > 0 && (
                    <div className="bg-acm" style={{ width: `${(modes.contestant / totalModeAcs) * 100}%` }} title={`Live Contest: ${modes.contestant}`} />
                  )}
                  {modes.virtual > 0 && (
                    <div className="bg-grape" style={{ width: `${(modes.virtual / totalModeAcs) * 100}%` }} title={`Virtual Contest: ${modes.virtual}`} />
                  )}
                  {modes.outOfComp > 0 && (
                    <div className="bg-amber" style={{ width: `${(modes.outOfComp / totalModeAcs) * 100}%` }} title={`Out of Comp: ${modes.outOfComp}`} />
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink/85">
                  <span><strong className="text-title">🟢 {modes.practice}</strong> upsolves / practice</span>
                  <span><strong className="text-title">🔵 {modes.contestant}</strong> live contest ACs</span>
                  {modes.virtual > 0 && <span><strong className="text-title">🟣 {modes.virtual}</strong> virtual ACs</span>}
                  {modes.outOfComp > 0 && <span><strong className="text-title">🟡 {modes.outOfComp}</strong> out-of-comp</span>}
                </div>
              </div>
            )}

            {/* Problem Difficulty Ladder + Key CF Stats */}
            <div className="grid gap-3 sm:grid-cols-2">
              {hasTiers && (
                <div className="space-y-2 border-2 border-line bg-surface p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-pixel text-[8px] text-title">📊 DIFFICULTY LADDER</span>
                    {p.cf.avgSolvedRating && (
                      <span className="font-mono text-[11px] font-bold text-acm-dark">Avg: {p.cf.avgSolvedRating}</span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {tiers.map((tier) => (
                      <div key={tier.label} className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2">
                        <span className="font-mono text-[11px] text-ink/80">{tier.label}</span>
                        <div className="h-3 border border-line bg-panel">
                          <div className={`h-full ${tier.color}`} style={{ width: `${Math.round((tier.count / maxTier) * 100)}%` }} />
                        </div>
                        <span className="text-right font-mono text-[11px] font-bold">{tier.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* First/Last Solve & Speed/Clutch Milestones */}
              <div className="space-y-2 border-2 border-line bg-surface p-3.5 text-xs">
                <div className="font-pixel text-[8px] text-title">🏁 {p.year} CODEFORCES MILESTONES</div>
                <ul className="space-y-1.5 text-[11px] text-ink/85">
                  {p.cf.firstSolve && (
                    <li>
                      <strong>First AC:</strong>{" "}
                      <a href={cfProblemUrl(p.cf.firstSolve.key)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                        {p.cf.firstSolve.name}
                      </a>
                      {p.cf.firstSolve.rating ? ` (${p.cf.firstSolve.rating})` : ""}
                    </li>
                  )}
                  {p.cf.lastSolve && p.cf.lastSolve.key !== p.cf.firstSolve?.key && (
                    <li>
                      <strong>Latest AC:</strong>{" "}
                      <a href={cfProblemUrl(p.cf.lastSolve.key)} target="_blank" rel="noreferrer" className="font-semibold text-acm-dark underline">
                        {p.cf.lastSolve.name}
                      </a>
                      {p.cf.lastSolve.rating ? ` (${p.cf.lastSolve.rating})` : ""}
                    </li>
                  )}
                  {p.cf.fastestContestSolve && (
                    <li>
                      ⚡ <strong>Fastest Round AC:</strong> {p.cf.fastestContestSolve.name} in{" "}
                      <strong>{fmtMinSec(p.cf.fastestContestSolve.seconds)}</strong>
                    </li>
                  )}
                  {p.cf.latestClutchSolve && (
                    <li>
                      🔔 <strong>Clutch Buzzer-Beater:</strong> {p.cf.latestClutchSolve.name} at{" "}
                      <strong>{fmtMinSec(p.cf.latestClutchSolve.relativeSec)}</strong>
                    </li>
                  )}
                  {p.cf.busiestDay && (
                    <li>
                      🔥 <strong>Peak Day:</strong> {p.cf.busiestDay.solves} solves on {p.cf.busiestDay.day}
                    </li>
                  )}
                  {p.cf.rankUps.length > 0 && (
                    <li>
                      🚀 <strong>Rank-Up:</strong> {p.cf.rankUps[p.cf.rankUps.length - 1].from} →{" "}
                      <strong>{p.cf.rankUps[p.cf.rankUps.length - 1].to}</strong>
                    </li>
                  )}
                </ul>
              </div>
            </div>

            {milestones.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {milestones.map((m) => (
                  <span key={m.label} className={`border-2 border-line px-2.5 py-1 font-pixel text-[8px] text-title ${m.tone}`}>
                    {m.icon} {m.label}
                  </span>
                ))}
              </div>
            )}

            {p.codingTwin && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-grape/10 p-3.5 text-xs">
                <div className="min-w-48 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-pixel text-[8px] text-grape">👯 YOUR PSUT CODING TWIN</span>
                    <span className="border border-line bg-phosphor/25 px-2 py-0.5 font-pixel text-[8px] text-title">
                      {p.codingTwin.matchPct}% SYNC
                    </span>
                  </div>
                  <div className="text-sm font-bold">
                    <Link
                      href={`/wrapped/${p.year}/${encodeURIComponent(p.codingTwin.handle)}`}
                      className="hover:underline"
                      style={{ color: rankInk(p.codingTwin.rating) }}
                    >
                      {p.codingTwin.handle}
                    </Link>
                    <span className="ml-2 text-xs font-normal text-ink/80">
                      — {p.codingTwin.reasons.join(" · ")}
                    </span>
                  </div>
                </div>
                <Link
                  href={`/wrapped/${p.year}/${encodeURIComponent(p.codingTwin.handle)}`}
                  className="border-2 border-line bg-surface px-2.5 py-1.5 font-pixel text-[8px] text-title hover:bg-sky/30"
                >
                  VIEW TWIN →
                </Link>
              </div>
            )}

            {p.cp31 && p.cp31.solvedInYear > 0 ? (
              <div className="space-y-2.5 border-2 border-line bg-surface p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-pixel text-[8px] text-acm-dark">📚 YOUR {p.year} TLE CP-31 SHEET PROGRESS</span>
                  <Link href="/gitgud?tab=sheet" className="font-pixel text-[8px] text-acm-dark underline">
                    OPEN SHEET →
                  </Link>
                </div>
                <p className="text-ink/85">
                  Solved <strong>{p.cp31.solvedInYear} / {p.cp31.totalSheetProblems}</strong> CP-31 problem{p.cp31.solvedInYear === 1 ? "" : "s"} in {p.year}
                  {p.cp31.fullClearedRatings.length > 0 && (
                    <span className="ml-1.5 border border-line bg-phosphor/25 px-1.5 py-0.5 font-pixel text-[7px] text-title">
                      ★ CLEARED {p.cp31.fullClearedRatings.join(", ")}
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {p.cp31.byRating.map((b) => (
                    <span key={b.rating} className="border border-line bg-panel px-2 py-0.5 font-mono text-[11px]">
                      <strong>{b.rating}:</strong> {b.done}/{b.total}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface p-3 text-xs">
                <span className="text-ink/80">
                  📚 Haven&apos;t tried the <strong>TLE CP-31 Sheet</strong> yet? 31 curated problems per rating (800–1900) tracked automatically!
                </span>
                <Link href="/gitgud?tab=sheet" className="border-2 border-line bg-phosphor px-2.5 py-1 font-pixel text-[8px] text-ink">
                  EXPLORE CP-31 →
                </Link>
              </div>
            )}
          </div>
        );
      }

      case "teams":
        return (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-amber">CHAPTER · ICPC &amp; CF SQUADS</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">YOUR RIDE-OR-DIE TEAMMATES</h2>
              </div>
              <WrappedPxl costume="champion" mood="happy" size={68} />
            </div>

            <div className="space-y-3">
              {p.cf.teams.map((tm, i) => (
                <div key={`${tm.teamName.toLowerCase()}:${tm.teammates.join("|")}`} className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3.5">
                  <div>
                    <div className="font-pixel text-[10px] text-title">
                      {i === 0 ? "🏆 " : ""}{tm.teamName}
                    </div>
                    <div className="mt-1 text-xs text-ink/75">
                      With: {tm.teammates.length ? tm.teammates.join(", ") : "Solo team entry"}
                    </div>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-pixel text-[10px] text-acm-dark">{tm.solves} TEAM ACs</div>
                    <div className="text-ink/70">{tm.contests} contest{tm.contests === 1 ? "" : "s"}</div>
                  </div>
                </div>
              ))}
            </div>

            {p.cf.topTeammates.length > 0 && (
              <div className="border-2 border-line bg-panel p-3 text-xs">
                <div className="mb-1.5 font-pixel text-[8px] text-title">MOST FREQUENT TEAMMATES</div>
                <div className="flex flex-wrap gap-2">
                  {p.cf.topTeammates.map((m) => (
                    <span key={m.handle} className="border-2 border-line bg-surface px-2.5 py-1">
                      <strong>{m.handle}</strong> · {m.contests} contests ({m.solves} ACs)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        );

      case "rating": {
        const pts = p.cf.ratingTimeline;
        const vals = pts.flatMap((pt) => [pt.oldRating, pt.newRating]);
        const minR = Math.min(...vals, 800) - 50;
        const maxR = Math.max(...vals, 1400) + 50;
        const span = Math.max(100, maxR - minR);
        const svgPoints = pts
          .map((pt, i) => {
            const x = pts.length === 1 ? 150 : 20 + (i / (pts.length - 1)) * 260;
            const y = 110 - ((pt.newRating - minR) / span) * 90;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ");

        return (
          <div className="space-y-5">
            <div>
              <div className="font-pixel text-[9px] text-acm-dark">CHAPTER · OFFICIAL ROUNDS</div>
              <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">THE RATING ROLLERCOASTER</h2>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <BigStat label="RATED ROUNDS" value={String(p.cf.ratedContests)} sub="official CF" />
              <BigStat
                label="NET DELTA"
                value={`${(p.cf.ratingDelta ?? 0) >= 0 ? "+" : ""}${p.cf.ratingDelta ?? 0}`}
                sub={`${p.cf.ratingStart ?? "—"} → ${p.cf.ratingEnd ?? "—"}`}
              />
              <BigStat label={`${p.year} PEAK`} value={String(p.cf.ratingPeak ?? "—")} sub={p.cf.rank ?? ""} />
              <BigStat
                label="BEST RANK"
                value={p.cf.bestRank ? `#${p.cf.bestRank.rank}` : "—"}
                sub={p.cf.bestRank?.contestName.slice(0, 22) ?? ""}
              />
            </div>

            {pts.length >= 2 && (
              <div className="border-2 border-line bg-console p-4">
                <svg viewBox="0 0 300 125" className="h-36 w-full" aria-label="Rating timeline">
                  <polyline fill="none" stroke="#3ddc5f" strokeWidth="3" points={svgPoints} />
                  {pts.map((pt, i) => {
                    const x = 20 + (i / (pts.length - 1)) * 260;
                    const y = 110 - ((pt.newRating - minR) / span) * 90;
                    return <circle key={pt.contestId} cx={x} cy={y} r="3.5" fill={pt.delta >= 0 ? "#f2b134" : "#d7263d"} />;
                  })}
                </svg>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              {p.cf.biggestGain && (
                <div className="border-2 border-line bg-phosphor/20 p-3 text-xs">
                  <div className="font-pixel text-[8px] text-title">🚀 BIGGEST GAIN</div>
                  <div className="mt-1 font-pixel text-sm text-title">+{p.cf.biggestGain.delta}</div>
                  <div className="text-ink/80">{p.cf.biggestGain.contestName}</div>
                </div>
              )}
              {p.cf.rankUps.length > 0 && (
                <div className="border-2 border-line bg-amber/25 p-3 text-xs">
                  <div className="font-pixel text-[8px] text-title">▲ RANK-UPS THIS YEAR</div>
                  <ul className="mt-1 space-y-0.5 font-bold">
                    {p.cf.rankUps.map((r, i) => (
                      <li key={i}>
                        {r.from} → {r.to} ({r.rating})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        );
      }

      case "arena":
        return p.arena.isArenaActive ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-signal">CHAPTER · PXL ARENA CHRONICLES</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">BATTLES, QUESTS &amp; STREAKS</h2>
              </div>
              <WrappedPxl costume="knight" mood="wow" size={68} />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <BigStat label="GIT GUD GP" value={p.arena.gpEarned.toLocaleString()} sub={`${p.arena.questsSolved} quests · ${p.arena.questsRerolls} rerolls`} />
              <BigStat label="1v1 DUELS" value={`${p.arena.duelWins}W-${p.arena.duelLosses}L`} sub={`Elo ${p.arena.duelRating}`} />
              <BigStat label="DAILY GUD" value={String(p.arena.dailySolves)} sub={`${p.arena.dailyFirstBloods} First Bloods`} />
              <BigStat label="HIIT DAYS" value={String(p.arena.hiitDaysSolved)} sub={`${p.arena.badgesUnlocked} badges unlocked`} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {p.arena.arenaRating && p.arena.arenaRating.eventsPlayed > 0 && (
                <div
                  className={`border-2 border-line bg-acm/10 p-3.5 text-xs ${
                    (Boolean(p.arena.topRival) ? 1 : 0) + (p.arena.questsRerolls >= 5 ? 1 : 0) !== 1
                      ? "sm:col-span-2"
                      : ""
                  }`}
                >
                  <div className="font-pixel text-[8px] text-acm-dark">◆ PXL ARENA RATING</div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-2">
                    <span className="font-pixel text-sm text-title">
                      Peak {p.arena.arenaRating.peakRating} ({p.arena.arenaRating.peakTier})
                    </span>
                    <span className="font-mono text-xs font-semibold text-ink/80">
                      {p.arena.arenaRating.netGain >= 0
                        ? `+${p.arena.arenaRating.netGain}`
                        : `−${Math.abs(p.arena.arenaRating.netGain)}`}{" "}
                      net · {p.arena.arenaRating.eventsPlayed} event{p.arena.arenaRating.eventsPlayed === 1 ? "" : "s"}
                    </span>
                  </div>
                  {p.arena.arenaRating.bestMascotClass && (
                    <div className="mt-1 text-ink/80">
                      Best mascot class: <strong>{p.arena.arenaRating.bestMascotClass.name}</strong> (Performance{" "}
                      {p.arena.arenaRating.bestMascotClass.bestPerformance} · #
                      {p.arena.arenaRating.bestMascotClass.bestRank})
                    </div>
                  )}
                </div>
              )}
              {p.arena.topRival && (
                <div className="border-2 border-line bg-signal/10 p-3.5 text-xs">
                  <div className="font-pixel text-[8px] text-signal">⚔ CERTIFIED ARENA RIVAL</div>
                  <div className="mt-1 font-pixel text-sm text-title">@{p.arena.topRival.handle}</div>
                  <div className="mt-0.5 text-ink/80">
                    {p.arena.topRival.played} head-to-head duels ({p.arena.topRival.wins}W – {p.arena.topRival.losses}L)
                  </div>
                </div>
              )}
              {p.arena.questsRerolls >= 5 && (
                <div className="border-2 border-line bg-amber/20 p-3.5 text-xs">
                  <div className="font-pixel text-[8px] text-title">🎲 REROLL CONFESSIONAL</div>
                  <div className="mt-1 text-sm font-bold text-title">
                    You rerolled {p.arena.questsRerolls} Gitguds. We won&apos;t tell.
                  </div>
                  <div className="text-ink/75">Best quest combo: ×{p.arena.bestQuestCombo}</div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-acm-dark">CHAPTER · WELCOME TO PXL ARENA</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">YOUR {p.year + 1} PLAYGROUND AWAITS</h2>
              </div>
              <WrappedPxl costume="spring" mood="happy" size={72} />
            </div>
            <p className="text-sm text-ink/85">
              You already crushed it on Codeforces — next year, unlock the full PXL Arena experience! Challenge friends to 1v1 CPC duels, snipe midnight Daily Gud First Bloods, climb HIIT streaks, and earn GP for 110+ shop cosmetics.
            </p>
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <Link href="/daily" className="border-2 border-line bg-surface p-3 hover:bg-sky/30">
                <div className="font-pixel text-[9px] text-title">▶ DAILY GUD</div>
                <p className="mt-1 text-ink/75">4 fresh problems every midnight Amman.</p>
              </Link>
              <Link href="/duels" className="border-2 border-line bg-surface p-3 hover:bg-sky/30">
                <div className="font-pixel text-[9px] text-title">⚔ 1v1 DUELS</div>
                <p className="mt-1 text-ink/75">Race a PSUT friend on a fresh problem.</p>
              </Link>
              <Link href="/gitgud" className="border-2 border-line bg-surface p-3 hover:bg-sky/30">
                <div className="font-pixel text-[9px] text-title">★ GIT GUD</div>
                <p className="mt-1 text-ink/75">Build combos &amp; unlock shop cosmetics.</p>
              </Link>
            </div>
          </div>
        );

      case "discord":
        if (!p.discord) return null;
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-grape">CHAPTER · PSUT DISCORD × ARENA</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">
                  {p.talkToSolve?.title ?? "SERVER REGULAR"}
                </h2>
                {p.talkToSolve && <p className="mt-1 text-sm text-ink/80">{p.talkToSolve.blurb}</p>}
              </div>
              <WrappedPxl costume={p.discord.legacyBotCommands > 0 ? "retro" : "silly"} mood="happy" size={68} />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <BigStat label="MESSAGES" value={p.discord.messageCount.toLocaleString()} sub={`${p.discord.activeDays} active days`} />
              <BigStat label="REACTIONS" value={p.discord.reactionsReceived.toLocaleString()} sub={p.discord.topEmoji ? `Top: ${p.discord.topEmoji}` : "earned"} />
              <BigStat label="REPLIES TO YOU" value={p.discord.repliesReceived.toLocaleString()} sub="conversation starter" />
              <BigStat label="CHAT STREAK" value={`${p.discord.longestStreak}d`} sub={`${p.discord.attachmentCount} imgs/memes`} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {p.discord.replyPartners.length > 0 && (
                <div className="border-2 border-line bg-surface p-3.5 text-xs">
                  <div className="font-pixel text-[8px] text-title">🤝 YOUR TOP DISCORD SQUAD</div>
                  <ol className="mt-2 space-y-1.5">
                    {p.discord.replyPartners.slice(0, 3).map((rp, i) => (
                      <li key={rp.discordId} className="flex justify-between">
                        <span>
                          {i + 1}. <strong>{rp.handle ? `@${rp.handle}` : rp.username}</strong>
                        </span>
                        <span className="text-ink/70">{rp.count} replies</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="space-y-3">
                {p.discord.topChannel && (
                  <div className="border-2 border-line bg-surface p-3 text-xs">
                    <div className="font-pixel text-[8px] text-acm-dark">🏠 HOME CHANNEL</div>
                    <div className="mt-1 font-bold text-title">
                      #{p.discord.topChannel.name} ({p.discord.topChannel.pct}% of your messages)
                    </div>
                  </div>
                )}
                {p.discord.topMessageUrl && (
                  <div className="border-2 border-line bg-amber/20 p-3 text-xs">
                    <div className="font-pixel text-[8px] text-title">💥 BANGER OF THE YEAR</div>
                    <div className="mt-1">
                      <strong>{p.discord.topMessageReactions} reactions</strong> in #{p.discord.topMessageChannel} —{" "}
                      <a href={p.discord.topMessageUrl} target="_blank" rel="noreferrer" className="font-bold underline text-acm-dark">
                        Jump to message ↗
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {p.discord.botInsights?.chatVibes && (
              <div className="space-y-2.5 border-2 border-line bg-grape/10 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-pixel text-[8px] text-grape">
                    {p.discord.botInsights.chatVibes.styleBadge.icon} CHAT VIBE: {p.discord.botInsights.chatVibes.styleBadge.title}
                  </div>
                  <span className="border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-bold">
                    {p.discord.botInsights.chatVibes.wordCount.toLocaleString()} words ({p.discord.botInsights.chatVibes.novelPct}% of a novel)
                  </span>
                </div>
                <p className="text-ink/85">{p.discord.botInsights.chatVibes.styleBadge.detail}</p>
                <div className="flex flex-wrap gap-1.5">
                  {p.discord.botInsights.chatVibes.laughs > 0 && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      😂 <strong>{p.discord.botInsights.chatVibes.laughs}</strong> laughs
                    </span>
                  )}
                  {p.discord.botInsights.chatVibes.codeBlocks > 0 && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      💻 <strong>{p.discord.botInsights.chatVibes.codeBlocks}</strong> code blocks
                    </span>
                  )}
                  {p.discord.botInsights.chatVibes.allCapsHype > 0 && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      📣 <strong>{p.discord.botInsights.chatVibes.allCapsHype}</strong> ALL-CAPS hype
                    </span>
                  )}
                  {(p.discord.botInsights.chatVibes.waRants > 0 || p.discord.botInsights.chatVibes.acHype > 0) && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      🔥 {p.discord.botInsights.chatVibes.waRants} WA vents · 🚀 {p.discord.botInsights.chatVibes.acHype} AC hype
                    </span>
                  )}
                  {p.discord.botInsights.chatVibes.caffeineTalk > 0 && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      ☕ <strong>{p.discord.botInsights.chatVibes.caffeineTalk}</strong> coffee / 3 AM talks
                    </span>
                  )}
                  {p.discord.botInsights.chatVibes.ggCount > 0 && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      🤝 <strong>{p.discord.botInsights.chatVibes.ggCount}×</strong> gg
                    </span>
                  )}
                  {p.discord.botInsights.chatVibes.questions > 0 && (
                    <span className="border border-line bg-surface px-2 py-0.5">
                      ❓ <strong>{p.discord.botInsights.chatVibes.questions}</strong> questions
                    </span>
                  )}
                  {p.discord.botInsights.chatVibes.topSentEmoji && (
                    <span className="border border-line bg-amber/20 px-2 py-0.5 font-mono">
                      Fav emote: {p.discord.botInsights.chatVibes.topSentEmoji.emoji} ×{p.discord.botInsights.chatVibes.topSentEmoji.count}
                    </span>
                  )}
                </div>
              </div>
            )}

            {p.discord.legacyBotCommands > 0 && (
              <div className="border-2 border-line bg-console p-3.5 text-xs text-glow">
                <div className="font-pixel text-[8px] text-phosphor">📼 OG ERA BRIDGER — LEGACY TLE BOT</div>
                <p className="mt-1 font-term text-lg">
                  &gt; You fired <strong>{p.discord.legacyBotCommands}</strong> commands on the old TLE bot
                  {p.discord.legacyBotNogudCount > 0 ? ` (including ${p.discord.legacyBotNogudCount}× ;nogud 👀)` : ""} before leveling up to PXL Arena!
                </p>
              </div>
            )}
          </div>
        );

      case "bot-lore": {
        const bi = p.discord?.botInsights;
        if (!p.discord || !bi) return null;
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-acm-dark">CHAPTER · TLE BOT ARCHIVES</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">
                  {p.discord.legacyBotCommands.toLocaleString()} BOT COMMANDS FIRED
                </h2>
                <p className="mt-1 text-sm text-ink/80">
                  Your GitGud psychology, fun command habits &amp; PXL Christmas Farewell lore.
                </p>
              </div>
              <WrappedPxl costume={bi.farewell.total > 0 ? "christmas" : "retro"} mood="happy" size={72} />
            </div>

            {bi.signatureCommand && (
              <div className="border-2 border-line bg-grape/15 p-3.5">
                <div className="font-pixel text-[8px] text-grape">✦ YOUR SIGNATURE COMMAND</div>
                <p className="mt-1 font-term text-xl text-ink">
                  <strong className="font-pixel text-xs text-title">{bi.signatureCommand.cmd}</strong> — used{" "}
                  <strong>{bi.signatureCommand.count}×</strong> ({bi.signatureCommand.lift}× more than the server average!)
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <BigStat
                label="GITGUD FOLLOW-THROUGH"
                value={bi.followThroughPct !== null ? `${bi.followThroughPct}%` : "—"}
                sub={`${bi.gotgudCount} ;gotgud · ${bi.nogudCount} ;nogud`}
              />
              <BigStat
                label="AVG ;GITGUD DELTA"
                value={bi.avgGitgudDelta !== null ? `${bi.avgGitgudDelta >= 0 ? "+" : ""}${bi.avgGitgudDelta}` : "—"}
                sub={
                  bi.avgGitgudDelta !== null
                    ? bi.avgGitgudDelta >= 200
                      ? "certified ego lifter"
                      : bi.avgGitgudDelta <= 0
                        ? "comfort zone camper"
                        : "sweet-spot grinder"
                    : "no explicit deltas"
                }
              />
              <BigStat
                label="BOARD CHECKS"
                value={bi.leaderboardChecks.toLocaleString()}
                sub=";dgg / ;wgg / ;mgg / ;*fair"
              />
              <BigStat label="ORACLE CALLS" value={`${bi.oracleCount}×`} sub=";ask & ;no life decisions" />
              <BigStat label="PRIZE HUNTER" value={`${bi.prizeHunterCount}×`} sub="asked ;where for prizes" />
              <BigStat
                label="MOST STALKED"
                value={bi.topStalked ? bi.topStalked.target : "—"}
                sub={
                  bi.topStalked
                    ? bi.topStalked.isSelf
                      ? `self-stalked ${bi.topStalked.count}×!`
                      : `stalked ${bi.topStalked.count}×`
                    : "no ;stalk calls"
                }
              />
            </div>

            {bi.topCommands.length > 0 && (
              <div className="border-2 border-line bg-console p-3.5 text-glow">
                <div className="mb-2 font-pixel text-[8px] text-phosphor">📼 YOUR TOP TLE COMMANDS</div>
                <div className="flex flex-wrap gap-2">
                  {bi.topCommands.map((c) => (
                    <span key={c.cmd} className="border border-phosphor/60 bg-ink/40 px-2.5 py-1 font-term text-lg text-phosphor">
                      {c.cmd} <strong>×{c.count}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {bi.farewell.total > 0 && (
              <div className="flex flex-wrap items-center gap-3 border-2 border-line bg-phosphor/20 p-3.5">
                <WrappedPxl costume="christmas" mood="happy" size={48} />
                <div className="min-w-48 flex-1">
                  <div className="font-pixel text-[8px] text-title">🎄 PXL CHRISTMAS FAREWELL CHAPTER</div>
                  <p className="mt-1 font-term text-lg text-ink">
                    &gt; {bi.farewell.signed ? "Signed PXL's going-away card! " : ""}
                    {bi.farewell.gifts > 0 ? `Gave ${bi.farewell.gifts} parting ;gift${bi.farewell.gifts === 1 ? "" : "s"}. ` : ""}
                    {bi.farewell.stayBribes > 0 ? `Bribed PXL to ;stay ${bi.farewell.stayBribes}×. ` : ""}
                    {bi.farewell.checks > 0 ? `Tracked PXL / ;whereispxl ${bi.farewell.checks}×.` : ""}
                  </p>
                </div>
              </div>
            )}
          </div>
        );
      }

      case "pets": {
        const pets = p.discord?.botInsights?.pets;
        if (!p.discord || !pets || (pets.posts === 0 && (pets.hypeComments ?? 0) < 3)) return null;
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-signal">CHAPTER · #PETS CHANNEL 🐾</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">
                  {pets.posts > 0 ? "OFFICIAL PET TAX REPORT" : "CERTIFIED PET HYPE SQUAD"}
                </h2>
                <p className="mt-1 text-sm text-ink/80">
                  Keeping the server&apos;s serotonin levels in O(1) peak condition.
                </p>
              </div>
              <WrappedPxl costume="spring" mood="wow" size={72} />
            </div>

            {pets.topSpecies && (
              <div className="border-2 border-line bg-phosphor/20 px-3.5 py-2.5 text-xs">
                <span className="font-pixel text-[8px] text-title">
                  {pets.topSpecies.icon} {pets.topSpecies.label.toUpperCase()}
                </span>
                <span className="ml-2 text-ink/80">
                  ({pets.topSpecies.count} tagged drop{pets.topSpecies.count === 1 ? "" : "s"})
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {pets.posts > 0 ? (
                <>
                  <BigStat label="PET TAX PAID" value={`${pets.posts} posts`} sub={`${pets.media} photos & videos`} />
                  <BigStat label="TOTAL AWWS" value={pets.reactions.toLocaleString()} sub="reactions received" />
                  <BigStat
                    label={(pets.hypeComments ?? 0) > 0 ? "HYPE COMMENTS" : "TOP REACTION"}
                    value={(pets.hypeComments ?? 0) > 0 ? `${pets.hypeComments}×` : (pets.topEmoji ?? "❤️")}
                    sub={(pets.hypeComments ?? 0) > 0 ? "cheering other pets" : "most loved emoji"}
                  />
                </>
              ) : (
                <>
                  <BigStat label="HYPE COMMENTS" value={`${pets.hypeComments ?? 0}×`} sub="awws & cheers in #pets" />
                  <BigStat label="PET TAX STATUS" value="VIP FAN" sub="official #pets cheerleader" />
                  <BigStat label="SEROTONIN BOOST" value="+15 ELO" sub="guaranteed by PXL" />
                </>
              )}
            </div>

            {pets.moods && (pets.moods.sleepy > 0 || pets.moods.chaotic > 0 || pets.moods.chonk > 0) && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-pixel text-[8px] text-ink/70">DETECTED PET VIBES:</span>
                {pets.moods.sleepy > 0 && <span className="border border-line bg-surface px-2 py-0.5">😴 Sleepy ×{pets.moods.sleepy}</span>}
                {pets.moods.chaotic > 0 && <span className="border border-line bg-surface px-2 py-0.5">😈 Chaotic ×{pets.moods.chaotic}</span>}
                {pets.moods.chonk > 0 && <span className="border border-line bg-surface px-2 py-0.5">🍞 Loaf/Chonk ×{pets.moods.chonk}</span>}
              </div>
            )}

            {pets.topPost && (
              <div className="border-2 border-line bg-amber/20 p-4">
                <div className="font-pixel text-[8px] text-title">🏆 YOUR MOST-LOVED PET POST</div>
                <p className="mt-1.5 font-term text-xl text-ink">
                  &gt; <strong>{pets.topPost.reactions} reactions</strong> {pets.topPost.topEmoji ?? "❤️"} ·{" "}
                  {pets.topPost.at.slice(0, 10)} ({pets.topPost.attachmentCount} media) —{" "}
                  <a href={pets.topPost.url} target="_blank" rel="noreferrer" className="font-bold text-acm-dark underline">
                    Jump to post ↗
                  </a>
                </p>
              </div>
            )}
          </div>
        );
      }

      case "impact":
        return (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-grape">CHAPTER · MENTORSHIP &amp; LEARNING</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">
                  {p.arena.lecturesTaught > 0 || p.arena.traineesCoached > 0 ? "LIFTING THE CHAPTER" : "GROWING WITH PSUT"}
                </h2>
              </div>
              <WrappedPxl costume="sensei" mood="happy" size={68} />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {p.arena.lecturesTaught > 0 && <BigStat label="LECTURES TAUGHT" value={String(p.arena.lecturesTaught)} sub="trainer impact" />}
              {p.arena.traineesCoached > 0 && (
                <BigStat
                  label="TRAINEES COACHED"
                  value={String(p.arena.traineesCoached)}
                  sub={p.arena.traineesRatingGain > 0 ? `+${p.arena.traineesRatingGain} combined gain` : "mentorship"}
                />
              )}
              {p.arena.lecturesDone > 0 && <BigStat label="LECTURES DONE" value={String(p.arena.lecturesDone)} sub="training track" />}
              {p.arena.coachStudyMin > 0 && (
                <BigStat label="STUDY SESSIONS" value={`${Math.round(p.arena.coachStudyMin / 60)}h`} sub={`${p.arena.coachStudyMin} mins logged`} />
              )}
            </div>
          </div>
        );

      case "card": {
        const activeTheme = getCardTheme(cardTheme);
        const storyHref = `/api/wrapped/${p.year}/card?handle=${encodeURIComponent(p.handle)}&format=story&costume=${cardCostume}&theme=${cardTheme}&download=1`;
        const ogHref = `/api/wrapped/${p.year}/card?handle=${encodeURIComponent(p.handle)}&format=og&costume=${cardCostume}&theme=${cardTheme}&download=1`;
        return (
          <div className="space-y-6">
            {/* Collectible Pixel Trading Card — Live Preview Matching Exported PNG */}
            <div
              className="border-4 p-5 shadow-[6px_6px_0_0_var(--color-shadow)] transition-colors sm:p-7"
              style={{
                backgroundColor: activeTheme.panelBg,
                borderColor: activeTheme.border,
                color: activeTheme.panelInk,
              }}
            >
              <div
                className="flex flex-wrap items-center justify-between gap-3 border-b-2 pb-3"
                style={{ borderColor: activeTheme.border }}
              >
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 border border-line bg-signal" />
                  <span className="inline-block h-2.5 w-2.5 border border-line bg-amber" />
                  <span className="inline-block h-2.5 w-2.5 border border-line bg-phosphor" />
                  <span className="ml-1 font-pixel text-[9px]" style={{ color: activeTheme.accent }}>
                    PXL REWIND {p.year} · TRADING CARD
                  </span>
                </div>
                <span
                  className="border-2 border-line px-2 py-0.5 font-pixel text-[8px]"
                  style={{ backgroundColor: activeTheme.accent, color: activeTheme.accentInk }}
                >
                  {p.handle.toUpperCase()}_{p.year}.SAV
                </span>
              </div>

              {p.championTitles.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {p.championTitles.map((ct) => (
                    <span key={ct} className="border-2 border-line bg-amber px-2.5 py-1 font-pixel text-[8px] text-ink">
                      👑 {p.year} CHAMPION · {ct}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-5 flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span
                      className="font-pixel text-xl sm:text-2xl"
                      style={{
                        color:
                          activeTheme.id === "navy"
                            ? rankInk(p.cf.rating)
                            : rankInk(p.cf.rating) === "var(--color-ink)"
                              ? activeTheme.panelInk
                              : rankInk(p.cf.rating),
                      }}
                    >
                      {p.handle}
                    </span>
                    {p.cf.rating && (
                      <span className="font-term text-xl" style={{ color: activeTheme.panelMuted }}>
                        ({p.cf.rating})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className={`inline-block border-2 border-line px-3 py-1 font-pixel text-[10px] ${ACCENT_BG[p.archetype.accent] ?? "bg-acm text-white"}`}>
                      {p.archetype.icon} {p.archetype.title}
                    </div>
                    {p.codingTwin && (
                      <span
                        className="border-2 px-2.5 py-1 font-pixel text-[8px]"
                        style={{
                          backgroundColor: activeTheme.tileBg,
                          borderColor: activeTheme.border,
                          color: activeTheme.tileInk,
                        }}
                      >
                        👯 TWIN: @{p.codingTwin.handle} ({p.codingTwin.matchPct}%)
                      </span>
                    )}
                  </div>
                  <p className="max-w-md font-term text-xl" style={{ color: activeTheme.panelMuted }}>
                    &ldquo;{p.archetype.tagline}&rdquo;
                  </p>
                  <p className="max-w-md text-xs opacity-80">{p.archetype.description}</p>
                </div>
                <div
                  className="flex shrink-0 flex-col items-center self-center border-2 px-3 py-2 sm:self-auto"
                  style={{ backgroundColor: activeTheme.tileBg, borderColor: activeTheme.border }}
                >
                  <WrappedPxl costume={cardCostume} mood={cardCostume === "silly" ? "silly" : p.archetype.pxlMood} size={104} />
                  <span className="mt-1 font-pixel text-[7px]" style={{ color: activeTheme.tileLabel }}>
                    PXL · {cardCostume.toUpperCase()}
                  </span>
                </div>
              </div>

              {/* Interactive Card Theme + Dress-Up PXL Wardrobe (baked into PNG downloads!) */}
              <div
                className="mt-5 space-y-3 border-2 p-3"
                style={{ backgroundColor: activeTheme.tileBg, borderColor: activeTheme.border }}
              >
                <div>
                  <div className="mb-1.5 font-pixel text-[7px]" style={{ color: activeTheme.tileLabel }}>
                    🎨 CARD THEME (BAKED INTO YOUR PNG DOWNLOAD)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CARD_THEMES.map((th) => (
                      <button
                        key={th.id}
                        type="button"
                        onClick={() => setCardTheme(th.id)}
                        className="cursor-pointer border-2 px-2.5 py-1 text-[11px] font-bold transition-transform hover:-translate-y-0.5"
                        style={{
                          backgroundColor: cardTheme === th.id ? th.accent : th.panelBg,
                          borderColor: cardTheme === th.id ? "#ffffff" : th.border,
                          color: cardTheme === th.id ? th.accentInk : th.panelInk,
                        }}
                      >
                        {th.icon} {th.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 font-pixel text-[7px]" style={{ color: activeTheme.tileLabel }}>
                    🎭 DRESS UP YOUR PXL (12 COSTUMES · BAKED INTO PNG)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PXL_COSTUMES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setCardCostume(c.id)}
                        className="cursor-pointer border-2 px-2 py-1 text-[11px] transition-colors"
                        style={{
                          backgroundColor: cardCostume === c.id ? activeTheme.accent : activeTheme.panelBg,
                          borderColor: cardCostume === c.id ? activeTheme.accent : activeTheme.border,
                          color: cardCostume === c.id ? activeTheme.accentInk : activeTheme.panelInk,
                          fontWeight: cardCostume === c.id ? 700 : 400,
                        }}
                      >
                        {c.icon} {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {p.insights.length > 0 && (
                <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {p.insights.map((ins) => (
                    <div
                      key={ins.label}
                      className="border-2 p-2.5 text-xs"
                      style={{ backgroundColor: activeTheme.tileBg, borderColor: activeTheme.border }}
                    >
                      <div className="font-pixel text-[7px]" style={{ color: activeTheme.tileLabel }}>
                        {ins.icon} {ins.label.toUpperCase()}
                      </div>
                      <div className="mt-1 font-bold" style={{ color: activeTheme.tileInk }}>
                        {ins.value}
                      </div>
                      <div className="truncate text-[11px]" style={{ color: activeTheme.panelMuted }}>
                        {ins.detail}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Share & Download Actions */}
              <div
                className="mt-6 flex flex-wrap items-center gap-2.5 border-t-2 pt-4"
                style={{ borderColor: activeTheme.border }}
              >
                <a href={storyHref} className="btn bg-phosphor text-ink">
                  ⬇ DOWNLOAD STORY PNG (9:16)
                </a>
                <a href={ogHref} className="btn bg-acm text-white">
                  ⬇ DOWNLOAD CARD (16:9)
                </a>
                <CopyButton text={shareUrl} label="COPY SHARE LINK" />
              </div>

              {/* Share to Discord: Full Overview OR Any Specific Metric — Live PXL-Themed Embed Preview */}
              <div
                className="mt-4 space-y-3 border-2 p-3.5"
                style={{ backgroundColor: activeTheme.tileBg, borderColor: activeTheme.border }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-pixel text-[8px]" style={{ color: activeTheme.accent }}>
                    📣 SHARE TO DISCORD · PXL-THEMED EMBED
                  </span>
                  <span className="text-[11px]" style={{ color: activeTheme.panelMuted }}>
                    {shareKinds.find((k) => k.id === shareKind)?.hint}
                  </span>
                </div>

                {/* Metric Selector Pills */}
                <div className="flex flex-wrap gap-1.5">
                  {shareKinds.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setShareKind(opt.id)}
                      className="cursor-pointer border-2 px-2.5 py-1 text-[11px] transition-colors"
                      style={{
                        backgroundColor: shareKind === opt.id ? activeTheme.accent : activeTheme.panelBg,
                        borderColor: shareKind === opt.id ? activeTheme.accent : activeTheme.border,
                        color: shareKind === opt.id ? activeTheme.accentInk : activeTheme.panelInk,
                        fontWeight: shareKind === opt.id ? 700 : 400,
                      }}
                    >
                      {opt.icon} {opt.label}
                    </button>
                  ))}
                </div>

                {/* Live Discord Embed Preview */}
                <div
                  className="rounded-sm border border-[#1e1f22] bg-[#2b2d31] p-3.5 text-xs text-[#dbdee1]"
                  style={{ borderLeft: `4px solid ${activeTheme.accent}` }}
                >
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-bold text-white">PXL Bot</span>
                    <span className="rounded bg-[#5865f2] px-1.5 py-0.5 text-[9px] font-bold text-white">APP</span>
                    <span className="text-[#949ba4]">#arena · Live Embed Preview</span>
                  </div>
                  <div className="mt-2 font-bold text-[#00a8fc]">
                    {discordPreviewEmbed.title.replace(/\\([\\*_~`|>#\-[\]()])/g, "$1")}
                  </div>
                  <div className="mt-1 text-[11px] text-[#b5bac1]">
                    {discordPreviewEmbed.description.replace(/^>\s*/, "").replace(/[*_`]/g, "")}
                  </div>
                  <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                    {discordPreviewEmbed.fields.slice(0, 3).map((f) => (
                      <div key={f.name} className="rounded bg-[#1e1f22]/70 p-2">
                        <div className="text-[10px] font-bold text-[#949ba4]">{f.name}</div>
                        <div className="mt-0.5 text-[11px] text-white">
                          {f.value.replace(/[*_`]/g, "").replace(/\\([\\*_~`|>#\-[\]()])/g, "$1")}
                        </div>
                      </div>
                    ))}
                  </div>
                  {/* Embedded PXL Card Thumbnail Preview */}
                  <div
                    className="mt-2.5 flex items-center justify-between gap-3 border-2 p-2.5"
                    style={{
                      backgroundColor: activeTheme.panelBg,
                      borderColor: activeTheme.border,
                      color: activeTheme.panelInk,
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-pixel text-[7px]" style={{ color: activeTheme.accent }}>
                        ATTACHED 16:9 PNG · {activeTheme.label.toUpperCase()}
                      </div>
                      <div className="mt-0.5 truncate font-pixel text-[9px]">
                        @{p.handle} · {shareKinds.find((k) => k.id === shareKind)?.label.toUpperCase()}
                      </div>
                    </div>
                    <WrappedPxl costume={cardCostume} mood={cardCostume === "silly" ? "silly" : p.archetype.pxlMood} size={42} animate={false} />
                  </div>
                  <div className="mt-2 text-[10px] text-[#949ba4]">{discordPreviewEmbed.footer.text}</div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {isOwner && isPublic && (
                    <form action={discordShareAction} className="inline-flex items-center gap-2">
                      <input type="hidden" name="year" value={p.year} />
                      <input type="hidden" name="kind" value={shareKind} />
                      <input type="hidden" name="costume" value={cardCostume} />
                      <input type="hidden" name="theme" value={cardTheme} />
                      <SubmitButton className="btn bg-grape text-white" pendingText="POSTING TO #ARENA…">
                        📣 POST {shareKind === "overview" ? "OVERVIEW" : shareKinds.find((k) => k.id === shareKind)?.label.toUpperCase()} TO #ARENA
                      </SubmitButton>
                    </form>
                  )}
                  <a
                    href={`/api/wrapped/${p.year}/card?handle=${encodeURIComponent(p.handle)}&format=og&kind=${shareKind}&costume=${cardCostume}&theme=${cardTheme}&download=1`}
                    className="btn bg-phosphor text-ink"
                  >
                    ⬇ DOWNLOAD THIS PNG
                  </a>
                  <CopyButton text={discordCopyText} label="COPY DISCORD POST" />
                  {isOwner && !isPublic && (
                    <span className="text-[11px] text-amber">Switch card to Shareable below to post to #arena.</span>
                  )}
                </div>
                {isOwner && <FormResult state={discordShareState} />}
              </div>
            </div>

            {/* Owner Controls: 2027 Goal Pledge, Privacy & Refresh */}
            {isOwner && (
              <div className="grid gap-4 md:grid-cols-2">
                <Window title={`GOAL_PLEDGE_${p.year + 1}.EXE`}>
                  <form action={pledgeAction} className="space-y-3">
                    <input type="hidden" name="year" value={p.year} />
                    <p className="text-xs text-ink/80">
                      Lock in your {p.year + 1} goal — next year&apos;s PXL Rewind will check how you did!
                    </p>
                    <select name="pledge" defaultValue={goalPledge ?? ""} className="field w-full text-xs">
                      <option value="">Pick a {p.year + 1} goal…</option>
                      {GOAL_PLEDGES.map((g) => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                    <SubmitButton className="btn bg-acm text-white" pendingText="SAVING…">SAVE {p.year + 1} GOAL</SubmitButton>
                    <FormResult state={pledgeState} />
                  </form>
                </Window>

                <Window title="SHARING_&_SYNC.CFG">
                  <div className="space-y-3 text-xs">
                    <form action={publicAction} className="flex flex-wrap items-center justify-between gap-2">
                      <input type="hidden" name="year" value={p.year} />
                      <input type="hidden" name="isPublic" value={isPublic ? "0" : "1"} />
                      <span>
                        Card visibility: <strong>{isPublic ? "Public (shareable link)" : "Private (only you)"}</strong>
                      </span>
                      <SubmitButton pendingText="UPDATING…">{isPublic ? "MAKE PRIVATE" : "MAKE SHAREABLE"}</SubmitButton>
                    </form>
                    <FormResult state={publicState} />

                    <form action={refreshAction} className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/10 pt-3">
                      <input type="hidden" name="year" value={p.year} />
                      <span className="text-ink/75">Just linked Discord or solved more?</span>
                      <SubmitButton pendingText="REFRESHING…">↻ REFRESH MY DATA</SubmitButton>
                    </form>
                    <FormResult state={refreshState} />
                  </div>
                </Window>
              </div>
            )}
          </div>
        );
      }

      case "recs":
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[9px] text-phosphor">FINALE · PXL&apos;S {p.year + 1} PICKS FOR YOU</div>
                <h2 className="mt-1 font-pixel text-base text-title sm:text-lg">READY FOR YOUR NEXT LEVEL?</h2>
              </div>
              <WrappedPxl costume="spring" mood="happy" size={68} />
            </div>

            <ArenaRecommendationsGrid
              items={recommendations}
              heading={`TAILORED FOR @${p.handle.toUpperCase()}`}
              sub="Based on your year, here are the highest-impact Arena features to try next:"
            />

            {/* Impossible-to-miss Global Rewind Portal Banner */}
            <div className="crt border-4 border-phosphor p-5 shadow-[6px_6px_0_0_var(--color-shadow)] sm:p-6">
              <div className="relative z-10 flex flex-col items-center justify-between gap-4 sm:flex-row">
                <div className="flex items-center gap-4">
                  <div className="shrink-0">
                    <WrappedPxl costume="champion" mood="wow" size={76} />
                  </div>
                  <div className="space-y-1">
                    <div className="font-pixel text-[8px] text-amber">🏆 NEXT STOP · CLUB-WIDE REPLAY</div>
                    <div className="font-pixel text-sm text-paper sm:text-base">
                      SEE HOW ALL OF PSUT DID IN {p.year}!
                    </div>
                    <p className="font-term text-lg text-glow">
                      PXL Champions Hall of Fame, Batch Wars, CP-31 Sheet, Coding Twins &amp; Discord #pets.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {!summaryMode && isFirstRun ? (
                    <button type="button" onClick={continueToGlobal} className="btn bg-phosphor text-ink">
                      🏆 GO TO GLOBAL REWIND →
                    </button>
                  ) : (
                    <Link href={`/wrapped/${p.year}`} className="btn bg-phosphor text-ink">
                      🏆 GO TO GLOBAL REWIND →
                    </Link>
                  )}
                  {!summaryMode && (
                    <button type="button" onClick={openFullPage} className="btn bg-acm text-white">
                      ▤ VIEW MY FULL PAGE
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  const pxlQuoteFor = (slideId: string): { quote: string; tone: "acm" | "phosphor" | "amber" | "grape" | "signal" } | null => {
    switch (slideId) {
      case "overview":
        return {
          tone: "phosphor",
          quote:
            p.cf.uniqueSolves >= 150
              ? `${p.cf.uniqueSolves} solves?! Your keyboard deserves a vacation — and you deserve a standing ovation.`
              : p.cf.uniqueSolves >= 30
                ? `${p.cf.uniqueSolves} green verdicts in the bank! Consistency beats cramming every single time.`
                : `Every Grandmaster started with solve #1. You're officially on the board — ${p.year + 1} is your breakout arc!`,
        };
      case "clock":
        return {
          tone: "amber",
          quote:
            p.clockArchetype.peakHour < 5
              ? "Who needs 8 hours of sleep when you can debug a segment tree at 2 AM Amman? (Seriously though, hydrate!)"
              : "Locked in at peak hours — your brain's internal cron job is dialed in.",
        };
      case "boss":
        return {
          tone: "signal",
          quote: p.cf.mostPersistent
            ? `${p.cf.mostPersistent.wrongAttempts} Wrong Answers and you STILL came back for the AC. That grit is unstoppable.`
            : "Red verdicts are just the judge giving you free character development.",
        };
      case "arsenal":
        return {
          tone: "acm",
          quote: p.cf.topTags[0]
            ? `You and #${p.cf.topTags[0].tag} were practically inseparable this year. Time to add one scary new topic in ${p.year + 1}!`
            : "Every new language and algorithm you pick up is another weapon in your ICPC toolkit.",
        };
      case "teams":
        return {
          tone: "amber",
          quote: "3 coders, 1 keyboard, 5 hours, infinite memories. Keep your ICPC squad together — regionals aren't ready!",
        };
      case "rating":
        return {
          tone: (p.cf.ratingDelta ?? 0) >= 0 ? "phosphor" : "grape",
          quote:
            (p.cf.ratingDelta ?? 0) >= 100
              ? `+${p.cf.ratingDelta} net rating! Your graph is literally a rocket ship — keep upsolving those contest leftovers.`
              : "Rating fluctuates, skill only goes up. Every rough round is just loading your next +120 comeback!",
        };
      case "arena":
        return {
          tone: p.arena.isArenaActive ? "signal" : "acm",
          quote: p.arena.isArenaActive
            ? "Duels, Gitguds, First Bloods — you treated PXL Arena like your second home!"
            : "Psst — try one 1v1 Duel or midnight Daily Gud next semester. Warning: mildly addictive.",
        };
      case "discord":
        return {
          tone: "grape",
          quote: p.discord?.legacyBotNogudCount
            ? `We saw those ${p.discord.legacyBotNogudCount}× ;nogud commands on the old TLE bot. Don't worry, PXL keeps secrets (mostly).`
            : "Codeforces gives you rating, PSUT Discord gives you the best study squad on campus.",
        };
      case "bot-lore":
        return {
          tone: "acm",
          quote:
            p.discord?.botInsights?.pxlBotQuote ??
            "From semicolon muscle memory to PXL Arena — your keyboard never cooled down.",
        };
      case "pets":
        return {
          tone: "amber",
          quote:
            p.discord?.botInsights?.pxlPetsQuote ??
            "Pet tax paid in full! My CRT screen is officially melting from cuteness.",
        };
      case "impact":
        return {
          tone: "grape",
          quote:
            p.arena.lecturesTaught > 0 || p.arena.traineesCoached > 0
              ? "Teaching others is the ultimate flex. PSUT ACM is stronger because you showed up for the community!"
              : "Showing up to lectures and study sessions compounds faster than you think. Keep climbing!",
        };
      case "card":
        return {
          tone: "phosphor",
          quote: "Pick a retro theme and dress up your PXL in any of the 12 costumes above — both bake right into your Story & 16:9 PNG!",
        };
      case "recs":
        return {
          tone: "acm",
          quote: `Grab a PSUT Peer Coach, challenge a friend to a duel, and let's make ${p.year + 1} legendary. See you on the scoreboard!`,
        };
      default:
        return null;
    }
  };

  const renderConsistentSlide = (slide: SlideDef) => {
    const q = slide.id === "boot" ? null : pxlQuoteFor(slide.id);
    return (
      <div className={summaryMode ? "space-y-5" : "flex min-h-[420px] flex-col justify-between gap-6"}>
        <div>{renderSlide(slide)}</div>
        {q && <PxlQuoteBubble quote={q.quote} tone={q.tone} />}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Top Bar: Progress & Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/wrapped/${p.year}`} className="font-pixel text-[9px] text-acm-dark hover:underline">
          ← PSUT GLOBAL WRAPPED {p.year}
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (summaryMode) {
                setIdx(0);
                setSummaryMode(false);
              } else {
                openFullPage();
              }
            }}
            className="cursor-pointer border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] hover:bg-sky/40"
          >
            {summaryMode ? "▶ REPLAY SLIDESHOW" : "SKIP TO FULL PAGE ▤"}
          </button>
          {!summaryMode && (
            <span className="font-pixel text-[8px] text-ink/70">
              {String(idx + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}
            </span>
          )}
        </div>
      </div>

      {summaryMode ? (() => {
        const CF_SLIDES = new Set(["overview", "clock", "boss", "arsenal", "teams", "rating"]);
        const COMMUNITY_SLIDES = new Set(["arena", "discord", "bot-lore", "pets", "impact"]);
        const cfCount = slides.filter((s) => CF_SLIDES.has(s.id)).length;
        const commCount = slides.filter((s) => COMMUNITY_SLIDES.has(s.id)).length;
        const personalTabs: { id: "card" | "codeforces" | "community" | "next" | "all"; label: string; count?: number }[] = [
          { id: "card", label: "🃏 CARD & SHARE" },
          { id: "codeforces", label: "💻 CODEFORCES", count: cfCount },
          { id: "community", label: "🎮 ARENA & DISCORD", count: commCount },
          { id: "next", label: `🚀 ${p.year + 1} & GLOBAL` },
          { id: "all", label: "▤ ALL" },
        ];
        const visibleSlides = slides.filter((s) => {
          if (s.id === "boot") return false;
          if (personalTab === "all") return true;
          if (personalTab === "card") return s.id === "card";
          if (personalTab === "codeforces") return CF_SLIDES.has(s.id);
          if (personalTab === "community") return COMMUNITY_SLIDES.has(s.id);
          return s.id === "recs";
        });

        return (
          <div className="space-y-5">
            {/* Compact Personal Hero Strip */}
            <div className="crt border-4 border-line p-4 shadow-[6px_6px_0_0_var(--color-shadow)] sm:p-5">
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <WrappedPxl costume={cardCostume} mood={cardCostume === "silly" ? "silly" : p.archetype.pxlMood} size={64} />
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-pixel text-base text-paper sm:text-lg">{p.handle}</span>
                      {p.cf.rating && <span className="font-term text-lg text-glow">({p.cf.rating})</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className={`border border-line px-2 py-0.5 font-pixel text-[8px] ${ACCENT_BG[p.archetype.accent] ?? "bg-acm text-white"}`}>
                        {p.archetype.icon} {p.archetype.title}
                      </span>
                      <span className="border border-paper/25 bg-console/80 px-2 py-0.5 font-mono text-[11px] text-phosphor">
                        {p.cf.uniqueSolves.toLocaleString()} solves · {p.cf.longestStreak}d streak
                      </span>
                      {p.codingTwin && (
                        <span className="border border-paper/25 bg-console/80 px-2 py-0.5 font-mono text-[11px] text-glow">
                          👯 @{p.codingTwin.handle} ({p.codingTwin.matchPct}%)
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <Link href={`/wrapped/${p.year}`} className="btn bg-phosphor text-ink">
                  🏆 PSUT GLOBAL REWIND →
                </Link>
              </div>
            </div>

            {/* Retro OS Tab Bar */}
            <div
              id="personal-wrapped-tabs"
              className="flex flex-wrap items-center gap-1.5 scroll-mt-4 border-2 border-line bg-panel p-2 shadow-[4px_4px_0_0_var(--color-shadow)]"
              role="tablist"
              aria-label="Personal Rewind sections"
            >
              {personalTabs.map((tab) => {
                const active = personalTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => selectPersonalTab(tab.id)}
                    className={`cursor-pointer border-2 border-line px-3 py-1.5 font-pixel text-[8px] transition-colors ${
                      active
                        ? "bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "bg-surface text-ink hover:bg-sky/30"
                    } ${tab.id === "all" ? "ml-auto" : ""}`}
                  >
                    {tab.label}
                    {typeof tab.count === "number" ? ` (${tab.count})` : ""}
                  </button>
                );
              })}
            </div>

            {/* Active Tab Content */}
            <div className="space-y-5">
              {visibleSlides.map((s) => (
                <Window key={s.id} title={s.title}>
                  {renderConsistentSlide(s)}
                </Window>
              ))}
            </div>

            {/* Bottom Section Navigator for Effortless Category Discovery */}
            {personalTab !== "all" && (() => {
              const ordered = personalTabs.filter((t) => t.id !== "all");
              const curIdx = ordered.findIndex((t) => t.id === personalTab);
              const prevTab = curIdx > 0 ? ordered[curIdx - 1] : null;
              const nextTab = curIdx >= 0 && curIdx < ordered.length - 1 ? ordered[curIdx + 1] : null;
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel p-3 shadow-[4px_4px_0_0_var(--color-shadow)]">
                  {prevTab ? (
                    <button
                      type="button"
                      onClick={() => selectPersonalTab(prevTab.id, true)}
                      className="btn bg-surface text-ink"
                    >
                      ← {prevTab.label}
                    </button>
                  ) : (
                    <span className="font-pixel text-[8px] text-ink/60">EXPLORE MORE CHAPTERS →</span>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {nextTab ? (
                      <button
                        type="button"
                        onClick={() => selectPersonalTab(nextTab.id, true)}
                        className="btn bg-acm text-white"
                      >
                        NEXT: {nextTab.label} →
                      </button>
                    ) : (
                      <Link href={`/wrapped/${p.year}`} className="btn bg-phosphor text-ink">
                        🏆 EXPLORE PSUT GLOBAL REWIND →
                      </Link>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })() : (
        <div className="space-y-4">
          {/* Segmented clickable progress bar */}
          <div className="flex gap-1.5" role="tablist" aria-label="Rewind slides">
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === idx}
                aria-label={`Slide ${i + 1}: ${s.title}`}
                onClick={() => setIdx(i)}
                className={`h-2.5 flex-1 cursor-pointer border border-line transition-colors ${
                  i <= idx ? "bg-phosphor" : "bg-surface hover:bg-sky/40"
                }`}
              />
            ))}
          </div>

          <Window title={cur.title}>{renderConsistentSlide(cur)}</Window>

          {/* Bottom Navigation Controls */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              className="btn disabled:opacity-40"
            >
              ← PREV
            </button>
            <span className="hidden font-term text-base text-ink/65 sm:inline">
              Use ← / → or Space to navigate
            </span>
            {idx < slides.length - 1 ? (
              <button
                type="button"
                onClick={() => setIdx((i) => Math.min(slides.length - 1, i + 1))}
                className="btn bg-acm text-white"
              >
                NEXT →
              </button>
            ) : isFirstRun ? (
              <button type="button" onClick={continueToGlobal} className="btn bg-phosphor text-ink">
                🏆 CONTINUE TO GLOBAL REWIND →
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={openFullPage} className="btn bg-acm text-white">
                  ▤ FULL PERSONAL PAGE
                </button>
                <Link href={`/wrapped/${p.year}`} className="btn bg-phosphor text-ink">
                  🏆 GLOBAL REWIND →
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BigStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="border-2 border-line bg-surface p-3">
      <div className="font-pixel text-[7px] text-acm-dark">{label}</div>
      <div className="mt-1 truncate font-pixel text-base text-title sm:text-lg" title={value}>{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-ink/70">{sub}</div>
    </div>
  );
}
