"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import {
  buildFormedTeamBody,
  buildFormedTeamTitle,
  buildNudgeBody,
  buildNudgeTitle,
  cfRatingBadge,
  detectAnswerFilterOptions,
  formatActivityLabel,
  formHasTeamStructure,
  isEligibleForTeamNudge,
  MATCH_STRATEGIES,
  nextDefaultTeamName,
  pairKey,
  partyHeadcount,
  rankRecommendations,
  suggestConnectionGroups,
  type FormNudgeRecommendedSnapshot,
  type FormTeamMemberSnapshot,
  type MatchStrategy,
  type NudgeCandidate,
  type NudgeMode,
  type NudgeSource,
} from "@/lib/form-nudge-engine";
import {
  allQuestions,
  formatAnswerValue,
  resolveTeamPolicy,
  type FormSchema,
  type TeamSeeker,
} from "@/lib/form-schema";
import { dissolveFormTeamAction, formTeamFromConnectAction, sendFormNudgeAction } from "../actions";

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

export type SerializedFormTeam = {
  id: string;
  name: string;
  note: string | null;
  source: NudgeSource;
  membersSnapshot: FormTeamMemberSnapshot[];
  shareEmail: boolean;
  arenaTeamSlug?: string | null;
  creatorName: string | null;
  creatorHandle: string | null;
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
    ...(c.studentId ? { studentId: c.studentId } : {}),
    handle: c.handle,
    rating: c.rating,
    batch: c.batch,
    tracks: c.tracks,
    ...(shareEmail ? { email: c.email } : {}),
    ...(reasons?.length ? { reasons } : {}),
  };
}

const NOTE_PRESETS = [
  {
    label: "🎯 Contest Team",
    text: "Hey! You're both looking for teammates — say hi, compare schedules, and pick a team name!",
  },
  {
    label: "📚 Study Buddy",
    text: "We think you'd make great study partners based on your level and track — reach out and say hi!",
  },
  {
    label: "👋 Friendly Intro",
    text: "Here's someone from the form we thought you'd enjoy connecting with!",
  },
] as const;

export function ConnectNudgePanel({
  formId,
  formTitle,
  schema,
  respondents,
  directory,
  publicResponseCount,
  nudges,
  formedTeams = [],
  teamSeekers = [],
  hasTeamStructure = false,
  discordInviteUrl,
  canForceEmail = false,
  readOnly = false,
  readOnlyMessage = null,
  initialFocusUserId,
}: {
  formId: string;
  formTitle: string;
  schema: FormSchema;
  respondents: NudgeCandidate[];
  directory: NudgeCandidate[];
  publicResponseCount: number;
  nudges: SerializedFormNudge[];
  formedTeams?: SerializedFormTeam[];
  teamSeekers?: TeamSeeker[];
  hasTeamStructure?: boolean;
  discordInviteUrl: string | null;
  canForceEmail?: boolean;
  readOnly?: boolean;
  readOnlyMessage?: string | null;
  initialFocusUserId?: string | null;
}) {
  const questions = useMemo(() => allQuestions(schema), [schema]);

  const maxTeamSize = useMemo(() => resolveTeamPolicy(schema.teamFinder).maxTeamSize, [schema.teamFinder]);
  const hasTeamForm = useMemo(() => formHasTeamStructure(schema) || hasTeamStructure, [schema, hasTeamStructure]);
  const teamCap = hasTeamForm ? maxTeamSize : undefined;
  const maxConnections = hasTeamForm ? maxTeamSize : 6;
  const maxOneWayRecs = hasTeamForm ? Math.max(0, maxConnections - 1) : 5;

  // Exclude respondents who already have a full / maxed-out team or are not looking for teammates
  const eligibleRespondents = useMemo(
    () => respondents.filter((r) => isEligibleForTeamNudge(r, teamCap)),
    [respondents, teamCap],
  );
  const excludedFullCount = respondents.length - eligibleRespondents.length;

  // Workflow tabs: Smart (website recommendations) vs Manual Connect
  const [workflow, setWorkflow] = useState<"auto" | "manual">(eligibleRespondents.length >= 2 ? "auto" : "manual");
  const [autoView, setAutoView] = useState<"groups" | "person">(initialFocusUserId ? "person" : "groups");
  const [strategy, setStrategy] = useState<MatchStrategy>("well_rounded");
  const [groupSize, setGroupSize] = useState<2 | 3>(2);
  const [onlyUnnudged, setOnlyUnnudged] = useState(true);
  const [includeAllArenaInAuto, setIncludeAllArenaInAuto] = useState(false);
  const [answerFilter, setAnswerFilter] = useState<string>(""); // `${questionId}::${value}`
  const [batchFilter, setBatchFilter] = useState<string>("");

  // Person focused in "Match One Person"
  const [focusedUserId, setFocusedUserId] = useState<string>(
    initialFocusUserId ?? eligibleRespondents[0]?.userId ?? "",
  );

  // Manual picker controls
  const [manualPool, setManualPool] = useState<"respondents" | "all">("respondents");
  const [manualQuery, setManualQuery] = useState("");
  const [manualOnlyUnnudged, setManualOnlyUnnudged] = useState(false);

  // Composer state
  const [actionKind, setActionKind] = useState<"nudge" | "form_team">("nudge");
  const [teamName, setTeamName] = useState("");
  const [composer, setComposer] = useState<ComposerState>(EMPTY_COMPOSER);
  const [customNote, setCustomNote] = useState("");
  const [shareEmail, setShareEmail] = useState(true);
  const [forceEmail, setForceEmail] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [previewTab, setPreviewTab] = useState<"message" | "email">("message");
  const [previewRecipientIdx, setPreviewRecipientIdx] = useState(0);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [dissolvingTeamId, setDissolvingTeamId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Fast lookup map of all known candidates (respondents take precedence since they carry form answers)
  const candidateById = useMemo(() => {
    const map = new Map<string, NudgeCandidate>();
    for (const c of directory) map.set(c.userId, c);
    for (const r of respondents) map.set(r.userId, r);
    return map;
  }, [directory, respondents]);

  // All Arena pool: eligible respondents plus non-respondent directory members (full teams stay excluded)
  const mergedDirectory = useMemo(() => {
    const respondentIds = new Set(respondents.map((r) => r.userId));
    const list: NudgeCandidate[] = [...eligibleRespondents];
    for (const d of directory) {
      if (!respondentIds.has(d.userId) && isEligibleForTeamNudge(d, teamCap)) {
        list.push(d);
      }
    }
    return list;
  }, [respondents, eligibleRespondents, directory, teamCap]);

  // Full Arena pool (including full/locked respondents) for 1-person direct notes
  const allMergedDirectory = useMemo(() => {
    const respondentIds = new Set(respondents.map((r) => r.userId));
    const list: NudgeCandidate[] = [...respondents];
    for (const d of directory) {
      if (!respondentIds.has(d.userId)) list.push(d);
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

  // Answer filter choices derived from eligible respondents' choice questions
  const answerFilterOptions = useMemo(
    () => detectAnswerFilterOptions(schema, eligibleRespondents),
    [schema, eligibleRespondents],
  );

  // Batch years present among eligible respondents for quick filtering
  const batchFilterOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const r of eligibleRespondents) {
      if (r.batch != null) counts.set(r.batch, (counts.get(r.batch) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort(([a], [b]) => b - a)
      .map(([batch, count]) => ({ batch, count }));
  }, [eligibleRespondents]);

  const effectiveGroupSize: 2 | 3 = maxTeamSize < 3 ? 2 : groupSize;

  // Map Team Finder seeker profiles (notes, Member 2 partner info, Discord username) by userId
  const seekerByUserId = useMemo(() => {
    const map = new Map<string, TeamSeeker>();
    for (const s of teamSeekers) {
      if (s.userId) map.set(s.userId, s);
    }
    return map;
  }, [teamSeekers]);

  // Filtered eligible respondents for Smart Suggestions
  const filteredAutoRespondents = useMemo(() => {
    let list = eligibleRespondents;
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
  }, [eligibleRespondents, onlyUnnudged, batchFilter, answerFilter]);

  // Website-generated suggested groups
  const suggestedGroups = useMemo(
    () =>
      suggestConnectionGroups(
        filteredAutoRespondents,
        questions,
        strategy,
        effectiveGroupSize,
        alreadyConnectedPairs,
        12,
        maxTeamSize,
      ),
    [filteredAutoRespondents, questions, strategy, effectiveGroupSize, alreadyConnectedPairs, maxTeamSize],
  );

  // Website-generated matches for a single focused respondent (must be looking for teammates)
  const activeFocusedUser = useMemo(() => {
    const picked = focusedUserId ? candidateById.get(focusedUserId) : null;
    if (picked && isEligibleForTeamNudge(picked, teamCap)) {
      return picked;
    }
    return eligibleRespondents[0] ?? null;
  }, [focusedUserId, candidateById, eligibleRespondents, teamCap]);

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
    const pool = includeAllArenaInAuto ? mergedDirectory : eligibleRespondents;
    return rankRecommendations(
      activeFocusedUser,
      pool,
      questions,
      strategy,
      focusedAlreadyConnected,
      10,
      maxTeamSize,
    );
  }, [
    activeFocusedUser,
    includeAllArenaInAuto,
    mergedDirectory,
    eligibleRespondents,
    questions,
    strategy,
    focusedAlreadyConnected,
    maxTeamSize,
  ]);

  // Filtered list for Manual Connect (one_way includes everyone so managers can send direct notes to full/locked/solo users)
  const manualCandidates = useMemo(() => {
    const base =
      composer.mode === "one_way"
        ? manualPool === "respondents"
          ? respondents
          : allMergedDirectory
        : manualPool === "respondents"
          ? eligibleRespondents
          : mergedDirectory;
    const q = manualQuery.trim().toLowerCase();
    return base
      .filter((c) => {
        if (manualOnlyUnnudged && c.nudgeCount > 0) return false;
        if (!q) return true;
        const seeker = seekerByUserId.get(c.userId);
        const hay = [
          c.name,
          c.studentId,
          c.handle,
          c.email,
          c.batch != null ? String(c.batch) : "",
          seeker?.note,
          seeker?.teammate?.name,
          ...c.tracks,
          ...Object.values(c.answers).map((v) => formatAnswerValue(v)),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [
    composer.mode,
    manualPool,
    respondents,
    allMergedDirectory,
    eligibleRespondents,
    mergedDirectory,
    manualOnlyUnnudged,
    manualQuery,
    seekerByUserId,
  ]);

  // Stats for top overview strip
  const connectedRespondentCount = useMemo(
    () => eligibleRespondents.filter((r) => r.nudgeCount > 0).length,
    [eligibleRespondents],
  );
  const connectedPct =
    eligibleRespondents.length > 0 ? Math.round((connectedRespondentCount / eligibleRespondents.length) * 100) : 0;
  const autoNudgeCount = nudges.filter((n) => n.source === "auto" || n.source === "mixed").length;
  const manualNudgeCount = nudges.length - autoNudgeCount;

  // Helpers to populate composer
  function loadSuggestedGroup(
    members: NudgeCandidate[],
    reasons: string[],
    targetAction?: "nudge" | "form_team",
  ) {
    const capped = members.slice(0, maxConnections);
    const reasonsByUserId: Record<string, string[]> = {};
    for (const m of capped) reasonsByUserId[m.userId] = reasons;
    if (targetAction) setActionKind(targetAction);
    setComposer({
      mode: "mutual",
      source: "auto",
      recipientIds: capped.map((m) => m.userId),
      recommendedIds: [],
      reasonsByUserId,
    });
    setPreviewRecipientIdx(0);
    setFeedback(null);
  }

  function switchActionKind(next: "nudge" | "form_team") {
    setActionKind(next);
    if (next === "form_team" && composer.mode !== "mutual") {
      switchComposerMode("mutual");
    }
    setFeedback(null);
  }

  function addRecommendedForFocused(target: NudgeCandidate, match: NudgeCandidate, reasons: string[]) {
    setActionKind("nudge");
    setComposer((prev) => {
      const isSameTarget = prev.mode === "one_way" && prev.recipientIds[0] === target.userId;
      const nextRecs = isSameTarget
        ? prev.recommendedIds.includes(match.userId)
          ? prev.recommendedIds
          : [...prev.recommendedIds, match.userId].slice(0, maxOneWayRecs)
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
    setPreviewRecipientIdx(0);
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
    setPreviewRecipientIdx(0);
    setFeedback(null);
  }

  function toggleManualMember(userId: string) {
    const candidate = candidateById.get(userId);
    if (hasTeamForm && candidate && !isEligibleForTeamNudge(candidate, teamCap)) {
      return;
    }
    setComposer((prev) => {
      const nextSource: NudgeSource = prev.source === "auto" ? "mixed" : prev.source;
      if (prev.mode === "mutual") {
        const exists = prev.recipientIds.includes(userId);
        if (!exists) {
          const currentHeadcount = prev.recipientIds.reduce((sum, id) => {
            const c = candidateById.get(id);
            return sum + (c ? partyHeadcount(c) : 1);
          }, 0);
          const addHeadcount = candidate ? partyHeadcount(candidate) : 1;
          if (currentHeadcount + addHeadcount > maxConnections) return prev;
        }
        const nextIds = exists
          ? prev.recipientIds.filter((id) => id !== userId)
          : [...prev.recipientIds, userId].slice(0, maxConnections);
        return { ...prev, source: nextIds.length ? nextSource : "manual", recipientIds: nextIds };
      }
      // In one_way mode, add/remove from recommendedIds (unless it's the recipient)
      if (prev.recipientIds[0] === userId) return prev;
      const exists = prev.recommendedIds.includes(userId);
      if (!exists) {
        if (prev.recommendedIds.length >= maxOneWayRecs) return prev;
        const rec = prev.recipientIds[0] ? candidateById.get(prev.recipientIds[0]) : null;
        if (hasTeamForm && rec && candidate && partyHeadcount(rec) + partyHeadcount(candidate) > maxConnections) {
          return prev;
        }
      }
      const nextRecs = exists
        ? prev.recommendedIds.filter((id) => id !== userId)
        : [...prev.recommendedIds, userId].slice(0, maxOneWayRecs);
      return { ...prev, source: nextSource, recommendedIds: nextRecs };
    });
    setFeedback(null);
  }

  function setOneWayRecipient(userId: string) {
    const rec = candidateById.get(userId);
    const recIneligibleToMatch =
      Boolean(rec?.assignedTeamName) || (hasTeamForm && rec != null && !isEligibleForTeamNudge(rec, teamCap));
    setActionKind("nudge");
    const recSize = rec ? partyHeadcount(rec) : 1;
    setComposer((prev) => ({
      mode: "one_way",
      source: recIneligibleToMatch ? "manual" : prev.source === "auto" ? "mixed" : "manual",
      recipientIds: [userId],
      recommendedIds: recIneligibleToMatch
        ? []
        : prev.recommendedIds
            .filter((id) => {
              if (id === userId) return false;
              if (!hasTeamForm) return true;
              const peer = candidateById.get(id);
              if (!peer || !isEligibleForTeamNudge(peer, teamCap)) return false;
              return recSize + partyHeadcount(peer) <= maxConnections;
            })
            .slice(0, maxOneWayRecs),
      reasonsByUserId: prev.reasonsByUserId,
    }));
    setPreviewRecipientIdx(0);
    setFeedback(null);
  }

  function switchComposerMode(nextMode: NudgeMode) {
    if (nextMode === "one_way") setActionKind("nudge");
    setComposer((prev) => {
      if (prev.mode === nextMode) return prev;
      if (nextMode === "mutual") {
        const merged = [...new Set([...prev.recipientIds, ...prev.recommendedIds])];
        const kept: string[] = [];
        let headcount = 0;
        for (const id of merged) {
          const c = candidateById.get(id);
          if (hasTeamForm && c && !isEligibleForTeamNudge(c, teamCap)) continue;
          const sz = c ? partyHeadcount(c) : 1;
          if (headcount + sz <= maxConnections) {
            kept.push(id);
            headcount += sz;
          }
        }
        return { ...prev, mode: "mutual", recipientIds: kept, recommendedIds: [] };
      }
      const nextRecId = prev.recipientIds[0];
      const nextRec = nextRecId ? candidateById.get(nextRecId) : null;
      const nextRecSize = nextRec ? partyHeadcount(nextRec) : 1;
      const nextRecs = prev.recipientIds
        .slice(1)
        .filter((id) => {
          if (!hasTeamForm) return true;
          const peer = candidateById.get(id);
          return peer != null && nextRecSize + partyHeadcount(peer) <= maxConnections;
        })
        .slice(0, maxOneWayRecs);
      return {
        ...prev,
        mode: "one_way",
        recipientIds: nextRecId ? [nextRecId] : [],
        recommendedIds: nextRecs,
      };
    });
    setPreviewRecipientIdx(0);
  }

  // Resolve selected candidates for preview & sending
  const selectedRecipients = composer.recipientIds
    .map((id) => candidateById.get(id))
    .filter((c): c is NudgeCandidate => Boolean(c));

  const selectedRecommended = composer.recommendedIds
    .map((id) => candidateById.get(id))
    .filter((c): c is NudgeCandidate => Boolean(c));

  const selectedHeadcount = selectedRecipients.reduce((sum, c) => sum + partyHeadcount(c), 0);

  const isFormTeam = actionKind === "form_team";
  const trimmedNote = customNote.trim();
  const isDirectNote =
    !isFormTeam &&
    selectedRecipients.length === 1 &&
    (composer.mode === "mutual" || selectedRecommended.length === 0) &&
    trimmedNote.length > 0;

  const oneWayValid =
    selectedRecipients.length === 1 &&
    (isDirectNote ||
      (selectedRecommended.length >= 1 &&
        selectedRecommended.length <= maxOneWayRecs &&
        (!hasTeamForm ||
          (isEligibleForTeamNudge(selectedRecipients[0], teamCap) &&
            selectedRecommended.every(
              (peer) =>
                isEligibleForTeamNudge(peer, teamCap) &&
                partyHeadcount(selectedRecipients[0]) + partyHeadcount(peer) <= maxConnections,
            )))));

  const resolvedTeamNamePreview =
    teamName.trim() || nextDefaultTeamName(formedTeams.map((t) => t.name));

  const canSend =
    isDirectNote ||
    ((!hasTeamForm || maxConnections >= 2) &&
      (isFormTeam || composer.mode === "mutual"
        ? selectedRecipients.length >= 2 && selectedHeadcount <= maxConnections
        : oneWayValid));

  const disabledReason = (() => {
    if (readOnly || canSend) return null;
    if (hasTeamForm && maxConnections < 2 && !isDirectNote) {
      return "This form is solo-only (max team size 1). Pick 1 person and write a personal note to send a direct message.";
    }
    if (isFormTeam || composer.mode === "mutual") {
      if (!isFormTeam && selectedRecipients.length === 1) {
        return "Pick a 2nd person on the left to connect mutually, or write a personal note above to message them directly.";
      }
      if (selectedRecipients.length < 2) {
        return isFormTeam
          ? `Pick at least 2 people on the left (${selectedRecipients.length}/2 selected).`
          : "Pick 1 person + a note to message directly, or pick 2+ people on the left to connect mutually.";
      }
      if (selectedHeadcount > maxConnections) {
        return `Selected parties total ${selectedHeadcount} people, which exceeds the max team size (${maxConnections}).`;
      }
      return null;
    }
    if (selectedRecipients.length === 0) {
      return "Pick 1 recipient on the left.";
    }
    if (selectedRecommended.length === 0 && trimmedNote.length === 0) {
      return "Add at least 1 recommended person, or write a personal note above to send a direct message.";
    }
    if (selectedRecommended.length > maxOneWayRecs) {
      return `You can recommend at most ${maxOneWayRecs} ${maxOneWayRecs === 1 ? "person" : "people"} at once.`;
    }
    return `Selected people aren't eligible to match (already full/locked or exceed max team size ${maxConnections}).`;
  })();

  const directoryLookups = useMemo(() => {
    const bySid = new Map<string, NudgeCandidate>();
    const byHandle = new Map<string, NudgeCandidate>();
    const byEmail = new Map<string, NudgeCandidate>();
    for (const d of allMergedDirectory) {
      if (d.studentId?.trim()) bySid.set(d.studentId.trim().toLowerCase(), d);
      if (d.handle?.trim()) byHandle.set(d.handle.trim().toLowerCase(), d);
      if (d.email?.trim()) byEmail.set(d.email.trim().toLowerCase(), d);
    }
    return { bySid, byHandle, byEmail };
  }, [allMergedDirectory]);

  // Resolve full team roster (selected recipients + any Member 2 pair partners, matched to Arena accounts when available)
  const resolvedTeamMembers = useMemo(() => {
    const seenIds = new Set<string>();
    const seenSids = new Set<string>();
    const seenHandles = new Set<string>();
    const seenEmails = new Set<string>();
    const { bySid: dirBySid, byHandle: dirByHandle, byEmail: dirByEmail } = directoryLookups;

    const list: Array<{
      key: string;
      userId: string | null;
      name: string;
      studentId: string | null;
      handle: string | null;
      rating: number | null;
      batch: number | null;
      tracks: string[];
      email: string | null;
      hasDiscord: boolean;
      viaPartnerName: string | null;
    }> = [];

    for (const c of selectedRecipients) {
      seenIds.add(c.userId);
      if (c.studentId?.trim()) seenSids.add(c.studentId.trim().toLowerCase());
      if (c.handle?.trim()) seenHandles.add(c.handle.trim().toLowerCase());
      if (c.email?.trim()) seenEmails.add(c.email.trim().toLowerCase());
      list.push({
        key: c.userId,
        userId: c.userId,
        name: c.name,
        studentId: c.studentId ?? null,
        handle: c.handle,
        rating: c.rating,
        batch: c.batch,
        tracks: c.tracks,
        email: c.email,
        hasDiscord: c.hasDiscord,
        viaPartnerName: null,
      });
    }

    for (const c of selectedRecipients) {
      const seeker = seekerByUserId.get(c.userId);
      if (!seeker?.teammate) continue;
      const tm = seeker.teammate;
      const tmSid = tm.studentId?.trim().toLowerCase() ?? "";
      const tmHandle = tm.handle?.trim().toLowerCase() ?? "";
      const tmEmail = tm.email?.trim().toLowerCase() ?? "";

      const matched =
        (tmEmail ? dirByEmail.get(tmEmail) : undefined) ??
        (tmSid ? dirBySid.get(tmSid) : undefined) ??
        (tmHandle ? dirByHandle.get(tmHandle) : undefined);

      if (matched && seenIds.has(matched.userId)) continue;
      if ((tmSid && seenSids.has(tmSid)) || (tmHandle && seenHandles.has(tmHandle)) || (tmEmail && seenEmails.has(tmEmail))) {
        continue;
      }

      if (matched) {
        seenIds.add(matched.userId);
        if (matched.studentId?.trim()) seenSids.add(matched.studentId.trim().toLowerCase());
        if (matched.handle?.trim()) seenHandles.add(matched.handle.trim().toLowerCase());
        if (matched.email?.trim()) seenEmails.add(matched.email.trim().toLowerCase());
        list.push({
          key: `partner:${matched.userId}`,
          userId: matched.userId,
          name: matched.name,
          studentId: matched.studentId ?? tm.studentId ?? null,
          handle: matched.handle ?? tm.handle ?? null,
          rating: matched.rating ?? tm.rating ?? null,
          batch: matched.batch,
          tracks: matched.tracks,
          email: matched.email ?? tm.email ?? null,
          hasDiscord: matched.hasDiscord,
          viaPartnerName: c.name.split(" ")[0] || c.name,
        });
      } else {
        if (tmSid) seenSids.add(tmSid);
        if (tmHandle) seenHandles.add(tmHandle);
        if (tmEmail) seenEmails.add(tmEmail);
        list.push({
          key: `partner:ext:${c.userId}:${tm.name}`,
          userId: null,
          name: tm.name,
          studentId: tm.studentId ?? null,
          handle: tm.handle ?? null,
          rating: tm.rating ?? null,
          batch: null,
          tracks: [],
          email: tm.email ?? null,
          hasDiscord: false,
          viaPartnerName: c.name.split(" ")[0] || c.name,
        });
      }
    }

    return list;
  }, [selectedRecipients, seekerByUserId, directoryLookups]);

  const resolvedPairPartners = useMemo(
    () => resolvedTeamMembers.filter((m) => m.viaPartnerName !== null),
    [resolvedTeamMembers],
  );

  // Per-recipient live preview (each person in a formed team or mutual group receives a distinct personalized message)
  const previewTargets = isFormTeam ? resolvedTeamMembers : selectedRecipients;
  const safePreviewIdx = Math.min(previewRecipientIdx, Math.max(0, previewTargets.length - 1));
  const previewRecipient = isFormTeam
    ? (resolvedTeamMembers[safePreviewIdx] ?? null)
    : (selectedRecipients[safePreviewIdx] ?? null);

  const previewPeers = useMemo(() => {
    if (isFormTeam || composer.mode === "mutual") {
      if (!previewRecipient || !previewRecipient.userId) return [];
      return selectedRecipients
        .filter((c) => c.userId !== previewRecipient.userId)
        .map((c) => candidateToSnapshot(c, shareEmail, composer.reasonsByUserId[c.userId]));
    }
    return selectedRecommended.map((c) =>
      candidateToSnapshot(c, shareEmail, composer.reasonsByUserId[c.userId]),
    );
  }, [isFormTeam, composer.mode, composer.reasonsByUserId, previewRecipient, selectedRecipients, selectedRecommended, shareEmail]);

  const previewTeamTeammates = useMemo<FormTeamMemberSnapshot[]>(() => {
    if (!isFormTeam) return [];
    const target = resolvedTeamMembers[safePreviewIdx];
    if (!target) return [];
    return resolvedTeamMembers
      .filter((m) => m.key !== target.key)
      .map((m) => ({
        userId: m.userId,
        name: m.name,
        studentId: m.studentId,
        handle: m.handle,
        rating: m.rating,
        batch: m.batch,
        tracks: m.tracks,
        email: shareEmail ? m.email : null,
      }));
  }, [isFormTeam, resolvedTeamMembers, safePreviewIdx, shareEmail]);

  const previewTitle = isFormTeam
    ? buildFormedTeamTitle(formTitle, resolvedTeamNamePreview)
    : buildNudgeTitle(formTitle, isDirectNote ? "one_way" : composer.mode, isDirectNote);
  const previewBody = useMemo(() => {
    if (isFormTeam) {
      if (!previewTeamTeammates.length) return "";
      return buildFormedTeamBody({
        formTitle,
        teamName: resolvedTeamNamePreview,
        teammates: previewTeamTeammates,
        recipientName: previewRecipient?.name ?? null,
        customNote,
        shareEmail,
      });
    }
    if (!previewPeers.length && !isDirectNote) return "";
    return buildNudgeBody({
      formTitle,
      mode: isDirectNote ? "one_way" : composer.mode,
      recommended: previewPeers,
      recipientName: previewRecipient?.name ?? null,
      customNote,
      shareEmail,
      discordInviteUrl,
    });
  }, [
    isFormTeam,
    isDirectNote,
    formTitle,
    resolvedTeamNamePreview,
    previewTeamTeammates,
    composer.mode,
    previewPeers,
    previewRecipient,
    customNote,
    shareEmail,
    discordInviteUrl,
  ]);

  function handleSend() {
    if (!canSend || isPending) return;
    setFeedback(null);
    startTransition(async () => {
      if (isFormTeam) {
        const res = await formTeamFromConnectAction({
          formId,
          source: composer.source,
          memberUserIds: composer.recipientIds,
          teamName: teamName.trim() || undefined,
          customNote: customNote.trim() || undefined,
          shareEmail,
        });

        if (!res.ok) {
          setFeedback({ kind: "err", text: res.error });
          return;
        }

        const parts = [
          `${res.delivered.inApp} In-App`,
          `${res.delivered.email} Email${res.delivered.email === 1 ? "" : "s"}`,
          `${res.delivered.discord} Discord DM${res.delivered.discord === 1 ? "" : "s"}`,
        ];
        setFeedback({
          kind: "ok",
          text: `Team "${res.teamName}" formed & locked (${res.memberCount} members)! Notified ${res.notifiedCount} (${parts.join(" · ")}).`,
        });
        setComposer(EMPTY_COMPOSER);
        setTeamName("");
        setCustomNote("");
        return;
      }

      const res = await sendFormNudgeAction({
        formId,
        mode: isDirectNote ? "one_way" : composer.mode,
        source: isDirectNote ? "manual" : composer.source,
        recipientUserIds: composer.recipientIds,
        recommendedUserIds: !isDirectNote && composer.mode === "one_way" ? composer.recommendedIds : [],
        customNote: customNote.trim() || undefined,
        shareEmail,
        forceEmail: canForceEmail && forceEmail,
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

  function handleDissolveTeam(team: SerializedFormTeam) {
    if (readOnly || dissolvingTeamId) return;
    const confirmed = window.confirm(
      `Dissolve "${team.name}"? Its ${team.membersSnapshot.length} members will be unlocked and returned to Team Finder / Connect.`,
    );
    if (!confirmed) return;
    setDissolvingTeamId(team.id);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await dissolveFormTeamAction(formId, team.id);
        if (!res.ok) {
          setFeedback({ kind: "err", text: res.error });
          return;
        }
        setFeedback({
          kind: "ok",
          text: `Dissolved team "${team.name}". Members are now unlocked.`,
        });
      } catch {
        setFeedback({ kind: "err", text: "Failed to dissolve team. Please try again." });
      } finally {
        setDissolvingTeamId(null);
      }
    });
  }

  return (
    <div className="space-y-5">
      {readOnly && (
        <div className="border-2 border-amber bg-amber/20 px-4 py-3 text-xs font-semibold text-ink">
          🔒 READ-ONLY POLICY: {readOnlyMessage || "Form connection nudges are currently in read-only mode."} You can
          browse suggestions and history, but sending new nudges is disabled.
        </div>
      )}

      {/* Top Useful Data Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">READY TO CONNECT</p>
          <p className="mt-1.5 font-pixel text-lg text-title">{eligibleRespondents.length}</p>
          <p className="mt-1 text-xs text-ink/75">
            {excludedFullCount > 0
              ? `${excludedFullCount} full team${excludedFullCount === 1 ? "" : "s"} skipped`
              : publicResponseCount > 0
                ? `${publicResponseCount} public (no account)`
                : "all signed-in respondents"}
          </p>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">CONNECTED / NUDGED</p>
          <p className="mt-1.5 font-pixel text-lg text-acm-dark">
            {connectedRespondentCount}
            <span className="text-xs text-ink/60"> / {eligibleRespondents.length}</span>
          </p>
          <div className="mt-2 h-2 w-full border border-line bg-panel">
            <div className="h-full bg-phosphor transition-all" style={{ width: `${connectedPct}%` }} />
          </div>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">REACHABILITY</p>
          <p className="mt-1.5 text-sm font-semibold text-title">
            💬 {eligibleRespondents.filter((r) => r.hasDiscord).length} Discord · ✉{" "}
            {eligibleRespondents.filter((r) => !r.hasDiscord).length} Email only
          </p>
          <p className="mt-1 text-xs text-ink/75">
            {eligibleRespondents.some((r) => !r.hasDiscord)
              ? "Emails include a 1-click Connect Discord link"
              : "Everyone linked on Discord!"}
          </p>
        </div>

        <div className="border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <p className="font-pixel text-[8px] text-ink/70">TEAMS &amp; NUDGES</p>
          <p className="mt-1.5 font-pixel text-lg text-title">
            {formedTeams.length}
            <span className="ml-1 text-xs text-ink/60">locked</span>
          </p>
          <p className="mt-1 text-xs text-ink/75">
            {nudges.length} nudge{nudges.length === 1 ? "" : "s"} ({autoNudgeCount} auto · {manualNudgeCount} manual)
          </p>
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="grid items-start gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Smart Recommendations OR Manual Connect */}
        <div className="space-y-4 lg:col-span-7">
          {/* Workflow Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-2 border-line bg-surface p-2.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setWorkflow("auto")}
                aria-pressed={workflow === "auto"}
                className={`cursor-pointer border-2 border-line px-3.5 py-2 font-pixel text-[9px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                  workflow === "auto"
                    ? "bg-acm text-white"
                    : "bg-panel text-ink hover:bg-sky/35"
                }`}
              >
                ✨ WEBSITE RECOMMENDATIONS
              </button>
              <button
                type="button"
                onClick={() => setWorkflow("manual")}
                aria-pressed={workflow === "manual"}
                className={`cursor-pointer border-2 border-line px-3.5 py-2 font-pixel text-[9px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                  workflow === "manual"
                    ? "bg-acm text-white"
                    : "bg-panel text-ink hover:bg-sky/35"
                }`}
              >
                🤝 MANUAL CONNECT
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasTeamForm && (
                <span className="border border-line/50 bg-panel px-2 py-0.5 font-pixel text-[7px] text-title">
                  MAX {maxConnections} / TEAM
                </span>
              )}
              <span className="text-xs text-ink/75">
                {workflow === "auto"
                  ? "Auto-matched via CF rating, tracks & batch"
                  : "Pick anyone from responses or Arena"}
              </span>
            </div>
          </div>

          {/* WORKFLOW A: WEBSITE SMART RECOMMENDATIONS */}
          {workflow === "auto" && (
            <div className="space-y-4">
              {/* Strategy & Filters Card */}
              <div className="space-y-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAutoView("groups")}
                      aria-pressed={autoView === "groups"}
                      className={`cursor-pointer border-2 border-line px-3 py-1.5 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                        autoView === "groups"
                          ? "bg-navy text-paper"
                          : "bg-panel text-ink hover:bg-sky/35"
                      }`}
                    >
                      SUGGESTED GROUPS
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoView("person")}
                      aria-pressed={autoView === "person"}
                      className={`cursor-pointer border-2 border-line px-3 py-1.5 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                        autoView === "person"
                          ? "bg-navy text-paper"
                          : "bg-panel text-ink hover:bg-sky/35"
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
                        aria-pressed={effectiveGroupSize === 2}
                        className={`cursor-pointer border-2 border-line px-2.5 py-1 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                          effectiveGroupSize === 2
                            ? "bg-navy text-paper"
                            : "bg-panel text-ink hover:bg-sky/35"
                        }`}
                      >
                        PAIRS (2)
                      </button>
                      {maxTeamSize >= 3 && (
                        <button
                          type="button"
                          onClick={() => setGroupSize(3)}
                          aria-pressed={effectiveGroupSize === 3}
                          className={`cursor-pointer border-2 border-line px-2.5 py-1 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                            effectiveGroupSize === 3
                              ? "bg-navy text-paper"
                              : "bg-panel text-ink hover:bg-sky/35"
                          }`}
                        >
                          TRIOS (3)
                        </button>
                      )}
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
                          aria-pressed={strategy === key}
                          className={`cursor-pointer border-2 px-2.5 py-1 text-xs font-semibold transition-all ${
                            strategy === key
                              ? "border-acm bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                              : "border-line/60 bg-panel text-ink hover:border-line hover:bg-sky/30"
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
                        Only unnudged ({eligibleRespondents.filter((r) => r.nudgeCount === 0).length})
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
                          <option value="">All form answers ({eligibleRespondents.length})</option>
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
                        {eligibleRespondents.map((r) => (
                          <option key={r.userId} value={r.userId}>
                            {r.name}
                            {r.handle ? ` (@${r.handle})` : ""}
                            {r.teamStatus === "need_1" ? " · Pair (needs 1)" : ""}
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

                {excludedFullCount > 0 && (
                  <p className="border-t border-ink/10 pt-2 text-[11px] text-ink/70">
                    ℹ Hiding <strong>{excludedFullCount}</strong> full or non-seeking team
                    {excludedFullCount === 1 ? "" : "s"} — only teams and people looking for teammates are shown.
                  </p>
                )}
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
                        const totalPeople = group.members.reduce((sum, m) => sum + (m.partySize ?? 1), 0);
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
                                <span className="bg-navy px-1.5 py-0.5 font-pixel text-[7px] text-paper">
                                  {totalPeople} PEOPLE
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

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    loadSuggestedGroup(
                                      group.members,
                                      group.reasons.map((r) => r.label),
                                      "form_team",
                                    )
                                  }
                                  className="btn !px-3 !py-1.5 !text-[8px]"
                                >
                                  {isLoaded && isFormTeam ? "✔ READY TO LOCK" : "🔒 FORM TEAM"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    loadSuggestedGroup(
                                      group.members,
                                      group.reasons.map((r) => r.label),
                                      "nudge",
                                    )
                                  }
                                  className="chip !min-h-7 text-xs"
                                >
                                  {isLoaded && !isFormTeam ? "✔ IN NUDGE" : "⚡ NUDGE"}
                                </button>
                              </div>
                            </div>

                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                              {group.members.map((m) => (
                                <PersonDataCard
                                  key={m.userId}
                                  person={m}
                                  seeker={seekerByUserId.get(m.userId)}
                                  questions={questions}
                                  compact
                                />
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
                        <PersonDataCard
                          person={activeFocusedUser}
                          seeker={seekerByUserId.get(activeFocusedUser.userId)}
                          questions={questions}
                        />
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

                                <PersonDataCard
                                  person={c}
                                  seeker={seekerByUserId.get(c.userId)}
                                  questions={questions}
                                  compact
                                />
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
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => switchComposerMode("mutual")}
                    aria-pressed={composer.mode === "mutual"}
                    className={`cursor-pointer border-2 border-line px-3 py-1.5 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                      composer.mode === "mutual"
                        ? "bg-navy text-paper"
                        : "bg-panel text-ink hover:bg-sky/35"
                    }`}
                  >
                    MUTUAL GROUP (2–{maxConnections})
                  </button>
                  <button
                    type="button"
                    onClick={() => switchComposerMode("one_way")}
                    aria-pressed={composer.mode === "one_way"}
                    className={`cursor-pointer border-2 border-line px-3 py-1.5 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                      composer.mode === "one_way"
                        ? "bg-navy text-paper"
                        : "bg-panel text-ink hover:bg-sky/35"
                    }`}
                  >
                    NUDGE 1 PERSON
                  </button>
                </div>

                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setManualPool("respondents")}
                    aria-pressed={manualPool === "respondents"}
                    className={`cursor-pointer border-2 border-line px-2.5 py-1 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                      manualPool === "respondents"
                        ? "bg-navy text-paper"
                        : "bg-panel text-ink hover:bg-sky/35"
                    }`}
                  >
                    RESPONDENTS ({eligibleRespondents.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualPool("all")}
                    aria-pressed={manualPool === "all"}
                    className={`cursor-pointer border-2 border-line px-2.5 py-1 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                      manualPool === "all"
                        ? "bg-navy text-paper"
                        : "bg-panel text-ink hover:bg-sky/35"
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
                  placeholder="Search by name, Student ID, @handle, batch, track, or note..."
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
                  ? `Pick 2–${maxConnections} people below. Each person receives a personalized message introducing the other teammate${maxConnections > 2 ? "s" : ""} (with their Student ID & email).`
                  : maxOneWayRecs === 0
                    ? "Pick 1 person below and write a personal note in the composer to send them a direct message."
                    : `Pick 1 person to nudge (Recipient), then optionally pick up to ${maxOneWayRecs} ${maxOneWayRecs === 1 ? "person" : "people"} to recommend — or just write a personal note.`}
              </p>

              {composer.mode === "mutual" && excludedFullCount > 0 && (
                <p className="text-[11px] text-ink/70">
                  ℹ Hiding <strong>{excludedFullCount}</strong> full or non-seeking team
                  {excludedFullCount === 1 ? "" : "s"} — only teams and people looking for teammates are shown.
                </p>
              )}

              {manualCandidates.length === 0 ? (
                <p className="border-2 border-dashed border-ink/25 p-5 text-center text-xs text-ink/65">
                  {composer.mode === "mutual" &&
                  manualPool === "respondents" &&
                  excludedFullCount > 0 &&
                  !manualQuery.trim() &&
                  !manualOnlyUnnudged
                    ? "No teams or solo respondents are currently looking for teammates."
                    : "No people match your search."}
                </p>
              ) : (
                <div className="max-h-[34rem] space-y-2 overflow-y-auto pr-1">
                  {manualCandidates.map((c) => {
                    const isRecipient = composer.recipientIds.includes(c.userId);
                    const isRecommended = composer.recommendedIds.includes(c.userId);
                    const isFullOnTeamForm =
                      Boolean(c.assignedTeamName) || (hasTeamForm && !isEligibleForTeamNudge(c, teamCap));
                    const selectedRecipientIneligible =
                      selectedRecipients[0] != null &&
                      (Boolean(selectedRecipients[0].assignedTeamName) ||
                        (hasTeamForm && !isEligibleForTeamNudge(selectedRecipients[0], teamCap)));
                    const mutualAtCap =
                      !isRecipient && (isFullOnTeamForm || selectedHeadcount + partyHeadcount(c) > maxConnections);
                    const oneWayAtCap =
                      !isRecommended &&
                      (isFullOnTeamForm ||
                        selectedRecipientIneligible ||
                        composer.recommendedIds.length >= maxOneWayRecs ||
                        (hasTeamForm &&
                          selectedRecipients[0] != null &&
                          partyHeadcount(selectedRecipients[0]) + partyHeadcount(c) > maxConnections));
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
                          <PersonDataCard
                            person={c}
                            seeker={seekerByUserId.get(c.userId)}
                            questions={questions}
                            compact
                            inline
                          />
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {composer.mode === "mutual" ? (
                            <button
                              type="button"
                              disabled={mutualAtCap}
                              onClick={() => toggleManualMember(c.userId)}
                              title={mutualAtCap ? `Max ${maxConnections} members per team` : undefined}
                              className={
                                isRecipient
                                  ? "btn !px-2.5 !py-1 !text-[8px]"
                                  : "chip !min-h-7 text-xs disabled:opacity-40"
                              }
                            >
                              {isRecipient ? "✔ IN GROUP" : mutualAtCap ? `MAX ${maxConnections}` : "+ ADD"}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setOneWayRecipient(c.userId)}
                                title={
                                  isFullOnTeamForm
                                    ? "Already on a full/locked team — you can still send a direct note"
                                    : undefined
                                }
                                className={`cursor-pointer border-2 border-line px-2 py-1 font-pixel text-[7px] ${
                                  isRecipient ? "bg-acm text-white" : "bg-panel text-ink hover:bg-sky/40"
                                }`}
                              >
                                {isRecipient ? "★ RECIPIENT" : isFullOnTeamForm ? "✉ NOTE" : "NUDGE"}
                              </button>
                              {maxOneWayRecs > 0 && (
                                <button
                                  type="button"
                                  disabled={isRecipient || oneWayAtCap}
                                  onClick={() => toggleManualMember(c.userId)}
                                  className={`cursor-pointer border-2 border-line px-2 py-1 font-pixel text-[7px] disabled:opacity-40 ${
                                    isRecommended ? "bg-phosphor text-ink" : "bg-panel text-ink hover:bg-phosphor/30"
                                  }`}
                                >
                                  {isRecommended ? "✔ RECOMMENDED" : "+ RECOMMEND"}
                                </button>
                              )}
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

        {/* RIGHT COLUMN: Sticky Nudge / Form Team Composer & Live Preview */}
        <div className="space-y-4 lg:sticky lg:top-4 lg:col-span-5">
          <div className="window">
            <div className="window-bar justify-between">
              <div className="flex items-center gap-2">
                <span aria-hidden>{isFormTeam ? "🔒" : "⚡"}</span>
                <span>{isFormTeam ? "FORM & LOCK TEAM" : "NUDGE COMPOSER"}</span>
              </div>
              {(selectedRecipients.length > 0 || selectedRecommended.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setComposer(EMPTY_COMPOSER);
                    setTeamName("");
                    setFeedback(null);
                  }}
                  className="font-pixel text-[7px] underline opacity-85 hover:opacity-100"
                >
                  CLEAR
                </button>
              )}
            </div>

            <div className="space-y-4 p-4">
              {/* Action Switcher: Soft Nudge vs Form & Lock Team */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => switchActionKind("form_team")}
                  aria-pressed={isFormTeam}
                  className={`cursor-pointer border-2 border-line px-2.5 py-2 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                    isFormTeam ? "bg-navy text-paper" : "bg-panel text-ink hover:bg-sky/35"
                  }`}
                >
                  🔒 FORM &amp; LOCK TEAM
                </button>
                <button
                  type="button"
                  onClick={() => switchActionKind("nudge")}
                  aria-pressed={!isFormTeam}
                  className={`cursor-pointer border-2 border-line px-2.5 py-2 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] transition-all ${
                    !isFormTeam ? "bg-acm text-white" : "bg-panel text-ink hover:bg-sky/35"
                  }`}
                >
                  ⚡ SOFT NUDGE
                </button>
              </div>

              {isFormTeam && (
                <div className="space-y-2.5 border-2 border-acm/60 bg-sky/15 p-3 text-xs">
                  <p className="text-[11px] text-ink/90">
                    <strong className="text-title">Official Team Assignment:</strong> Locks these members into one
                    team (prevents deleting their response &amp; removes them from Team Finder; students can still edit
                    their response). Automatically sends <strong>In-App + Email + Discord DM</strong> to everyone,
                    including pair teammates.
                  </p>
                  <div className="space-y-1">
                    <label htmlFor="formed-team-name" className="block font-pixel text-[7px] text-ink/75">
                      TEAM NAME (OPTIONAL)
                    </label>
                    <input
                      id="formed-team-name"
                      type="text"
                      maxLength={80}
                      disabled={readOnly}
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder={`Leave blank for "${resolvedTeamNamePreview}"`}
                      className="field text-xs disabled:opacity-60"
                    />
                  </div>
                </div>
              )}

              {/* Mode & Source badges */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="bg-navy px-2 py-0.5 font-pixel text-[7px] text-paper">
                  {isFormTeam
                    ? "OFFICIAL LOCKED TEAM"
                    : isDirectNote
                      ? "DIRECT NOTE"
                      : composer.mode === "mutual"
                        ? "MUTUAL CONNECTION"
                        : "ONE-WAY RECOMMENDATION"}
                </span>
                <span
                  className={`px-2 py-0.5 font-pixel text-[7px] ${
                    isDirectNote
                      ? "bg-sky text-ink"
                      : composer.source === "auto"
                        ? "bg-phosphor text-ink"
                        : composer.source === "mixed"
                          ? "bg-amber text-ink"
                          : "bg-sky text-ink"
                  }`}
                >
                  {isDirectNote
                    ? "🤝 MANUAL"
                    : composer.source === "auto"
                      ? "✨ WEBSITE SUGGESTED"
                      : composer.source === "mixed"
                        ? "✨ MIXED"
                        : "🤝 MANUAL"}
                </span>
              </div>

              {/* Selected People Summary */}
              {isFormTeam || composer.mode === "mutual" ? (
                <div className="space-y-2">
                  <p className="font-pixel text-[8px] text-ink/70">
                    {isFormTeam ? "TEAM MEMBERS" : "PEOPLE TO CONNECT"} (
                    {hasTeamForm ? selectedHeadcount : selectedRecipients.length}/{maxConnections}
                    {hasTeamForm ? " PEOPLE" : ""})
                  </p>
                  {selectedRecipients.length === 0 ? (
                    <ol className="space-y-1.5 border-2 border-dashed border-ink/25 bg-panel/40 p-3 text-xs text-ink/75">
                      <li>
                        <strong className="text-title">1.</strong> Click{" "}
                        <strong>{isFormTeam ? "🔒 FORM TEAM" : "⚡ NUDGE"}</strong> on a website suggestion, or pick
                        2–{maxConnections} people in <strong>Manual Connect</strong>.
                      </li>
                      <li>
                        <strong className="text-title">2.</strong> Preview each member&apos;s personalized notification
                        &amp; email below.
                      </li>
                      <li>
                        <strong className="text-title">3.</strong>{" "}
                        {isFormTeam
                          ? "Optionally name the team, then click Form Team & Notify All!"
                          : "Toggle Force Email if needed & click Send!"}
                      </li>
                    </ol>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedRecipients.map((c) => (
                        <span
                          key={c.userId}
                          className="inline-flex items-center gap-1.5 border-2 border-line bg-sky/30 px-2 py-1 text-xs font-medium"
                        >
                          <span>
                            {c.name}
                            {c.studentId ? ` · ID ${c.studentId}` : c.handle ? ` (@${c.handle})` : ""}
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
                      {isFormTeam &&
                        resolvedPairPartners.map((p) => (
                          <span
                            key={p.key}
                            className="inline-flex items-center gap-1.5 border-2 border-dashed border-line/70 bg-phosphor/20 px-2 py-1 text-xs font-medium"
                            title={
                              p.userId
                                ? `Arena account linked — receives In-App + Email${p.hasDiscord ? " + Discord DM" : ""}`
                                : p.email
                                  ? `No Arena account yet — will receive direct email (${p.email})`
                                  : "No Arena account or email on file"
                            }
                          >
                            <span>
                              {p.name}
                              {p.studentId ? ` · ID ${p.studentId}` : p.handle ? ` (@${p.handle})` : ""}
                            </span>
                            <span className="bg-panel px-1 py-0.5 font-pixel text-[6px] text-ink/80">
                              PAIR W/ {p.viaPartnerName?.toUpperCase()}
                            </span>
                            <span>{p.hasDiscord ? "💬" : p.email ? "✉" : "⚠"}</span>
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
                          {selectedRecipients[0].studentId
                            ? ` · ID ${selectedRecipients[0].studentId}`
                            : selectedRecipients[0].handle
                              ? ` (@${selectedRecipients[0].handle})`
                              : ""}{" "}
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
                      RECOMMENDED PEOPLE ({selectedRecommended.length}/{maxOneWayRecs})
                    </p>
                    {selectedRecommended.length === 0 ? (
                      <p className="mt-1 text-xs text-ink/65">
                        Add 1 or more people to recommend — or leave empty and write a personal note below to send a
                        direct message.
                      </p>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {selectedRecommended.map((c) => (
                          <span
                            key={c.userId}
                            className="inline-flex items-center gap-1.5 border-2 border-line bg-phosphor/25 px-2 py-1 text-xs font-medium"
                          >
                            <span>
                              {c.name}
                              {c.studentId ? ` · ID ${c.studentId}` : c.handle ? ` (@${c.handle})` : ""}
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

              {/* Optional Personal Note + Quick Presets */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label htmlFor="nudge-note" className="block font-pixel text-[8px] text-ink/70">
                    PERSONAL NOTE (OPTIONAL)
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {NOTE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        disabled={readOnly}
                        onClick={() => setCustomNote(preset.text)}
                        className="cursor-pointer border border-line/50 bg-panel px-1.5 py-0.5 text-[10px] font-medium text-ink hover:border-acm hover:bg-sky/30 disabled:opacity-40"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="nudge-note"
                  rows={3}
                  maxLength={1000}
                  disabled={readOnly}
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="Leave blank to use the personalized intro (names each teammate's Student ID & email), or add a custom note..."
                  className="field text-xs disabled:opacity-60"
                />
              </div>

              {/* Delivery & Privacy Options */}
              <div className="space-y-2.5 border-t-2 border-ink/10 pt-3 text-xs">
                {!isDirectNote && (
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
                )}

                {!isFormTeam && canForceEmail && (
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
                        Send an email to everyone selected (even if Discord DM is linked). Emails include a 1-click
                        Connect Discord link for faster DM &amp; push notifications.
                      </span>
                    </span>
                  </label>
                )}

                {/* Live Delivery Reach Strip */}
                {selectedRecipients.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                    <span className="border border-ink/20 bg-surface px-1.5 py-0.5 font-medium text-ink/85">
                      🔔{" "}
                      {isFormTeam
                        ? resolvedTeamMembers.filter((m) => Boolean(m.userId)).length
                        : selectedRecipients.length}{" "}
                      In-App
                    </span>
                    <span className="border border-ink/20 bg-surface px-1.5 py-0.5 font-medium text-ink/85">
                      💬{" "}
                      {isFormTeam
                        ? resolvedTeamMembers.filter((m) => m.hasDiscord).length
                        : selectedRecipients.filter((r) => r.hasDiscord).length}{" "}
                      Discord DM
                    </span>
                    <span
                      className={`border px-1.5 py-0.5 font-medium ${
                        isFormTeam || (canForceEmail && forceEmail)
                          ? "border-acm bg-sky/35 text-title"
                          : "border-ink/20 bg-surface text-ink/85"
                      }`}
                    >
                      ✉{" "}
                      {isFormTeam
                        ? `${resolvedTeamMembers.filter((m) => Boolean(m.email)).length} Email (always sent)`
                        : canForceEmail && forceEmail
                          ? `${selectedRecipients.filter((r) => Boolean(r.email)).length} Email (forced)`
                          : `${selectedRecipients.filter((r) => !r.hasDiscord && Boolean(r.email)).length} Backup Email`}
                    </span>
                  </div>
                )}
              </div>

              {/* Live Per-Recipient Message & Email Preview */}
              {canSend && (
                <div className="border-2 border-line/60 bg-panel/45 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewTab("message");
                          setShowPreview(true);
                        }}
                        aria-pressed={previewTab === "message"}
                        className={`cursor-pointer border-2 border-line px-2 py-1 font-pixel text-[7px] shadow-[1px_1px_0_0_var(--color-shadow)] ${
                          previewTab === "message" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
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
                        aria-pressed={previewTab === "email"}
                        className={`cursor-pointer border-2 border-line px-2 py-1 font-pixel text-[7px] shadow-[1px_1px_0_0_var(--color-shadow)] ${
                          previewTab === "email" ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/30"
                        }`}
                      >
                        ✉ EMAIL PREVIEW
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPreview((v) => !v)}
                      className="cursor-pointer font-pixel text-[7px] text-acm-dark underline"
                    >
                      {showPreview ? "HIDE ▴" : "SHOW ▾"}
                    </button>
                  </div>

                  {/* Per-Recipient Selector Tabs (shows each person gets a unique personalized notification) */}
                  {showPreview && (isFormTeam || composer.mode === "mutual") && previewTargets.length > 1 && (
                    <div className="mt-2.5 space-y-1 border-t border-ink/15 pt-2">
                      <p className="text-[10px] font-medium text-ink/70">
                        Each member receives their own personalized notification:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {previewTargets.map((r, idx) => (
                          <button
                            key={"key" in r ? r.key : r.userId}
                            type="button"
                            onClick={() => setPreviewRecipientIdx(idx)}
                            aria-pressed={safePreviewIdx === idx}
                            className={`cursor-pointer border-2 px-2 py-0.5 text-[11px] font-semibold transition-all ${
                              safePreviewIdx === idx
                                ? "border-acm bg-acm text-white"
                                : "border-line/50 bg-surface text-ink hover:border-line"
                            }`}
                          >
                            To: {r.name.split(" ")[0]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {showPreview && previewTab === "message" && (
                    <div className="mt-2.5 space-y-1 border-t border-ink/15 pt-2">
                      <p className="font-semibold text-title">{previewTitle}</p>
                      <p className="whitespace-pre-line text-ink/90">{previewBody}</p>
                      <p className="pt-1 text-[11px] text-ink/60">
                        {isFormTeam
                          ? previewRecipient && !previewRecipient.userId
                            ? previewRecipient.email
                              ? `Delivered via direct email (${previewRecipient.email}) — no Arena account linked yet.`
                              : "No Arena account or email on file — notify via their pair partner."
                            : "Delivered via In-App + Email + Discord DM (if linked) and locked on their form page."
                          : `Delivered via In-App + Discord DM${canForceEmail && forceEmail ? " + Forced Email" : " (or Email backup)"} and saved on their form receipt.`}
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
                        <p className="whitespace-pre-line text-ink/90">{previewBody}</p>
                        <span className="inline-block border border-line bg-navy px-2 py-1 font-pixel text-[7px] text-paper">
                          OPEN IN PXL ARENA ▶
                        </span>
                      </div>
                      <div className="border-t-2 border-acm/30 bg-sky/25 p-2.5 text-[11px] text-title">
                        <p className="font-semibold">⚡ Get faster alerts &amp; push notifications on Discord</p>
                        <p className="mt-0.5 text-ink/80">
                          Connect your Discord account with PXL Arena in one click to receive instant DMs &amp;
                          mobile/desktop push alerts.
                        </p>
                        <p className="mt-1 font-semibold text-acm-dark">
                          → CONNECT DISCORD (1-CLICK){discordInviteUrl ? " · JOIN DISCORD SERVER" : ""}
                        </p>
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

              {/* Inline reason when CTA is disabled */}
              {disabledReason && (
                <p className="border border-line/40 bg-panel/65 px-2.5 py-1.5 text-[11px] text-ink/80">
                  ℹ {disabledReason}
                </p>
              )}

              {/* Send CTA */}
              <button
                type="button"
                disabled={readOnly || !canSend || isPending}
                onClick={handleSend}
                className="btn w-full justify-center disabled:opacity-50"
              >
                {readOnly
                  ? "🔒 READ-ONLY BY POLICY"
                  : isPending
                    ? isFormTeam
                      ? "FORMING TEAM & NOTIFYING…"
                      : isDirectNote
                        ? "SENDING NOTE…"
                        : "SENDING NUDGE…"
                    : isFormTeam
                      ? `🔒 FORM TEAM & NOTIFY ALL (${hasTeamForm ? selectedHeadcount : selectedRecipients.length})`
                      : isDirectNote
                        ? `✉ SEND NOTE TO ${selectedRecipients[0]?.name.split(" ")[0].toUpperCase() ?? "RECIPIENT"}`
                        : composer.mode === "mutual"
                          ? `⚡ SEND MUTUAL NUDGE (${selectedRecipients.length})`
                          : `⚡ SEND NUDGE TO ${selectedRecipients[0]?.name.split(" ")[0].toUpperCase() ?? "RECIPIENT"}`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Official Committee-Formed & Locked Teams */}
      {(formedTeams.length > 0 || hasTeamForm) && (
        <div className="window">
          <div className="window-bar justify-between">
            <div className="flex items-center gap-2">
              <span aria-hidden>🔒</span>
              <span>FORMED &amp; LOCKED TEAMS ({formedTeams.length})</span>
            </div>
            <span className="text-[11px] opacity-80">Locked on students&apos; receipts &amp; included in CSV export</span>
          </div>

          <div className="p-4">
            {formedTeams.length === 0 ? (
              <p className="py-4 text-center text-xs text-ink/70">
                No official teams formed yet. Switch the composer to <strong>🔒 FORM &amp; LOCK TEAM</strong> (or click{" "}
                <strong>🔒 FORM TEAM</strong> on a suggested group) to assign a team and automatically notify members
                via Email + Notification.
              </p>
            ) : (
              <ul className="divide-y divide-ink/15">
                {formedTeams.map((team) => (
                  <li key={team.id} className="space-y-2 py-3 first:pt-0 last:pb-0 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="bg-navy px-1.5 py-0.5 font-pixel text-[7px] text-paper">LOCKED</span>
                        <span
                          className={`px-1.5 py-0.5 font-pixel text-[7px] uppercase ${
                            team.source === "auto"
                              ? "bg-phosphor text-ink"
                              : team.source === "mixed"
                                ? "bg-amber text-ink"
                                : "bg-sky text-ink"
                          }`}
                        >
                          {team.source === "auto" ? "✨ WEBSITE" : team.source === "mixed" ? "✨ MIXED" : "🤝 MANUAL"}
                        </span>
                        <span className="font-semibold text-title">{team.name}</span>
                        <span className="text-ink/60">({team.membersSnapshot.length} members)</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink/65">
                        <span>
                          {team.createdLabel}
                          {team.creatorHandle || team.creatorName
                            ? ` · by ${team.creatorHandle ?? team.creatorName}`
                            : ""}
                        </span>
                        {team.arenaTeamSlug && (
                          <Link
                            href={`/teams/${team.arenaTeamSlug}`}
                            className="border border-acm bg-acm/15 px-2 py-0.5 font-pixel text-[7px] text-title hover:bg-acm hover:text-white"
                          >
                            ARENA TEAM ↗
                          </Link>
                        )}
                        {!readOnly && (
                          <button
                            type="button"
                            disabled={dissolvingTeamId === team.id || isPending}
                            onClick={() => handleDissolveTeam(team)}
                            className="cursor-pointer border border-signal/60 bg-surface px-2 py-0.5 font-pixel text-[7px] text-signal hover:bg-signal/15 disabled:opacity-40"
                          >
                            {dissolvingTeamId === team.id ? "UNLOCKING…" : "🔓 DISSOLVE"}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {team.membersSnapshot.map((m, idx) => (
                        <span
                          key={m.userId ?? `${m.name}-${idx}`}
                          className="border border-ink/20 bg-surface px-2 py-0.5 font-medium"
                        >
                          {m.handle ? (
                            <Link href={`/u/${m.handle}`} className="hover:text-acm">
                              {m.name} (@{m.handle})
                            </Link>
                          ) : (
                            m.name
                          )}
                          {m.studentId ? ` · ID ${m.studentId}` : ""}
                          {m.rating != null ? ` · CF ${m.rating}` : ""}
                        </span>
                      ))}
                    </div>

                    {team.note && (
                      <p className="border-l-2 border-acm bg-panel/45 px-2 py-1 text-[11px] text-ink/80">
                        Note: {team.note}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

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
                        {n.mode === "mutual"
                          ? "MUTUAL"
                          : n.recommendedSnapshot.length === 0
                            ? "DIRECT NOTE"
                            : "RECOMMENDATION"}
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
                      {n.recommendedSnapshot.length > 0 ? (
                        <>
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
                        </>
                      ) : (
                        <span className="text-ink/70">
                          · &ldquo;{n.message.slice(0, 90)}
                          {n.message.length > 90 ? "…" : ""}&rdquo;
                        </span>
                      )}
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

/** Compact rich person card showing useful Arena + Form + Team Finder data. */
function PersonDataCard({
  person,
  seeker,
  questions,
  compact = false,
  inline = false,
}: {
  person: NudgeCandidate;
  seeker?: TeamSeeker;
  questions: ReturnType<typeof allQuestions>;
  compact?: boolean;
  inline?: boolean;
}) {
  const [copiedEmail, setCopiedEmail] = useState(false);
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

  async function copyEmail(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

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
          {person.studentId && (
            <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-title">
              ID {person.studentId}
            </span>
          )}
          {person.handle && <span className="text-ink/70">@{person.handle}</span>}
          {person.assignedTeamName ? (
            <span className="bg-navy px-1.5 py-0.5 font-pixel text-[7px] text-paper">
              🔒 {person.assignedTeamName}
            </span>
          ) : (
            person.teamStatus === "full" && (
              <span className="bg-console px-1.5 py-0.5 font-pixel text-[7px] text-paper">
                FULL TEAM
              </span>
            )
          )}
          {person.teamStatus === "need_1" && (
            <span className="bg-acm px-1.5 py-0.5 font-pixel text-[7px] text-white">
              PAIR ({person.partySize ?? 2}) · NEEDS 1
            </span>
          )}
          {person.teamStatus === "solo" && (
            <span className="bg-amber/50 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
              SOLO · SEEKING
            </span>
          )}
          {person.nudgeCount > 0 && (
            <span className="bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
              NUDGED ×{person.nudgeCount}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink/75">
          {seeker?.discordId ? (
            <a
              href={`https://discord.com/users/${seeker.discordId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="border border-line/40 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink hover:border-acm hover:text-acm-dark"
              title="Open Discord profile"
            >
              💬 Discord ↗
            </a>
          ) : (
            <span
              title={person.hasDiscord ? "Discord DM linked" : "No Discord linked — will use Email backup"}
            >
              {person.hasDiscord ? "💬 Discord" : "✉ Email"}
            </span>
          )}
          {person.email && (
            <button
              type="button"
              onClick={() => copyEmail(person.email!)}
              className="cursor-pointer border border-line/40 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink hover:border-acm hover:text-acm-dark"
              title={`Copy email: ${person.email}`}
            >
              {copiedEmail ? "✔ Copied Email" : "✉ Copy Email"}
            </button>
          )}
        </div>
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

      {/* Team Finder note & Member 2 partner info (merged from Team Finder) */}
      {seeker?.note && (
        <p className="border-l-2 border-acm bg-surface/70 px-2 py-1 text-[11px] italic text-ink/85">
          &ldquo;{seeker.note}&rdquo;
        </p>
      )}
      {seeker?.teammate && (
        <p className="text-[11px] text-ink/75">
          <strong className="font-medium text-title">Partner:</strong> {seeker.teammate.name}
          {seeker.teammate.handle ? ` (@${seeker.teammate.handle})` : ""}
          {seeker.teammate.rating != null ? ` · CF ${seeker.teammate.rating}` : ""}
        </p>
      )}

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
