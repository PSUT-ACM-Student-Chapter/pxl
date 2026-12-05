"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import {
  buildNudgeBody,
  buildNudgeTitle,
  cfRatingBadge,
  detectAnswerFilterOptions,
  formatActivityLabel,
  MATCH_STRATEGIES,
  pairKey,
  rankRecommendations,
  suggestConnectionGroups,
  type FormNudgeRecommendedSnapshot,
  type MatchStrategy,
  type NudgeCandidate,
  type NudgeMode,
  type NudgeSource,
} from "@/lib/form-nudge-engine";
import { allQuestions, formatAnswerValue, type FormSchema } from "@/lib/form-schema";
import { sendFormNudgeAction } from "../actions";

export type SerializedFormNudge = {
  id: string;
  recipientUserId: string;
  recipientName: string;
  recipientHandle: string | null;
  source: NudgeSource;
  mode: NudgeMode;
  groupId: string | null;
  recommendedUserIds: string[];
  recommendedSnapshot: FormNudgeRecommendedSnapshot[];
  message: string;
  shareEmail: boolean;
  channels: string[];
  senderName: string | null;
  senderHandle: string | null;
  createdLabel: string;
};

type ComposerState = {
  mode: NudgeMode;
  source: NudgeSource;
  recipientIds: string[];
  recommendedIds: string[];
  reasonsByUserId: Record<string, string[]>;
};

const EMPTY_COMPOSER: ComposerState = {
  mode: "mutual",
  source: "manual",
  recipientIds: [],
  recommendedIds: [],
  reasonsByUserId: {},
};

function candidateToSnapshot(
  c: NudgeCandidate,
  shareEmail: boolean,
  reasons?: string[],
): FormNudgeRecommendedSnapshot {
  return {
    userId: c.userId,
    name: c.name,
    handle: c.handle,
    rating: c.rating,
    batch: c.batch,
    tracks: c.tracks,
    ...(shareEmail ? { email: c.email } : {}),
    ...(reasons?.length ? { reasons } : {}),
  };
}

export function ConnectNudgePanel({
  formId,
  formTitle,
  schema,
  respondents,
  directory,
  publicResponseCount,
  nudges,
  discordInviteUrl,
  initialFocusUserId,
}: {
  formId: string;
  formTitle: string;
  schema: FormSchema;
  respondents: NudgeCandidate[];
  directory: NudgeCandidate[];
  publicResponseCount: number;
  nudges: SerializedFormNudge[];
  discordInviteUrl: string | null;
  initialFocusUserId?: string | null;
}) {
  const questions = useMemo(() => allQuestions(schema), [schema]);

  // Workflow tabs: Smart (website recommendations) vs Manual Connect
  const [workflow, setWorkflow] = useState<"auto" | "manual">(respondents.length >= 2 ? "auto" : "manual");
  const [autoView, setAutoView] = useState<"groups" | "person">(initialFocusUserId ? "person" : "groups");
  const [strategy, setStrategy] = useState<MatchStrategy>("well_rounded");
  const [groupSize, setGroupSize] = useState<2 | 3>(2);
  const [onlyUnnudged, setOnlyUnnudged] = useState(true);
  const [includeAllArenaInAuto, setIncludeAllArenaInAuto] = useState(false);
  const [answerFilter, setAnswerFilter] = useState<string>(""); // `${questionId}::${value}`
  const [batchFilter, setBatchFilter] = useState<string>("");

  // Person focused in "Match One Person"
  const [focusedUserId, setFocusedUserId] = useState<string>(
    initialFocusUserId ?? respondents[0]?.userId ?? "",
  );

  // Manual picker controls
  const [manualPool, setManualPool] = useState<"respondents" | "all">("respondents");
  const [manualQuery, setManualQuery] = useState("");
  const [manualOnlyUnnudged, setManualOnlyUnnudged] = useState(false);

  // Composer state
  const [composer, setComposer] = useState<ComposerState>(EMPTY_COMPOSER);
  const [customNote, setCustomNote] = useState("");
  const [shareEmail, setShareEmail] = useState(true);
  const [forceEmail, setForceEmail] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [previewTab, setPreviewTab] = useState<"message" | "email">("message");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  // Fast lookup map of all known candidates (respondents take precedence since they carry form answers)
  const candidateById = useMemo(() => {
    const map = new Map<string, NudgeCandidate>();
    for (const c of directory) map.set(c.userId, c);
    for (const r of respondents) map.set(r.userId, r);
    return map;
  }, [directory, respondents]);

  // All Arena pool merging respondent answers onto directory entries
  const mergedDirectory = useMemo(() => {
    const seen = new Set<string>();
    const list: NudgeCandidate[] = [];
    for (const r of respondents) {
      seen.add(r.userId);
      list.push(r);
    }
    for (const d of directory) {
      if (!seen.has(d.userId)) {
        seen.add(d.userId);
        list.push(d);
      }
    }
    return list;
  }, [respondents, directory]);

  // Existing connected pairs from nudge history (to avoid recommending already-connected peers)
  const alreadyConnectedPairs = useMemo(() => {
    const set = new Set<string>();
    for (const n of nudges) {
      for (const recId of n.recommendedUserIds) {
        set.add(pairKey(n.recipientUserId, recId));
      }
    }
    return set;
  }, [nudges]);

  // Answer filter choices derived from the form's choice questions
  const answerFilterOptions = useMemo(
    () => detectAnswerFilterOptions(schema, respondents),
    [schema, respondents],
  );

  // Batch years present among respondents for quick filtering
  const batchFilterOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const r of respondents) {
      if (r.batch != null) counts.set(r.batch, (counts.get(r.batch) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort(([a], [b]) => b - a)
      .map(([batch, count]) => ({ batch, count }));
  }, [respondents]);

  // Filtered respondents for Smart Suggestions
  const filteredAutoRespondents = useMemo(() => {
    let list = respondents;
    if (onlyUnnudged) {
      list = list.filter((r) => r.nudgeCount === 0);
    }
    if (batchFilter) {
      const targetBatch = Number(batchFilter);
      list = list.filter((r) => r.batch === targetBatch);
    }
    if (answerFilter) {
      const sepIdx = answerFilter.indexOf("::");
      if (sepIdx > 0) {
        const qId = answerFilter.slice(0, sepIdx);
        const val = answerFilter.slice(sepIdx + 2).toLowerCase();
        list = list.filter((r) => {
          const raw = r.answers[qId];
          if (Array.isArray(raw)) return raw.some((v) => String(v).trim().toLowerCase() === val);
          return String(raw ?? "").trim().toLowerCase() === val;
        });
      }
    }
    return list;
  }, [respondents, onlyUnnudged, batchFilter, answerFilter]);

  // Website-generated suggested groups
  const suggestedGroups = useMemo(
    () =>
      suggestConnectionGroups(
        filteredAutoRespondents,
        questions,
        strategy,
        groupSize,
        alreadyConnectedPairs,
        12,
      ),
    [filteredAutoRespondents, questions, strategy, groupSize, alreadyConnectedPairs],
  );

  // Website-generated matches for a single focused respondent
  const activeFocusedUser =
    (focusedUserId ? candidateById.get(focusedUserId) : null) ?? respondents[0] ?? null;

  const focusedAlreadyConnected = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocusedUser) return set;
    for (const n of nudges) {
      if (n.recipientUserId === activeFocusedUser.userId) {
        for (const id of n.recommendedUserIds) set.add(id);
      } else if (n.recommendedUserIds.includes(activeFocusedUser.userId)) {
        set.add(n.recipientUserId);
      }
    }
    return set;
  }, [nudges, activeFocusedUser]);

  const rankedForFocused = useMemo(() => {
    if (!activeFocusedUser) return [];
    const pool = includeAllArenaInAuto ? mergedDirectory : respondents;
    return rankRecommendations(
      activeFocusedUser,
      pool,
      questions,
      strategy,
      focusedAlreadyConnected,
      10,
    );
  }, [activeFocusedUser, includeAllArenaInAuto, mergedDirectory, respondents, questions, strategy, focusedAlreadyConnected]);

  // Filtered list for Manual Connect
  const manualCandidates = useMemo(() => {
    const base = manualPool === "respondents" ? respondents : mergedDirectory;
    const q = manualQuery.trim().toLowerCase();
    return base
      .filter((c) => {
        if (manualOnlyUnnudged && c.nudgeCount > 0) return false;
        if (!q) return true;
        const hay = [
          c.name,
          c.handle,
          c.email,
          c.batch != null ? String(c.batch) : "",
          ...c.tracks,
          ...Object.values(c.answers).map((v) => formatAnswerValue(v)),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [manualPool, respondents, mergedDirectory, manualOnlyUnnudged, manualQuery]);

  // Stats for top overview strip
  const connectedRespondentCount = useMemo(
    () => respondents.filter((r) => r.nudgeCount > 0).length,
    [respondents],
  );
  const connectedPct =
    respondents.length > 0 ? Math.round((connectedRespondentCount / respondents.length) * 100) : 0;
  const autoNudgeCount = nudges.filter((n) => n.source === "auto" || n.source === "mixed").length;
  const manualNudgeCount = nudges.length - autoNudgeCount;

  // Helpers to populate composer
  function loadSuggestedGroup(members: NudgeCandidate[], reasons: string[]) {
    const reasonsByUserId: Record<string, string[]> = {};
    for (const m of members) reasonsByUserId[m.userId] = reasons;
    setComposer({
      mode: "mutual",
      source: "auto",
      recipientIds: members.map((m) => m.userId),
      recommendedIds: [],
      reasonsByUserId,
    });
    setFeedback(null);
  }

  function addRecommendedForFocused(target: NudgeCandidate, match: NudgeCandidate, reasons: string[]) {
    setComposer((prev) => {
      const isSameTarget = prev.mode === "one_way" && prev.recipientIds[0] === target.userId;
      const nextRecs = isSameTarget
        ? prev.recommendedIds.includes(match.userId)
          ? prev.recommendedIds
          : [...prev.recommendedIds, match.userId].slice(0, 6)
        : [match.userId];
      const nextSource: NudgeSource = isSameTarget && prev.source === "manual" ? "mixed" : "auto";
      return {
        mode: "one_way",
        source: nextSource,
        recipientIds: [target.userId],
        recommendedIds: nextRecs,
        reasonsByUserId: {
          ...(isSameTarget ? prev.reasonsByUserId : {}),
          [match.userId]: reasons,
        },
      };
    });
    setFeedback(null);
  }

  function connectPairFromFocused(target: NudgeCandidate, match: NudgeCandidate, reasons: string[]) {
    setComposer({
      mode: "mutual",
      source: "auto",
      recipientIds: [target.userId, match.userId],
      recommendedIds: [],
      reasonsByUserId: {
        [target.userId]: reasons,
        [match.userId]: reasons,
      },
    });
    setFeedback(null);
  }

  function toggleManualMember(userId: string) {
    setComposer((prev) => {
      const nextSource: NudgeSource = prev.source === "auto" ? "mixed" : prev.source;
      if (prev.mode === "mutual") {
        const exists = prev.recipientIds.includes(userId);
        const nextIds = exists
          ? prev.recipientIds.filter((id) => id !== userId)
          : [...prev.recipientIds, userId].slice(0, 6);
        return { ...prev, source: nextIds.length ? nextSource : "manual", recipientIds: nextIds };
      }
      // In one_way mode, add/remove from recommendedIds (unless it's the recipient)
      if (prev.recipientIds[0] === userId) return prev;
      const exists = prev.recommendedIds.includes(userId);
      const nextRecs = exists
        ? prev.recommendedIds.filter((id) => id !== userId)
        : [...prev.recommendedIds, userId].slice(0, 6);
      return { ...prev, source: nextSource, recommendedIds: nextRecs };
    });
    setFeedback(null);
  }

  function setOneWayRecipient(userId: string) {
    setComposer((prev) => ({
      mode: "one_way",
      source: prev.source === "auto" ? "mixed" : "manual",
      recipientIds: [userId],
      recommendedIds: prev.recommendedIds.filter((id) => id !== userId),
      reasonsByUserId: prev.reasonsByUserId,
    }));
    setFeedback(null);
  }

  function switchComposerMode(nextMode: NudgeMode) {
    setComposer((prev) => {
      if (prev.mode === nextMode) return prev;
      if (nextMode === "mutual") {
        const merged = [...new Set([...prev.recipientIds, ...prev.recommendedIds])].slice(0, 6);
        return { ...prev, mode: "mutual", recipientIds: merged, recommendedIds: [] };
      }
      return {
        ...prev,
        mode: "one_way",
        recipientIds: prev.recipientIds.slice(0, 1),
        recommendedIds: prev.recipientIds.slice(1, 6),
      };
    });
  }

  // Resolve selected candidates for preview & sending
  const selectedRecipients = composer.recipientIds
    .map((id) => candidateById.get(id))
    .filter((c): c is NudgeCandidate => Boolean(c));

  const selectedRecommended = composer.recommendedIds
    .map((id) => candidateById.get(id))
    .filter((c): c is NudgeCandidate => Boolean(c));

  const canSend =
    composer.mode === "mutual"
      ? selectedRecipients.length >= 2
      : selectedRecipients.length === 1 && selectedRecommended.length >= 1;

  // Live preview of what the first recipient will receive
  const previewPeers = useMemo(() => {
    if (composer.mode === "mutual") {
      return selectedRecipients
        .slice(1)
        .map((c) => candidateToSnapshot(c, shareEmail, composer.reasonsByUserId[c.userId]));
    }
    return selectedRecommended.map((c) =>
      candidateToSnapshot(c, shareEmail, composer.reasonsByUserId[c.userId]),
    );
  }, [composer.mode, composer.reasonsByUserId, selectedRecipients, selectedRecommended, shareEmail]);

  const previewTitle = buildNudgeTitle(formTitle, composer.mode);
  const previewBody = useMemo(() => {
    if (!previewPeers.length) return "";
    return buildNudgeBody({
      formTitle,
      mode: composer.mode,
      recommended: previewPeers,
      customNote,
      shareEmail,
    });
  }, [formTitle, composer.mode, previewPeers, customNote, shareEmail]);

  function handleSend() {
    if (!canSend || isPending) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await sendFormNudgeAction({
        formId,
        mode: composer.mode,
        source: composer.source,
        recipientUserIds: composer.recipientIds,
        recommendedUserIds: composer.mode === "one_way" ? composer.recommendedIds : [],
        customNote: customNote.trim() || undefined,
        shareEmail,
        forceEmail,
        reasonsByUserId: composer.reasonsByUserId,
      });

      if (!res.ok) {
        setFeedback({ kind: "err", text: res.error });
        return;
      }

      const parts = [
        `${res.delivered.inApp} In-App`,
        `${res.delivered.discord} Discord DM${res.delivered.discord === 1 ? "" : "s"}`,
        `${res.delivered.email} Email${res.delivered.email === 1 ? "" : "s"}`,
      ];
      if (res.delivered.throttled > 0) parts.push(`${res.delivered.throttled} rate-limited`);
      setFeedback({
        kind: "ok",
        text: `Nudge sent to ${res.sentCount} ${res.sentCount === 1 ? "person" : "people"} (${parts.join(" · ")})!`,
      });
      setComposer(EMPTY_COMPOSER);
      setCustomNote("");
    });
  }

  return (
    <div className="space-y-5">
      {/* Top Useful Data Strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">CONNECTABLE RESPONDENTS</p>
          <p className="mt-1.5 font-pixel text-lg text-title">{respondents.length}</p>
          <p className="mt-1 text-xs text-ink/75">
            {respondents.filter((r) => r.hasDiscord).length} with Discord DM ·{" "}
            {publicResponseCount > 0 ? `${publicResponseCount} public (no account)` : "all signed in"}
          </p>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">CONNECTED / NUDGED</p>
          <p className="mt-1.5 font-pixel text-lg text-acm-dark">
            {connectedRespondentCount}
            <span className="text-xs text-ink/60"> / {respondents.length}</span>
          </p>
          <div className="mt-2 h-2 w-full border border-line bg-panel">
            <div className="h-full bg-phosphor transition-all" style={{ width: `${connectedPct}%` }} />
          </div>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">NUDGES SENT</p>
          <p className="mt-1.5 font-pixel text-lg text-title">{nudges.length}</p>
          <p className="mt-1 text-xs text-ink/75">
            {autoNudgeCount} website-suggested · {manualNudgeCount} manual
          </p>
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="grid items-start gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Smart Recommendations OR Manual Connect */}
        <div className="space-y-4 lg:col-span-7">
          {/* Workflow Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-panel p-2">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setWorkflow("auto")}
                className={`px-3 py-2 font-pixel text-[9px] transition-colors ${
                  workflow === "auto" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/40"
                }`}
              >
                ✨ WEBSITE RECOMMENDATIONS
              </button>
              <button
                type="button"
                onClick={() => setWorkflow("manual")}
                className={`px-3 py-2 font-pixel text-[9px] transition-colors ${
                  workflow === "manual" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/40"
                }`}
              >
                🤝 MANUAL CONNECT
              </button>
            </div>
            <span className="px-2 text-xs text-ink/70">
              {workflow === "auto"
                ? "Auto-matched via CF rating, tracks & answers"
                : "Pick anyone from responses or Arena"}
            </span>
          </div>

          {/* WORKFLOW A: WEBSITE SMART RECOMMENDATIONS */}
          {workflow === "auto" && (
            <div className="space-y-4">
              {/* Strategy & Filters Card */}
              <div className="space-y-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex border-2 border-line bg-panel">
                    <button
                      type="button"
                      onClick={() => setAutoView("groups")}
                      className={`px-3 py-1.5 font-pixel text-[8px] ${
                        autoView === "groups" ? "bg-acm text-white" : "text-ink hover:bg-sky/40"
                      }`}
                    >
                      SUGGESTED GROUPS
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoView("person")}
                      className={`px-3 py-1.5 font-pixel text-[8px] ${
                        autoView === "person" ? "bg-acm text-white" : "text-ink hover:bg-sky/40"
                      }`}
                    >
                      MATCH ONE PERSON
                    </button>
                  </div>

                  {autoView === "groups" && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-semibold text-ink/70">Size:</span>
                      <button
                        type="button"
                        onClick={() => setGroupSize(2)}
                        className={`border border-line px-2 py-0.5 font-pixel text-[8px] ${
                          groupSize === 2 ? "bg-navy text-paper" : "bg-panel text-ink"
                        }`}
                      >
                        PAIRS (2)
                      </button>
                      <button
                        type="button"
                        onClick={() => setGroupSize(3)}
                        className={`border border-line px-2 py-0.5 font-pixel text-[8px] ${
                          groupSize === 3 ? "bg-navy text-paper" : "bg-panel text-ink"
                        }`}
                      >
                        TRIOS (3)
                      </button>
                    </div>
                  )}
                </div>

                {/* Match Strategy Pills */}
                <div className="space-y-1.5">
                  <p className="font-pixel text-[8px] text-ink/70">MATCHING STRATEGY</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.entries(MATCH_STRATEGIES) as [MatchStrategy, { label: string; hint: string }][]).map(
                      ([key, meta]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setStrategy(key)}
                          className={`border-2 px-2.5 py-1 text-xs font-semibold transition-colors ${
                            strategy === key
                              ? "border-acm bg-sky/50 text-title"
                              : "border-ink/20 bg-panel/60 text-ink/80 hover:border-line"
                          }`}
                        >
                          {meta.label}
                        </button>
                      ),
                    )}
                  </div>
                  <p className="text-xs text-ink/70">{MATCH_STRATEGIES[strategy].hint}</p>
                </div>

                {/* Filter row */}
                <div className="flex flex-wrap items-center gap-3 border-t-2 border-ink/10 pt-3 text-xs">
                  {autoView === "groups" && (
                    <>
                      <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                        <input
                          type="checkbox"
                          checked={onlyUnnudged}
                          onChange={(e) => setOnlyUnnudged(e.target.checked)}
                        />
                        Only unnudged ({respondents.filter((r) => r.nudgeCount === 0).length})
                      </label>

                      {batchFilterOptions.length > 1 && (
                        <select
                          value={batchFilter}
                          onChange={(e) => setBatchFilter(e.target.value)}
                          className="field !w-auto !py-1 text-xs"
                          aria-label="Filter respondents by batch year"
                        >
                          <option value="">All batches</option>
                          {batchFilterOptions.map((b) => (
                            <option key={b.batch} value={String(b.batch)}>
                              Batch {b.batch} ({b.count})
                            </option>
                          ))}
                        </select>
                      )}

                      {answerFilterOptions.length > 0 && (
                        <select
                          value={answerFilter}
                          onChange={(e) => setAnswerFilter(e.target.value)}
                          className="field min-w-48 flex-1 !py-1 text-xs"
                          aria-label="Filter respondents by form answer"
                        >
                          <option value="">All form answers ({respondents.length})</option>
                          {answerFilterOptions.map((opt) => (
                            <optgroup key={opt.questionId} label={opt.questionLabel}>
                              {opt.values.map((v) => (
                                <option key={v.value} value={`${opt.questionId}::${v.value}`}>
                                  {v.value} ({v.count})
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      )}
                    </>
                  )}

                  {autoView === "person" && (
                    <>
                      <select
                        value={activeFocusedUser?.userId ?? ""}
                        onChange={(e) => setFocusedUserId(e.target.value)}
                        className="field min-w-48 flex-1 !py-1 text-xs"
                        aria-label="Select respondent to find matches for"
                      >
                        {respondents.map((r) => (
                          <option key={r.userId} value={r.userId}>
                            {r.name}
                            {r.handle ? ` (@${r.handle})` : ""}
                            {r.rating != null ? ` · CF ${r.rating}` : r.batch != null ? ` · Batch ${r.batch}` : ""}
                            {r.nudgeCount > 0 ? " · ✔ nudged" : ""}
                          </option>
                        ))}
                      </select>

                      <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                        <input
                          type="checkbox"
                          checked={includeAllArenaInAuto}
                          onChange={(e) => setIncludeAllArenaInAuto(e.target.checked)}
                        />
                        Include all Arena members
                      </label>
                    </>
                  )}
                </div>
              </div>

              {/* SUB-VIEW 1: SUGGESTED GROUPS */}
              {autoView === "groups" && (
                <>
                  {suggestedGroups.length === 0 ? (
                    <div className="border-2 border-dashed border-ink/30 bg-surface p-6 text-center text-xs text-ink/75">
                      <p className="font-term text-xl text-ink/80">
                        &gt; not enough matching respondents in this filter to form groups.
                      </p>
                      <p className="mt-1">
                        Try unchecking &ldquo;Only unnudged&rdquo;, clearing the answer filter, or switching to{" "}
                        <button
                          type="button"
                          onClick={() => setWorkflow("manual")}
                          className="font-semibold text-acm-dark underline"
                        >
                          Manual Connect
                        </button>
                        .
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {suggestedGroups.map((group) => {
                        const isLoaded =
                          composer.mode === "mutual" &&
                          composer.recipientIds.length === group.members.length &&
                          group.members.every((m) => composer.recipientIds.includes(m.userId));
                        return (
                          <div
                            key={group.id}
                            className={`border-2 bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] transition-colors ${
                              isLoaded ? "border-acm bg-sky/15" : "border-line"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-ink">
                                  {group.score}% MATCH
                                </span>
                                {group.reasons.map((r) => (
                                  <span
                                    key={r.label}
                                    className={`px-1.5 py-0.5 text-[11px] font-medium ${
                                      r.tone === "accent"
                                        ? "bg-grape/15 text-grape"
                                        : r.tone === "good"
                                          ? "bg-sky/50 text-title"
                                          : "bg-panel text-ink/80"
                                    }`}
                                  >
                                    {r.label}
                                  </span>
                                ))}
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  loadSuggestedGroup(
                                    group.members,
                                    group.reasons.map((r) => r.label),
                                  )
                                }
                                className="btn !px-3 !py-1.5 !text-[8px]"
                              >
                                {isLoaded ? "✔ LOADED IN COMPOSER" : "⚡ CONNECT & NUDGE →"}
                              </button>
                            </div>

                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                              {group.members.map((m) => (
                                <PersonDataCard key={m.userId} person={m} questions={questions} compact />
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* SUB-VIEW 2: MATCH ONE PERSON */}
              {autoView === "person" && (
                <>
                  {!activeFocusedUser ? (
                    <div className="border-2 border-dashed border-ink/30 bg-surface p-6 text-center text-xs text-ink/75">
                      No signed-in respondents yet. Use Manual Connect to nudge any Arena member.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="border-2 border-acm bg-sky/15 p-3.5">
                        <p className="mb-1.5 font-pixel text-[8px] text-acm-dark">FINDING MATCHES FOR</p>
                        <PersonDataCard person={activeFocusedUser} questions={questions} />
                      </div>

                      {rankedForFocused.length === 0 ? (
                        <p className="border-2 border-dashed border-ink/25 bg-surface p-5 text-center text-xs text-ink/70">
                          No other candidates found. Enable &ldquo;Include all Arena members&rdquo; above to search the
                          whole club!
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {rankedForFocused.map((rec) => {
                            const c = rec.candidate;
                            const reasonLabels = rec.reasons.map((r) => r.label);
                            const alreadyInRecs =
                              composer.mode === "one_way" &&
                              composer.recipientIds[0] === activeFocusedUser.userId &&
                              composer.recommendedIds.includes(c.userId);
                            return (
                              <div
                                key={c.userId}
                                className="border-2 border-line bg-surface p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-ink">
                                      {rec.score}% MATCH
                                    </span>
                                    {!c.isRespondent && (
                                      <span className="bg-amber px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                                        ARENA MEMBER
                                      </span>
                                    )}
                                    {rec.reasons.map((r) => (
                                      <span
                                        key={r.label}
                                        className="bg-panel px-1.5 py-0.5 text-[11px] font-medium text-ink/85"
                                      >
                                        {r.label}
                                      </span>
                                    ))}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => connectPairFromFocused(activeFocusedUser, c, reasonLabels)}
                                      className="chip !min-h-7 text-xs"
                                      title="Nudge both people with each other's details"
                                    >
                                      🤝 CONNECT BOTH
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => addRecommendedForFocused(activeFocusedUser, c, reasonLabels)}
                                      className="btn !px-2.5 !py-1 !text-[8px]"
                                    >
                                      {alreadyInRecs ? "✔ ADDED" : "+ RECOMMEND"}
                                    </button>
                                  </div>
                                </div>

                                <PersonDataCard person={c} questions={questions} compact />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* WORKFLOW B: MANUAL CONNECT */}
          {workflow === "manual" && (
            <div className="space-y-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex border-2 border-line bg-panel">
                  <button
                    type="button"
                    onClick={() => switchComposerMode("mutual")}
                    className={`px-3 py-1.5 font-pixel text-[8px] ${
                      composer.mode === "mutual" ? "bg-acm text-white" : "text-ink hover:bg-sky/40"
                    }`}
                  >
                    MUTUAL GROUP (2–6)
                  </button>
                  <button
                    type="button"
                    onClick={() => switchComposerMode("one_way")}
                    className={`px-3 py-1.5 font-pixel text-[8px] ${
                      composer.mode === "one_way" ? "bg-acm text-white" : "text-ink hover:bg-sky/40"
                    }`}
                  >
                    NUDGE 1 PERSON
                  </button>
                </div>

                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setManualPool("respondents")}
                    className={`border border-line px-2 py-0.5 font-pixel text-[8px] ${
                      manualPool === "respondents" ? "bg-navy text-paper" : "bg-panel text-ink"
                    }`}
                  >
                    RESPONDENTS ({respondents.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualPool("all")}
                    className={`border border-line px-2 py-0.5 font-pixel text-[8px] ${
                      manualPool === "all" ? "bg-navy text-paper" : "bg-panel text-ink"
                    }`}
                  >
                    ALL ARENA ({mergedDirectory.length})
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={manualQuery}
                  onChange={(e) => setManualQuery(e.target.value)}
                  placeholder="Search by name, @handle, batch, track, or answer..."
                  className="field min-w-48 flex-1 !py-1.5 text-xs"
                />
                <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={manualOnlyUnnudged}
                    onChange={(e) => setManualOnlyUnnudged(e.target.checked)}
                  />
                  Only unnudged
                </label>
              </div>

              <p className="text-xs text-ink/70">
                {composer.mode === "mutual"
                  ? "Pick 2–6 people below. Everyone selected will receive a nudge introducing the rest of the group."
                  : "Pick 1 person to nudge (Recipient), then pick 1–6 people to recommend to them."}
              </p>

              {manualCandidates.length === 0 ? (
                <p className="border-2 border-dashed border-ink/25 p-5 text-center text-xs text-ink/65">
                  No people match your search.
                </p>
              ) : (
                <div className="max-h-[34rem] space-y-2 overflow-y-auto pr-1">
                  {manualCandidates.map((c) => {
                    const isRecipient = composer.recipientIds.includes(c.userId);
                    const isRecommended = composer.recommendedIds.includes(c.userId);
                    return (
                      <div
                        key={c.userId}
                        className={`flex flex-wrap items-center justify-between gap-2 border-2 p-3 transition-colors ${
                          isRecipient
                            ? "border-acm bg-sky/20"
                            : isRecommended
                              ? "border-phosphor bg-phosphor/15"
                              : "border-ink/15 bg-panel/35 hover:border-line"
                        }`}
                      >
                        <div className="min-w-48 flex-1">
                          <PersonDataCard person={c} questions={questions} compact inline />
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {composer.mode === "mutual" ? (
                            <button
                              type="button"
                              onClick={() => toggleManualMember(c.userId)}
                              className={isRecipient ? "btn !px-2.5 !py-1 !text-[8px]" : "chip !min-h-7 text-xs"}
                            >
                              {isRecipient ? "✔ IN GROUP" : "+ ADD"}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setOneWayRecipient(c.userId)}
                                className={`border border-line px-2 py-1 font-pixel text-[7px] ${
                                  isRecipient ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/40"
                                }`}
                              >
                                {isRecipient ? "★ RECIPIENT" : "NUDGE"}
                              </button>
                              <button
                                type="button"
                                disabled={isRecipient}
                                onClick={() => toggleManualMember(c.userId)}
                                className={`border border-line px-2 py-1 font-pixel text-[7px] disabled:opacity-40 ${
                                  isRecommended ? "bg-phosphor text-ink" : "bg-surface text-ink hover:bg-phosphor/30"
                                }`}
                              >
                                {isRecommended ? "✔ RECOMMENDED" : "+ RECOMMEND"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Sticky Nudge Composer & Live Preview */}
        <div className="space-y-4 lg:sticky lg:top-4 lg:col-span-5">
          <div className="window">
            <div className="window-bar justify-between">
              <div className="flex items-center gap-2">
                <span aria-hidden>⚡</span>
                <span>NUDGE COMPOSER</span>
              </div>
              {(selectedRecipients.length > 0 || selectedRecommended.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setComposer(EMPTY_COMPOSER);
                    setFeedback(null);
                  }}
                  className="font-pixel text-[7px] underline opacity-85 hover:opacity-100"
                >
                  CLEAR
                </button>
              )}
            </div>

            <div className="space-y-4 p-4">
              {/* Mode & Source badges */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="bg-navy px-2 py-0.5 font-pixel text-[7px] text-paper">
                  {composer.mode === "mutual" ? "MUTUAL CONNECTION" : "ONE-WAY RECOMMENDATION"}
                </span>
                <span
                  className={`px-2 py-0.5 font-pixel text-[7px] ${
                    composer.source === "auto"
                      ? "bg-phosphor text-ink"
                      : composer.source === "mixed"
                        ? "bg-amber text-ink"
                        : "bg-sky text-ink"
                  }`}
                >
                  {composer.source === "auto"
                    ? "✨ WEBSITE SUGGESTED"
                    : composer.source === "mixed"
                      ? "✨ MIXED"
                      : "🤝 MANUAL"}
                </span>
              </div>

              {/* Selected People Summary */}
              {composer.mode === "mutual" ? (
                <div className="space-y-2">
                  <p className="font-pixel text-[8px] text-ink/70">
                    PEOPLE TO CONNECT ({selectedRecipients.length}/6)
                  </p>
                  {selectedRecipients.length === 0 ? (
                    <p className="border-2 border-dashed border-ink/25 bg-panel/40 p-3 text-xs text-ink/70">
                      Click <strong>⚡ CONNECT &amp; NUDGE</strong> on a website suggestion, or pick 2+ people in{" "}
                      <strong>Manual Connect</strong>.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedRecipients.map((c) => (
                        <span
                          key={c.userId}
                          className="inline-flex items-center gap-1.5 border-2 border-line bg-sky/30 px-2 py-1 text-xs font-medium"
                        >
                          <span>
                            {c.name}
                            {c.handle ? ` (@${c.handle})` : ""}
                          </span>
                          <span title={c.hasDiscord ? "Discord DM linked" : "Email fallback"}>
                            {c.hasDiscord ? "💬" : "✉"}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setComposer((prev) => ({
                                ...prev,
                                recipientIds: prev.recipientIds.filter((id) => id !== c.userId),
                              }))
                            }
                            className="ml-0.5 font-bold text-ink/60 hover:text-signal"
                            aria-label={`Remove ${c.name}`}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <p className="font-pixel text-[8px] text-ink/70">WHO RECEIVES THE NUDGE</p>
                    {selectedRecipients[0] ? (
                      <div className="mt-1.5 flex items-center justify-between border-2 border-acm bg-sky/25 px-2.5 py-1.5 text-xs font-medium">
                        <span>
                          {selectedRecipients[0].name}
                          {selectedRecipients[0].handle ? ` (@${selectedRecipients[0].handle})` : ""}{" "}
                          {selectedRecipients[0].hasDiscord ? "💬" : "✉"}
                        </span>
                        <button
                          type="button"
                          onClick={() => setComposer((prev) => ({ ...prev, recipientIds: [] }))}
                          className="font-bold text-ink/60 hover:text-signal"
                        >
                          ×
                        </button>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-ink/65">Pick 1 recipient on the left.</p>
                    )}
                  </div>

                  <div>
                    <p className="font-pixel text-[8px] text-ink/70">
                      RECOMMENDED PEOPLE ({selectedRecommended.length}/6)
                    </p>
                    {selectedRecommended.length === 0 ? (
                      <p className="mt-1 text-xs text-ink/65">Add 1 or more people to recommend.</p>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {selectedRecommended.map((c) => (
                          <span
                            key={c.userId}
                            className="inline-flex items-center gap-1.5 border-2 border-line bg-phosphor/25 px-2 py-1 text-xs font-medium"
                          >
                            <span>
                              {c.name}
                              {c.handle ? ` (@${c.handle})` : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setComposer((prev) => ({
                                  ...prev,
                                  recommendedIds: prev.recommendedIds.filter((id) => id !== c.userId),
                                }))
                              }
                              className="ml-0.5 font-bold text-ink/60 hover:text-signal"
                              aria-label={`Remove ${c.name}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Optional Personal Note */}
              <div className="space-y-1">
                <label htmlFor="nudge-note" className="block font-pixel text-[8px] text-ink/70">
                  PERSONAL NOTE (OPTIONAL)
                </label>
                <textarea
                  id="nudge-note"
                  rows={3}
                  maxLength={1000}
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="e.g. Hey! You both signed up solo — say hi and form a team before Friday!"
                  className="field text-xs"
                />
              </div>

              {/* Delivery & Privacy Options */}
              <div className="space-y-2.5 border-t-2 border-ink/10 pt-3 text-xs">
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={shareEmail}
                    onChange={(e) => setShareEmail(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="font-semibold text-title">Include PSUT email addresses</strong>
                    <span className="block text-[11px] text-ink/70">
                      Lets connected people reach out directly over email.
                    </span>
                  </span>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-2 border-2 p-2.5 transition-colors ${
                    forceEmail ? "border-acm bg-sky/25" : "border-ink/15 bg-panel/45 hover:border-line"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={forceEmail}
                    onChange={(e) => {
                      setForceEmail(e.target.checked);
                      if (e.target.checked) setPreviewTab("email");
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="font-semibold text-title">✉ Force Email delivery</strong>
                    <span className="block text-[11px] text-ink/75">
                      Send an email to everyone selected (even if Discord DM is linked). Emails also invite them to join
                      the Discord server &amp; run <code>/link</code> with Arena for faster push notifications.
                    </span>
                  </span>
                </label>

                {/* Live Delivery Reach Strip */}
                {selectedRecipients.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                    <span className="border border-ink/20 bg-surface px-1.5 py-0.5 font-medium text-ink/85">
                      🔔 {selectedRecipients.length} In-App
                    </span>
                    <span className="border border-ink/20 bg-surface px-1.5 py-0.5 font-medium text-ink/85">
                      💬 {selectedRecipients.filter((r) => r.hasDiscord).length} Discord DM
                    </span>
                    <span
                      className={`border px-1.5 py-0.5 font-medium ${
                        forceEmail
                          ? "border-acm bg-sky/35 text-title"
                          : "border-ink/20 bg-surface text-ink/85"
                      }`}
                    >
                      ✉{" "}
                      {forceEmail
                        ? `${selectedRecipients.filter((r) => Boolean(r.email)).length} Email (forced)`
                        : `${selectedRecipients.filter((r) => !r.hasDiscord && Boolean(r.email)).length} Backup Email`}
                    </span>
                  </div>
                )}
              </div>

              {/* Live Message & Email Preview */}
              {canSend && (
                <div className="border-2 border-ink/20 bg-beige/40 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex border border-line bg-surface">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewTab("message");
                          setShowPreview(true);
                        }}
                        className={`px-2 py-1 font-pixel text-[7px] ${
                          previewTab === "message" ? "bg-navy text-paper" : "text-ink hover:bg-sky/30"
                        }`}
                      >
                        💬 MESSAGE
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewTab("email");
                          setShowPreview(true);
                        }}
                        className={`px-2 py-1 font-pixel text-[7px] ${
                          previewTab === "email" ? "bg-navy text-paper" : "text-ink hover:bg-sky/30"
                        }`}
                      >
                        ✉ EMAIL PREVIEW
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPreview((v) => !v)}
                      className="font-pixel text-[7px] text-acm-dark underline"
                    >
                      {showPreview ? "HIDE ▴" : "SHOW ▾"}
                    </button>
                  </div>

                  {showPreview && previewTab === "message" && (
                    <div className="mt-2.5 space-y-1 border-t border-ink/15 pt-2">
                      <p className="font-semibold text-title">{previewTitle}</p>
                      <p className="whitespace-pre-line text-ink/85">{previewBody}</p>
                      <p className="pt-1 text-[11px] text-ink/60">
                        Delivered via In-App + Discord DM{forceEmail ? " + Forced Email" : " (or Email backup)"} and
                        saved on their form receipt.
                      </p>
                    </div>
                  )}

                  {showPreview && previewTab === "email" && (
                    <div className="mt-2.5 overflow-hidden border-2 border-line bg-surface text-[11px]">
                      <div className="flex items-center justify-between bg-navy px-2.5 py-1.5 font-pixel text-[7px] text-paper">
                        <span>PSUT ACM // PXL ARENA</span>
                        <span className="text-phosphor">EVENTS</span>
                      </div>
                      <div className="space-y-2 p-3">
                        <p className="text-xs font-semibold text-title">{previewTitle}</p>
                        <p className="whitespace-pre-line text-ink/85">{previewBody}</p>
                        <span className="inline-block border border-line bg-navy px-2 py-1 font-pixel text-[7px] text-paper">
                          OPEN IN PXL ARENA ▶
                        </span>
                      </div>
                      <div className="border-t-2 border-acm/30 bg-sky/25 p-2.5 text-[11px] text-title">
                        <p className="font-semibold">⚡ Get faster alerts &amp; push notifications on Discord</p>
                        <p className="mt-0.5 text-ink/80">
                          Join the PSUT ACM Discord server and run <code>/link</code> to connect with PXL Arena for
                          prompt notifications &amp; mobile/desktop push alerts.
                        </p>
                        {discordInviteUrl && (
                          <p className="mt-1 font-semibold text-acm-dark">→ JOIN DISCORD SERVER · Link with PXL Arena</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Feedback Banner */}
              {feedback && (
                <div
                  className={`border-2 px-3 py-2 text-xs font-semibold ${
                    feedback.kind === "ok"
                      ? "border-line bg-phosphor/35 text-ink"
                      : "border-signal bg-signal/15 text-signal"
                  }`}
                >
                  {feedback.kind === "ok" ? "✔ " : "⚠ "}
                  {feedback.text}
                </div>
              )}

              {/* Send CTA */}
              <button
                type="button"
                disabled={!canSend || isPending}
                onClick={handleSend}
                className="btn w-full justify-center disabled:opacity-50"
              >
                {isPending
                  ? "SENDING NUDGE…"
                  : composer.mode === "mutual"
                    ? `⚡ SEND MUTUAL NUDGE (${selectedRecipients.length})`
                    : `⚡ SEND NUDGE TO ${selectedRecipients[0]?.name.split(" ")[0].toUpperCase() ?? "RECIPIENT"}`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Sent Nudges History */}
      <div className="window">
        <div className="window-bar justify-between">
          <div className="flex items-center gap-2">
            <span aria-hidden>📜</span>
            <span>SENT NUDGES &amp; CONNECTIONS ({nudges.length})</span>
          </div>
          <span className="text-[11px] opacity-80">Visible to committee &amp; recipients on their receipt</span>
        </div>

        <div className="p-4">
          {nudges.length === 0 ? (
            <p className="py-4 text-center text-xs text-ink/70">
              No connection nudges sent for this form yet. Use Website Recommendations or Manual Connect above to send
              your first nudge!
            </p>
          ) : (
            <ul className="divide-y divide-ink/15">
              {nudges.map((n) => (
                <li key={n.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${
                          n.source === "auto"
                            ? "bg-phosphor text-ink"
                            : n.source === "mixed"
                              ? "bg-amber text-ink"
                              : "bg-sky text-ink"
                        }`}
                      >
                        {n.source === "auto" ? "✨ WEBSITE" : n.source === "mixed" ? "✨ MIXED" : "🤝 MANUAL"}
                      </span>
                      <span className="bg-panel px-1.5 py-0.5 font-pixel text-[7px] uppercase text-ink">
                        {n.mode === "mutual" ? "MUTUAL" : "RECOMMENDATION"}
                      </span>
                      <span className="font-semibold text-title">
                        {n.recipientHandle ? (
                          <Link href={`/u/${n.recipientHandle}`} className="hover:text-acm">
                            {n.recipientName} (@{n.recipientHandle})
                          </Link>
                        ) : (
                          n.recipientName
                        )}
                      </span>
                      <span className="text-ink/60">→ recommended:</span>
                      <span className="flex flex-wrap items-center gap-1">
                        {n.recommendedSnapshot.map((p) => (
                          <span
                            key={p.userId}
                            className="border border-ink/20 bg-surface px-1.5 py-0.5 font-medium"
                          >
                            {p.handle ? (
                              <Link href={`/u/${p.handle}`} className="hover:text-acm">
                                {p.name} (@{p.handle})
                              </Link>
                            ) : (
                              p.name
                            )}
                            {p.rating != null ? ` · ${p.rating}` : ""}
                          </span>
                        ))}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-ink/65">
                      <span>
                        {n.channels.includes("discord") && "💬"}
                        {n.channels.includes("email") && "✉"}
                        {n.channels.includes("in_app") && "🔔"}
                      </span>
                      <span>
                        {n.createdLabel}
                        {n.senderHandle || n.senderName ? ` · by ${n.senderHandle ?? n.senderName}` : ""}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** Compact rich person card showing useful Arena + Form data. */
function PersonDataCard({
  person,
  questions,
  compact = false,
  inline = false,
}: {
  person: NudgeCandidate;
  questions: ReturnType<typeof allQuestions>;
  compact?: boolean;
  inline?: boolean;
}) {
  const ratingBadge = cfRatingBadge(person.rating);
  // Pick up to 2 short choice/text answers to preview on the card
  const answerSnippets = useMemo(() => {
    if (!person.isRespondent) return [];
    const out: { label: string; value: string }[] = [];
    for (const q of questions) {
      if (out.length >= 2) break;
      if (q.type === "single_choice" || q.type === "dropdown" || q.type === "multiple_choice") {
        const val = formatAnswerValue(person.answers[q.id]);
        if (val) out.push({ label: q.label, value: val });
      }
    }
    return out;
  }, [person, questions]);

  return (
    <div
      className={
        inline
          ? "space-y-1 text-xs"
          : `space-y-1.5 border border-ink/15 bg-panel/45 ${compact ? "p-2.5" : "p-3"} text-xs`
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-title">
            {person.handle ? (
              <Link href={`/u/${person.handle}`} target="_blank" className="hover:text-acm">
                {person.name}
              </Link>
            ) : (
              person.name
            )}
          </span>
          {person.handle && <span className="text-ink/70">@{person.handle}</span>}
          {person.nudgeCount > 0 && (
            <span className="bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
              NUDGED ×{person.nudgeCount}
            </span>
          )}
        </div>

        <span
          className="text-[11px] text-ink/70"
          title={person.hasDiscord ? "Discord DM linked" : "No Discord linked — will use Email backup"}
        >
          {person.hasDiscord ? "💬 Discord" : "✉ Email"}
        </span>
      </div>

      {/* Useful Arena Metadata */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`px-1.5 py-0.5 font-pixel text-[7px] ${ratingBadge.cls}`}>{ratingBadge.label}</span>
        {person.rating == null && person.tracks.length === 0 && (
          <span
            className="bg-amber/35 px-1.5 py-0.5 text-[10px] font-medium text-ink"
            title="No Codeforces rating or training track yet — matched using batch year & form answers"
          >
            New to Arena
          </span>
        )}
        {person.tracks.map((t) => (
          <span key={t} className="bg-grape/15 px-1.5 py-0.5 text-[11px] font-medium text-grape">
            {t}
          </span>
        ))}
        {person.batch != null && (
          <span
            className="bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink/85"
            title={person.batchInferred ? "Inferred from PSUT email or Student ID" : "Profile batch year"}
          >
            Batch {person.batch}
          </span>
        )}
        <span className="text-[11px] text-ink/65">{formatActivityLabel(person.lastSolvedDaysAgo)}</span>
      </div>

      {/* Useful Form Answer Snippets */}
      {answerSnippets.length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5 text-[11px] text-ink/75">
          {answerSnippets.map((s) => (
            <span key={s.label} className="truncate max-w-full" title={`${s.label}: ${s.value}`}>
              <strong className="font-medium text-ink/60">{s.label.slice(0, 26)}:</strong> {s.value}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
