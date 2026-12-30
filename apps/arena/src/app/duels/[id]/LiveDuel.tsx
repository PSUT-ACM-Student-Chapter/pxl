"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Pxl } from "@pxl/ui/pxl";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@pxl/ui/window";
import { Badge, FocusModeShell } from "@/components/ui";
import { OpenInIdeLink, TrackedProblemLink } from "@/components/OpenInIdeLink";
import { duelProblemHref, formatDuelProblemBadge } from "@/lib/duel-problems";
import type { DuelView } from "@/lib/duels";
import { formatDuelRaceBadge } from "@/lib/race-focus";

type Action = (form: FormData) => Promise<void>;
type SideKey = "a" | "b";

const VERDICTS: Record<string, string> = {
  OK: "ACCEPTED",
  WRONG_ANSWER: "WA",
  TIME_LIMIT_EXCEEDED: "TLE",
  MEMORY_LIMIT_EXCEEDED: "MLE",
  RUNTIME_ERROR: "RE",
  COMPILATION_ERROR: "CE (free)",
  IDLENESS_LIMIT_EXCEEDED: "ILE",
  TESTING: "judging…",
};

function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(r).padStart(2, "0")}`;
}

export function LiveDuel({
  initial,
  me,
  isHost = false,
  actions,
}: {
  initial: DuelView;
  me: SideKey | null;
  isHost?: boolean;
  actions: { accept: Action; decline: Action; cancel: Action; resign: Action };
}) {
  const [view, setView] = useState(initial);
  // Server clock minus ours, so countdowns agree with the server.
  const [skew, setSkew] = useState(() => initial.serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  const live = view.status === "active" || view.status === "pending";
  const ticking = view.status === "active";

  // A server action (accept, resign…) re-renders the page with fresh data: adopt it.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setView(initial);
  }

  useEffect(() => {
    if (!ticking) return;
    const updateNow = () => {
      if (!document.hidden) setNow(Date.now() + skew);
    };
    const immediate = window.setTimeout(updateNow, 0);
    const tick = window.setInterval(updateNow, 500);
    document.addEventListener("visibilitychange", updateNow);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", updateNow);
    };
  }, [ticking, skew]);

  // Reveal the problem the moment the countdown ends instead of on the next poll.
  const startsAt = view.startsAt;
  const waitingForProblem = view.status === "active" && !view.problem && startsAt != null;
  useEffect(() => {
    if (!waitingForProblem) return;
    const t = setTimeout(
      async () => {
        const res = await fetch(`/api/duels/${view.id}`, { cache: "no-store" }).catch(() => null);
        if (res?.ok) setView((await res.json()) as DuelView);
      },
      Math.max(0, startsAt - (Date.now() + skew)) + 300,
    );
    return () => clearTimeout(t);
  }, [waitingForProblem, startsAt, skew, view.id]);

  useEffect(() => {
    if (!live) return;
    let stopped = false;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/duels/${view.id}`, { cache: "no-store" });
        if (res.ok && !stopped) {
          const next = (await res.json()) as DuelView;
          setSkew(next.serverNow - Date.now());
          setNow(next.serverNow);
          setView(next);
        }
      } catch {
        // offline for a moment; try again next tick
      }
    };
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    const t = setInterval(poll, view.status === "pending" ? 4000 : 5000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [live, view.id, view.status]);

  const started = view.startsAt != null && now >= view.startsAt;
  const elapsed = view.startsAt ? (now - view.startsAt) / 1000 : 0;
  const remaining = view.endsAt ? (view.endsAt - now) / 1000 : 0;
  const { a, b } = view.sides;
  const mood = view.status === "finished" ? (me && view.winner === me ? "happy" : view.winner ? "wow" : "idle") : started ? "think" : "idle";

  const hidden = (name: string, value: string) => <input type="hidden" name={name} value={value} />;

  const raceBadge = formatDuelRaceBadge({
    status: view.status,
    started,
    startsInSec: view.startsAt != null ? (view.startsAt - now) / 1000 : null,
    remainingSec: remaining,
    winnerHandle: view.winner ? (view.sides[view.winner].handle ?? null) : null,
  });

  const aState = a.solvedSec != null ? "AC" : `${a.wrong} WA`;
  const bState = b.solvedSec != null ? "AC" : `${b.wrong} WA`;
  const showScorePill = view.status === "active" || view.status === "finished";
  const problemBadge = view.problem
    ? formatDuelProblemBadge({
        key: view.problem.key,
        rating: view.problem.rating,
        url: view.problem.url,
        privateGroup: view.problem.privateGroup,
      })
    : null;
  const hostDisplay = view.host?.handle ? `@${view.host.handle}` : (view.host?.name ?? "the host");
  const metaRatingLabel = problemBadge
    ? problemBadge.label
    : view.targetRating != null
      ? String(view.targetRating)
      : "Mystery";
  const myBlindReady = Boolean(view.blind && me && view.ready[me]);
  const otherHandle = me === "a" ? (b.handle ?? "P2") : (a.handle ?? "P1");
  const isHostPreviewBeforeStart = Boolean(
    view.blind && isHost && view.problem && (view.status === "pending" || (view.status === "active" && !started)),
  );
  const isHostArchivedUnrevealed = Boolean(
    view.blind &&
      isHost &&
      view.problem &&
      (view.status === "declined" || view.status === "cancelled" || view.status === "expired"),
  );

  const renderProblemWindow = (isPending: boolean) => {
    if (!view.problem || !problemBadge) return null;
    const title = isHostPreviewBeforeStart
      ? "HOST PREVIEW (HIDDEN FROM PLAYERS)"
      : isHostArchivedUnrevealed
        ? "HOST ARCHIVE (NEVER REVEALED)"
        : isPending
          ? "CHOSEN PROBLEM (UNRATED)"
          : "PROBLEM.TXT";
    const hint = isHostPreviewBeforeStart
      ? "Only you can see this problem until both players accept and the 20s countdown ends."
      : isHostArchivedUnrevealed
        ? "This blind duel closed before starting, so the problem was never revealed to players."
        : isPending
          ? me === "b"
            ? "Review the chosen problem before accepting. The 20s countdown starts as soon as you accept — do not submit until the duel starts."
            : me === "a"
              ? "Your opponent can review this problem before accepting. Do not submit until the duel starts."
              : "Custom-problem challenge waiting for the opponent to accept."
          : "Submit on Codeforces as usual. Only submissions made between the start and the end count. PXL checks every few seconds.";
    return (
      <Window title={title}>
        <div className="flex flex-wrap items-center gap-3">
          {view.problem.url ? (
            <TrackedProblemLink
              href={duelProblemHref(view.problem.key, view.problem.url)}
              source="duel"
              problemKey={problemBadge.isGroup ? "private" : view.problem.key.replace("-", "")}
              rating={view.problem.rating}
              isPrivate={problemBadge.isGroup}
              className="btn shrink-0"
            >
              ▶ OPEN {problemBadge.code} ↗
            </TrackedProblemLink>
          ) : (
            <Badge tone="accent">Private Group</Badge>
          )}
          <OpenInIdeLink
            problem={{
              source: "duel",
              key: problemBadge.isGroup ? `duel-${view.id}` : view.problem.key.replace("-", ""),
              label: view.problem.name ?? problemBadge.code,
              url: view.problem.url ? duelProblemHref(view.problem.key, view.problem.url) : undefined,
              isPrivate: problemBadge.isGroup || problemBadge.isGym,
            }}
            sourcePage="duel"
            variant="ghost"
            label="PXL IDE ▶"
          />
          {view.problem.name && (
            <span className="min-w-0 flex-1 font-semibold text-title">{view.problem.name}</span>
          )}
          {!(problemBadge.isGroup && !view.problem.url) && (
            <Badge tone={problemBadge.isGym || problemBadge.isGroup ? "accent" : "info"}>
              {view.problem.rating != null ? `rating ${view.problem.rating}` : problemBadge.label}
            </Badge>
          )}
        </div>
        <p className="mt-3 text-xs text-ink/70">{hint}</p>
      </Window>
    );
  };

  return (
    <FocusModeShell
      title={`${a.handle ?? "P1"} vs ${b.handle ?? "P2"}`}
      subtitle={`${metaRatingLabel} · ${view.durationMin} min · ${view.rated ? "rated" : "unrated"}`}
      mode="race"
      triggerLabel="Race Focus"
      showTimer={false}
      timerSlot={
        <Badge tone={raceBadge.tone} className="font-mono tabular-nums">
          {raceBadge.text}
        </Badge>
      }
      statusSlot={
        showScorePill ? (
          <span className="inline-block rounded-[2px] border border-line-soft bg-surface px-2 py-0.5 font-mono text-xs text-ink/85">
            <span className="md:hidden">{aState} vs {bState}</span>
            <span className="hidden md:inline">
              {a.handle ?? "P1"}: {aState} vs {b.handle ?? "P2"}: {bState}
            </span>
          </span>
        ) : undefined
      }
    >
      <div className="space-y-6">
        <div data-focus-hide="true" className="crt flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-2xl">
          <span>
            {view.status === "pending" &&
              (view.blind
                ? `> blind duel by ${hostDisplay} · waiting for both players…`
                : "> waiting for the opponent to accept…")}
            {view.status === "active" && !started && view.startsAt && `> FIGHT IN ${Math.ceil((view.startsAt - now) / 1000)}…`}
            {view.status === "active" && started && remaining > 0 && `> ${clock(remaining)} left`}
            {view.status === "active" && started && remaining <= 0 && "> time! waiting for the judge…"}
            {view.status === "finished" &&
              (view.winner
                ? `> ${view.sides[view.winner].handle} WINS${view.resigned ? " (resignation)" : ""}`
                : "> DRAW")}
            {(view.status === "declined" || view.status === "cancelled" || view.status === "expired") && `> challenge ${view.status}`}
            <span className="blink">_</span>
          </span>
          <span className="text-lg opacity-80">
            {metaRatingLabel} · {view.durationMin} min · {view.rated ? "rated" : "unrated"}
          </span>
        </div>

        <div className="grid items-center gap-4 md:grid-cols-[1fr_auto_1fr]">
          <PlayerCard side={a} label="P1" won={view.status === "finished" && view.winner === "a"} you={me === "a"} />
          <div className="flex flex-col items-center gap-2">
            <Pxl mood={mood} size={90} />
            <span className="font-pixel text-sm text-signal">VS</span>
          </div>
          <PlayerCard side={b} label="P2" won={view.status === "finished" && view.winner === "b"} you={me === "b"} />
        </div>

        {view.status === "pending" && view.blind && (
          <Window title="BLIND DUEL">
            <div className="space-y-3">
              <p className="text-sm text-title">
                🎭 <strong>{view.hasCustomProblem ? `Mystery problem set by ${hostDisplay}` : `Blind ${view.targetRating ?? ""} duel set by ${hostDisplay}`}</strong>
                <span className="block text-xs text-ink/75">
                  The problem stays hidden until both players accept and the 20s countdown finishes.
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2" aria-live="polite" aria-atomic="true">
                <Badge tone={view.ready.a ? "success" : "neutral"}>
                  P1 (@{a.handle ?? "P1"}): {view.ready.a ? "Ready ✓" : "Waiting…"}
                </Badge>
                <Badge tone={view.ready.b ? "success" : "neutral"}>
                  P2 (@{b.handle ?? "P2"}): {view.ready.b ? "Ready ✓" : "Waiting…"}
                </Badge>
              </div>
            </div>
          </Window>
        )}

        {view.status === "pending" && renderProblemWindow(true)}

        {view.status === "pending" && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {view.blind ? (
              <>
                {me && !myBlindReady && (
                  <form action={actions.accept}>
                    {hidden("id", view.id)}
                    <SubmitButton pendingText="MARKING READY…">⚔ ACCEPT &amp; READY</SubmitButton>
                  </form>
                )}
                {me && myBlindReady && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex min-h-10 items-center rounded-[2px] border-2 border-line bg-phosphor/20 px-3 py-1.5 font-mono text-xs font-bold text-title"
                  >
                    ✓ YOU&apos;RE READY · waiting for @{otherHandle}
                  </span>
                )}
                {me && (
                  <form action={actions.decline}>
                    {hidden("id", view.id)}
                    <button className="btn btn-ghost">DECLINE</button>
                  </form>
                )}
                {isHost && <InviteButton opponent={`${a.handle ?? "P1"} & ${b.handle ?? "P2"}`} blindHost />}
                {isHost && (
                  <form action={actions.cancel}>
                    {hidden("id", view.id)}
                    <ConfirmButton
                      title="CANCEL BLIND DUEL"
                      message={`Cancel this hosted blind duel between ${a.handle ?? "P1"} and ${b.handle ?? "P2"}?`}
                      confirmLabel="CANCEL DUEL"
                      className="btn btn-ghost"
                    >
                      CANCEL BLIND DUEL
                    </ConfirmButton>
                  </form>
                )}
              </>
            ) : (
              <>
                {me === "b" && (
                  <>
                    <form action={actions.accept}>
                      {hidden("id", view.id)}
                      <SubmitButton pendingText={view.problem ? "STARTING DUEL…" : "PICKING A PROBLEM…"}>⚔ ACCEPT</SubmitButton>
                    </form>
                    <form action={actions.decline}>
                      {hidden("id", view.id)}
                      <button className="btn btn-ghost">DECLINE</button>
                    </form>
                  </>
                )}
                {me === "a" && <InviteButton opponent={b.handle ?? "your opponent"} />}
                {me === "a" && (
                  <form action={actions.cancel}>
                    {hidden("id", view.id)}
                    <ConfirmButton
                      title="CANCEL CHALLENGE"
                      message={`Cancel your outgoing duel challenge to ${b.handle ?? "your opponent"}?`}
                      confirmLabel="CANCEL CHALLENGE"
                      className="btn btn-ghost"
                    >
                      CANCEL CHALLENGE
                    </ConfirmButton>
                  </form>
                )}
              </>
            )}
          </div>
        )}

        {view.status !== "pending" && renderProblemWindow(false)}

        {(view.status === "active" || view.status === "finished") && (
          <Window title="JUDGE_FEED.LOG" bodyClassName="p-0">
            <div className="crt px-4 py-3 text-lg">
              {view.events.length === 0 ? (
                <p>&gt; no submissions yet{started ? ` · ${clock(elapsed)} elapsed` : ""}</p>
              ) : (
                <ul>
                  {view.events.map((e) => (
                    <li key={e.id}>
                      &gt; [{clock(e.sec)}] {view.sides[e.side].handle}:{" "}
                      <span className={e.verdict === "OK" ? "text-phosphor" : e.verdict === "TESTING" || e.verdict === "COMPILATION_ERROR" ? "text-glow" : "text-amber"}>
                        {VERDICTS[e.verdict] ?? e.verdict}
                        {e.verdict !== "OK" && e.verdict !== "TESTING" && e.verdict !== "COMPILATION_ERROR" ? ` on test ${e.passedTests + 1} (+20)` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Window>
        )}

        <div className="flex flex-wrap justify-center gap-3">
          {view.status === "active" && me && (
            <form action={actions.resign}>
              {hidden("id", view.id)}
              <ConfirmButton
                title={started ? "RESIGN DUEL" : "BACK OUT OF DUEL"}
                message={
                  started
                    ? "Resign this duel? It counts as a loss and cannot be undone."
                    : "Back out before this duel starts? (No rating change.)"
                }
                confirmLabel={started ? "RESIGN" : "BACK OUT"}
                className="btn btn-danger"
              >
                {started ? "⚑ RESIGN" : "✕ BACK OUT"}
              </ConfirmButton>
            </form>
          )}
          <div data-focus-hide="true" className="flex flex-wrap justify-center gap-3">
            {me != null && view.status !== "active" && view.status !== "pending" && (
              <Link href={`/duels?vs=${encodeURIComponent((me === "a" ? b : a).handle ?? "")}`} className="btn">↻ REMATCH</Link>
            )}
            <Link href="/duels" className="btn btn-ghost">◀ LOBBY</Link>
          </div>
        </div>
      </div>
    </FocusModeShell>
  );
}

function PlayerCard({ side, label, won, you }: { side: DuelView["sides"]["a"]; label: string; won: boolean; you: boolean }) {
  return (
    <div className={`window ${won ? "outline-4 outline-offset-2 outline-amber" : ""}`}>
      <div className="window-bar">
        <span>{label}{you ? " · YOU" : ""}</span>
        {won && <span className="text-amber">★ WINNER</span>}
        <span className="dots" aria-hidden><i /><i /></span>
      </div>
      <div className="flex items-center gap-3 p-4">
        <Avatar seed={side.handle ?? side.id} size={48} />
        <div className="min-w-0 flex-1">
          <Link href={`/u/${side.handle}`} className="font-pixel text-xs hover:underline">{side.handle}</Link>
          <div className="text-xs text-ink/70">
            CF {side.rating ?? "unrated"} · duel {side.duelRating}
            {side.delta != null && side.delta !== 0 && (
              <strong className={side.delta > 0 ? "text-acm-dark" : "text-signal"}> ({side.delta > 0 ? "+" : ""}{side.delta})</strong>
            )}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 border-t-[3px] border-line text-center">
        <div className="border-r-2 border-ink/20 p-2">
          <div className="label text-ink/75">Solved</div>
          <div className="font-term text-2xl">{side.solvedSec != null ? clock(side.solvedSec) : "—"}</div>
        </div>
        <div className="border-r-2 border-ink/20 p-2">
          <div className="label text-ink/75">Wrong</div>
          <div className="font-term text-2xl">{side.wrong}</div>
        </div>
        <div className="p-2">
          <div className="label text-ink/75">Score</div>
          <div className="font-term text-2xl">{side.score != null ? clock(side.score) : "—"}</div>
        </div>
      </div>
    </div>
  );
}

/** Lets the challenger or blind-duel host share the duel link (WhatsApp, Discord, etc.). */
function InviteButton({ opponent, blindHost = false }: { opponent: string; blindHost?: boolean }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const scheduleReset = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setStatus("idle");
    }, 2500);
  };

  const share = async () => {
    const url = location.href.split("?")[0];
    const text = blindHost
      ? `🎭 ${opponent}, I set up a blind duel for you on PXL Arena! Accept here (expires in 15 min):`
      : `⚔ ${opponent}, I challenged you to a duel on PXL Arena! Accept here (expires in 15 min):`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "PXL Arena duel", text, url });
        return;
      } catch {
        // cancelled or unsupported: fall back to copying
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setStatus("copied");
      scheduleReset();
    } catch {
      setStatus("failed");
      scheduleReset();
    }
  };
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={share} className="btn">
        {status === "copied" ? "✓ LINK COPIED" : status === "failed" ? "COPY FAILED" : "✉ SEND INVITE LINK"}
      </button>
      <span className="sr-only" aria-live="polite">
        {status === "copied" ? "Invite link copied to clipboard." : status === "failed" ? "Could not copy invite link." : ""}
      </span>
    </span>
  );
}
