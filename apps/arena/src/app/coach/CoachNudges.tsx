"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const STORAGE_PREFIX = "pxl:coach-nudge:dismissed:";

function readDismissed(id: string): boolean {
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}${id}`) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(id: string) {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${id}`, "1");
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}

/**
 * Compact, dismissible PXL recommendation banner shown when a coach or student
 * hasn't yet used a helpful Coach Mode capability.
 */
export function CoachNudge({
  id,
  text,
  action,
}: {
  id: string;
  text: string;
  action?: { label: string; href: string };
}) {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      if (readDismissed(id)) setDismissed(true);
    }, 0);
    return () => clearTimeout(t);
  }, [id]);

  if (dismissed) return null;

  return (
    <div className="flex flex-wrap items-center gap-2.5 border-2 border-line bg-amber/20 px-3 py-2.5 text-sm">
      <span className="inline-block shrink-0 border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed text-ink">
        💡 TIP
      </span>
      <p className="min-w-48 flex-1 text-ink">{text}</p>
      {action && (
        <Link href={action.href} className="chip">
          {action.label}
        </Link>
      )}
      <button
        type="button"
        onClick={() => {
          writeDismissed(id);
          setDismissed(true);
        }}
        aria-label="Dismiss tip"
        title="Dismiss tip"
        className="chip px-2 text-xs text-ink/70 hover:text-ink"
      >
        ✕
      </button>
    </div>
  );
}

type GuideItem = { icon: string; title: string; detail: string };

const TRAINEE_GUIDE: GuideItem[] = [
  { icon: "▶", title: "Daily NEXT view", detail: "See your active block, overdue problems, and next problem to solve." },
  { icon: "💡", title: "Timed hints", detail: "Start hints on tough problems so clues unlock gradually instead of spoiling." },
  { icon: "⏱", title: "Study timer & Hide ratings", detail: "Track time-to-solve per rating and hide problem ratings to avoid bias." },
  { icon: "★", title: "Goals & contest rules", detail: "Auto-tracked rating/solve goals plus Stretch & Bare Minimum upsolve windows." },
  { icon: "✎", title: "Notebook & PDF cheat sheet", detail: "Save problem takeaways, read coach feedback, and export a contest cheat sheet." },
];

const COACH_GUIDE: GuideItem[] = [
  { icon: "▤", title: "Training blocks (2–4 weeks)", detail: "Group topics & problems into blocks for automatic before-vs-during reports." },
  { icon: "#", title: "Topics, bulk paste & reorder", detail: "Paste up to 30 problem links at once, group by topic, and drag to reorder." },
  { icon: "💡", title: "Timed hints & Unsolved tries", detail: "Add up to 3 progressive hints per problem and 1-click assign failed CF tries." },
  { icon: "★", title: "Contest rules & smart reminders", detail: "Enable Stretch / Bare Minimum rules and automatic inactivity/unsolved nudges." },
  { icon: "↗", title: "Pulse alerts & custom charts", detail: "Spot inactivity or rating drops on your roster and build custom progress charts." },
];

/**
 * Collapsible overview of Coach Mode's capabilities on /coach, tailored to
 * either the student ("trainee") or coach ("coach") tab.
 */
export function CoachGuide({ role, defaultOpen = false }: { role: "trainee" | "coach"; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const items = role === "trainee" ? TRAINEE_GUIDE : COACH_GUIDE;
  const heading = role === "trainee" ? "WHAT YOU CAN DO WITH A COACH" : "WHAT YOU CAN DO AS A COACH";

  return (
    <div className="border-2 border-line bg-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 bg-sky/35 px-3 py-2 text-left text-sm font-semibold hover:bg-sky/55"
      >
        <span className="flex items-center gap-2">
          <span className="inline-block border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] leading-none text-ink">
            ? GUIDE
          </span>
          <span>{heading}</span>
        </span>
        <span className="chip text-xs">{open ? "▲ HIDE" : "▼ EXPLORE"}</span>
      </button>
      {open && (
        <ul className="grid gap-2.5 border-t-2 border-line p-3 text-sm sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.title} className="flex items-start gap-2.5 border border-ink/15 bg-panel/60 p-2">
              <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center border border-line bg-surface text-xs">
                {item.icon}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{item.title}</p>
                <p className="text-xs text-ink/75">{item.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
