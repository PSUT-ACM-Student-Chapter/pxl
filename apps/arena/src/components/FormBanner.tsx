"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { describeDeadline, FORM_CATEGORIES, type FormCategory } from "@/lib/form-schema";

const CATEGORY_ICON: Record<FormCategory, string> = {
  contest: "🏆",
  event: "🎉",
  training: "📚",
  membership: "🪪",
  other: "📝",
};

const emptySubscribe = () => () => {};

/** Tiny retro 16x16 pixel buddy that trots across the banner nudging students toward the CTA. */
function PxlRunnerSprite({ urgent, soon }: { urgent: boolean; soon: boolean }) {
  const accent = urgent ? "#fde047" : soon ? "#fef08a" : "#22c55e";
  return (
    <span
      aria-hidden
      className={`pxl-runner-track pointer-events-none relative hidden h-6 w-20 shrink-0 overflow-hidden sm:inline-block ${
        urgent ? "pxl-runner-fast" : soon ? "pxl-runner-med" : "pxl-runner-chill"
      }`}
    >
      {/* Dotted pixel ground line */}
      <span className="absolute right-0 bottom-0.5 left-0 border-b border-dashed border-current/35" />
      <span className="pxl-runner-mover absolute bottom-0.5 left-0 inline-flex items-end">
        <svg
          width="18"
          height="20"
          viewBox="0 0 9 10"
          shapeRendering="crispEdges"
          className="pxl-runner-bob"
        >
          {/* Floating ! alert when deadline is approaching */}
          {(urgent || soon) && (
            <>
              <rect x="7" y="0" width="1" height="2" fill={accent} />
              <rect x="7" y="3" width="1" height="1" fill={accent} />
            </>
          )}
          {/* Pixel antenna / cap */}
          <rect x="3" y="1" width="2" height="1" fill={accent} />
          {/* Head */}
          <rect x="2" y="2" width="4" height="3" fill="currentColor" />
          {/* Eyes */}
          <rect x="4" y="3" width="1" height="1" fill={urgent ? "#7f1d1d" : "#0b1220"} />
          {/* Body */}
          <rect x="2" y="5" width="4" height="3" fill={accent} />
          {/* Running arm */}
          <rect x="6" y="6" width="1" height="1" fill="currentColor" />
          {/* Legs */}
          <rect x="2" y="8" width="1" height="2" fill="currentColor" />
          <rect x="5" y="8" width="1" height="2" fill="currentColor" />
        </svg>
      </span>
    </span>
  );
}

export function FormBanner({
  id,
  slug,
  title,
  category,
  closesAt,
  eventSummary,
  blurb,
  nowMs,
}: {
  id: string;
  slug: string;
  title: string;
  category: FormCategory;
  closesAt: string | null;
  eventSummary?: string | null;
  blurb?: string | null;
  nowMs?: number;
}) {
  const pathname = usePathname();
  const storageKey = `pxl_form_banner_dismissed_${id}`;
  const [dismissedLocal, setDismissedLocal] = useState(false);
  const dismissedStored = useSyncExternalStore(
    emptySubscribe,
    () => {
      try {
        return sessionStorage.getItem(storageKey) === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );
  const dismissed = dismissedLocal || dismissedStored;

  const formHref = `/forms/${slug}`;
  if (dismissed || pathname === formHref || pathname?.startsWith(`${formHref}/`)) {
    return null;
  }

  const deadline = closesAt ? describeDeadline(new Date(closesAt), nowMs ? new Date(nowMs) : undefined) : null;
  if (deadline?.urgency === "closed") return null;

  const isUrgent = deadline?.urgency === "urgent";
  const isSoon = deadline?.urgency === "soon";
  const cat = FORM_CATEGORIES[category];
  const icon = CATEGORY_ICON[category] ?? "📝";

  const toneClass = isUrgent
    ? "bg-[#7f1d1d] text-white border-b-[3px] border-[#450a0a]"
    : isSoon
      ? "bg-[#b45309] text-white border-b-[3px] border-line"
      : "bg-sky text-ink border-b-[3px] border-line";

  const pillClass = isUrgent || isSoon
    ? "border border-white/35 bg-black/25 text-white"
    : "border border-line/40 bg-surface/85 text-ink";

  function handleDismiss() {
    setDismissedLocal(true);
    try {
      sessionStorage.setItem(storageKey, "1");
    } catch {
      // Ignore
    }
  }

  return (
    <aside aria-label="Open form announcement" className={`announcement relative overflow-hidden ${toneClass}`}>
      <style>{`
        @keyframes pxlBannerRun {
          0%   { transform: translateX(0px); }
          45%  { transform: translateX(56px); }
          50%  { transform: translateX(62px); }
          55%  { transform: translateX(54px); }
          95%  { transform: translateX(0px); }
          100% { transform: translateX(0px); }
        }
        @keyframes pxlBannerBob {
          0%, 100% { transform: translateY(0px); }
          50%      { transform: translateY(-2px); }
        }
        .pxl-runner-chill .pxl-runner-mover { animation: pxlBannerRun 5.2s steps(18) infinite; }
        .pxl-runner-med   .pxl-runner-mover { animation: pxlBannerRun 3.2s steps(16) infinite; }
        .pxl-runner-fast  .pxl-runner-mover { animation: pxlBannerRun 1.9s steps(14) infinite; }
        .pxl-runner-chill .pxl-runner-bob   { animation: pxlBannerBob 0.55s steps(2) infinite; }
        .pxl-runner-med   .pxl-runner-bob   { animation: pxlBannerBob 0.38s steps(2) infinite; }
        .pxl-runner-fast  .pxl-runner-bob   { animation: pxlBannerBob 0.24s steps(2) infinite; }
        @media (prefers-reduced-motion: reduce) {
          .pxl-runner-mover, .pxl-runner-bob { animation: none !important; }
        }
      `}</style>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span aria-hidden className="text-lg leading-none">
            {isUrgent ? "🚨" : icon}
          </span>
          <span className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${pillClass}`}>
            {isUrgent ? "CLOSING SOON" : `${cat.label} OPEN`}
          </span>
          <strong className="font-term text-xl leading-tight tracking-wide">{title}</strong>
          {eventSummary && (
            <span className={`px-1.5 py-0.5 font-sans text-[11px] font-semibold ${pillClass}`}>
              📅 {eventSummary}
            </span>
          )}
          {deadline && (
            <span
              className={`px-1.5 py-0.5 font-sans text-[11px] font-bold ${
                isUrgent
                  ? "animate-pulse bg-amber text-ink"
                  : isSoon
                    ? "bg-white/20 text-white"
                    : "bg-surface/75 text-ink"
              }`}
            >
              ⏰ {deadline.countdown}
            </span>
          )}
          {blurb && (
            <span
              className={`hidden basis-full truncate font-sans text-xs sm:block ${
                isUrgent || isSoon ? "text-white/90" : "text-ink/80"
              }`}
            >
              {blurb}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <PxlRunnerSprite urgent={isUrgent} soon={isSoon} />
          <Link
            href={formHref}
            className={`chip whitespace-nowrap ${
              isUrgent ? "!border-white !bg-amber !text-ink hover:!bg-white" : ""
            }`}
          >
            {isUrgent ? "REGISTER NOW ▶" : "FILL FORM ▶"}
          </Link>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss banner"
            title="Dismiss for this session"
            className={`px-1.5 font-sans text-sm font-bold ${
              isUrgent || isSoon ? "text-white/75 hover:text-white" : "text-ink/70 hover:text-ink"
            }`}
          >
            ✕
          </button>
        </div>
      </div>
    </aside>
  );
}
