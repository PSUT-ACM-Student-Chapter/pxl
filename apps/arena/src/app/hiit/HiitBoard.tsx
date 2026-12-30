"use client";

import { useActionState, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Window } from "@pxl/ui/window";
import { Badge, Button, buttonClasses, ButtonLink, Card, FocusModeShell, Inset } from "@/components/ui";
import { FormResult } from "@/components/Flash";
import { HiitCountdown } from "@/components/HiitCountdown";
import { Markdown } from "@/components/Markdown";
import { OpenInIdeLink, TrackedProblemLink } from "@/components/OpenInIdeLink";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { SubmitButton } from "@/components/SubmitButton";
import type { HiitDayView, HiitTodaySolver } from "@/lib/hiit";
import { buildHiitCalendarSlots, buildHiitShareSummary } from "@/lib/hiit-rules";
import { rankInk } from "@/lib/scoring";
import { GP_BONUS_RATES } from "@/lib/shop-catalog";
import { joinHiitEdition, recordHiitEngagement, syncHiitSolves, toggleHiitCheck, type HiitState } from "./actions";
import { InviteFriendDialog } from "./InviteFriendDialog";

function sourceBadge(d: HiitDayView): { label: string; tone: "info" | "warning" | "accent" | "neutral" } {
  if (d.groupCode) return { label: "GROUP", tone: "accent" };
  if (d.contestId && d.contestId >= 100_000) return { label: "GYM", tone: "warning" };
  if (d.problemKey) return { label: "CF", tone: "info" };
  return { label: "LINK", tone: "neutral" };
}

function tileStyle(d: HiitDayView | null, selected: boolean, isTodayTile: boolean) {
  const ring = selected ? "ring-2 ring-acm ring-offset-1 ring-offset-panel" : "";
  if (!d) return `border-dashed border-line-soft bg-panel text-ink/60 cursor-not-allowed ${ring}`;
  if (!d.unlocked) return `border-line-soft bg-subtle/70 text-ink/60 cursor-not-allowed ${ring}`;
  if (d.mine.state === "on_time") return `border-line bg-phosphor text-console hover:opacity-90 ${ring}`;
  if (d.mine.state === "upsolved") return `border-line bg-acm text-white hover:opacity-90 ${ring}`;
  if (d.mine.state === "tried") return `border-line bg-amber/80 text-console hover:opacity-90 ${ring}`;
  if (isTodayTile) return `border-acm bg-acm/15 text-title hover:bg-acm/25 ${ring}`;
  return `border-line bg-surface text-ink hover:bg-subtle hover:text-title ${ring}`;
}

/**
 * Today-first calm HIIT solver board:
 * - Hero card with live 24h on-time countdown, inline streak/progress pill, Open / PXL IDE / Join / Invite Friend
 * - "Solved today" social strip highlighting batchmates
 * - Post-solve celebration with one-click Wordle-style copyable share snippet
 * - Unified Day 1..N calendar grid showing unscheduled future days cleanly as "Coming soon"
 */
export function HiitBoard({
  editionId,
  editionSlug,
  editionName,
  editionStatus,
  startsOn,
  endsOn,
  unlockTime,
  windowTitle,
  days,
  initialNowMs,
  signedIn,
  isTestUser,
  readOnly = false,
  loginHref,
  hasCfHandle,
  myHandle,
  viewerId,
  viewerBatch,
  joined,
  invitedByHandle,
  refHandle,
  myStats,
  unlockedCount,
  totalSlots,
  todaySolvers,
  todaySolversTotal,
  latestUnlockedDayNumber,
  memberHandles,
  defaultFocused = false,
}: {
  editionId: string;
  editionSlug: string;
  editionName: string;
  editionStatus: "draft" | "active" | "finished";
  startsOn: string;
  endsOn: string;
  unlockTime: string;
  windowTitle: string;
  days: HiitDayView[];
  initialNowMs: number;
  signedIn: boolean;
  isTestUser: boolean;
  readOnly?: boolean;
  loginHref: string;
  hasCfHandle: boolean;
  myHandle: string | null;
  viewerId: string | null;
  viewerBatch: number | null;
  joined: boolean;
  invitedByHandle: string | null;
  refHandle: string | null;
  myStats: { solved: number; onTime: number; streak: number };
  unlockedCount: number;
  totalSlots: number;
  todaySolvers: HiitTodaySolver[];
  todaySolversTotal: number;
  latestUnlockedDayNumber: number;
  memberHandles: string[];
  defaultFocused?: boolean;
}) {
  const latestUnlocked = [...days].reverse().find((d) => d.unlocked) ?? days[0] ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(latestUnlocked?.id ?? null);
  const [revealedByDay, setRevealedByDay] = useState<Record<string, number>>({});
  const [syncState, syncAction, syncPending] = useActionState<HiitState, FormData>(syncHiitSolves, undefined);
  const [joinState, joinAction, joinPending] = useActionState<HiitState, FormData>(joinHiitEdition, undefined);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareCopyFailed, setShareCopyFailed] = useState(false);
  const maxHintSentRef = useRef<Record<string, number>>({});
  const editorialSentRef = useRef<Set<string>>(new Set());

  const selected = days.find((d) => d.id === selectedId) ?? latestUnlocked;
  const hasUnlocked = Boolean(selected?.unlocked);
  const isSelectedSolved = Boolean(selected && (selected.mine.state === "on_time" || selected.mine.state === "upsolved"));
  const isSelectedLatest = Boolean(selected && selected.dayNumber === latestUnlockedDayNumber);
  const isActiveEdition = editionStatus === "active";

  const slots = useMemo(() => buildHiitCalendarSlots(startsOn, endsOn, days), [startsOn, endsOn, days]);

  const copyShareSummary = async () => {
    if (!selected) return;
    const shareUrl = `${window.location.origin}/hiit?edition=${encodeURIComponent(editionSlug)}${myHandle ? `&ref=${encodeURIComponent(myHandle)}` : ""}`;
    const snippet = buildHiitShareSummary({
      editionName,
      dayNumber: selected.dayNumber,
      totalSlots: Math.max(totalSlots, slots.length),
      streak: myStats.streak,
      solvedCount: myStats.solved,
      slots: slots.map((s) => ({
        unlocked: Boolean(s.item?.unlocked),
        hasQuestion: Boolean(s.item),
        state: s.item?.mine.state ?? "todo",
      })),
      shareUrl,
    });
    try {
      await navigator.clipboard.writeText(snippet);
      setShareCopyFailed(false);
      setShareCopied(true);
      captureArenaEvent("hiit_share_copied", {
        edition_id: editionId,
        day_number: selected.dayNumber,
        streak: myStats.streak,
      });
      setTimeout(() => setShareCopied(false), 2200);
    } catch {
      setShareCopyFailed(true);
    }
  };

  const revealed = selected ? revealedByDay[selected.id] ?? 0 : 0;
  const totalHints = selected?.hints.length ?? 0;
  const src = selected ? sourceBadge(selected) : null;
  const effectiveInvitedBy = invitedByHandle ?? (joinState?.ok ? refHandle : null);
  const isEnrolled = joined || Boolean(joinState?.ok);

  // Put batchmates first in the "Solved today" strip so familiar peers stand out immediately.
  const orderedTodaySolvers = useMemo(() => {
    if (viewerBatch == null) return todaySolvers;
    return [...todaySolvers].sort((a, b) => {
      const aMatch = a.batch === viewerBatch ? 0 : 1;
      const bMatch = b.batch === viewerBatch ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [todaySolvers, viewerBatch]);

  return (
    <FocusModeShell
      title={selected && hasUnlocked ? `${editionName} · Day #${selected.dayNumber}` : editionName}
      subtitle={selected && hasUnlocked ? selected.title : undefined}
      mode="practice"
      defaultFocused={defaultFocused && hasUnlocked}
      allowBlindSolve={hasUnlocked}
      showTimer={hasUnlocked}
    >
      {({ blindSolve }) => (
        <Window title={windowTitle} tour="hiit-today">
          <div className="space-y-5">
            {/* Calm invite welcome banner for ?ref= visitors who haven't joined yet */}
            {refHandle && !isEnrolled && isActiveEdition && (
              <Inset data-focus-hide="true" tone="info" className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p className="text-title">
                  <strong>@{refHandle}</strong> invited you to <strong>{editionName}</strong> — join in and solve one curated problem a day together!
                </p>
                {!signedIn ? (
                  <ButtonLink href={loginHref} variant="primary" size="sm">
                    Sign in to accept ▶
                  </ButtonLink>
                ) : !isTestUser && !readOnly ? (
                  <form action={joinAction}>
                    <input type="hidden" name="editionId" value={editionId} />
                    <input type="hidden" name="ref" value={refHandle} />
                    <Button type="submit" variant="primary" size="sm" disabled={joinPending}>
                      {joinPending ? "Joining…" : "✓ Join HIIT"}
                    </Button>
                  </form>
                ) : null}
              </Inset>
            )}

            {/* Compact personal progress + Join / Invite strip */}
            <div data-focus-hide="true" className="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-line-soft pb-3.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {signedIn && unlockedCount > 0 ? (
                  <>
                    <Badge tone="info">
                      Solved {myStats.solved}/{unlockedCount}
                    </Badge>
                    <Badge tone="success">{myStats.onTime} on time</Badge>
                    <Badge tone={myStats.streak > 0 ? "warning" : "neutral"}>🔥 {myStats.streak}d streak</Badge>
                  </>
                ) : (
                  <span className="text-ink/75">
                    Daily unlock at <strong>{unlockTime} Amman</strong> · 24h on-time window
                  </span>
                )}
                {effectiveInvitedBy && isEnrolled && (
                  <span className="text-ink/70">· Invited by @{effectiveInvitedBy}</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {signedIn && !isTestUser && !readOnly && !isEnrolled && isActiveEdition && !refHandle && (
                  <form action={joinAction}>
                    <input type="hidden" name="editionId" value={editionId} />
                    <Button type="submit" variant="primary" size="sm" disabled={joinPending}>
                      {joinPending ? "Joining…" : "✓ Join HIIT"}
                    </Button>
                  </form>
                )}
                {isActiveEdition && (
                  <Button type="button" variant="secondary" size="sm" onClick={() => setInviteOpen(true)}>
                    ✉ Invite Friend
                  </Button>
                )}
              </div>
            </div>

            {joinState && <FormResult state={joinState} />}

            {/* Pre-launch fallback */}
            {!hasUnlocked && (
              <Inset tone="info" className="text-sm">
                This edition hasn&apos;t unlocked Day #1 yet
                {selected ? ` (unlocks ${selected.day} at ${unlockTime} Amman)` : ` (starts ${startsOn} at ${unlockTime} Amman)`}. Join now to be ready when it drops!
              </Inset>
            )}

            {/* Today's / Selected Problem Hero Card */}
            {selected && selected.unlocked && (
              <Card tone="default" padding="md" className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="accent">
                        DAY #{selected.dayNumber}
                        {isSelectedLatest && isActiveEdition ? " · TODAY" : ""}
                      </Badge>
                      {src && <Badge tone={src.tone}>{src.label}</Badge>}
                      {selected.mine.state === "on_time" && <Badge tone="success">✓ Solved on time</Badge>}
                      {selected.mine.state === "upsolved" && <Badge tone="info">✓ Upsolved</Badge>}
                      {selected.mine.state === "tried" && (
                        <Badge tone="warning">Tried ({selected.mine.wrong} WA)</Badge>
                      )}
                      {!blindSolve && selected.topic && (
                        <span className="font-mono text-xs text-ink/75">#{selected.topic}</span>
                      )}
                      {!blindSolve && selected.rating && (
                        <span className="font-mono text-xs font-semibold text-ink/80">
                          {selected.groupCode || (selected.contestId && selected.contestId >= 100_000)
                            ? `~${selected.rating}`
                            : `*${selected.rating}`}
                        </span>
                      )}
                    </div>

                    <h2 className="font-pixel text-base leading-relaxed text-title sm:text-lg">{selected.title}</h2>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink/75">
                      <span>{selected.day}</span>
                      <span>
                        · {selected.solvers} solver{selected.solvers === 1 ? "" : "s"}
                        {selected.onTimeSolvers > 0 ? ` (${selected.onTimeSolvers} on time)` : ""}
                      </span>
                      {isActiveEdition && (
                        <span className="font-semibold text-title">
                          · ⏱ <HiitCountdown key={selected.id} deadlineAtIso={selected.deadlineAtIso} initialNowMs={initialNowMs} />
                        </span>
                      )}
                      {signedIn && editionStatus !== "draft" && (
                        <span data-focus-hide="true">
                          ·{" "}
                          <Link
                            href="/shop"
                            className="text-ink/75 underline decoration-dotted hover:text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                            title="HIIT solves grant bonus spendable GP for PXL Shop cosmetics"
                          >
                            🪙{" "}
                            {selected.mine.state === "on_time"
                              ? `+${GP_BONUS_RATES.hiit + GP_BONUS_RATES.hiitOnTime} GP earned`
                              : selected.mine.state === "upsolved"
                                ? `+${GP_BONUS_RATES.hiit} GP earned`
                                : isActiveEdition && new Date(selected.deadlineAtIso).getTime() > initialNowMs
                                  ? `+${GP_BONUS_RATES.hiit + GP_BONUS_RATES.hiitOnTime} GP on-time`
                                  : `+${GP_BONUS_RATES.hiit} GP upsolve`}
                          </Link>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {selected.note && <p className="text-sm leading-relaxed text-ink/90">{selected.note}</p>}

                {/* Post-solve celebration + Wordle share snippet */}
                {isSelectedSolved && (
                  <Inset tone="success" className="flex flex-wrap items-center justify-between gap-2.5 text-sm">
                    <span className="font-medium text-title">
                      {selected.mine.state === "on_time"
                        ? `Nice crack on Day #${selected.dayNumber}!${myStats.streak > 1 ? ` 🔥 ${myStats.streak}-day streak alive.` : ""}`
                        : `Day #${selected.dayNumber} upsolved — great consistency!`}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" variant="secondary" size="sm" onClick={copyShareSummary}>
                        {shareCopied ? "✓ Share snippet copied" : shareCopyFailed ? "Clipboard blocked" : "📋 Copy share summary"}
                      </Button>
                      {isActiveEdition && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setInviteOpen(true)}>
                          Challenge a friend
                        </Button>
                      )}
                    </div>
                  </Inset>
                )}

                {/* Calm unified action row: 1 primary CTA ("Open Problem") + secondary actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <TrackedProblemLink
                    href={selected.url}
                    source="hiit"
                    problemKey={selected.problemKey}
                    rating={selected.rating}
                    isPrivate={Boolean(selected.groupCode || (selected.contestId && selected.contestId >= 100_000))}
                    className={buttonClasses({ variant: "primary", size: "sm" })}
                  >
                    Open Problem ↗
                  </TrackedProblemLink>
                  {selected.problemKey && !selected.groupCode && (
                    <OpenInIdeLink
                      problem={{
                        key: selected.problemKey,
                        source: "hiit",
                        label: selected.title,
                        url: selected.url,
                        isPrivate: Boolean(selected.contestId && selected.contestId >= 100_000),
                      }}
                      sourcePage="hiit"
                      signedIn={signedIn}
                      variant="secondary"
                      label="PXL IDE ▶"
                    />
                  )}
                  {signedIn && hasCfHandle && !readOnly && (
                    <form action={syncAction}>
                      <input type="hidden" name="editionId" value={editionId} />
                      <SubmitButton
                        pending={syncPending}
                        pendingText="↻ Checking CF…"
                        className={buttonClasses({ variant: "secondary", size: "sm" })}
                      >
                        ↻ Check solves on CF
                      </SubmitButton>
                    </form>
                  )}
                  {signedIn &&
                    !readOnly &&
                    (!selected.problemKey || Boolean(selected.groupCode) || Boolean(selected.allowManualCheck)) &&
                    selected.mine.source !== "cf" && (
                      <form action={toggleHiitCheck}>
                        <input type="hidden" name="dayId" value={selected.id} />
                        <SubmitButton
                          pendingText="Saving…"
                          className={buttonClasses({ variant: "secondary", size: "sm" })}
                        >
                          {selected.mine.source === "manual" ? "✓ Marked solved (undo)" : "☐ Mark solved"}
                        </SubmitButton>
                      </form>
                    )}
                  {!signedIn && (
                    <ButtonLink href={loginHref} variant="secondary" size="sm">
                      Sign in to track streak ▶
                    </ButtonLink>
                  )}
                  {totalHints > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const nextCount = revealed < totalHints ? revealed + 1 : 0;
                        setRevealedByDay((prev) => ({
                          ...prev,
                          [selected.id]: nextCount,
                        }));
                        if (nextCount > revealed) {
                          captureArenaEvent("hiit_hint_revealed", {
                            edition_id: editionId,
                            day_number: selected.dayNumber,
                            hint_index: nextCount,
                          });
                          const prevSent = maxHintSentRef.current[selected.id] ?? 0;
                          if (signedIn && !isTestUser && !readOnly && nextCount > prevSent) {
                            maxHintSentRef.current[selected.id] = nextCount;
                            void recordHiitEngagement({ dayId: selected.id, hintsRevealed: nextCount }).catch(() => {});
                          }
                        }
                      }}
                    >
                      {revealed === 0
                        ? `💡 Hint (0/${totalHints})`
                        : revealed < totalHints
                          ? `💡 Next hint (${revealed}/${totalHints})`
                          : "Hide hints"}
                    </Button>
                  )}
                </div>

                {syncPending && (
                  <Inset tone="info" className="text-sm">
                    Checking your latest Codeforces &amp; Gym submissions…
                  </Inset>
                )}
                {!syncPending && <FormResult state={syncState} />}

                {/* "Solved today" social pulse strip */}
                {isSelectedLatest && orderedTodaySolvers.length > 0 && (
                  <div data-focus-hide="true" className="flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-3 text-xs text-ink/75">
                    <span className="font-semibold text-title">
                      {isActiveEdition ? "Solved today:" : `Solved Day #${selected.dayNumber}:`}
                    </span>
                    {orderedTodaySolvers.slice(0, 8).map((s) => {
                      const isSelf = s.userId === viewerId;
                      const isBatchmate = viewerBatch != null && s.batch === viewerBatch && !isSelf;
                      return (
                        <Link
                          key={s.userId}
                          href={`/u/${encodeURIComponent(s.handle)}`}
                          className={`border px-1.5 py-0.5 font-semibold hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                            isSelf
                              ? "border-phosphor/60 bg-phosphor/15 text-ink"
                              : isBatchmate
                                ? "border-acm/60 bg-acm/10"
                                : "border-line-soft bg-panel"
                          }`}
                          style={isSelf ? undefined : { color: rankInk(s.rating) }}
                        >
                          {isSelf ? "You" : s.handle}
                          {isBatchmate ? ` · '${String(s.batch).slice(-2)}` : ""}
                        </Link>
                      );
                    })}
                    {todaySolversTotal > 8 && <span>+{todaySolversTotal - 8} more</span>}
                  </div>
                )}

                {revealed > 0 && (
                  <div className="space-y-2">
                    {selected.hints.slice(0, revealed).map((hint, idx) => (
                      <Inset key={idx} tone="warning" className="space-y-1">
                        <p className="font-pixel text-[8px] text-ink/75">HINT {idx + 1}</p>
                        <Markdown text={hint} className="text-xs" />
                      </Inset>
                    ))}
                  </div>
                )}

                {selected.editorial && (
                  <details
                    key={selected.id}
                    className="border-2 border-line bg-panel"
                    onToggle={(e) => {
                      if (!e.currentTarget.open) return;
                      captureArenaEvent("hiit_editorial_opened", {
                        edition_id: editionId,
                        day_number: selected.dayNumber,
                      });
                      if (signedIn && !isTestUser && !readOnly && !editorialSentRef.current.has(selected.id)) {
                        editorialSentRef.current.add(selected.id);
                        void recordHiitEngagement({ dayId: selected.id, openedEditorial: true }).catch(() => {});
                      }
                    }}
                  >
                    <summary className="cursor-pointer px-3 py-2 font-pixel text-[9px] text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber">
                      📖 EDITORIAL / SOLUTION
                    </summary>
                    <div className="border-t-2 border-line bg-surface p-3">
                      <Markdown text={selected.editorial} />
                    </div>
                  </details>
                )}
              </Card>
            )}

            {/* Unified Day 1..N Campaign Calendar (shows unscheduled future days cleanly as Coming soon) */}
            <div data-focus-hide={hasUnlocked ? "true" : undefined} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-pixel text-[9px] text-ink/75">
                  CAMPAIGN CALENDAR ({slots.length} DAYS)
                </h3>
                <div className="flex flex-wrap items-center gap-3 text-xs text-ink/75">
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-phosphor" />On time</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-acm" />Upsolved</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-amber/80" />Tried</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-acm bg-acm/15" />Today (★)</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line-soft bg-subtle/70" />Locked (🔒)</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-dashed border-line-soft bg-panel" />Coming soon</span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7 md:grid-cols-10">
                {slots.map((slot) => {
                  const d = slot.item;
                  const isSelected = Boolean(d && selected?.id === d.id);
                  const clickable = Boolean(d && d.unlocked);
                  const isTodayTile = Boolean(d && d.unlocked && isActiveEdition && d.dayNumber === latestUnlockedDayNumber);
                  const stateDesc = !d
                    ? "Coming soon"
                    : !d.unlocked
                      ? `Unlocks ${d.day} at ${unlockTime} Amman`
                      : d.mine.state === "on_time"
                        ? "Solved on time"
                        : d.mine.state === "upsolved"
                          ? "Upsolved"
                          : d.mine.state === "tried"
                            ? `Tried (${d.mine.wrong} WA)`
                            : isTodayTile
                              ? "Today's problem"
                              : `${d.solvers} solvers`;
                  const label = !d
                    ? `Day ${slot.dayNumber} (${slot.day}): Coming soon`
                    : d.unlocked
                      ? `Day ${d.dayNumber}: ${d.title} — ${stateDesc}`
                      : `Day ${d.dayNumber}: ${stateDesc}`;
                  return (
                    <button
                      key={`slot-${slot.dayNumber}`}
                      type="button"
                      disabled={!clickable}
                      aria-pressed={isSelected}
                      aria-label={label}
                      onClick={() => clickable && d && setSelectedId(d.id)}
                      title={label}
                      className={`flex flex-col items-center justify-center border-2 px-1.5 py-2 text-center transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${tileStyle(d, isSelected, isTodayTile)}`}
                    >
                      <span className="font-pixel text-[9px]">D{slot.dayNumber}</span>
                      <span className="mt-0.5 font-term text-sm leading-none">
                        {!d
                          ? "TBA"
                          : !d.unlocked
                            ? "🔒"
                            : d.mine.state === "on_time" || d.mine.state === "upsolved"
                              ? "✓"
                              : isTodayTile
                                ? "★"
                                : `${d.solvers}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {inviteOpen && isActiveEdition && (
            <InviteFriendDialog
              open={inviteOpen}
              onClose={() => setInviteOpen(false)}
              editionId={editionId}
              editionSlug={editionSlug}
              editionName={editionName}
              myHandle={myHandle}
              signedIn={signedIn && !isTestUser}
              readOnly={readOnly}
              memberHandles={memberHandles}
            />
          )}
        </Window>
      )}
    </FocusModeShell>
  );
}
