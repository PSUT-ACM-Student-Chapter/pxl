"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { traineeHref, traineeNeighbors } from "@/lib/coach-stats";
import { rankColor } from "@/lib/scoring";

export type RosterTrainee = { handle: string; rating: number | null };

/**
 * Coach's roster bar on /coach/[handle]: one-click tabs for every trainee,
 * compact ◀ / ▶ steppers, and `[` / `]` keyboard shortcuts (ignored while
 * typing or in a dialog). Keeps the current tab (and progress frame).
 */
export function TraineeSwitcher({ trainees, current, query }: { trainees: RosterTrainee[]; current: string; query: string }) {
  const router = useRouter();
  const nav = traineeNeighbors(
    trainees.map((t) => t.handle),
    current,
  );
  const prevHref = nav ? traineeHref(nav.prev, query) : null;
  const nextHref = nav ? traineeHref(nav.next, query) : null;

  useEffect(() => {
    if (!prevHref || !nextHref) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== "[" && e.key !== "]") return;
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable]"))) return;
      e.preventDefault();
      window.dispatchEvent(new Event("pxl:start"));
      router.push(e.key === "[" ? prevHref : nextHref);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [prevHref, nextHref, router]);

  if (!nav || !prevHref || !nextHref) return null;

  return (
    <nav aria-label="Your trainees" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-pixel text-[8px] tracking-widest text-ink/70">
          YOUR TRAINEES · {nav.index + 1}/{trainees.length}
        </span>
        <div className="flex items-center gap-1.5">
          <Link
            href={prevHref}
            aria-label={`Previous trainee: ${nav.prev}`}
            title={`Previous: ${nav.prev} ([)`}
            className="inline-flex h-7 items-center gap-1 border-2 border-line bg-panel px-2 font-pixel text-[8px] text-ink hover:bg-beige focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            <span aria-hidden>◀</span>
            <kbd aria-hidden className="hidden font-sans text-[11px] font-normal text-ink/60 sm:inline">
              [
            </kbd>
          </Link>
          <Link
            href={nextHref}
            aria-label={`Next trainee: ${nav.next}`}
            title={`Next: ${nav.next} (])`}
            className="inline-flex h-7 items-center gap-1 border-2 border-line bg-panel px-2 font-pixel text-[8px] text-ink hover:bg-beige focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
          >
            <kbd aria-hidden className="hidden font-sans text-[11px] font-normal text-ink/60 sm:inline">
              ]
            </kbd>
            <span aria-hidden>▶</span>
          </Link>
        </div>
      </div>

      <div className="-mx-4 overflow-x-auto px-4 pb-1">
        <ul className="flex min-w-max gap-2 md:min-w-0 md:flex-wrap">
          {trainees.map((t, i) => {
            const active = i === nav.index;
            return (
              <li key={t.handle}>
                <Link
                  href={traineeHref(t.handle, query)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-10 items-center gap-2 border-[3px] border-line px-3 py-1.5 text-sm font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                    active
                      ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]"
                      : "bg-panel text-ink shadow-[3px_3px_0_0_var(--color-shadow)] hover:bg-beige"
                  }`}
                >
                  {active ? (
                    <span aria-hidden className="font-pixel text-[8px]">
                      ▶
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 border border-line"
                      style={{ backgroundColor: rankColor(t.rating) }}
                    />
                  )}
                  <span>{t.handle}</span>
                  {t.rating !== null && (
                    <span className={`font-term text-base leading-none ${active ? "text-glow" : "text-ink/70"}`}>
                      {t.rating}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
