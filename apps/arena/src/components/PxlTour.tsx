"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pxl } from "./Pxl";

// PXL's tour of the Arena, for anyone who's lost: a few steps that point at
// each part of the top bar (or the phone's tab bar) and say what's there.
// Start it from any "Tour with PXL" button (they send the "pxl:tour" event);
// first-time visitors to the home page get a one-time offer.

type Step = { title: string; text: string; targets: string[]; href?: string; go?: string };

const STEPS: Step[] = [
  {
    title: "Hi, I'm PXL!",
    text: "The Arena is PSUT ACM's home for competitive programming: solve Codeforces problems, earn points, duel your friends and climb the scoreboards. Let me show you around. It takes a minute.",
    targets: [],
  },
  {
    title: "▶ Play",
    text: "Git gud: I pick a problem you've never solved; solve it on Codeforces for GIT GUD points (GP). Daily Gud: 4 new problems every midnight, first blood wins. Duels: 1v1 races. Mini Div: a small contest between members.",
    targets: ["play", "menu", "tabs"],
    href: "/gitgud",
    go: "OPEN GIT GUD",
  },
  {
    title: "🏁 Compete",
    text: "Live follows an official Codeforces round with everyone from PSUT. Contests lists the next rounds (add them to your calendar). The weekly wrap-up tells each week's story.",
    targets: ["compete", "menu"],
    href: "/contests",
    go: "SEE CONTESTS",
  },
  {
    title: "🏆 Ranks",
    text: "The scoreboards: GIT GUD points (week, month, all time), Codeforces rating, streaks and duels. Pick your batch to compete with your year. Stalk shows anyone's solved problems.",
    targets: ["ranks", "menu", "tabs"],
    href: "/leaderboard",
    go: "SEE SCOREBOARDS",
  },
  {
    title: "⌨ Code",
    text: "PXL IDE: write, run and test C++, Java and Python right here, with the problem's sample tests. Stuck? Press Ask PXL and I'll give you a hint (never the answer).",
    targets: ["code", "menu", "tabs"],
    href: "/ide",
    go: "OPEN PXL IDE",
  },
  {
    title: "⌕ Search",
    text: "Lost? Press Ctrl+K (⌘K on a Mac) anywhere to jump to any page, member, problem or your own files.",
    targets: ["search"],
  },
  {
    title: "☺ You",
    text: "Your account menu: your profile, the Store (spend your GP on looks and perks), Settings (your Codeforces handle and batch) and log out.",
    targets: ["account", "tabs"],
    href: "/me",
    go: "OPEN SETTINGS",
  },
  {
    title: "☾ Light or dark",
    text: "One tap switches between light and dark mode. I remember your choice.",
    targets: ["theme"],
  },
  {
    title: "? Help",
    text: "Found a bug or have an idea for the Arena? Tell the committee here and follow their reply.",
    targets: ["help", "menu"],
    href: "/help",
    go: "OPEN HELP",
  },
  {
    title: "You're ready!",
    text: "Start by linking your Codeforces handle and picking your batch in Settings, then roll your first gitgud. You can take this tour again from the home page, Help, your account menu or search.",
    targets: [],
    href: "/gitgud",
    go: "ROLL MY FIRST GITGUD",
  },
];

const SEEN = "pxl-tour-seen";

/** The first visible element for a step (desktop menu, phone menu or tab bar). */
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

export function PxlTour() {
  const pathname = usePathname();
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

  // Follow the highlighted element as the page scrolls or resizes.
  useEffect(() => {
    if (step === null) return;
    const place = () => setBox(findTarget(STEPS[step].targets)?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [step]);

  useEffect(() => {
    if (step !== null) heading.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") setStep((s) => (s === null ? s : Math.min(s + 1, STEPS.length - 1)));
      if (e.key === "ArrowLeft") setStep((s) => (s === null ? s : Math.max(s - 1, 0)));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step, close]);

  if (step === null) {
    if (!offer) return null;
    return (
      <aside aria-label="Tour offer" className="fixed right-3 bottom-20 z-50 flex max-w-xs items-start gap-3 border-2 border-line bg-panel p-3 shadow-[4px_4px_0_0_var(--color-shadow)] md:bottom-4">
        <Pxl size={44} mood="happy" />
        <div className="space-y-2 text-sm">
          <p>
            <strong>New here?</strong> I can show you around the Arena in a minute.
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

  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  return (
    <>
      {box && (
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
          <Pxl size={48} mood={last ? "happy" : "idle"} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-ink/70">
              PXL&apos;S TOUR · {step + 1} / {STEPS.length}
            </p>
            <h2 id="tour-title" ref={heading} tabIndex={-1} className="font-pixel text-sm leading-relaxed text-title outline-none">
              {s.title}
            </h2>
          </div>
          <button type="button" onClick={close} className="chip" aria-label="Close the tour">
            ✕
          </button>
        </div>
        <p id="tour-text" aria-live="polite" className="mt-2 text-sm leading-relaxed">
          {s.text}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="chip" disabled={step === 0} onClick={() => setStep(step - 1)}>
            ◀ BACK
          </button>
          {last ? (
            <button type="button" className="btn !px-4 !py-2" onClick={close}>
              DONE ✓
            </button>
          ) : (
            <button type="button" className="btn !px-4 !py-2" onClick={() => setStep(step + 1)}>
              NEXT ▶
            </button>
          )}
          {s.href && s.go && (
            <Link href={s.href} onClick={close} className="chip ml-auto">
              {s.go} ▶
            </Link>
          )}
        </div>
        <p className="mt-2 text-xs text-ink/70">← → to move · Esc to close</p>
      </div>
    </>
  );
}
