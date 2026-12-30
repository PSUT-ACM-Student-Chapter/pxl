"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import {
  getPageNudge,
  getRoleTips,
  tourMatchesPath,
  toursForContext,
  type PageNudge,
  type QuickTip,
  type ResolvedTour,
  type ResolvedTourStep,
  type TourContext,
} from "@/lib/tours";
import { logDiscordNudgeClick } from "@/app/notifications/actions";
import { Pxl } from "@pxl/ui/pxl";

// PXL's modular product tours & contextual nudges.
// - Each tour walks through real pages, scrolling to and spotlighting `data-tour="…"` elements.
// - Tours & tips are filtered by the viewer's role (student, trainer, HIIT/forms/tournament/coaching
//   manager, admin, developer).
// - Auto-offers appear at most once per workspace, and a global "Stop showing" toggle silences
//   all future auto-offers while keeping manual launch available from the footer, /help,
//   the account menu, and Ctrl/⌘+K.

const LEGACY_SEEN = "pxl-tour-seen";
const KEY_MUTED = "pxl-tour-muted";
const KEY_DONE = "pxl-tour-done";
const KEY_NUDGED = "pxl-tour-nudged";

const EVENT_START = "pxl:tour";
const EVENT_STATE = "pxl:tour-state";

const GLOBAL_TARGETS = new Set(["nav", "tabs", "menu", "search", "theme", "account", "help"]);

const TourCtx = createContext<TourContext | null>(null);

/** Provides the viewer's TourContext from RootLayout to any client component (e.g. TourHub on /help). */
export function TourProvider({ context, children }: { context: TourContext; children: React.ReactNode }) {
  return <TourCtx.Provider value={context}>{children}</TourCtx.Provider>;
}

/** Read the viewer's TourContext (roles, Discord, coaching state) from RootLayout. */
export function useTourContext(): TourContext | null {
  return useContext(TourCtx);
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {}
}

function readList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function addToList(key: string, id: string): string[] {
  const next = Array.from(new Set([...readList(key), id]));
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {}
  return next;
}

function notifyStateChange() {
  document.dispatchEvent(new Event(EVENT_STATE));
}

function isMuted(): boolean {
  return readFlag(KEY_MUTED);
}

function setMutedGlobal(muted: boolean) {
  writeFlag(KEY_MUTED, muted);
  if (muted) writeFlag(LEGACY_SEEN, true);
  notifyStateChange();
}

function hasDismissedNudge(id: string): boolean {
  if (id === "home" && readFlag(LEGACY_SEEN)) return true;
  return readList(KEY_NUDGED).includes(id);
}

function markNudgeDismissed(id: string) {
  addToList(KEY_NUDGED, id);
  if (id === "home") writeFlag(LEGACY_SEEN, true);
  notifyStateChange();
}

function markTourDone(id: string) {
  addToList(KEY_DONE, id);
  if (id === "essentials") writeFlag(LEGACY_SEEN, true);
  notifyStateChange();
}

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

/** True when `pathname` + `searchParams` match `targetPath` (including any query params it specifies). */
function matchesStepLocation(targetPath: string | undefined, pathname: string, searchParams: URLSearchParams): boolean {
  if (!targetPath) return true;
  const [targetPathname, targetQuery] = targetPath.split("?");
  if (pathname !== targetPathname) return false;
  if (!targetQuery) return true;
  const expected = new URLSearchParams(targetQuery);
  for (const [k, v] of expected.entries()) {
    if (searchParams.get(k) !== v) return false;
  }
  return true;
}

/** Starts a specific tour by ID, or opens the Tour Picker when omitted. */
export function startTour(tourId?: string) {
  document.dispatchEvent(new CustomEvent(EVENT_START, { detail: { tourId: tourId ?? null } }));
}

export function openTourPicker() {
  startTour(undefined);
}

export function TourButton({
  tourId,
  className = "btn btn-ghost",
  children = "🗺 TOUR WITH PXL",
}: {
  tourId?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <button type="button" onClick={() => startTour(tourId)} className={className}>
      {children}
    </button>
  );
}

export function TourFooterButton() {
  return (
    <button type="button" onClick={openTourPicker} className="underline hover:text-paper">
      tour with pxl
    </button>
  );
}

function useTourPrefs() {
  const [muted, setMuted] = useState(false);
  const [doneIds, setDoneIds] = useState<string[]>([]);

  useEffect(() => {
    const sync = () => {
      setMuted(isMuted());
      setDoneIds(readList(KEY_DONE));
    };
    const t = setTimeout(sync, 0);
    document.addEventListener(EVENT_STATE, sync);
    return () => {
      clearTimeout(t);
      document.removeEventListener(EVENT_STATE, sync);
    };
  }, []);

  return { muted, doneIds };
}

/** Inline Tour Hub for /help: reads TourContext from RootLayout (zero extra queries). */
export function TourHub() {
  const context = useContext(TourCtx);
  const tours = useMemo(() => (context ? toursForContext(context) : []), [context]);
  const tips = useMemo(() => (context ? getRoleTips(context) : []), [context]);
  const { muted, doneIds } = useTourPrefs();

  if (!context) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink/80">
          Pick a short walkthrough for what you&apos;re working on — only tours for your role are shown.
        </p>
        <button type="button" className="chip" onClick={() => setMutedGlobal(!muted)}>
          {muted ? "🔔 RE-ENABLE AUTO-TIPS" : "🔕 STOP SHOWING AUTO-TIPS"}
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tours.map((t) => (
          <TourPickerCard key={t.id} tour={t} done={doneIds.includes(t.id)} onPick={() => startTour(t.id)} />
        ))}
      </div>

      {tips.length > 0 && (
        <div className="border-t-2 border-ink/15 pt-3">
          <p className="font-pixel text-[8px] text-ink/70">QUICK TIPS FOR YOU</p>
          <QuickTipsList tips={tips} grid />
        </div>
      )}
    </div>
  );
}

/** Global tour controller mounted in RootLayout (Suspense-wrapped for useSearchParams). */
export function PxlTour({ context }: { context: TourContext }) {
  return (
    <Suspense>
      <PxlTourInner context={context} />
    </Suspense>
  );
}

function PxlTourInner({ context }: { context: TourContext }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const tours = useMemo(() => toursForContext(context), [context]);
  const tips = useMemo(() => getRoleTips(context), [context]);
  const { muted, doneIds } = useTourPrefs();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [step, setStep] = useState<number>(0);
  const [nudge, setNudge] = useState<PageNudge | null>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const activeTour: ResolvedTour | null = useMemo(
    () => (activeTourId ? tours.find((t) => t.id === activeTourId) ?? null : null),
    [activeTourId, tours],
  );
  const steps = useMemo(() => activeTour?.steps ?? [], [activeTour]);

  const relevantTours = useMemo(() => tours.filter((t) => tourMatchesPath(t, pathname)), [tours, pathname]);
  const otherTours = useMemo(() => tours.filter((t) => !tourMatchesPath(t, pathname)), [tours, pathname]);

  const beginTour = useCallback(
    (tourId: string) => {
      const found = tours.find((t) => t.id === tourId) ?? tours[0];
      if (!found) return;
      captureArenaEvent("tour_started", { tour_id: found.id, steps_total: found.steps.length });
      setNudge(null);
      setPickerOpen(false);
      setActiveTourId(found.id);
      setStep(0);
    },
    [tours],
  );

  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  const closeTour = useCallback(
    (completed = false) => {
      if (activeTourId) {
        if (completed) {
          markTourDone(activeTourId);
          captureArenaEvent("tour_completed", { tour_id: activeTourId, steps_total: steps.length });
        } else {
          captureArenaEvent("tour_dismissed", {
            tour_id: activeTourId,
            at_step_index: stepRef.current,
            steps_total: steps.length,
          });
        }
      }
      setActiveTourId(null);
      setBox(null);
    },
    [activeTourId, steps.length],
  );

  const stopShowingAll = useCallback(() => {
    if (activeTourId) closeTour(stepRef.current >= steps.length);
    setMutedGlobal(true);
    setNudge(null);
  }, [activeTourId, closeTour, steps.length]);

  // Listen for `pxl:tour` from buttons, footer, account menu, and Ctrl/⌘+K.
  useEffect(() => {
    const onStart = (e: Event) => {
      const detail = (e as CustomEvent<{ tourId?: string | null }>).detail;
      const requested = detail?.tourId ?? null;
      setNudge(null);
      if (requested) {
        beginTour(requested);
      } else {
        setActiveTourId(null);
        setBox(null);
        setPickerOpen(true);
      }
    };
    document.addEventListener(EVENT_START, onStart);
    return () => document.removeEventListener(EVENT_START, onStart);
  }, [beginTour]);

  // Contextual one-time nudge on eligible pages (clears immediately on navigation/mute).
  useEffect(() => {
    const clear = setTimeout(() => setNudge(null), 0);
    const candidate = getPageNudge(pathname, context);
    if (!candidate || muted || hasDismissedNudge(candidate.id) || activeTourId || pickerOpen) {
      return () => clearTimeout(clear);
    }
    const show = setTimeout(() => {
      if (!isMuted() && !hasDismissedNudge(candidate.id)) setNudge(candidate);
    }, 800);
    return () => {
      clearTimeout(clear);
      clearTimeout(show);
    };
  }, [pathname, context, muted, activeTourId, pickerOpen]);

  // Prefetch the next couple of steps' routes so clicking Next is instant.
  const prefetched = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeTour) return;
    for (const idx of [step + 1, step + 2, step - 1]) {
      const p = steps[idx]?.path;
      if (p && !prefetched.current.has(p)) {
        prefetched.current.add(p);
        router.prefetch(p);
      }
    }
  }, [activeTour, step, steps, router]);

  // Navigate to the current step's page once per step.
  const curStep: ResolvedTourStep | null = activeTour && step < steps.length ? steps[step] : null;
  const went = useRef<ResolvedTourStep | null>(null);
  useEffect(() => {
    if (!curStep) {
      went.current = null;
      return;
    }
    if (went.current === curStep) return;
    went.current = curStep;
    if (curStep.path && window.location.pathname + window.location.search !== curStep.path) {
      router.push(curStep.path);
    }
  }, [curStep, router]);

  // Spotlight the step's target immediately once its pathname + query params match, tracking at 60fps.
  const waitingForPage = Boolean(curStep?.path && !matchesStepLocation(curStep.path, pathname, searchParams));
  useEffect(() => {
    if (!curStep || waitingForPage || !curStep.targets.length) {
      const clear = setTimeout(() => setBox(null), 0);
      return () => clearTimeout(clear);
    }

    let cancelled = false;
    let el: HTMLElement | null = null;
    let rafId = 0;
    let trackRaf = 0;
    let pendingFindRaf = 0;
    let ro: ResizeObserver | null = null;
    let mo: MutationObserver | null = null;
    let giveUpTimer: ReturnType<typeof setTimeout> | null = null;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const observeRoot = curStep.targets.some((t) => GLOBAL_TARGETS.has(t))
      ? document.body
      : (document.getElementById("main") ?? document.body);

    const startObserving = () => {
      if (mo || cancelled) return;
      mo = new MutationObserver(() => {
        if (pendingFindRaf || cancelled) return;
        pendingFindRaf = requestAnimationFrame(() => {
          pendingFindRaf = 0;
          tryFind();
        });
      });
      mo.observe(observeRoot, { childList: true, subtree: true });
      giveUpTimer = setTimeout(() => {
        mo?.disconnect();
        mo = null;
      }, 4000);
    };

    const place = () => {
      if (cancelled || !el) return;
      if (!el.isConnected) {
        ro?.disconnect();
        ro = null;
        el = null;
        const replacement = findTarget(curStep.targets);
        if (replacement) {
          attach(replacement);
        } else {
          setBox(null);
          startObserving();
        }
        return;
      }
      const r = el.getBoundingClientRect();
      setBox(r.width > 0 && r.height > 0 ? r : null);
    };

    const attach = (target: HTMLElement) => {
      el = target;
      mo?.disconnect();
      mo = null;
      if (giveUpTimer) {
        clearTimeout(giveUpTimer);
        giveUpTimer = null;
      }

      const r = target.getBoundingClientRect();
      const inView = r.top >= 72 && r.bottom <= window.innerHeight - 140;
      if (!inView) {
        target.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
      }
      place();

      if (!inView && !reduce) {
        const until = performance.now() + 550;
        const tick = () => {
          if (cancelled) return;
          place();
          if (performance.now() < until) trackRaf = requestAnimationFrame(tick);
        };
        trackRaf = requestAnimationFrame(tick);
      }

      if (typeof ResizeObserver !== "undefined") {
        ro?.disconnect();
        ro = new ResizeObserver(place);
        ro.observe(target);
      }
    };

    const tryFind = () => {
      if (cancelled || el) return;
      const found = findTarget(curStep.targets);
      if (found) attach(found);
    };

    rafId = requestAnimationFrame(() => {
      tryFind();
      if (!el && !cancelled) startObserving();
    });

    window.addEventListener("resize", place, { passive: true });
    window.addEventListener("scroll", place, { capture: true, passive: true });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(trackRaf);
      cancelAnimationFrame(pendingFindRaf);
      if (giveUpTimer) clearTimeout(giveUpTimer);
      mo?.disconnect();
      ro?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [curStep, waitingForPage]);

  // Focus dialog heading on step change.
  useEffect(() => {
    if (activeTour) heading.current?.focus({ preventScroll: true });
  }, [activeTour, step]);

  // Keyboard shortcuts for active tour or picker modal.
  useEffect(() => {
    if (!activeTour && !pickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "Escape") {
        if (pickerOpen) setPickerOpen(false);
        else closeTour(step >= steps.length);
      }
      if (!activeTour) return;
      if (e.key === "ArrowRight") {
        if (step + 1 >= steps.length) markTourDone(activeTour.id);
        setStep((n) => Math.min(n + 1, steps.length));
      }
      if (e.key === "ArrowLeft") setStep((n) => Math.max(n - 1, 0));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [activeTour, pickerOpen, closeTour, step, steps.length]);

  // 1. Tour Picker Modal
  if (pickerOpen) {
    return (
      <div
        className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) setPickerOpen(false);
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-picker-title"
          className="flex max-h-[85vh] w-full max-w-2xl flex-col border-[3px] border-line bg-panel shadow-[8px_8px_0_0_var(--color-shadow)]"
        >
          <div className="flex items-center gap-3 border-b-[3px] border-line bg-navy px-4 py-3 text-paper">
            <Pxl size={36} mood="happy" />
            <div className="min-w-0 flex-1">
              <h2 id="tour-picker-title" className="font-pixel text-xs leading-relaxed sm:text-sm">
                TOURS WITH PXL
              </h2>
              <p className="font-term text-lg text-phosphor">&gt; pick a guided tour or quick tip for your role</p>
            </div>
            <button type="button" onClick={() => setPickerOpen(false)} className="chip" aria-label="Close tour picker">
              ✕
            </button>
          </div>

          <div className="space-y-5 overflow-y-auto p-4">
            {relevantTours.length > 0 && (
              <div className="space-y-2">
                <p className="font-pixel text-[8px] text-acm-dark">RELEVANT TO THIS PAGE</p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {relevantTours.map((t) => (
                    <TourPickerCard key={t.id} tour={t} done={doneIds.includes(t.id)} highlight onPick={() => beginTour(t.id)} />
                  ))}
                </div>
              </div>
            )}

            {otherTours.length > 0 && (
              <div className="space-y-2">
                <p className="font-pixel text-[8px] text-ink/70">
                  {relevantTours.length > 0 ? "OTHER TOURS FOR YOU" : "TOURS FOR YOU"}
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {otherTours.map((t) => (
                    <TourPickerCard key={t.id} tour={t} done={doneIds.includes(t.id)} onPick={() => beginTour(t.id)} />
                  ))}
                </div>
              </div>
            )}

            {tips.length > 0 && (
              <div className="space-y-2 border-t-2 border-ink/15 pt-3">
                <p className="font-pixel text-[8px] text-ink/70">QUICK TIPS</p>
                <QuickTipsList tips={tips.slice(0, 4)} onNavigate={() => setPickerOpen(false)} />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/15 bg-surface px-4 py-2.5 text-xs">
            <button type="button" className="chip" onClick={() => setMutedGlobal(!muted)}>
              {muted ? "🔔 AUTO-TIPS MUTED · RE-ENABLE" : "🔕 STOP SHOWING AUTO-TIPS"}
            </button>
            <Link href="/help" onClick={() => setPickerOpen(false)} className="font-semibold text-acm-dark underline">
              Open Help &amp; all tours →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 2. Contextual one-time Nudge / Welcome Offer
  if (!activeTour) {
    if (!nudge) return null;
    return (
      <aside
        aria-label="PXL tip and tour offer"
        className="fixed right-3 bottom-20 z-50 flex max-w-sm items-start gap-3 border-2 border-line bg-panel p-3 shadow-[4px_4px_0_0_var(--color-shadow)] md:bottom-4"
      >
        <Pxl size={44} mood="happy" />
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p className="leading-snug">
            <strong>{nudge.headline}</strong> {nudge.tip}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {nudge.href ? (
              <a
                href={nudge.href}
                target={nudge.external ? "_blank" : undefined}
                rel={nudge.external ? "noreferrer noopener" : undefined}
                className="chip"
                onClick={() => {
                  markNudgeDismissed(nudge.id);
                  if (nudge.logSource) void logDiscordNudgeClick(nudge.logSource);
                  setNudge(null);
                }}
              >
                {nudge.cta}
              </a>
            ) : (
              <button
                type="button"
                className="chip"
                onClick={() => {
                  markNudgeDismissed(nudge.id);
                  if (nudge.tourId) beginTour(nudge.tourId);
                }}
              >
                {nudge.cta}
              </button>
            )}
            <button
              type="button"
              className="chip"
              onClick={() => {
                markNudgeDismissed(nudge.id);
                setNudge(null);
              }}
            >
              GOT IT
            </button>
            <button
              type="button"
              className="text-xs text-ink/70 underline hover:text-ink"
              onClick={stopShowingAll}
            >
              Don&apos;t show again
            </button>
          </div>
        </div>
      </aside>
    );
  }

  // 3. Active Tour Spotlight + Dialog
  const done = step >= steps.length;
  return (
    <>
      {box && curStep && !waitingForPage && (
        <div
          aria-hidden
          className="pointer-events-none fixed top-0 left-0 z-[60] border-[3px] border-amber shadow-[0_0_0_4px_rgb(242_177_52_/_0.35),0_0_24px_rgb(242_177_52_/_0.6)] will-change-transform"
          style={{
            transform: `translate3d(${Math.round(box.left - 6)}px, ${Math.round(box.top - 6)}px, 0)`,
            width: Math.round(box.width + 12),
            height: Math.round(box.height + 12),
          }}
        />
      )}
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className="fixed inset-x-3 bottom-20 z-[61] mx-auto max-w-md border-[3px] border-line bg-panel p-4 shadow-[6px_6px_0_0_var(--color-shadow)] md:right-4 md:bottom-4 md:left-auto md:mx-0 md:w-[27rem]"
      >
        <div className="flex items-start gap-3">
          <Pxl size={48} mood={done ? "happy" : "idle"} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-ink/70">
              {done ? `${activeTour.title.toUpperCase()} · DONE` : curStep!.section} · {Math.min(step + 1, steps.length)} / {steps.length}
              {waitingForPage && <span className="ml-1.5 text-acm-dark">· LOADING…</span>}
            </p>
            <h2 id="tour-title" ref={heading} tabIndex={-1} className="font-pixel text-sm leading-relaxed text-title outline-none">
              {done ? "You're ready!" : curStep!.title}
            </h2>
          </div>
          <button type="button" onClick={() => closeTour(done)} className="chip" aria-label="Close the tour">
            ✕
          </button>
        </div>

        <p id="tour-text" aria-live="polite" className="mt-2 text-sm leading-relaxed">
          {done
            ? `You finished ${activeTour.title}. Open "tour with pxl" at the bottom of any page or visit Help anytime to explore another tour.`
            : curStep!.text}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="chip" disabled={step === 0} onClick={() => setStep(step - 1)}>
            ◀ BACK
          </button>
          {done ? (
            <>
              <button
                type="button"
                className="btn !px-4 !py-2"
                onClick={() => {
                  closeTour(true);
                  setPickerOpen(true);
                }}
              >
                🗺 MORE TOURS
              </button>
              <button type="button" className="chip ml-auto" onClick={() => closeTour(true)}>
                DONE ✓
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn !px-4 !py-2"
              onClick={() => {
                if (step + 1 >= steps.length) markTourDone(activeTour.id);
                setStep(step + 1);
              }}
            >
              {step + 1 >= steps.length ? "FINISH ▶" : "NEXT ▶"}
            </button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink/70">
          <span>← → to move · Esc to exit</span>
          <button type="button" onClick={stopShowingAll} className="underline hover:text-ink">
            Stop showing tours
          </button>
        </div>
      </div>
    </>
  );
}

function TourPickerCard({
  tour,
  done,
  highlight = false,
  onPick,
}: {
  tour: ResolvedTour;
  done: boolean;
  highlight?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      className={`flex flex-col justify-between gap-2 border-2 border-line p-3 text-left transition-transform hover:-translate-y-0.5 ${
        highlight ? "bg-amber/20 hover:bg-amber/30" : "bg-surface hover:bg-panel"
      }`}
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-pixel text-[9px] leading-relaxed text-title">
            {tour.icon} {tour.title}
          </span>
          {done && (
            <span className="border border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[7px] text-ink">
              ✓ DONE
            </span>
          )}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-ink/80">{tour.summary}</p>
      </div>
      <p className="font-term text-base text-acm-dark">
        ▶ {tour.steps.length} step{tour.steps.length === 1 ? "" : "s"}
      </p>
    </button>
  );
}

function QuickTipsList({
  tips,
  grid = false,
  onNavigate,
}: {
  tips: QuickTip[];
  grid?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <ul className={grid ? "mt-2 grid gap-2 sm:grid-cols-2" : "space-y-2"}>
      {tips.map((tip) => (
        <li
          key={tip.id}
          className="flex flex-wrap items-start justify-between gap-2 border-2 border-line bg-surface px-3 py-2 text-xs"
        >
          <div className="min-w-0 flex-1">
            <strong>
              {tip.icon} {tip.title}:
            </strong>{" "}
            <span className="text-ink/80">{tip.text}</span>
          </div>
          {tip.href &&
            (tip.external ? (
              <a href={tip.href} target="_blank" rel="noreferrer noopener" className="chip shrink-0">
                {tip.hrefLabel ?? "OPEN ↗"}
              </a>
            ) : (
              <Link href={tip.href} onClick={onNavigate} className="chip shrink-0">
                {tip.hrefLabel ?? "OPEN ▶"}
              </Link>
            ))}
        </li>
      ))}
    </ul>
  );
}
