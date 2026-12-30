"use client";

import { useEffect, useRef, useState } from "react";
import { CATS, type CatId } from "@/lib/cats";
import {
  DUCK_BUDDIES,
  DUCK_BUDDY_IDS,
  DUCK_QUICK_PROMPTS,
  replyToDuckMessage,
  type DuckBuddyId,
  type RunFinishedReaction,
  type RunReactionBuddyId,
  type RunReactionSpot,
} from "@/lib/rubber-duck";
import { BO_DUCK_PROFILE, matchesBoSecretQuery, replyAsBo } from "@/lib/panda";
import { CatFace, CatSprite, RubberDuckSprite } from "@pxl/ui/pets";
import { PandaFace, PandaSprite } from "@pxl/ui/pets";
import { captureIdeEvent } from "./PostHogAnalytics";

type ActiveDuckBuddyId = RunReactionBuddyId;

interface DuckMessage {
  id: number;
  sender: "user" | "buddy";
  buddy?: ActiveDuckBuddyId;
  text: string;
}

function duckProfileFor(id: ActiveDuckBuddyId) {
  return id === "bo" ? BO_DUCK_PROFILE : DUCK_BUDDIES[id];
}

const MAX_DUCK_MESSAGES = 60;

export interface IdeRubberDuckSeed {
  buddy?: DuckBuddyId;
  /** Optional error or problem context when opened from IdeErrorCat. */
  context?: string;
  /** Monotonic sequence so re-opening with the same error refreshes the session. */
  seq?: number;
}

function buildInitialMessages(buddy: DuckBuddyId, context?: string): DuckMessage[] {
  const greeting: DuckMessage = { id: 1, sender: "buddy", buddy, text: DUCK_BUDDIES[buddy].greeting };
  if (!context?.trim()) return [greeting];
  return [
    greeting,
    { id: 2, sender: "user", text: context.trim() },
    { id: 3, sender: "buddy", buddy, text: replyToDuckMessage(buddy, context, 0, greeting.text) },
  ];
}

/**
 * Interactive local rubber-duck debugging drawer for PXL IDE.
 * Students can talk through bugs with Luna, Whiskers, or Socks (each with a
 * tiny squeaky pixel rubber ducky) — or solo Quackers the classic rubber duck!
 */
export function IdeRubberDuckPanel({
  open,
  seed,
  contestMode = false,
  onClose,
}: {
  open: boolean;
  seed: IdeRubberDuckSeed | null;
  contestMode?: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  const sessionKey = `${seed?.seq ?? 0}:${seed?.buddy ?? "luna"}:${seed?.context ?? ""}`;
  return (
    <IdeRubberDuckBody
      key={sessionKey}
      initialBuddy={seed?.buddy ?? "luna"}
      initialContext={seed?.context}
      contestMode={contestMode}
      onClose={onClose}
    />
  );
}

function IdeRubberDuckBody({
  initialBuddy,
  initialContext,
  contestMode,
  onClose,
}: {
  initialBuddy: DuckBuddyId;
  initialContext?: string;
  contestMode: boolean;
  onClose: () => void;
}) {
  const [buddy, setBuddy] = useState<ActiveDuckBuddyId>(initialBuddy);
  const [messages, setMessages] = useState<DuckMessage[]>(() => buildInitialMessages(initialBuddy, initialContext));
  const [draft, setDraft] = useState("");
  const [celebrating, setCelebrating] = useState(false);
  const [squeaking, setSqueaking] = useState(false);
  const [petted, setPetted] = useState(false);

  const nextIdRef = useRef(messages.length + 1);
  const turnRef = useRef(initialContext ? 1 : 0);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const squeakTimerRef = useRef<number | null>(null);
  const petTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".cm-editor")) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (squeakTimerRef.current) window.clearTimeout(squeakTimerRef.current);
      if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    };
  }, [onClose]);

  const profile = duckProfileFor(buddy);

  const appendMessages = (...entries: DuckMessage[]) => {
    setMessages((prev) => [...prev, ...entries].slice(-MAX_DUCK_MESSAGES));
  };

  const switchBuddy = (nextBuddy: DuckBuddyId) => {
    if (nextBuddy === buddy) return;
    setBuddy(nextBuddy);
    setCelebrating(false);
    const id = nextIdRef.current++;
    appendMessages({ id, sender: "buddy", buddy: nextBuddy, text: DUCK_BUDDIES[nextBuddy].greeting });
  };

  const sendText = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setCelebrating(false);
    const lastBuddyMsg = [...messages].reverse().find((m) => m.sender === "buddy")?.text;
    const summonBo = !contestMode && buddy !== "bo" && matchesBoSecretQuery(text);
    const activeBuddy: ActiveDuckBuddyId = summonBo ? "bo" : buddy;
    if (summonBo) setBuddy("bo");

    const reply = summonBo
      ? BO_DUCK_PROFILE.greeting
      : activeBuddy === "bo"
        ? replyAsBo(text, turnRef.current++, lastBuddyMsg)
        : replyToDuckMessage(activeBuddy, text, turnRef.current++, lastBuddyMsg);
    const userId = nextIdRef.current++;
    const buddyId = nextIdRef.current++;
    appendMessages(
      { id: userId, sender: "user", text },
      { id: buddyId, sender: "buddy", buddy: activeBuddy, text: reply },
    );
    captureIdeEvent("ide_rubber_duck_used", { action: "message", buddy: activeBuddy });
    setDraft("");
    inputRef.current?.focus();
  };

  const handleSqueak = () => {
    setSqueaking(true);
    if (squeakTimerRef.current) window.clearTimeout(squeakTimerRef.current);
    squeakTimerRef.current = window.setTimeout(() => setSqueaking(false), 900);
    const id = nextIdRef.current++;
    appendMessages({ id, sender: "buddy", buddy, text: profile.squeakLine });
  };

  const handlePet = () => {
    setPetted(true);
    if (petTimerRef.current) window.clearTimeout(petTimerRef.current);
    petTimerRef.current = window.setTimeout(() => setPetted(false), 1200);
  };

  const handleSolved = () => {
    setCelebrating(true);
    const id = nextIdRef.current++;
    appendMessages({ id, sender: "buddy", buddy, text: profile.celebration });
    captureIdeEvent("ide_rubber_duck_used", { action: "solved", buddy });
  };

  const handleReset = () => {
    setCelebrating(false);
    turnRef.current = 0;
    const id = nextIdRef.current++;
    setMessages([{ id, sender: "buddy", buddy, text: profile.greeting }]);
    setDraft("");
    inputRef.current?.focus();
  };

  const isBo = buddy === "bo";
  const isCatBuddy = buddy !== "quackers" && buddy !== "bo";
  const catId = isCatBuddy ? (buddy as CatId) : null;

  return (
    <aside
      aria-label="Rubber-duck debugging companion"
      className="fixed right-3 bottom-9 z-40 flex max-h-[calc(100dvh-3.5rem)] w-[356px] max-w-[calc(100vw-24px)] flex-col border-2 border-line bg-panel text-ink shadow-[4px_4px_0_0_var(--color-shadow)]"
    >
      {/* Header with Buddy + tiny Rubber Ducky */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line bg-surface px-2.5 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex shrink-0 items-end gap-0.5">
            {isBo ? (
              <button
                type="button"
                onClick={handlePet}
                className="cursor-pointer transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber"
                title="Pet Bo (ICPC 2018 Beijing)"
                aria-label="Pet Bo"
              >
                <PandaSprite pose={celebrating ? "celebrate" : petted ? "happy" : "duck_debug"} size={50} decorative />
              </button>
            ) : catId ? (
              <>
                <button
                  type="button"
                  onClick={handlePet}
                  className="cursor-pointer transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber"
                  title={`Pet ${CATS[catId].name}`}
                  aria-label={`Pet ${CATS[catId].name}`}
                >
                  <CatSprite
                    cat={catId}
                    pose={celebrating || petted ? "happy" : "sit"}
                    size={46}
                    decorative
                  />
                </button>
                <button
                  type="button"
                  onClick={handleSqueak}
                  className={`cursor-pointer transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber ${
                    squeaking || celebrating ? "cat-toy-bounce" : ""
                  }`}
                  title="Squeak the rubber ducky!"
                  aria-label="Squeak the rubber ducky"
                >
                  <RubberDuckSprite size={24} happy={squeaking || celebrating} decorative />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleSqueak}
                className={`cursor-pointer transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-amber ${
                  squeaking || celebrating ? "cat-toy-bounce" : ""
                }`}
                title="Squeak Quackers!"
                aria-label="Squeak Quackers"
              >
                <RubberDuckSprite size={44} happy={squeaking || celebrating} decorative />
              </button>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-mono text-xs font-bold" style={{ color: profile.accent }}>
                {profile.name}
              </span>
              <span className="border border-line/35 bg-panel px-1 font-mono text-[9px] font-semibold text-ink/75">
                {isBo ? "🐼 SECRET GUEST" : "🦆 DUCK DEBUG"}
              </span>
            </div>
            <p className="truncate font-mono text-[10px] text-ink/65">{profile.role}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-1.5 py-0.5 font-mono text-xs text-ink/65 hover:text-ink"
          aria-label="Close rubber-duck debugger"
          title="Close (Esc)"
        >
          ✕
        </button>
      </div>

      {/* Buddy Picker */}
      <div className="flex shrink-0 items-center gap-1 border-b border-line/20 bg-surface/60 px-2 py-1.5">
        {DUCK_BUDDY_IDS.map((id) => {
          const b = DUCK_BUDDIES[id];
          const active = id === buddy;
          return (
            <button
              key={id}
              type="button"
              onClick={() => switchBuddy(id)}
              className={`flex-1 cursor-pointer border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                active
                  ? "border-line bg-panel text-ink shadow-[1px_1px_0_0_var(--color-shadow)]"
                  : "border-transparent text-ink/65 hover:border-line/30 hover:text-ink"
              }`}
              style={active ? { color: b.accent } : undefined}
              title={`Debug with ${b.name} (${b.role})`}
            >
              {id === "quackers" ? "🦆 Quackers" : b.name}
            </button>
          );
        })}
      </div>

      {/* Conversation Feed */}
      <div ref={logRef} className="flex max-h-56 min-h-20 flex-1 flex-col gap-2 overflow-y-auto px-2.5 py-2 font-mono text-[11px]">
        {messages.map((m) => {
          const speaker = m.sender === "buddy" ? duckProfileFor(m.buddy ?? buddy) : null;
          return (
            <div
              key={m.id}
              className={`max-w-[92%] border px-2 py-1.5 leading-snug ${
                m.sender === "user"
                  ? "self-end border-line/40 bg-surface text-ink"
                  : "self-start border-line/30 bg-panel text-ink"
              }`}
            >
              {speaker && (
                <span className="mr-1 font-bold" style={{ color: speaker.accent }}>
                  {speaker.name}:
                </span>
              )}
              {m.text}
            </div>
          );
        })}
      </div>

      {/* Quick Symptom Chips */}
      <div className="flex flex-wrap gap-1 border-t border-line/15 bg-surface/50 px-2 py-1.5">
        {DUCK_QUICK_PROMPTS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => sendText(chip.text)}
            className="cursor-pointer border border-line/30 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/80 hover:border-line hover:text-ink"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Input + Actions */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendText(draft);
        }}
        className="flex items-center gap-1.5 border-t border-line/20 px-2 py-1.5"
      >
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Explain your bug to ${profile.name}…`}
          className="min-w-0 flex-1 border border-line/40 bg-surface px-2 py-1 font-mono text-[11px] text-ink placeholder:text-ink/45 focus:border-line focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="cursor-pointer border-2 border-line bg-amber px-2 py-1 font-mono text-[10px] font-bold text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          Tell
        </button>
      </form>

      <div className="flex items-center justify-between border-t border-line/15 bg-surface/70 px-2.5 py-1.5 font-mono text-[10px]">
        <button
          type="button"
          onClick={handleSolved}
          className="cursor-pointer font-semibold text-acm hover:underline"
        >
          💡 Aha! Found it!
        </button>
        <div className="flex items-center gap-2.5 text-ink/60">
          <button type="button" onClick={handleSqueak} className="cursor-pointer hover:text-ink">
            {isBo ? "🐼 Nod" : "🦆 Squeak"}
          </button>
          <button type="button" onClick={handleReset} className="cursor-pointer hover:text-ink">
            Reset
          </button>
        </div>
      </div>
    </aside>
  );
}

const SPOT_CLASSES: Record<RunReactionSpot, string> = {
  "bottom-left": "bottom-10 left-3",
  "bottom-center": "bottom-10 left-1/2 -translate-x-1/2",
  "bottom-right": "bottom-20 right-3",
  "top-right": "top-16 right-4",
};

/**
 * Random post-run popup placed somewhere in the IDE: either Quackers quacking,
 * Luna/Whiskers/Socks meowing, or a rare unannounced cameo from Bo.
 */
export function IdeRunReactionToast({
  reaction,
  onDismiss,
  onOpenDuck,
}: {
  reaction: RunFinishedReaction | null;
  onDismiss: () => void;
  onOpenDuck: (buddy: DuckBuddyId) => void;
}) {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!reaction || hovered) return;
    const t = window.setTimeout(onDismiss, 5800);
    return () => window.clearTimeout(t);
  }, [hovered, onDismiss, reaction]);

  if (!reaction) return null;
  const isBo = reaction.buddy === "bo";
  const profile = duckProfileFor(reaction.buddy);
  const isDuck = reaction.buddy === "quackers";
  const catId = isDuck || isBo ? null : (reaction.buddy as CatId);

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`fixed z-30 w-[300px] max-w-[calc(100vw-24px)] border-2 border-line bg-panel px-2.5 py-2 text-ink shadow-[3px_3px_0_0_var(--color-shadow)] ${SPOT_CLASSES[reaction.spot]}`}
    >
      <div className="flex items-start gap-2">
        <div className={`shrink-0 ${isDuck ? "cat-toy-bounce" : "cat-play-hop"}`}>
          {isBo ? (
            <PandaFace happy size={44} decorative />
          ) : catId ? (
            <CatFace cat={catId} happy={reaction.outcome === "success"} size={44} decorative />
          ) : (
            <RubberDuckSprite size={40} happy={reaction.outcome === "success"} decorative />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] font-bold" style={{ color: profile.accent }}>
                {profile.name}
              </span>
              <span
                className={`border border-line px-1 font-mono text-[9px] font-bold ${
                  isDuck ? "bg-amber text-ink" : "bg-surface text-ink"
                }`}
              >
                {isBo ? `🐼 ${reaction.sound}` : isDuck ? `🦆 ${reaction.sound}` : `🐾 ${reaction.sound}`}
              </span>
            </span>
            <button
              type="button"
              onClick={onDismiss}
              className="px-1 font-mono text-xs leading-none text-ink/60 hover:text-ink"
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
          <p className="font-mono text-[11px] leading-snug text-ink/90">{reaction.text}</p>
          {reaction.outcome === "retry" && !isBo && (
            <button
              type="button"
              onClick={() => {
                onDismiss();
                onOpenDuck(reaction.buddy as DuckBuddyId);
              }}
              className="cursor-pointer font-mono text-[10px] font-semibold text-acm hover:underline"
            >
              🦆 Talk it out with {profile.name} →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

