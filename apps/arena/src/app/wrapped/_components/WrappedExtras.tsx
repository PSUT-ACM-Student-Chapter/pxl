"use client";

import Link from "next/link";
import type { PersonalWrappedPayload } from "@/lib/wrapped-types";

export type ArenaRecommendation = {
  id: string;
  icon: string;
  badge: string;
  title: string;
  pitch: string;
  href: string;
  cta: string;
  accent: string;
};

/** Funny + motivational PXL speech bubble placed consistently at the bottom of every slide. */
export function PxlQuoteBubble({ quote, tone = "acm" }: { quote: string; tone?: "acm" | "phosphor" | "amber" | "grape" | "signal" }) {
  const borderTone =
    tone === "phosphor"
      ? "border-phosphor bg-phosphor/10"
      : tone === "amber"
        ? "border-amber bg-amber/15"
        : tone === "grape"
          ? "border-grape bg-grape/10"
          : tone === "signal"
            ? "border-signal bg-signal/10"
            : "border-acm bg-sky/25";

  return (
    <div className={`flex items-start gap-3 border-2 ${borderTone} px-3.5 py-2.5 text-xs`}>
      <span className="shrink-0 font-pixel text-[8px] text-title">PXL&gt;</span>
      <p className="font-term text-lg leading-snug text-ink">{quote}</p>
    </div>
  );
}

/** Smart, personalized Arena feature recommendations for the end of Personal Wrapped. */
export function buildPersonalRecommendations(p: PersonalWrappedPayload): ArenaRecommendation[] {
  const recs: ArenaRecommendation[] = [];
  const rating = p.cf.rating ?? 0;

  // 1. Peer Coaching (always #1 priority — Get a Coach OR Become a Coach!)
  if (rating >= 1600 && p.arena.traineesCoached === 0) {
    recs.push({
      id: "become-coach",
      icon: "🎓",
      badge: "GIVE BACK",
      title: "Become a PSUT Peer Coach",
      pitch: `At ${rating} rating, you have serious wisdom to share. Mentor a younger PSUT coder in 2–4 week blocks and earn the Sensei spotlight next year!`,
      href: "/coach?tab=coach",
      cta: "VOLUNTEER TO COACH →",
      accent: "bg-grape text-white",
    });
  } else if (!p.arena.coachHandle) {
    recs.push({
      id: "get-coach",
      icon: "🧑‍🏫",
      badge: "FASTEST LEVEL-UP",
      title: "Get a 1-on-1 PSUT Peer Coach",
      pitch: "Stop guessing what to solve next. Get matched with an experienced PSUT coder for curated problem blocks, progressive hints, and feedback.",
      href: "/coach",
      cta: "JOIN COACHING POOL →",
      accent: "bg-grape text-white",
    });
  }

  // 2. 1v1 CPC Duels & Tournaments
  if (p.arena.duelsPlayed < 3) {
    recs.push({
      id: "duels",
      icon: "⚔",
      badge: "COMPETE",
      title: "Try 1v1 CPC Duels & Tournaments",
      pitch: "Nothing sharpens contest speed like racing a friend on a fresh problem with a 45-minute clock. Climb the Duel Elo ladder!",
      href: "/duels",
      cta: "CHALLENGE A FRIEND →",
      accent: "bg-signal text-white",
    });
  }

  // 3. Daily Gud & HIIT
  if (p.arena.dailySolves < 5 || p.arena.hiitDaysSolved < 3) {
    recs.push({
      id: "daily-hiit",
      icon: "🌙",
      badge: "DAILY HABIT",
      title: "Daily Gud & HIIT Campaigns",
      pitch: "Four fresh problems drop every midnight Amman (800–2000). Snipe a First Blood or join the next HIIT season to keep your streak alive.",
      href: "/daily",
      cta: "PLAY TODAY'S DAILY →",
      accent: "bg-amber text-ink",
    });
  }

  // 4. GIT GUD & Cosmetics Shop
  if (p.arena.questsSolved < 5) {
    recs.push({
      id: "gitgud-shop",
      icon: "★",
      badge: "EARN GP",
      title: "Roll a GIT GUD & Unlock Cosmetics",
      pitch: "Build quest combos, earn Gud Points, and spend them in the Shop on 110+ profile frames, glows, titles, and PXL skins without losing rank!",
      href: "/gitgud",
      cta: "ROLL A GIT GUD →",
      accent: "bg-phosphor text-ink",
    });
  }

  // 5. PXL IDE
  if (p.arena.ideRuns < 5) {
    recs.push({
      id: "ide",
      icon: "💻",
      badge: "TOOLS",
      title: "Code Faster in PXL IDE",
      pitch: "Run C++ 20, Java 21, and Python 3 in your browser, auto-import Codeforces sample tests, and share snippets with one click.",
      href: "/ide",
      cta: "OPEN PXL IDE →",
      accent: "bg-acm text-white",
    });
  }

  // 6. Training Tracks
  if (p.arena.lecturesDone === 0 && p.arena.lecturesTaught === 0) {
    recs.push({
      id: "training",
      icon: "📚",
      badge: "LEARN",
      title: "Explore PSUT Training Tracks",
      pitch: "Browse slides, lecture notes, and curated problem sets with progressive hints across Beginner, Intermediate, and Skillful tracks.",
      href: "/training",
      cta: "BROWSE TRACKS →",
      accent: "bg-acm text-white",
    });
  }

  // 7. Discord Link
  if (!p.discord) {
    recs.push({
      id: "discord",
      icon: "💬",
      badge: "COMMUNITY",
      title: "Link Your PSUT Discord Account",
      pitch: "Run /link in the PSUT ACM Discord so next year's Rewind includes your Discord squad, signature emoji, and Talk-to-Solve badge!",
      href: "/me",
      cta: "LINK ON /ME →",
      accent: "bg-navy text-paper",
    });
  }

  return recs.slice(0, 4);
}

/** Global club-wide recommendations for visitors & members on the Club Wrapped page. */
export const CLUB_RECOMMENDATIONS: ArenaRecommendation[] = [
  {
    id: "club-coach",
    icon: "🧑‍🏫",
    badge: "MENTORSHIP",
    title: "PSUT Peer Coaching Tree",
    pitch: "Get paired 1-on-1 with a PSUT coach for structured training blocks, or volunteer to mentor younger students.",
    href: "/coach",
    cta: "EXPLORE COACHING →",
    accent: "bg-grape text-white",
  },
  {
    id: "club-duels",
    icon: "⚔",
    badge: "HEAD-TO-HEAD",
    title: "1v1 Duels & Knockout Tournaments",
    pitch: "Test your speed in live CPC duels and auto-seeded chapter tournaments.",
    href: "/tournaments",
    cta: "VIEW TOURNAMENTS →",
    accent: "bg-signal text-white",
  },
  {
    id: "club-daily",
    icon: "🌙",
    badge: "CONSISTENCY",
    title: "Daily Gud & HIIT Seasons",
    pitch: "Midnight Amman drops, First Blood races, and semester-long daily problem campaigns.",
    href: "/hiit",
    cta: "JOIN HIIT →",
    accent: "bg-amber text-ink",
  },
  {
    id: "club-training",
    icon: "📚",
    badge: "CURRICULUM",
    title: "Semester Training Tracks",
    pitch: "Beginner, Intermediate & Skillful lectures with slides, recordings, and hinted homework.",
    href: "/training",
    cta: "START LEARNING →",
    accent: "bg-acm text-white",
  },
];

export function ArenaRecommendationsGrid({
  items,
  heading,
  sub,
}: {
  items: ArenaRecommendation[];
  heading: string;
  sub: string;
}) {
  return (
    <div className="space-y-3">
      <div>
        <div className="font-pixel text-[9px] text-acm-dark">{heading}</div>
        <p className="mt-0.5 text-sm text-ink/80">{sub}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((r) => (
          <Link
            key={r.id}
            href={r.href}
            className="group flex flex-col justify-between border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] transition-transform hover:-translate-y-0.5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xl" aria-hidden>{r.icon}</span>
                <span className={`border border-line px-2 py-0.5 font-pixel text-[7px] ${r.accent}`}>{r.badge}</span>
              </div>
              <h3 className="mt-2 font-pixel text-[10px] text-title group-hover:text-acm-dark">{r.title}</h3>
              <p className="mt-1.5 text-xs text-ink/80">{r.pitch}</p>
            </div>
            <div className="mt-3 font-pixel text-[8px] text-acm-dark group-hover:underline">{r.cta}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
