"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { PostActionTip } from "@/components/TipsAndTricks";
import {
  deriveTeamFinderStatusFromMode,
  FORM_CATEGORIES,
  groupSectionItems,
  isQuestionVisible,
  isValidEmailAddress,
  prefillAnswersForSchema,
  resolveNextSectionIndex,
  resolveTeamPolicy,
  TEAM_FINDER_NOTE_KEY,
  TEAM_FINDER_STATUS_KEY,
  validateSectionAnswers,
  type FormAnswers,
  type FormCategory,
  type FormQuestion,
  type FormSchema,
  type TeamFinderStatus,
} from "@/lib/form-schema";
import { buildTeamPrefillAnswers, detectFormTeamFieldMap, type ArenaTeamPrefillOption } from "@/lib/form-teams-projection";
import { saveFormDraftAction, submitFormResponseAction } from "../actions";
import { ArenaPromoCard } from "./ArenaPromoCard";
import { CopyShareButton } from "./CopyShareButton";
import { DateTimeField } from "./DateTimeField";
import { EventMetaStrip } from "./EventMetaStrip";

export type FormRunnerProps = {
  slug: string;
  title: string;
  description?: string | null;
  category: FormCategory;
  schema: FormSchema;
  confirmationMessage?: string | null;
  closesAt?: string | null;
  spotsLeft?: number | null;
  initialDraft?: FormAnswers | null;
  editingResponseId?: string | null;
  viewer?: { id?: string; name: string; email: string; handle: string | null } | null;
  /** Active Arena teams the signed-in viewer belongs to, for 1-click form prefill. */
  arenaTeams?: ArenaTeamPrefillOption[];
  /** When true, runs locally in the builder preview without writing to the database. */
  preview?: boolean;
  /** Compact spacing for split-screen live preview. */
  compact?: boolean;
  /** Skip auto-saving draft engagements (e.g. viewer is already registered by a teammate). */
  disableDraftSave?: boolean;
};

export function FormRunner({
  slug,
  title,
  description,
  category,
  schema,
  confirmationMessage,
  closesAt,
  spotsLeft,
  initialDraft,
  editingResponseId,
  viewer,
  arenaTeams,
  preview = false,
  compact = false,
  disableDraftSave = false,
}: FormRunnerProps) {
  const sections = schema.sections;
  const isEditing = Boolean(editingResponseId);
  const hasSavedDraft = Boolean(!isEditing && initialDraft && Object.keys(initialDraft).length > 0);
  const [sectionIdx, setSectionIdx] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [answers, setAnswers] = useState<FormAnswers>(() => {
    const prefilled = prefillAnswersForSchema(schema, viewer).answers;
    return initialDraft ? { ...prefilled, ...initialDraft } : prefilled;
  });
  const [prefilledIds, setPrefilledIds] = useState<Set<string>>(() => {
    const ids = prefillAnswersForSchema(schema, viewer).prefilledIds;
    if (initialDraft) {
      for (const k of Object.keys(initialDraft)) ids.delete(k);
    }
    return ids;
  });
  const [selectedArenaTeamId, setSelectedArenaTeamId] = useState<string>(() => arenaTeams?.[0]?.id ?? "");
  const [prefilledTeamBanner, setPrefilledTeamBanner] = useState<string | null>(null);
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [otherSelected, setOtherSelected] = useState<Record<string, boolean>>({});
  const [guestEmail, setGuestEmail] = useState("");
  const [guestEmailError, setGuestEmailError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const interactedRef = useRef(false);
  const viewedRef = useRef(false);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasEmailQuestion = sections.some((s) => s.questions.some((q) => q.type === "email"));
  const showGuestEmailField = !viewer && !hasEmailQuestion;

  useEffect(() => {
    if (preview || viewedRef.current) return;
    viewedRef.current = true;
    captureArenaEvent("form_viewed", {
      form_slug: slug,
      category,
      section_count: sections.length,
      signed_in: Boolean(viewer),
      is_editing: isEditing,
      has_saved_draft: hasSavedDraft,
    });
  }, [preview, slug, category, sections.length, viewer, isEditing, hasSavedDraft]);

  const safeIdx = sectionIdx < sections.length ? sectionIdx : 0;
  const currentSection = sections[safeIdx] ?? sections[0];

  // Debounced auto-save of partial progress for signed-in students (not during edit of submitted response).
  useEffect(() => {
    if (preview || disableDraftSave || !viewer || submittedMsg || isEditing || !interactedRef.current) return;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    const secLabel = currentSection?.title.trim() || (sections.length > 1 ? `Section ${safeIdx + 1}` : undefined);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      void saveFormDraftAction(slug, { answers, lastSectionTitle: secLabel }).then((r) => {
        if (r.ok) setDraftSaved(true);
      });
    }, 1500);
    return () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
    };
  }, [answers, safeIdx, currentSection, sections.length, preview, disableDraftSave, viewer, submittedMsg, isEditing, slug]);

  if (!currentSection) return null;

  const visibleQuestionIds = new Set(
    currentSection.questions.filter((q) => isQuestionVisible(q, answers, currentSection.blocks)).map((q) => q.id),
  );
  const groupedItems = groupSectionItems(currentSection)
    .map((item) =>
      item.kind === "question"
        ? visibleQuestionIds.has(item.question.id)
          ? item
          : null
        : {
            ...item,
            questions: item.questions.filter((entry) => visibleQuestionIds.has(entry.question.id)),
          },
    )
    .filter((item): item is NonNullable<typeof item> => item !== null && (item.kind === "question" || item.questions.length > 0));

  const nextIdx = resolveNextSectionIndex(sections, safeIdx, answers);
  const willSubmit = nextIdx === null;
  const nextSectionTitle = nextIdx != null ? sections[nextIdx]?.title.trim() : "";

  function setAnswer(qId: string, value: string | number | string[] | undefined) {
    interactedRef.current = true;
    setDraftSaved(false);
    setAnswers((prev) => {
      const next = { ...prev };
      if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
        delete next[qId];
      } else {
        next[qId] = value;
      }
      // Smart sync with Team Finder status when a student picks a standard registration mode.
      if (schema.teamFinder?.enabled && qId === "q_mode") {
        const derived = deriveTeamFinderStatusFromMode(value);
        if (derived) {
          next[TEAM_FINDER_STATUS_KEY] = derived;
          if (derived === "full") delete next[TEAM_FINDER_NOTE_KEY];
        }
      }
      return next;
    });
    setPrefilledIds((prev) => {
      if (!prev.has(qId)) return prev;
      const next = new Set(prev);
      next.delete(qId);
      return next;
    });
    setErrors((prev) => {
      if (!prev[qId]) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
    setFormError(null);
  }

  function handleBack() {
    if (history.length === 0) return;
    const prevIdx = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setSectionIdx(prevIdx);
    setErrors({});
    setFormError(null);
    if (!compact) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleReset() {
    interactedRef.current = true;
    const prefilled = prefillAnswersForSchema(schema, viewer);
    setSectionIdx(0);
    setHistory([]);
    setAnswers(prefilled.answers);
    setPrefilledIds(prefilled.prefilledIds);
    setOtherText({});
    setOtherSelected({});
    setGuestEmail("");
    setGuestEmailError(null);
    setErrors({});
    setFormError(null);
    setSubmittedMsg(null);
    setDraftSaved(false);
  }

  function handleContinueOrSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const trimmedGuestEmail = guestEmail.trim();
    if (showGuestEmailField) {
      if (!trimmedGuestEmail) {
        setGuestEmailError("This field is required.");
        if (!compact) {
          document.getElementById("guest-email")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }
      if (!isValidEmailAddress(trimmedGuestEmail)) {
        setGuestEmailError("Enter a valid email address.");
        if (!compact) {
          document.getElementById("guest-email")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }
    }

    const sectionErrors = validateSectionAnswers(currentSection, answers);
    if (Object.keys(sectionErrors).length > 0) {
      setErrors(sectionErrors);
      if (!compact) {
        const firstId = Object.keys(sectionErrors)[0];
        document.getElementById(`q-${firstId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    if (!willSubmit && nextIdx !== null) {
      if (history.includes(nextIdx) || nextIdx === safeIdx) {
        setFormError("This form has a circular section link. Please contact the committee.");
        return;
      }
      interactedRef.current = true;
      if (!preview) {
        captureArenaEvent("form_section_advanced", {
          form_slug: slug,
          from_section_index: safeIdx,
          to_section_index: nextIdx,
          section_count: sections.length,
        });
      }
      setHistory((h) => [...h, safeIdx]);
      setSectionIdx(nextIdx);
      setErrors({});
      if (!compact) window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (preview) {
      setSubmittedMsg(
        confirmationMessage?.trim() || "Thanks! Your response has been recorded. (Preview mode — nothing was saved.)",
      );
      return;
    }

    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }

    startTransition(async () => {
      const res = await submitFormResponseAction(
        slug,
        answers,
        editingResponseId,
        showGuestEmailField ? trimmedGuestEmail || null : null,
      );
      if (res.ok) {
        // Signed-in submissions are captured server-side; anonymous public forms capture here so
        // they stay stitched to the visitor's localStorage session for post-submit paths.
        if (!viewer && !isEditing) {
          captureArenaEvent("form_submitted", {
            form_slug: slug,
            category,
            signed_in: false,
            has_team_finder: Boolean(schema.teamFinder?.enabled),
          });
        }
        setSubmittedMsg(res.confirmationMessage);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        setFormError(res.error);
        if (res.fieldErrors) setErrors(res.fieldErrors);
        if (res.firstErrorSectionId) {
          const idx = sections.findIndex((s) => s.id === res.firstErrorSectionId);
          if (idx >= 0 && idx !== safeIdx) {
            setSectionIdx(idx);
          }
        }
      }
    });
  }

  const submittedLookingForTeam =
    Boolean(viewer) &&
    schema.teamFinder?.enabled &&
    (answers[TEAM_FINDER_STATUS_KEY] === "solo" || answers[TEAM_FINDER_STATUS_KEY] === "need_1");

  if (submittedMsg) {
    return (
      <div className={compact ? "" : "mx-auto max-w-2xl"}>
        <div className="window">
          <div className="window-bar bg-phosphor/20">
            <span aria-hidden>✔</span>
            <span>{preview ? "PREVIEW SUBMITTED" : "RESPONSE RECORDED"}</span>
          </div>
          <div className="space-y-5 p-6">
            <div className="space-y-2">
              <h2 className="font-pixel text-sm leading-relaxed text-title">{title || "Untitled form"}</h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{submittedMsg}</p>
            </div>
            {preview ? (
              <div className="flex flex-wrap gap-3 pt-1">
                <button type="button" onClick={handleReset} className="btn">
                  ↻ TEST AGAIN
                </button>
              </div>
            ) : (
              <>
                {submittedLookingForTeam && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-acm bg-sky/25 p-3.5 text-xs">
                    <div>
                      <p className="font-pixel text-[9px] text-title">🤝 TEAM FINDER UNLOCKED</p>
                      <p className="mt-1 text-ink/80">
                        See other students looking for teammates, their Discord &amp; email, and suggested pairings.
                      </p>
                    </div>
                    <a
                      href={`/forms/${slug}#team-finder`}
                      onClick={() =>
                        captureArenaEvent("form_post_submit_clicked", {
                          form_slug: slug,
                          cta: "open_team_finder",
                          target_path: `/forms/${slug}`,
                          signed_in: Boolean(viewer),
                        })
                      }
                      className="btn !px-3 !py-1.5 !text-[9px]"
                    >
                      OPEN TEAM FINDER →
                    </a>
                  </div>
                )}
                <ArenaPromoCard viewer={viewer} formSlug={slug} />
                <PostActionTip
                  surface="post-form"
                  variant="inline"
                  heading="FORM SUBMITTED! TIP"
                  seed={Array.from(slug).reduce((acc, ch) => acc + ch.charCodeAt(0), 0)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <CopyShareButton path={`/forms/${slug}`} />
                  <Link
                    href="/forms"
                    onClick={() =>
                      captureArenaEvent("form_post_submit_clicked", {
                        form_slug: slug,
                        cta: "all_forms",
                        target_path: "/forms",
                        signed_in: Boolean(viewer),
                      })
                    }
                    className="chip text-xs"
                  >
                    ← ALL FORMS
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const cat = FORM_CATEGORIES[category];
  const progressPct = Math.round(((safeIdx + 1) / sections.length) * 100);
  const teamPolicy = resolveTeamPolicy(schema.teamFinder);
  const modeKind = deriveTeamFinderStatusFromMode(answers.q_mode);
  const storedTf =
    answers[TEAM_FINDER_STATUS_KEY] === "solo" ||
    answers[TEAM_FINDER_STATUS_KEY] === "need_1" ||
    answers[TEAM_FINDER_STATUS_KEY] === "full"
      ? (answers[TEAM_FINDER_STATUS_KEY] as TeamFinderStatus)
      : null;

  // Determine which Team Finder options are valid given both the contest policy and the student's q_mode choice.
  let tfOptions: [TeamFinderStatus, string][] = [];
  let lockedTfStatus: TeamFinderStatus | null = null;
  if (modeKind === "full") {
    lockedTfStatus = "full";
  } else if (modeKind === "need_1") {
    if (teamPolicy.pairAllowedToCompete && teamPolicy.allowPairSearch) {
      tfOptions = [
        ["full", "Compete as a pair of 2"],
        ["need_1", "Pair (2) · looking for a 3rd"],
      ];
    } else if (teamPolicy.allowPairSearch) {
      lockedTfStatus = "need_1";
    } else {
      lockedTfStatus = "full";
    }
  } else if (modeKind === "solo") {
    if (teamPolicy.soloAllowedToCompete && teamPolicy.allowSoloSearch) {
      tfOptions = [
        ["full", "Compete Solo"],
        ["solo", "Solo · looking for teammates"],
      ];
    } else if (teamPolicy.allowSoloSearch) {
      lockedTfStatus = "solo";
    } else {
      lockedTfStatus = "full";
    }
  } else {
    tfOptions = [
      ["full", "Have a complete team"],
      ...(teamPolicy.allowSoloSearch ? ([["solo", "Solo · need teammates"]] as [TeamFinderStatus, string][]) : []),
      ...(teamPolicy.allowPairSearch ? ([["need_1", "Pair (2) · need a 3rd"]] as [TeamFinderStatus, string][]) : []),
    ];
  }

  const effectiveTfStatus: TeamFinderStatus =
    lockedTfStatus ??
    (storedTf && tfOptions.some(([v]) => v === storedTf) ? storedTf : (tfOptions[0]?.[0] ?? "full"));

  // Filter q_mode options according to allowedSizes & search rules so disallowed sizes can't be picked.
  function applyTeamPolicyToQuestion(q: FormQuestion): FormQuestion {
    if (!schema.teamFinder?.enabled || q.id !== "q_mode" || !q.options?.length) return q;
    const filtered = q.options.filter((opt) => {
      const k = deriveTeamFinderStatusFromMode(opt.label);
      if (k === "solo") return teamPolicy.soloAllowedToCompete || teamPolicy.allowSoloSearch;
      if (k === "need_1") return teamPolicy.pairAllowedToCompete || teamPolicy.allowPairSearch;
      if (k === "full") return teamPolicy.trioAllowedToCompete;
      return true;
    });
    return filtered.length > 0 ? { ...q, options: filtered } : q;
  }

  function handlePrefillFromTeam() {
    if (!arenaTeams || arenaTeams.length === 0) return;
    const team = arenaTeams.find((t) => t.id === selectedArenaTeamId) ?? arenaTeams[0];
    if (!team) return;
    const patch = buildTeamPrefillAnswers(schema, team, viewer?.id);
    const slotCount = detectFormTeamFieldMap(schema).memberSlots.length;
    interactedRef.current = true;
    setDraftSaved(false);
    setAnswers((prev) => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(patch)) {
        if (v === "") delete next[k];
        else next[k] = v;
      }
      return next;
    });
    setErrors((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
    if (slotCount > 0 && team.members.length > slotCount) {
      setPrefilledTeamBanner(
        `Prefilled ${slotCount} of ${team.members.length} members from ${team.name} — this form only has ${slotCount} member slot${slotCount === 1 ? "" : "s"}.`,
      );
    } else {
      setPrefilledTeamBanner(
        `Prefilled from ${team.name} (${team.members.length} member${team.members.length === 1 ? "" : "s"}). You can still review and edit any field.`,
      );
    }
  }

  return (
    <form onSubmit={handleContinueOrSubmit} noValidate className={`${compact ? "space-y-4" : "mx-auto max-w-2xl space-y-5"}`}>
      {/* Form Header Card */}
      <div className="border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
        <div className="h-2.5 w-full border-b-2 border-line bg-acm" />
        <div className={compact ? "space-y-2.5 p-4" : "space-y-3 p-5 sm:p-6"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 font-pixel text-[8px] uppercase ${cat.badge}`}>{cat.label}</span>
              {preview && <span className="bg-amber px-2 py-0.5 font-pixel text-[8px] text-ink">LIVE PREVIEW</span>}
              {spotsLeft != null && (
                <span className="bg-sky px-2 py-0.5 text-xs font-semibold text-ink">
                  {spotsLeft} spot{spotsLeft === 1 ? "" : "s"} left
                </span>
              )}
            </div>
            {!preview && slug && <CopyShareButton path={`/forms/${slug}`} />}
          </div>
          <h1 className={`font-pixel leading-relaxed text-title ${compact ? "text-sm" : "text-base sm:text-lg"}`}>
            {title || "Untitled form"}
          </h1>
          <EventMetaStrip eventDetails={schema.eventDetails} closesAt={closesAt} compact={compact} />
          {description && <p className="whitespace-pre-line text-sm leading-relaxed text-ink/85">{description}</p>}
          {viewer && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/15 pt-2.5 text-xs text-ink/75">
              <span>
                Signed in as <strong className="text-ink">{viewer.name}</strong>
                {viewer.handle ? ` (@${viewer.handle})` : ""} · {viewer.email}
              </span>
              {!preview && (draftSaved || hasSavedDraft) && (
                <span className="bg-panel px-2 py-0.5 text-[11px] font-semibold text-acm-dark">
                  {draftSaved ? "✔ Progress saved" : "↻ Resumed your draft"}
                </span>
              )}
            </div>
          )}
          {viewer && !hasEmailQuestion && (
            <p className="text-xs text-ink/75">
              Your email <strong className="font-mono text-ink">{viewer.email}</strong> will be recorded with your response.
            </p>
          )}
          {showGuestEmailField && (
            <div className="space-y-1.5 border-t border-ink/15 pt-3">
              <label htmlFor="guest-email" className="block text-xs font-semibold text-ink">
                Your email <span className="text-signal">*</span>
              </label>
              <input
                id="guest-email"
                type="email"
                required
                autoComplete="email"
                value={guestEmail}
                onChange={(e) => {
                  setGuestEmail(e.target.value);
                  if (guestEmailError) setGuestEmailError(null);
                  setFormError(null);
                }}
                placeholder="you@example.com"
                className="field max-w-md text-sm"
              />
              <p className="text-[11px] text-ink/65">
                Used so the committee can follow up with you about this form.
              </p>
              {guestEmailError && <p className="text-xs font-semibold text-signal">{guestEmailError}</p>}
            </div>
          )}
          <p className="text-xs text-signal">* Required</p>
        </div>
      </div>

      {/* Section Header & Progress */}
      {(sections.length > 1 || currentSection.title || currentSection.description) && (
        <div className="border-2 border-line bg-navy px-4 py-3 text-paper shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-pixel text-[8px] text-phosphor">
              {sections.length > 1 ? `STEP ${safeIdx + 1} OF ${sections.length}` : "SECTION"}
            </span>
            {sections.length > 1 && <span className="text-xs text-glow/85">{progressPct}%</span>}
          </div>
          {sections.length > 1 && (
            <div className="mt-2 h-1.5 w-full bg-paper/20">
              <div className="h-full bg-phosphor transition-all" style={{ width: `${progressPct}%` }} />
            </div>
          )}
          {currentSection.title && (
            <h2 className="mt-2 font-pixel text-xs leading-relaxed text-paper">{currentSection.title}</h2>
          )}
          {currentSection.description && (
            <p className="mt-1 whitespace-pre-line text-xs text-glow/90">{currentSection.description}</p>
          )}
        </div>
      )}

      {!preview && arenaTeams && arenaTeams.length > 0 && safeIdx === 0 && (
        <div className="border-2 border-line border-l-4 border-l-acm bg-surface px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-pixel text-[8px] uppercase tracking-wider text-title">
                QUICK-FILL FROM ARENA TEAM
              </p>
              <p className="mt-0.5 text-xs text-ink/75">
                {arenaTeams.length === 1 ? (
                  <>
                    Fill team name &amp; verified details from{" "}
                    <strong className="font-semibold text-ink">{arenaTeams[0].name}</strong>{" "}
                    <span className="text-ink/65">
                      ({arenaTeams[0].members.length} member{arenaTeams[0].members.length === 1 ? "" : "s"})
                    </span>
                    .
                  </>
                ) : (
                  "Auto-fill team name and teammates\u2019 verified names, student IDs, and CF handles."
                )}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">
              {arenaTeams.length > 1 && (
                <select
                  aria-label="Choose an Arena team to prefill"
                  value={selectedArenaTeamId}
                  onChange={(e) => setSelectedArenaTeamId(e.target.value)}
                  className="field !min-h-8 !py-1 min-w-0 flex-1 text-xs sm:w-48 sm:flex-none"
                >
                  {arenaTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.members.length})
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={handlePrefillFromTeam}
                className="btn !min-h-8 !px-3.5 !py-1 !text-[9px] shrink-0"
              >
                {prefilledTeamBanner ? "RE-APPLY" : "PREFILL"}
              </button>
            </div>
          </div>
          {prefilledTeamBanner && (
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line/20 pt-2 text-xs text-ink/85">
              <span className="flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center bg-acm/15 font-mono text-[10px] font-bold text-acm-dark">
                  ✓
                </span>
                <span>{prefilledTeamBanner}</span>
              </span>
              <button
                type="button"
                onClick={() => setPrefilledTeamBanner(null)}
                aria-label="Dismiss prefill confirmation"
                className="shrink-0 cursor-pointer px-1 font-mono text-xs text-ink/55 hover:text-ink"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {formError && (
        <div role="alert" className="border-2 border-signal bg-signal/10 px-4 py-3 text-sm font-semibold text-signal">
          {formError}
        </div>
      )}

      {/* Questions & Field Blocks */}
      <div className="space-y-3.5">
        {groupedItems.length === 0 ? (
          <div className="border-2 border-dashed border-ink/25 bg-surface p-6 text-center text-sm text-ink/70">
            No questions in this section yet.
          </div>
        ) : (
          groupedItems.map((item) =>
            item.kind === "question" ? (
              <QuestionField
                key={item.question.id}
                question={applyTeamPolicyToQuestion(item.question)}
                value={answers[item.question.id]}
                error={errors[item.question.id]}
                prefilled={prefilledIds.has(item.question.id)}
                otherSelected={Boolean(otherSelected[item.question.id])}
                otherText={otherText[item.question.id] ?? ""}
                compact={compact}
                onChange={(val) => setAnswer(item.question.id, val)}
                onOtherChange={(selected, text) => {
                  setOtherSelected((prev) => ({ ...prev, [item.question.id]: selected }));
                  setOtherText((prev) => ({ ...prev, [item.question.id]: text }));
                }}
              />
            ) : (
              <fieldset
                key={item.block.id}
                className="border-2 border-line bg-panel/60 p-3.5 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-4"
              >
                {(item.block.title || item.block.description) && (
                  <div className="mb-3 border-b border-ink/15 pb-2">
                    {item.block.title && (
                      <legend className="font-pixel text-[10px] leading-relaxed text-title">{item.block.title}</legend>
                    )}
                    {item.block.description && (
                      <p className="mt-0.5 whitespace-pre-line text-xs text-ink/75">{item.block.description}</p>
                    )}
                  </div>
                )}
                <div className="space-y-3">
                  {item.questions.map(({ question: q }) => (
                    <QuestionField
                      key={q.id}
                      question={applyTeamPolicyToQuestion(q)}
                      value={answers[q.id]}
                      error={errors[q.id]}
                      prefilled={prefilledIds.has(q.id)}
                      otherSelected={Boolean(otherSelected[q.id])}
                      otherText={otherText[q.id] ?? ""}
                      compact={compact}
                      inBlock
                      onChange={(val) => setAnswer(q.id, val)}
                      onOtherChange={(selected, text) => {
                        setOtherSelected((prev) => ({ ...prev, [q.id]: selected }));
                        setOtherText((prev) => ({ ...prev, [q.id]: text }));
                      }}
                    />
                  ))}
                </div>
              </fieldset>
            ),
          )
        )}
      </div>

      {/* Contest Team Finder Card (guided by contest allowedSizes + search rules) */}
      {schema.teamFinder?.enabled && willSubmit && lockedTfStatus === "full" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-ink/20 bg-panel/50 px-4 py-3 text-xs text-ink/75">
          <span>🤝 Team Finder: Registered as a complete team — you&apos;re all set!</span>
          <span className="font-semibold text-acm-dark">{teamPolicy.summary}</span>
        </div>
      )}
      {schema.teamFinder?.enabled && willSubmit && lockedTfStatus !== "full" && (tfOptions.length > 0 || lockedTfStatus) && (
        <div className="space-y-3 border-2 border-line bg-panel/75 p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-pixel text-[9px] text-title">🤝 TEAM FINDER</p>
              <p className="mt-0.5 text-xs text-ink/75">
                {lockedTfStatus
                  ? "After you submit, you'll see other students searching for a team along with their Discord, email & Arena profile."
                  : "Looking for teammates? Opt in to appear on the Team Finder board after submitting."}
              </p>
            </div>
            <span className="bg-surface px-2 py-0.5 text-[11px] font-semibold text-acm-dark">
              {teamPolicy.summary}
            </span>
          </div>

          {lockedTfStatus ? (
            <div className="inline-flex items-center gap-2 border-2 border-acm bg-sky/35 px-3 py-1.5 text-xs font-semibold text-title">
              <span>✔</span>
              <span>
                {lockedTfStatus === "solo" ? "Solo · looking for teammates" : "Pair (2) · looking for a 3rd"}
              </span>
            </div>
          ) : (
            <div className={`grid gap-2 ${tfOptions.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
              {tfOptions.map(([val, label]) => {
                const active = effectiveTfStatus === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAnswer(TEAM_FINDER_STATUS_KEY, val)}
                    className={`border-2 px-3 py-2 text-left text-xs font-semibold transition-colors ${
                      active ? "border-acm bg-sky/40 text-title" : "border-ink/20 bg-surface text-ink hover:border-acm"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {(effectiveTfStatus === "solo" || effectiveTfStatus === "need_1") && (
            <input
              type="text"
              aria-label="Team Finder pitch note"
              value={typeof answers[TEAM_FINDER_NOTE_KEY] === "string" ? answers[TEAM_FINDER_NOTE_KEY] : ""}
              onChange={(e) => setAnswer(TEAM_FINDER_NOTE_KEY, e.target.value)}
              placeholder="Optional note (e.g. CF 1400, strong at graphs/DP, looking for 1 teammate!)"
              maxLength={240}
              className="field text-xs"
            />
          )}
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <button type="button" onClick={handleBack} disabled={pending} className="btn btn-ghost">
              ← BACK
            </button>
          )}
          {isEditing ? (
            <Link href={`/forms/${slug}`} className="btn btn-ghost">
              CANCEL
            </Link>
          ) : (
            <button
              type="button"
              onClick={handleReset}
              disabled={pending}
              className="px-2 py-1 text-xs text-ink/65 underline hover:text-signal"
            >
              Clear form
            </button>
          )}
        </div>

        <button type="submit" disabled={pending} className="btn">
          {pending
            ? isEditing
              ? "UPDATING..."
              : "SUBMITTING..."
            : willSubmit
              ? isEditing
                ? "UPDATE RESPONSE ✔"
                : "SUBMIT FORM ✔"
              : nextSectionTitle
                ? `NEXT: ${nextSectionTitle.slice(0, 22).toUpperCase()} →`
                : "NEXT →"}
        </button>
      </div>
    </form>
  );
}

function QuestionField({
  question: q,
  value,
  error,
  prefilled = false,
  inBlock = false,
  otherSelected,
  otherText,
  compact,
  onChange,
  onOtherChange,
}: {
  question: FormQuestion;
  value: string | number | string[] | undefined;
  error?: string;
  prefilled?: boolean;
  inBlock?: boolean;
  otherSelected: boolean;
  otherText: string;
  compact: boolean;
  onChange: (value: string | number | string[] | undefined) => void;
  onOtherChange: (selected: boolean, text: string) => void;
}) {
  const inputId = `q-${q.id}`;
  const optionLabels = (q.options ?? []).map((o) => o.label);

  return (
    <div
      id={inputId}
      className={`border-2 bg-surface transition-colors focus-within:border-acm ${
        compact || inBlock ? "p-3.5 sm:p-4" : "p-4 sm:p-5"
      } ${error ? "border-signal" : inBlock ? "border-line/40" : "border-line"} ${
        inBlock ? "" : "shadow-[2px_2px_0_0_var(--color-shadow)]"
      }`}
    >
      <div className="mb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={`${inputId}-input`} className="block text-sm font-semibold text-title">
            {q.label || <span className="italic text-ink/45">Untitled question</span>}
            {q.required && (
              <span className="ml-1 text-signal" aria-label="required">
                *
              </span>
            )}
          </label>
          {prefilled && (
            <span
              className="bg-sky/60 px-1.5 py-0.5 font-pixel text-[7px] text-ink"
              title="Auto-filled from your PSUT Arena account — you can still edit this"
            >
              AUTO-FILLED
            </span>
          )}
        </div>
        {q.description && <p className="mt-1 whitespace-pre-line text-xs text-ink/75">{q.description}</p>}
      </div>

      {q.type === "short_text" && (
        <input
          id={`${inputId}-input`}
          type="text"
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "Your answer"}
          maxLength={500}
        />
      )}

      {q.type === "long_text" && (
        <textarea
          id={`${inputId}-input`}
          rows={3}
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "Write your answer..."}
          maxLength={5000}
        />
      )}

      {q.type === "number" && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={`${inputId}-input`}
            type="number"
            className="field max-w-44"
            value={value === undefined ? "" : String(value)}
            min={q.min}
            max={q.max}
            step={q.integerOnly ? 1 : "any"}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") onChange(undefined);
              else {
                const n = Number(raw);
                onChange(Number.isFinite(n) ? n : raw);
              }
            }}
            placeholder={q.placeholder || "0"}
          />
          {(q.min != null || q.max != null || q.integerOnly) && (
            <span className="bg-panel px-2 py-1 text-xs text-ink/75">
              {q.min != null && q.max != null
                ? `${q.min} – ${q.max}`
                : q.min != null
                  ? `Min ${q.min}`
                  : q.max != null
                    ? `Max ${q.max}`
                    : ""}
              {q.integerOnly ? `${q.min != null || q.max != null ? " · " : ""}whole numbers` : ""}
            </span>
          )}
        </div>
      )}

      {q.type === "email" && (
        <input
          id={`${inputId}-input`}
          type="email"
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "name@std.psut.edu.jo"}
          maxLength={254}
        />
      )}

      {q.type === "phone" && (
        <input
          id={`${inputId}-input`}
          type="tel"
          className="field max-w-sm"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={q.placeholder || "07X XXX XXXX"}
          maxLength={40}
        />
      )}

      {q.type === "date" && (
        <DateTimeField
          id={`${inputId}-input`}
          value={typeof value === "string" ? value : ""}
          onChange={(v) => onChange(v || undefined)}
          includeTime={Boolean(q.includeTime)}
          presetMode="student"
        />
      )}

      {q.type === "dropdown" && (
        <select
          id={`${inputId}-input`}
          className="field"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <option value="">Choose an option…</option>
          {(q.options ?? []).map((opt) => (
            <option key={opt.id} value={opt.label}>
              {opt.label}
            </option>
          ))}
        </select>
      )}

      {q.type === "single_choice" && (
        <div role="radiogroup" aria-label={q.label} className="space-y-2">
          {(q.options ?? []).map((opt) => {
            const checked = !otherSelected && value === opt.label;
            return (
              <label
                key={opt.id}
                className={`flex cursor-pointer items-center gap-3 border-2 px-3.5 py-2.5 text-sm transition-colors ${
                  checked
                    ? "border-acm bg-sky/35 font-semibold text-title"
                    : "border-ink/15 bg-panel/35 hover:border-ink/40 hover:bg-panel/70"
                }`}
              >
                <input
                  type="radio"
                  name={inputId}
                  checked={checked}
                  onChange={() => {
                    onOtherChange(false, otherText);
                    onChange(opt.label);
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span className="flex-1">{opt.label}</span>
              </label>
            );
          })}
          {q.allowOther && (
            <div
              className={`flex flex-wrap items-center gap-3 border-2 px-3.5 py-2 text-sm ${
                otherSelected ? "border-acm bg-sky/35" : "border-ink/15 bg-panel/35"
              }`}
            >
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name={inputId}
                  checked={otherSelected}
                  onChange={() => {
                    onOtherChange(true, otherText);
                    onChange(otherText.trim() || undefined);
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span>Other:</span>
              </label>
              <input
                type="text"
                className="field min-w-48 flex-1 !py-1"
                value={otherText}
                placeholder="Type your answer..."
                onFocus={() => {
                  if (!otherSelected) {
                    onOtherChange(true, otherText);
                    if (otherText.trim()) onChange(otherText.trim());
                  }
                }}
                onChange={(e) => {
                  const t = e.target.value;
                  onOtherChange(true, t);
                  onChange(t.trim() || undefined);
                }}
              />
            </div>
          )}
        </div>
      )}

      {q.type === "multiple_choice" && (
        <div role="group" aria-label={q.label} className="space-y-2">
          {(q.options ?? []).map((opt) => {
            const currentArr = Array.isArray(value) ? value : [];
            const checked = currentArr.includes(opt.label);
            return (
              <label
                key={opt.id}
                className={`flex cursor-pointer items-center gap-3 border-2 px-3.5 py-2.5 text-sm transition-colors ${
                  checked
                    ? "border-acm bg-sky/35 font-semibold text-title"
                    : "border-ink/15 bg-panel/35 hover:border-ink/40 hover:bg-panel/70"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...currentArr, opt.label]
                      : currentArr.filter((x) => x !== opt.label);
                    onChange(next);
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span className="flex-1">{opt.label}</span>
              </label>
            );
          })}
          {q.allowOther && (
            <div
              className={`flex flex-wrap items-center gap-3 border-2 px-3.5 py-2 text-sm ${
                otherSelected ? "border-acm bg-sky/35" : "border-ink/15 bg-panel/35"
              }`}
            >
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={otherSelected}
                  onChange={(e) => {
                    const currentArr = Array.isArray(value) ? value : [];
                    const withoutOldOther = currentArr.filter((x) => optionLabels.includes(x));
                    if (e.target.checked) {
                      onOtherChange(true, otherText);
                      onChange(otherText.trim() ? [...withoutOldOther, otherText.trim()] : withoutOldOther);
                    } else {
                      onOtherChange(false, otherText);
                      onChange(withoutOldOther);
                    }
                  }}
                  className="h-4 w-4 accent-[var(--color-acm)]"
                />
                <span>Other:</span>
              </label>
              <input
                type="text"
                className="field min-w-48 flex-1 !py-1"
                value={otherText}
                placeholder="Type another option..."
                onChange={(e) => {
                  const t = e.target.value;
                  onOtherChange(true, t);
                  const currentArr = Array.isArray(value) ? value : [];
                  const base = currentArr.filter((x) => optionLabels.includes(x));
                  onChange(t.trim() ? [...base, t.trim()] : base);
                }}
              />
            </div>
          )}
        </div>
      )}

      {q.type === "linear_scale" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {Array.from({ length: (q.max ?? 5) - (q.min ?? 1) + 1 }, (_, i) => (q.min ?? 1) + i).map((num) => {
              const active = value === num;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => onChange(num)}
                  className={`h-11 min-w-11 border-2 px-3 font-pixel text-xs transition-all ${
                    active
                      ? "border-line bg-acm text-white shadow-none"
                      : "border-control bg-panel text-ink shadow-[2px_2px_0_0_var(--color-shadow)] hover:bg-sky/50"
                  }`}
                >
                  {num}
                </button>
              );
            })}
          </div>
          {(q.minLabel || q.maxLabel) && (
            <div className="flex justify-between text-xs text-ink/70">
              <span>{q.minLabel ? `${q.min ?? 1} · ${q.minLabel}` : ""}</span>
              <span>{q.maxLabel ? `${q.max ?? 5} · ${q.maxLabel}` : ""}</span>
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs font-semibold text-signal">
          ▲ {error}
        </p>
      )}
    </div>
  );
}
