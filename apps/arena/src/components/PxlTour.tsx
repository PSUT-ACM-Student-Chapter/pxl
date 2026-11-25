"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pxl } from "./Pxl";

// PXL's tour of the Arena, for anyone who's lost. It walks through the real
// pages: each step opens its page, scrolls to the part it talks about
// (marked with data-tour="…" on that page) and spotlights it. Signed-out
// visitors only visit the public pages. Start it from any "Tour with PXL"
// button (they send the "pxl:tour" event); first-time visitors to the home
// page get a one-time offer.

type Step = {
  section: string;
  title: string;
  text: string;
  /** The page this step is on (it's opened first; may carry ?tab=…); none = stay where you are. */
  path?: string;
  targets: string[];
  /** Needs a signed-in member (those pages send everyone else to log in). */
  member?: boolean;
  /** In the short tour (the default); the rest come after, if wanted. */
  essential?: boolean;
};

const STEPS: Step[] = [
  {
    section: "WELCOME",
    title: "Hi, I'm PXL!",
    text: "The Arena is PSUT ACM's home for competitive programming: solve Codeforces problems, earn points, duel your friends and climb the scoreboards. I'll show you the essentials first (you can see everything after). Use Next and Back (or the arrow keys); Esc ends the tour.",
    path: "/",
    essential: true,
    targets: [],
  },
  {
    section: "HOME",
    title: "Today",
    text: "Your home page. The big button is always the one thing to do next. While you're new, a checklist shows your first steps. Below: today's Daily Gud, your gitgud, your week and level, duels waiting for you, the next round and your training.",
    path: "/",
    essential: true,
    targets: ["today"],
    member: true,
  },
  {
    section: "EVERYWHERE",
    title: "Five sections",
    text: "Everything lives in five sections, named after what you came to do: practice (solve something), learn (training and lectures), coach (get a coach, or coach someone), compete (contests, duels, Mini Divs) and community (scoreboards, results, players). Your profile and settings are under your name. On a phone, it's the bar at the bottom: MORE has every page.",
    essential: true,
    targets: ["nav", "tabs", "menu"],
  },
  {
    section: "PRACTICE · DAILY GUD",
    title: "Four problems, every midnight",
    text: "The same four problems for everyone, from warm-up to hard, new at midnight Amman time. Solve fastest to take first blood. Solves are picked up automatically, or press ✔ to check now.",
    path: "/daily",
    essential: true,
    targets: ["daily-today"],
  },
  {
    section: "PRACTICE · DAILY GUD",
    title: "The calendar",
    text: "Every past round with its first bloods. Open a day for its full results.",
    path: "/daily",
    targets: ["daily-cal"],
  },
  {
    section: "PRACTICE · GITGUD",
    title: "Three ways to practise",
    text: "Gitgud: I pick a problem you've never solved and you earn GIT GUD points (GP). Gimme: a problem that matches your filters. Upsolve: problems from your contests you didn't finish.",
    path: "/gitgud",
    targets: ["gg-menu"],
    member: true,
  },
  {
    section: "PRACTICE · GITGUD",
    title: "Roll a gitgud",
    text: "BY RATING: pick a rating (or a range, which hides the exact rating) and a topic. BY LETTER: pick one or more spots like Div. 2 C or Div. 3 E and I roll one of them at random, with its rating hidden so you don't know how hard it is. Solve it on Codeforces, then press ✔ I SOLVED IT. Harder problems, fast solves and no rerolls pay more GP.",
    path: "/gitgud",
    essential: true,
    targets: ["gg-roll"],
    member: true,
  },
  {
    section: "PRACTICE · GITGUD",
    title: "Your combo",
    text: "Gitguds solved in a row build a combo that multiplies your GP. Here's your combo and this week's points.",
    path: "/gitgud",
    targets: ["gg-stats"],
    member: true,
  },
  {
    section: "PRACTICE · PXL IDE",
    title: "New file",
    text: "Name a file, or paste a Codeforces problem link and it's tied to that problem, with its sample tests if anyone imported them.",
    path: "/ide",
    targets: ["ide-new"],
    member: true,
  },
  {
    section: "PRACTICE · PXL IDE",
    title: "Your files",
    text: "Open one to code full screen: the Run tab for your own input, and Tests to check it against the samples. Errors point at the right line.",
    path: "/ide",
    targets: ["ide-files"],
    member: true,
  },
  {
    section: "LEARN · TRAINING",
    title: "The club's lectures",
    text: "Every training track: lectures with slides, recordings and problems, resources, the trainers and the next lecture. Your own track is marked.",
    path: "/training",
    essential: true,
    targets: ["training-tracks"],
    member: true,
  },
  {
    section: "LEARN · TRAINING",
    title: "An archive of semesters",
    text: "Each semester's training stays here for the years after. Pick an older semester to see its tracks, lectures and trainers.",
    path: "/training",
    targets: ["training-semesters"],
    member: true,
  },
  {
    section: "LEARN · COACHING",
    title: "A coach of your own",
    text: "Any member can get a coach, coach others, or both. Coaches volunteer here and the head of training approves them; a coach picks your problems (with hints that unlock once you press START), plans blocks, writes your learning plan on TOPICS (you both mark what you're learning), sets goals and training rules, and notices when you stall. Your NOTEBOOK (problem notes and a cheat sheet) is yours: your coach can read it, and leaves you feedback there. Your coach can also build charts of your submissions on DASHBOARD, and OVERVIEW compares any time frame with the one before. Your coaching page opens on NEXT: what to solve now.",
    path: "/coach",
    targets: ["coach"],
    member: true,
  },
  {
    section: "YOU · PROFILE",
    title: "Your progress",
    text: "Your profile's PROGRESS tab. Your solo rate over the last 20 solves at each rating: 80% solo over 10+ problems means you're ready for the next 100, and I'll link you a gitgud there. Next to it, your topics from weakest to strongest, with practice links.",
    path: "@profile?tab=progress",
    essential: true,
    targets: ["profile-progress"],
    member: true,
  },
  {
    section: "YOU · PROFILE",
    title: "Solo or help?",
    text: "Needed a hint or the editorial? Mark that solve 🆘 HELP so your progress stays honest. Solves that took many tries or days get a \"solo?\" question. Only you see this.",
    path: "@profile?tab=progress",
    targets: ["profile-solo"],
    member: true,
  },
  {
    section: "COMPETE · CONTESTS",
    title: "Upcoming contests",
    text: "Codeforces rounds, AtCoder contests and PSUT Mini Divs each have their own tab, with how many are coming and a red LIVE tag when one is running.",
    path: "/contests",
    essential: true,
    targets: ["contests-tabs"],
  },
  {
    section: "COMPETE · CONTESTS",
    title: "What's coming",
    text: "Each round shows its day and Amman time, how long until it starts, and links to register or add it to your calendar. Each tab also has a calendar for just that site.",
    path: "/contests",
    targets: ["contests-cf"],
  },
  {
    section: "COMPETE · CONTESTS",
    title: "Never miss a round",
    text: "Subscribe once and your phone's calendar reminds you an hour and 10 minutes before every round.",
    path: "/contests",
    targets: ["contests-cal"],
  },
  {
    section: "COMPETE · LIVE",
    title: "Official rounds, together",
    text: "While a Codeforces round is running, follow every PSUT submission and our unofficial standings here.",
    path: "/live",
    targets: ["live"],
  },
  {
    section: "COMPETE · DUELS",
    title: "Challenge someone",
    text: "Type a Codeforces handle, pick a rating and a time limit. You both get the same unseen problem with CPC rules: time plus 20 minutes per wrong try.",
    path: "/duels",
    targets: ["duel-new"],
    member: true,
  },
  {
    section: "COMPETE · DUELS",
    title: "Your duels",
    text: "Every duel you played, with replays. Rated duels move your duel rating up or down.",
    path: "/duels",
    targets: ["duel-mine"],
    member: true,
  },
  {
    section: "COMPETE · MINI DIV",
    title: "Join a Mini Div",
    text: "A small contest between members. The JOIN tab lists open lobbies and rounds running now. Open one to join: everyone in the lobby is piled in a bucket with their avatar, and it starts on time with live ICPC standings.",
    path: "/minidiv",
    targets: ["div-rounds"],
    member: true,
  },
  {
    section: "COMPETE · MINI DIV",
    title: "Host your own",
    text: "Pick the exact start date and time, how many problems and how long. Problems come around your average rating, or BY LETTER: A from one Div. 2 round, B from another, and so on (easy/hard versions come as a pair). Any number of players can join; the host or an admin can FORCE START early. Discord pings @Arena when it opens and 1 hour before.",
    path: "/minidiv?tab=host",
    targets: ["div-form"],
    member: true,
  },
  {
    section: "COMPETE · TOURNAMENTS",
    title: "Knockout & Swiss brackets",
    text: "Club tournaments with Open and Beginners / Div 2 brackets. Register during the window, get auto-seeded by Codeforces rating, and watch matches automatically spawn Arena duels with adaptive Easy, Medium, and Hard problems.",
    path: "/tournaments",
    targets: ["tournaments-list"],
  },
  {
    section: "COMMUNITY · SCOREBOARDS",
    title: "Four scoreboards",
    text: "GIT GUD points (this week, month or all time), Codeforces rating, streaks and duels. Pick your batch at the top right to race your own year.",
    path: "/leaderboard",
    essential: true,
    targets: ["lb-tabs"],
  },
  {
    section: "COMMUNITY · SCOREBOARDS",
    title: "The board",
    text: "The top three on the podium, everyone else below. ▲▼ show who moved since this morning (or since last week).",
    path: "/leaderboard",
    targets: ["lb-board"],
  },
  {
    section: "COMMUNITY · SCOREBOARDS",
    title: "Every semester, kept",
    text: "On the GP and rating boards, BY SEMESTER shows the points earned or rating gained in any semester, this one or past ones. Nothing is lost when a new semester starts.",
    path: "/leaderboard",
    targets: ["lb-semesters"],
  },
  {
    section: "COMMUNITY · SCOREBOARDS",
    title: "Where you stand",
    text: "Your place, and exactly how far you are behind the person above you.",
    path: "/leaderboard",
    targets: ["lb-you"],
  },
  {
    section: "COMMUNITY · WEEKLY RESULTS",
    title: "Each week's story",
    text: "Top gitgudders, most solves, the hardest solve and the Daily Gud's first bloods, week by week. Open a week for all of it.",
    path: "/wrapup",
    targets: ["wrapup"],
  },
  {
    section: "COMMUNITY · ROUND RESULTS",
    title: "After every rated round",
    text: "Who gained rating, who lost it and who ranked up, round by round, with PSUT's best performances.",
    path: "/ratings",
    targets: [],
  },
  {
    section: "COMMUNITY · FIND A PLAYER",
    title: "Look anyone up",
    text: "Search members by Codeforces handle, name or Discord username, then open their profile to see their progress or challenge them to a duel. Type any Codeforces handle to see what that person has solved, even if they're not on the Arena.",
    path: "/u",
    targets: ["find-search"],
    member: true,
  },
  {
    section: "YOU · PROFILE",
    title: "Your player card",
    text: "Your profile, in three tabs: OVERVIEW (this card, your activity, badges and recent solves), PROGRESS (how you're improving) and HISTORY (your rating graph, gitgud stats and charts). Others can challenge you to a duel from here.",
    path: "@profile",
    targets: ["profile-card"],
    member: true,
  },
  {
    section: "YOU · SHOP",
    title: "Spend your GP",
    text: "Only on your own profile: the SHOP. Spend GIT GUD points on outlines, name colors, glows, icons, titles, skins, banners and badges. Some are trophies you unlock with streaks, gitguds or rating. Buying never lowers your rank.",
    path: "@profile",
    targets: ["profile-shop"],
    member: true,
  },
  {
    section: "YOU · PROFILE",
    title: "Badge cabinet",
    text: "Every badge and how close you are to the next tier. Pin your favourites so they show on your card.",
    path: "@profile",
    targets: ["profile-badges"],
    member: true,
  },
  {
    section: "YOU · SETTINGS",
    title: "Your settings",
    text: "Your batch (needed for the batch boards), hiding yourself from public pages, and your Codeforces handle above.",
    path: "/me",
    targets: ["me-settings", "me-handle"],
    member: true,
  },
  {
    section: "YOU · NOTIFICATIONS",
    title: "Notifications",
    text: "Choose which updates reach you in-app, via Discord DM, or by email — and mute individual tracks anytime. Your inbox is always under the bell icon at the top.",
    path: "/me",
    targets: ["me-notifications"],
    member: true,
  },
  {
    section: "YOU · HELP",
    title: "Ideas and bugs",
    text: "Tell the committee what to add or what's broken, and follow their reply here.",
    path: "/help",
    targets: ["help-send"],
    member: true,
  },
  {
    section: "EVERYWHERE",
    title: "Search",
    text: "Lost? Press Ctrl+K (⌘K on a Mac) on any page to jump to any page or tab (type a few words, like \"upsolve\" or \"coach notes\"), a member, a problem or your files.",
    essential: true,
    targets: ["search"],
  },
  {
    section: "EVERYWHERE",
    title: "Light or dark",
    text: "One tap switches between light and dark mode. I remember your choice.",
    targets: ["theme"],
  },
];

const SEEN = "pxl-tour-seen";

/** The first visible element for a step. */
function findTarget(ids: string[]) {
  for (const id of ids) {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
    }
  }
  return null;
}

function remember() {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {}
}

/** Starts the tour from anywhere (buttons, the account menu, search). */
export function startTour() {
  document.dispatchEvent(new Event("pxl:tour"));
}

export function TourButton({ className = "btn btn-ghost", children = "🗺 TOUR WITH PXL" }: { className?: string; children?: React.ReactNode }) {
  return (
    <button type="button" onClick={startTour} className={className}>
      {children}
    </button>
  );
}

/** The tour; `member` decides which pages it visits, `profile` is the member's own profile page. */
export function PxlTour({ member, profile }: { member: boolean; profile: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  // The short tour (essential steps) by default; at its end, "the rest" walks
  // through every other page.
  const [mode, setMode] = useState<"short" | "rest">("short");
  const all = useMemo(
    () =>
      STEPS.filter((s) => (!s.member || member) && (!s.path?.startsWith("@profile") || profile)).map((s) =>
        s.path?.startsWith("@profile") ? { ...s, path: s.path.replace("@profile", profile!) } : s,
      ),
    [member, profile],
  );
  const steps = useMemo(() => all.filter((s) => (mode === "short") === Boolean(s.essential)), [all, mode]);
  const restCount = all.filter((s) => !s.essential).length;
  const [step, setStep] = useState<number | null>(null);
  const [offer, setOffer] = useState(false);
  const [box, setBox] = useState<DOMRect | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const close = useCallback(() => {
    setStep(null);
    setBox(null);
    remember();
  }, []);

  useEffect(() => {
    const open = () => {
      setOffer(false);
      setMode("short");
      setStep(0);
    };
    document.addEventListener("pxl:tour", open);
    return () => document.removeEventListener("pxl:tour", open);
  }, []);

  // First visit to the home page: offer the tour once.
  useEffect(() => {
    if (pathname !== "/") return;
    let seen = true;
    try {
      seen = localStorage.getItem(SEEN) === "1";
    } catch {}
    if (seen) return;
    const t = setTimeout(() => setOffer(true), 800);
    return () => clearTimeout(t);
  }, [pathname]);

  // Go to the step's page, once per step (so clicking around during the tour isn't undone).
  const s = step === null ? null : steps[step];
  const went = useRef<Step | null>(null);
  useEffect(() => {
    if (!s || went.current === s) return;
    went.current = s;
    if (s.path && window.location.pathname + window.location.search !== s.path) router.push(s.path);
  }, [s, router]);

  // Once the page shows the step's part, scroll to it and spotlight it (and follow scrolling).
  useEffect(() => {
    if (!s) return;
    // Tabs share a path (/minidiv vs /minidiv?tab=host): the targets are
    // only on their own tab, so the lookup below waits for the right one.
    if (s.path && pathname !== s.path.split("?")[0]) return;
    let el: HTMLElement | null = null;
    let tries = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const place = () => setBox(el ? el.getBoundingClientRect() : null);
    const look = setInterval(() => {
      el = findTarget(s.targets);
      if (el || ++tries > 30 || !s.targets.length) {
        clearInterval(look);
        if (el) el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        place();
        setTimeout(place, reduce ? 0 : 450);
      }
    }, 150);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      clearInterval(look);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      setBox(null);
    };
  }, [s, pathname]);

  useEffect(() => {
    if (step !== null) heading.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") setStep((n) => (n === null ? n : Math.min(n + 1, steps.length)));
      if (e.key === "ArrowLeft") setStep((n) => (n === null ? n : Math.max(n - 1, 0)));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step, close, steps.length]);

  if (step === null) {
    if (!offer) return null;
    return (
      <aside aria-label="Tour offer" className="fixed right-3 bottom-20 z-50 flex max-w-xs items-start gap-3 border-2 border-line bg-panel p-3 shadow-[4px_4px_0_0_var(--color-shadow)] md:bottom-4">
        <Pxl size={44} mood="happy" />
        <div className="space-y-2 text-sm">
          <p>
            <strong>New here?</strong> I can show you the essentials in about a minute.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="chip" onClick={startTour}>
              🗺 SHOW ME
            </button>
            <button
              type="button"
              className="chip"
              onClick={() => {
                setOffer(false);
                remember();
              }}
            >
              NO THANKS
            </button>
          </div>
        </div>
      </aside>
    );
  }

  // The last screen: where to start.
  const done = step >= steps.length;
  const cur = done ? null : steps[step];
  return (
    <>
      {box && cur && (
        // The spotlight: an outline around what this step talks about.
        <div
          aria-hidden
          className="pointer-events-none fixed z-[60] border-[3px] border-amber shadow-[0_0_0_4px_rgb(242_177_52_/_0.35),0_0_24px_rgb(242_177_52_/_0.6)] transition-all duration-200 motion-reduce:transition-none"
          style={{ top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 }}
        />
      )}
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className="fixed inset-x-3 bottom-20 z-[61] mx-auto max-w-md border-[3px] border-line bg-panel p-4 shadow-[6px_6px_0_0_var(--color-shadow)] md:right-4 md:bottom-4 md:left-auto md:mx-0 md:w-[26rem]"
      >
        <div className="flex items-start gap-3">
          <Pxl size={48} mood={done ? "happy" : "idle"} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-ink/70">
              {done ? "THE END" : cur!.section} · {Math.min(step + 1, steps.length)} / {steps.length}
            </p>
            <h2 id="tour-title" ref={heading} tabIndex={-1} className="font-pixel text-sm leading-relaxed text-title outline-none">
              {done ? "You're ready!" : cur!.title}
            </h2>
          </div>
          <button type="button" onClick={close} className="chip" aria-label="Close the tour">
            ✕
          </button>
        </div>
        <p id="tour-text" aria-live="polite" className="mt-2 text-sm leading-relaxed">
          {done
            ? mode === "short"
              ? member
                ? "That's the essentials: today's Daily Gud, a gitgud, your training track and your progress. Want the rest (duels, Mini Divs, the IDE, scoreboards and more)?"
                : "That's the essentials. Sign in with your PSUT Google account to unlock gitguds, duels, Mini Divs, the PXL IDE and your own profile, or see the rest of the public pages."
              : member
                ? "That's every page! Start with today's Daily Gud or a gitgud. You can take this tour again from the home page, Help, your account menu or Ctrl/⌘+K."
                : "Sign in with your PSUT Google account to unlock gitguds, duels, Mini Divs, the PXL IDE and your own profile. You can take this tour again from the home page or Ctrl/⌘+K."
            : cur!.text}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="chip" disabled={step === 0} onClick={() => setStep(step - 1)}>
            ◀ BACK
          </button>
          {done ? (
            <>
              {mode === "short" && restCount > 0 ? (
                <button
                  type="button"
                  className="btn !px-4 !py-2"
                  onClick={() => {
                    setMode("rest");
                    setStep(0);
                  }}
                >
                  SHOW ME THE REST ({restCount}) ▶
                </button>
              ) : (
                <Link href={member ? "/daily" : "/login"} onClick={close} className="btn !px-4 !py-2">
                  {member ? "▶ TODAY'S DAILY GUD" : "▶ SIGN IN"}
                </Link>
              )}
              <button type="button" className="chip ml-auto" onClick={close}>
                DONE ✓
              </button>
            </>
          ) : (
            <button type="button" className="btn !px-4 !py-2" onClick={() => setStep(step + 1)}>
              NEXT ▶
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-ink/70">← → to move · Esc to end the tour</p>
      </div>
    </>
  );
}
