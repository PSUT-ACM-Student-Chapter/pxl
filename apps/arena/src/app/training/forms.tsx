"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { CatSprite } from "@/components/CatSprite";
import { ConfirmModal } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { Markdown } from "@/components/Markdown";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { SubmitButton } from "@/components/SubmitButton";
import { showUndoToast } from "@/components/UndoToast";
import { ALL_CAT_IDS, CATS } from "@/lib/cats";
import type { AudienceReach } from "@/lib/notify-rules";
import {
  hintsText,
  MAX_LINKS,
  RESOURCE_CATEGORIES,
  TRACK_STATUSES,
  type ProblemRole,
  type ResourceCategory,
  type TrackKind,
  type TrackStatus,
} from "@/lib/track-input";
import type { SavedTemplate, TrackProblem } from "@/lib/tracks";
import {
  addProblems,
  addStudents,
  cloneFromSemester,
  deleteTrackTemplate,
  saveItem,
  saveReviewUrl,
  saveTrackTemplate,
  updateProblem,
  updateTrackTemplate,
  type TrainingState,
} from "./actions";

// The trainer panel's forms (/training/<track>/manage).

const REVIEWS_BASE = (process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com").replace(/\/+$/, "");

const NOTE_TEMPLATES: { id: string; label: string; kinds: TrackKind[]; body: string }[] = [
  {
    id: "lecture",
    label: "Standard Lecture",
    kinds: ["lecture"],
    body: [
      "## Overview",
      "What problem does this technique solve, and when should you reach for it?",
      "",
      "## Key Ideas",
      "- Core observation",
      "- Edge cases to watch out for",
      "",
      "## Complexity",
      "- **Time:** `O(N log N)`",
      "- **Space:** `O(N)`",
      "",
      "## Code Template",
      "```cpp",
      "// Starter template",
      "```",
      "",
      "## Common Pitfalls",
      "- Watch out for integer overflow (`long long`).",
    ].join("\n"),
  },
  {
    id: "walkthrough",
    label: "Live Walkthrough",
    kinds: ["lecture"],
    body: [
      "## Session Goals",
      "1. Understand the brute-force approach",
      "2. Optimize step-by-step",
      "3. Code it live together",
      "",
      "## Warm-Up Example",
      "> Dry-run on a small input before coding.",
      "",
      "## Live Code Notes",
      "```cpp",
      "// Follow along in PXL IDE",
      "```",
      "",
      "## Takeaways",
      "- Practice the Training problems right after the session!",
    ].join("\n"),
  },
  {
    id: "problem-breakdown",
    label: "Problem Breakdown",
    kinds: ["lecture"],
    body: [
      "## Problem Statement Summary",
      "Briefly restate the constraints and what is being asked.",
      "",
      "## Naive Approach",
      "- Why it TLEs (`O(N^2)`)",
      "",
      "## Key Observation",
      "- How we reduce it to `O(N log N)`",
      "",
      "## Implementation",
      "```cpp",
      "// Clean solution",
      "```",
    ].join("\n"),
  },
  {
    id: "cheatsheet",
    label: "Cheat Sheet",
    kinds: ["resource"],
    body: [
      "## What This Covers",
      "Quick-reference summary of the topic.",
      "",
      "## When To Use It",
      "- Helpful before / after Lecture #...",
      "",
      "## Key Patterns & Formulas",
      "- Pattern 1",
      "- Pattern 2",
      "",
      "## Complexity Table",
      "- Operation A: `O(log N)`",
      "- Operation B: `O(1)`",
    ].join("\n"),
  },
  {
    id: "code-template",
    label: "Code Template",
    kinds: ["resource"],
    body: [
      "## Purpose",
      "Reusable C++ template you can copy into contests.",
      "",
      "## Code",
      "```cpp",
      "// Paste clean template here",
      "```",
      "",
      "## Usage Notes",
      "- 0-indexed vs 1-indexed",
      "- Watch out for edge cases",
    ].join("\n"),
  },
  {
    id: "study-guide",
    label: "Study Guide",
    kinds: ["resource"],
    body: [
      "## Prerequisites",
      "- Topic A",
      "",
      "## Recommended Order",
      "1. Read the notes",
      "2. Watch the walkthrough",
      "3. Solve the practice problems below",
    ].join("\n"),
  },
];

/**
 * A form that keeps what was typed when the action returns an error (React
 * clears forms after an `action` submit) and clears it after a success,
 * unless `keep` (edit forms keep the saved values).
 */
export function useKeptForm(action: (form: FormData) => void, state: { ok?: string } | undefined, keep = false) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && !keep) ref.current?.reset();
  }, [state, keep]);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };
  return { ref, onSubmit };
}

const KIND_LABEL: Record<TrackKind, string> = { lecture: "Lecture", resource: "Resource", announcement: "Announcement" };

const STATUS_LABEL: Record<TrackStatus, string> = {
  draft: "Draft (hidden from students)",
  scheduled: "Scheduled (upcoming)",
  live: "Live now (follow along)",
  published: "Published",
};

const CATEGORY_LABEL: Record<ResourceCategory, string> = {
  slides: "Slides",
  video: "Video",
  article: "Article / Notes",
  sheet: "Problem Sheet",
  template: "Code Template",
  book: "Book / Guide",
  other: "Other",
};

// Keep UI encouraging: "In-class" and "Training" (never "homework").
const VISIBLE_ROLES: { value: ProblemRole; label: string }[] = [
  { value: "in_class", label: "In-class (+25 XP)" },
  { value: "homework", label: "Training (+50 XP)" },
];

export type ItemInitial = {
  id: string;
  kind: TrackKind;
  status: TrackStatus;
  position: number | null;
  title: string;
  body: string;
  prepNotes: string;
  topics: string;
  category: ResourceCategory | "";
  evergreen: boolean;
  lectureId: string;
  liveCodeUrl: string;
  lectureCat?: string;
  reviewUrl: string;
  links: string;
  when: string;
  pinned: boolean;
};

type LectureOption = { id: string; number: number; title: string };

/** Add an item, or edit one (with `initial`). Includes visible templates, side-by-side Markdown preview, and 1-click PXL IDE generator. */
export function ItemForm({
  track,
  trackName,
  semester,
  initial,
  defaultKind = "lecture",
  defaultStatus = "published",
  lockKind,
  lockedLectureId,
  lectures = [],
  savedTemplates = [],
  discord,
  studentReach,
  discordInviteUrl,
  onCreated,
}: {
  track: string;
  trackName?: string;
  semester: string;
  initial?: ItemInitial;
  defaultKind?: TrackKind;
  defaultStatus?: TrackStatus;
  lockKind?: TrackKind;
  lockedLectureId?: string;
  lectures?: LectureOption[];
  savedTemplates?: SavedTemplate[];
  discord: boolean;
  studentReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
  onCreated?: (id: string) => void;
}) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(saveItem, undefined);
  const [notifyOn, setNotifyOn] = useState(!initial);
  const [announceOn, setAnnounceOn] = useState((lockKind ?? initial?.kind ?? defaultKind) === "lecture");
  const [kind, setKind] = useState<TrackKind>(lockKind ?? initial?.kind ?? defaultKind);
  const [status, setStatus] = useState<TrackStatus>(initial?.status ?? defaultStatus);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [previewMode, setPreviewMode] = useState<"write" | "split" | "preview">("split");
  const [liveCodeUrl, setLiveCodeUrl] = useState(initial?.liveCodeUrl ?? "");
  const [lectureCat, setLectureCat] = useState(initial?.lectureCat ?? "");
  const [customTemplates, setCustomTemplates] = useState<SavedTemplate[]>(savedTemplates);
  const [savingTplOpen, setSavingTplOpen] = useState(false);
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [tplName, setTplName] = useState("");
  const [draftBodyBackup, setDraftBodyBackup] = useState<string | null>(null);
  const [tplShared, setTplShared] = useState(true);
  const [tplBusy, setTplBusy] = useState(false);
  const [tplMsg, setTplMsg] = useState<string | null>(null);
  const [pendingDeleteTpl, setPendingDeleteTpl] = useState<SavedTemplate | null>(null);
  const [pendingApplyTpl, setPendingApplyTpl] = useState<{ label: string; body: string } | null>(null);

  const { ref, onSubmit } = useKeptForm(action, state, Boolean(initial));
  const p = initial?.id ?? `new-${lockKind ?? defaultKind}-${lockedLectureId ?? "top"}`;
  const kindLocked = Boolean(lockedLectureId || lockKind);

  useEffect(() => {
    if (state?.ok && !initial) {
      const createdId = state.createdId;
      const t = setTimeout(() => {
        setTitle("");
        setBody("");
        setLiveCodeUrl("");
        if (createdId && onCreated) onCreated(createdId);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [state, initial, onCreated]);

  // Keep status dropdown in sync when the top 3-state status switcher updates the lecture on the server.
  const initialStatus = initial?.status;
  useEffect(() => {
    if (!initialStatus) return;
    const t = setTimeout(() => setStatus(initialStatus), 0);
    return () => clearTimeout(t);
  }, [initialStatus]);

  const showDiscordCheck = !initial && discord && ((kind === "lecture" && status !== "draft") || kind === "announcement");

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      {initial && <input type="hidden" name="id" value={initial.id} />}
      {kindLocked && <input type="hidden" name="kind" value={lockedLectureId ? "resource" : kind} />}
      {lockedLectureId && <input type="hidden" name="lectureId" value={lockedLectureId} />}

      <div className={`grid gap-3 ${kindLocked ? "" : "sm:grid-cols-[10rem_1fr]"}`}>
        {!kindLocked && (
          <div>
            <label className="label block" htmlFor={`kind-${p}`}>Type</label>
            <select id={`kind-${p}`} name="kind" value={kind} onChange={(e) => setKind(e.target.value as TrackKind)} className="field mt-1">
              {(Object.keys(KIND_LABEL) as TrackKind[]).map((k) => (
                <option key={k} value={k}>{KIND_LABEL[k]}</option>
              ))}
            </select>
          </div>
        )}
        <div className="min-w-0">
          <label className="label block" htmlFor={`title-${p}`}>Title</label>
          <input
            id={`title-${p}`}
            name="title"
            required
            minLength={3}
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === "lecture"
                ? "Binary Search & Two Pointers"
                : kind === "resource"
                  ? "Binary Search Cheat Sheet"
                  : "Session moved to Tuesday 5 PM"
            }
            className="field mt-1"
          />
        </div>
      </div>

      {kind === "lecture" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <label className="label block" htmlFor={`status-${p}`}>Status</label>
            <select
              id={`status-${p}`}
              name="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as TrackStatus)}
              className="field mt-1 w-full"
            >
              {TRACK_STATUSES.map((s) => (
                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label className="label block" htmlFor={`when-${p}`}>
              Date &amp; time (Amman){" "}
              {status === "scheduled" && <span className="font-normal normal-case text-signal">(required · future)</span>}
            </label>
            <input
              id={`when-${p}`}
              name="when"
              type="datetime-local"
              required={status === "scheduled"}
              defaultValue={initial?.when}
              className="field mt-1 w-full"
            />
          </div>
        </div>
      )}

      {kind === "resource" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label block" htmlFor={`cat-${p}`}>Category</label>
            <select id={`cat-${p}`} name="category" defaultValue={initial?.category || "other"} className="field mt-1">
              {RESOURCE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
              ))}
            </select>
          </div>
          {!lockedLectureId && lectures.length > 0 && (
            <div>
              <label className="label block" htmlFor={`lec-${p}`}>Assign to lecture <span className="font-normal normal-case text-ink/70">(optional)</span></label>
              <select id={`lec-${p}`} name="lectureId" defaultValue={initial?.lectureId ?? ""} className="field mt-1">
                <option value="">General track resource</option>
                {lectures.map((l) => (
                  <option key={l.id} value={l.id}>
                    #{l.number} · {l.title}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex items-end pb-1">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="evergreen" defaultChecked={initial?.evergreen} />
              <span>Evergreen <span className="text-xs text-ink/70">(all semesters)</span></span>
            </label>
          </div>
        </div>
      )}

      {kind !== "announcement" && (
        <div>
          <label className="label block" htmlFor={`topics-${p}`}>
            Topics <span className="font-normal normal-case text-ink/70">(comma-separated, optional)</span>
          </label>
          <input
            id={`topics-${p}`}
            name="topics"
            defaultValue={initial?.topics}
            placeholder="binary search, two pointers, prefix sums"
            className="field mt-1"
          />
        </div>
      )}

      {/* Markdown Notes with Visible Templates Bar + Write / Split / Preview */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label block" htmlFor={`body-${p}`}>
            Notes <span className="font-normal normal-case text-ink/70">(Markdown: # headings, **bold**, `code`, ```cpp blocks)</span>
          </label>
          <div className="inline-flex border-2 border-line bg-surface">
            {(["write", "split", "preview"] as const).map((mode, idx) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPreviewMode(mode)}
                className={`cursor-pointer px-2.5 py-0.5 font-pixel text-[8px] uppercase ${idx > 0 ? "border-l-2 border-line" : ""} ${
                  previewMode === mode ? "bg-acm text-white" : "hover:bg-beige"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        {/* Prominent 1-click Templates bar (built-in + personal/shared trainer templates + Save as Template) */}
        {kind !== "announcement" && (
          <div className="space-y-2 border-2 border-line/40 bg-beige/25 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-pixel text-[8px] text-ink/75">📋 TEMPLATES:</span>
              {NOTE_TEMPLATES.filter((t) => t.kinds.includes(kind)).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    if (!body.trim()) {
                      setBody(tpl.body);
                    } else {
                      setPendingApplyTpl({ label: tpl.label, body: tpl.body });
                    }
                  }}
                  className="cursor-pointer border-2 border-line bg-surface px-2.5 py-0.5 text-xs font-semibold hover:bg-sky/50"
                >
                  + {tpl.label}
                </button>
              ))}

              {customTemplates
                .filter((t) => t.kind === kind)
                .map((tpl) => (
                  <span key={tpl.id} className="inline-flex items-stretch border-2 border-line bg-phosphor/25">
                    <button
                      type="button"
                      title={`${tpl.shared ? "Shared with all trainers" : "Private template"} · by ${tpl.authorLabel}`}
                      onClick={() => {
                        if (!body.trim()) {
                          setBody(tpl.body);
                        } else {
                          setPendingApplyTpl({ label: tpl.name, body: tpl.body });
                        }
                      }}
                      className="cursor-pointer px-2 py-0.5 text-xs font-semibold hover:bg-phosphor/50"
                    >
                      {tpl.shared ? "🌐 " : "🔒 "}
                      {tpl.name}
                    </button>
                    {tpl.canDelete && (
                      <>
                        <button
                          type="button"
                          title={`Edit template "${tpl.name}" in the editor below`}
                          onClick={() => {
                            setSavingTplOpen(false);
                            if (editingTplId === null) setDraftBodyBackup(body);
                            setEditingTplId(tpl.id);
                            setTplName(tpl.name);
                            setBody(tpl.body);
                            setTplShared(tpl.shared);
                            setTplMsg(null);
                          }}
                          className="cursor-pointer border-l border-line px-1.5 text-xs hover:bg-sky/50"
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          title={`Delete template "${tpl.name}"`}
                          onClick={() => setPendingDeleteTpl(tpl)}
                          className="cursor-pointer border-l border-line px-1.5 text-xs text-signal hover:bg-signal hover:text-white"
                        >
                          ×
                        </button>
                      </>
                    )}
                  </span>
                ))}
              <ConfirmModal
                open={pendingApplyTpl !== null}
                title="APPLY NOTE TEMPLATE?"
                message={`Replace your current notes with the "${pendingApplyTpl?.label ?? ""}" template, or append it to the bottom?`}
                confirmLabel="REPLACE NOTES"
                secondaryLabel="APPEND INSTEAD"
                cancelLabel="CANCEL"
                danger={false}
                onCancel={() => setPendingApplyTpl(null)}
                onSecondary={() => {
                  if (!pendingApplyTpl) return;
                  const tpl = pendingApplyTpl;
                  setPendingApplyTpl(null);
                  const prevBody = body;
                  setBody((prev) => `${prev.trimEnd()}\n\n${tpl.body}`);
                  showUndoToast({
                    message: `Appended "${tpl.label}" template.`,
                    onUndo: () => setBody(prevBody),
                  });
                }}
                onConfirm={() => {
                  if (!pendingApplyTpl) return;
                  const tpl = pendingApplyTpl;
                  setPendingApplyTpl(null);
                  const prevBody = body;
                  setBody(tpl.body);
                  showUndoToast({
                    message: `Replaced notes with "${tpl.label}" template.`,
                    onUndo: () => setBody(prevBody),
                  });
                }}
              />
              <ConfirmModal
                open={pendingDeleteTpl !== null}
                title="DELETE TEMPLATE"
                message={`Delete template "${pendingDeleteTpl?.name ?? ""}"? This cannot be undone.`}
                confirmLabel="DELETE TEMPLATE"
                onCancel={() => setPendingDeleteTpl(null)}
                onConfirm={async () => {
                  if (!pendingDeleteTpl) return;
                  const tpl = pendingDeleteTpl;
                  setPendingDeleteTpl(null);
                  const res = await deleteTrackTemplate({ track, semester, templateId: tpl.id });
                  if (res.ok) {
                    setCustomTemplates((prev) => prev.filter((x) => x.id !== tpl.id));
                    if (editingTplId === tpl.id) {
                      setEditingTplId(null);
                      if (draftBodyBackup !== null) {
                        setBody(draftBodyBackup);
                        setDraftBodyBackup(null);
                      }
                    }
                    setTplMsg(`Deleted "${tpl.name}".`);
                  } else if (res.error) {
                    setTplMsg(res.error);
                  }
                }}
              />

              <button
                type="button"
                onClick={() => {
                  if (editingTplId !== null) {
                    setEditingTplId(null);
                    if (draftBodyBackup !== null) {
                      setBody(draftBodyBackup);
                      setDraftBodyBackup(null);
                    }
                  }
                  setSavingTplOpen((v) => !v);
                  setTplName("");
                  setTplShared(true);
                  setTplMsg(null);
                }}
                className="ml-auto cursor-pointer border-2 border-line bg-amber/60 px-2.5 py-0.5 font-pixel text-[8px] hover:bg-amber"
              >
                {savingTplOpen ? "CLOSE" : "💾 SAVE AS TEMPLATE"}
              </button>
            </div>

            {editingTplId && (
              <div className="space-y-2 border-2 border-line bg-amber/25 p-2.5">
                <p className="font-pixel text-[8px] text-title">
                  ✎ EDITING TEMPLATE IN THE MARKDOWN &amp; PREVIEW EDITOR BELOW
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="Template name"
                    maxLength={60}
                    className="field min-w-48 flex-1 py-1 text-xs"
                  />
                  <label className="flex items-center gap-1.5 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={tplShared}
                      onChange={(e) => setTplShared(e.target.checked)}
                    />
                    <span>Share with all trainers</span>
                  </label>
                  <button
                    type="button"
                    disabled={tplBusy}
                    onClick={async () => {
                      setTplBusy(true);
                      setTplMsg(null);
                      const res = await updateTrackTemplate({
                        track,
                        semester,
                        templateId: editingTplId,
                        name: tplName,
                        body,
                        shared: tplShared,
                      });
                      setTplBusy(false);
                      if (res.ok) {
                        setCustomTemplates((prev) => prev.map((x) => (x.id === editingTplId ? res.template : x)));
                        setEditingTplId(null);
                        if (draftBodyBackup !== null) {
                          setBody(draftBodyBackup);
                          setDraftBodyBackup(null);
                        }
                        setTplMsg(`✓ Updated template "${res.template.name}".`);
                      } else {
                        setTplMsg(res.error);
                      }
                    }}
                    className="btn px-3 py-1 text-xs"
                  >
                    {tplBusy ? "SAVING…" : "✓ UPDATE TEMPLATE"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTplId(null);
                      if (draftBodyBackup !== null) {
                        setBody(draftBodyBackup);
                        setDraftBodyBackup(null);
                      }
                    }}
                    className="chip cursor-pointer"
                  >
                    CANCEL
                  </button>
                </div>
              </div>
            )}

            {savingTplOpen && (
              <div className="flex flex-wrap items-center gap-2 border-t-2 border-line/20 pt-2">
                <input
                  type="text"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Template name (e.g. DP Lecture Layout)"
                  maxLength={60}
                  className="field min-w-48 flex-1 py-1 text-xs"
                />
                <label className="flex items-center gap-1.5 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={tplShared}
                    onChange={(e) => setTplShared(e.target.checked)}
                  />
                  <span>Share with all trainers</span>
                </label>
                <button
                  type="button"
                  disabled={tplBusy}
                  onClick={async () => {
                    setTplBusy(true);
                    setTplMsg(null);
                    const res = await saveTrackTemplate({
                      track,
                      semester,
                      name: tplName,
                      kind: kind === "resource" ? "resource" : "lecture",
                      body,
                      shared: tplShared,
                    });
                    setTplBusy(false);
                    if (res.ok) {
                      setCustomTemplates((prev) => [res.template, ...prev]);
                      setTplName("");
                      setSavingTplOpen(false);
                      setTplMsg(`✓ Saved "${res.template.name}"${res.template.shared ? " (shared with all trainers)" : " (private)"}.`);
                    } else {
                      setTplMsg(res.error);
                    }
                  }}
                  className="btn px-3 py-1 text-xs"
                >
                  {tplBusy ? "SAVING…" : "✓ SAVE"}
                </button>
              </div>
            )}
            {tplMsg && <p className="text-xs font-semibold text-acm-dark">{tplMsg}</p>}
          </div>
        )}

        <div className={previewMode === "split" ? "grid gap-3 lg:grid-cols-2" : ""}>
          <textarea
            id={`body-${p}`}
            name="body"
            rows={kind === "lecture" ? 8 : 5}
            maxLength={20_000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              kind === "lecture"
                ? "## Agenda\n- Idea & intuition\n- Complexity analysis\n\n```cpp\nint lo = 0, hi = n - 1;\n```"
                : "What this covers and when to use it…"
            }
            className={`field font-mono text-sm ${previewMode === "preview" ? "hidden" : ""}`}
          />
          {previewMode !== "write" && (
            <div className="min-h-[10rem] border-2 border-line bg-beige/20 p-3">
              <p className="mb-2 font-pixel text-[8px] text-ink/60">LIVE PREVIEW</p>
              {body.trim() ? (
                <Markdown text={body} />
              ) : (
                <p className="font-term text-lg text-ink/50">&gt; pick a template above or start typing Markdown on the left…</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live Code Template URL + Trainer's Lecture Friend Cat */}
      {kind === "lecture" && (
        <div className="space-y-3 border-2 border-line/40 bg-beige/15 p-3">
          <div className="space-y-1.5">
            <label className="label block" htmlFor={`live-code-${p}`}>Live code / starter template URL <span className="font-normal normal-case text-ink/70">(optional)</span></label>
            <input
              id={`live-code-${p}`}
              name="liveCodeUrl"
              type="url"
              value={liveCodeUrl}
              onChange={(e) => setLiveCodeUrl(e.target.value)}
              placeholder="https://ide.psutacm.com/#…"
              className="field font-mono text-sm"
            />
          </div>

          <div className="space-y-1.5 border-t border-line/20 pt-2.5">
            <span className="label block">
              🐾 Lecture friend cat <span className="font-normal normal-case text-ink/70">(optional — greets &amp; cheers students on the lecture page!)</span>
            </span>
            <input type="hidden" name="lectureCat" value={lectureCat} />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setLectureCat("")}
                className={`cursor-pointer border-2 px-2.5 py-1.5 font-mono text-xs font-semibold ${
                  lectureCat === ""
                    ? "border-line bg-panel text-ink shadow-[2px_2px_0_0_var(--color-shadow)]"
                    : "border-line/30 bg-surface text-ink/65 hover:border-line"
                }`}
              >
                None
              </button>
              {ALL_CAT_IDS.map((cid) => {
                const c = CATS[cid];
                const selected = lectureCat === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => setLectureCat(cid)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 border-2 px-2 py-1 font-mono text-xs font-semibold ${
                      selected
                        ? "border-line bg-panel text-ink shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-line/30 bg-surface text-ink/75 hover:border-line"
                    }`}
                  >
                    <CatSprite cat={cid} pose={selected ? "happy" : "sit"} size={34} decorative />
                    <span style={selected ? { color: c.accent } : undefined}>{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div>
        <label className="label block" htmlFor={`links-${p}`}>
          Material links <span className="font-normal normal-case text-ink/70">(one per line, up to {MAX_LINKS}; YouTube &amp; Google Slides embed automatically)</span>
        </label>
        <textarea
          id={`links-${p}`}
          name="links"
          rows={3}
          defaultValue={initial?.links}
          placeholder={"Slides | https://docs.google.com/presentation/d/…\nRecording | https://youtube.com/watch?v=…"}
          className="field mt-1 font-mono text-sm"
        />
      </div>

      {kind === "lecture" && (
        <div>
          <label className="label block" htmlFor={`prep-${p}`}>
            Private trainer prep notes <span className="font-normal normal-case text-ink/70">(only trainers &amp; head of training see this)</span>
          </label>
          <textarea
            id={`prep-${p}`}
            name="prepNotes"
            rows={2}
            maxLength={5000}
            defaultValue={initial?.prepNotes}
            placeholder="Who's presenting, examples to dry-run on the board, reminders…"
            className="field mt-1 text-sm"
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="pinned" defaultChecked={initial?.pinned} /> Pin to the top
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="notifyStudents"
            checked={notifyOn}
            onChange={(e) => setNotifyOn(e.target.checked)}
          />{" "}
          Notify enrolled students
        </label>
        {showDiscordCheck && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="announce"
              checked={announceOn}
              onChange={(e) => setAnnounceOn(e.target.checked)}
            />{" "}
            Post announcement to Discord
          </label>
        )}
      </div>

      {status !== "draft" && notifyOn && (
        <NotificationComposerPreview
          category="training"
          reach={studentReach}
          defaultTitle={`${trackName ?? track} · ${initial ? "Updated " : ""}${KIND_LABEL[kind]}: ${title || "Untitled"}`}
          defaultBody={body || `Open ${trackName ?? track} on PXL Arena to view this ${kind}.`}
          previewUrl={kind === "resource" ? `/training/${track}?tab=resources` : `/training/${track}`}
          discordInviteUrl={discordInviteUrl}
          discordAnnouncementNote={
            showDiscordCheck && announceOn
              ? `Will also be posted on Discord as an announcement for @${trackName ?? track}.`
              : null
          }
        />
      )}
      {status !== "draft" && !notifyOn && showDiscordCheck && announceOn && (
        <p className="border border-acm/40 bg-acm/10 px-2.5 py-1.5 text-xs font-medium text-acm-dark">
          📢 Will be posted on Discord as an announcement for @{trackName ?? track} (no individual DMs/emails).
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending}>
          {initial
            ? "✓ SAVE CHANGES"
            : lockedLectureId
              ? "+ CREATE & ATTACH RESOURCE"
              : status === "draft" && kind === "lecture"
                ? "+ SAVE DRAFT"
                : `+ ADD ${KIND_LABEL[kind].toUpperCase()}`}
        </SubmitButton>
        {!initial && kind === "lecture" && status === "draft" && (
          <span className="text-xs text-ink/70">Drafts stay hidden from students and won&apos;t ping Discord until you publish them.</span>
        )}
      </div>
      <FormResult state={state} />
    </form>
  );
}

/** Bulk-add CF / Gym / Private Group / external problem links to a lecture. */
export function AddProblemsForm({
  track,
  trackName,
  semester,
  itemId,
  studentReach,
  discordInviteUrl,
}: {
  track: string;
  trackName?: string;
  semester: string;
  itemId: string;
  studentReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(addProblems, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const [notifyOn, setNotifyOn] = useState(false);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2.5">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      <input type="hidden" name="itemId" value={itemId} />
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="label block" htmlFor={`role-${itemId}`}>Default section</label>
          <select id={`role-${itemId}`} name="role" defaultValue="homework" className="field mt-1">
            {VISIBLE_ROLES.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className="label block" htmlFor={`probs-${itemId}`}>
          Paste problem links <span className="font-normal normal-case text-ink/70">(one per line: CF, Gym, Private Group, or any URL)</span>
        </label>
        <textarea
          id={`probs-${itemId}`}
          name="links"
          rows={3}
          required
          placeholder={
            "https://codeforces.com/problemset/problem/1754/A\nWarmup | https://codeforces.com/group/abc/contest/500001/problem/A\nin_class | Demo | https://codeforces.com/gym/104000/problem/B"
          }
          className="field mt-1 font-mono text-sm"
        />
        <p className="mt-1 text-xs text-ink/70">
          Public CF titles &amp; ratings fill in automatically. Optional prefix: <code>Title | url</code> or <code>in_class | Title | url</code> or <code>training | Title | url</code>.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notifyStudents" checked={notifyOn} onChange={(e) => setNotifyOn(e.target.checked)} /> Notify enrolled students
      </label>
      {notifyOn && (
        <NotificationComposerPreview
          category="training"
          reach={studentReach}
          defaultTitle={`${trackName ?? track} · New practice problems`}
          defaultBody={`New problems were added to your lecture on ${trackName ?? track}. Open PXL Arena to start solving!`}
          previewUrl={`/training/${track}/lecture/${itemId}`}
          discordInviteUrl={discordInviteUrl}
        />
      )}
      <SubmitButton pending={pending}>+ ADD PROBLEMS</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Edit one lecture problem's title, section (In-class / Training), rating, note and progressive hints. */
export function EditProblemForm({
  track,
  semester,
  itemId,
  problem,
}: {
  track: string;
  semester: string;
  itemId: string;
  problem: TrackProblem;
}) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(updateProblem, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2.5">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="problemId" value={problem.id} />

      <div className="grid gap-2.5 sm:grid-cols-[1fr_11rem_6rem]">
        <div>
          <label className="label block" htmlFor={`pt-${problem.id}`}>Title</label>
          <input id={`pt-${problem.id}`} name="title" required defaultValue={problem.title} className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor={`pr-${problem.id}`}>Section</label>
          <select id={`pr-${problem.id}`} name="role" defaultValue={problem.role === "in_class" ? "in_class" : "homework"} className="field mt-1">
            {VISIBLE_ROLES.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor={`prt-${problem.id}`}>Rating</label>
          <input id={`prt-${problem.id}`} name="rating" type="number" min={500} max={4000} step={100} defaultValue={problem.rating ?? ""} placeholder="1200" className="field mt-1" />
        </div>
      </div>

      <div>
        <label className="label block" htmlFor={`pn-${problem.id}`}>Short note <span className="font-normal normal-case text-ink/70">(optional, visible to students)</span></label>
        <input id={`pn-${problem.id}`} name="note" defaultValue={problem.note ?? ""} placeholder="Great warm-up for binary search on the answer" className="field mt-1" />
      </div>
      <div>
        <label className="label block" htmlFor={`ph-${problem.id}`}>
          Progressive hints <span className="font-normal normal-case text-ink/70">(separate hints with --- or a blank line; up to 5)</span>
        </label>
        <textarea
          id={`ph-${problem.id}`}
          name="hints"
          rows={3}
          defaultValue={hintsText(problem.hints)}
          placeholder={"Notice the answer is monotonic.\n---\nWrite a check(mid) function in O(n)."}
          className="field mt-1 font-mono text-xs"
        />
      </div>

      <SubmitButton pending={pending}>✓ SAVE PROBLEM</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Import lectures (as drafts) from a previous semester into the current semester. */
export function CloneSemesterForm({
  track,
  semester,
  past,
}: {
  track: string;
  semester: string;
  past: { id: string; name: string; lectures: number }[];
}) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(cloneFromSemester, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <label className="label block" htmlFor="from-sem">Clone lectures &amp; problem sets from a past semester</label>
          <select id="from-sem" name="fromSemesterId" className="field mt-1">
            {past.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.lectures} lecture{s.lectures === 1 ? "" : "s"})
              </option>
            ))}
          </select>
        </div>
        <SubmitButton pending={pending} className="btn btn-ghost">
          ⧉ IMPORT AS DRAFTS
        </SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

export function StudentsForm({ track, semester }: { track: string; semester: string }) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(addStudents, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      <label className="label block" htmlFor="students">Add students by Codeforces handle</label>
      <div className="flex flex-wrap gap-2">
        <input id="students" name="handles" required placeholder="handle1, handle2 handle3" className="field min-w-48 flex-1" />
        <SubmitButton pending={pending}>+ ADD</SubmitButton>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notifyStudents" defaultChecked /> Notify added students
      </label>
      <p className="text-xs text-ink/70">They need an Arena account with a verified handle. Separate with spaces or commas.</p>
      <FormResult state={state} />
    </form>
  );
}

/** A delete/remove button that asks first via an in-website modal. */
export { ConfirmButton as ConfirmSubmit } from "@/components/ConfirmButton";

/** Generate or attach the anonymous student review link for a lecture (lives exclusively in the Reviews tab). */
export function ReviewLinkForm({
  track,
  semester,
  itemId,
  initialUrl,
}: {
  track: string;
  semester: string;
  itemId: string;
  initialUrl: string | null;
}) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(saveReviewUrl, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  const [reviewUrl, setReviewUrl] = useState(initialUrl ?? "");
  const [reviewCode, setReviewCode] = useState("");

  const applyCode = () => {
    const clean = reviewCode.trim().replace(/^\/+/, "");
    if (!clean) return;
    setReviewUrl(`${REVIEWS_BASE}/r/${encodeURIComponent(clean)}`);
    setReviewCode("");
  };

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      <input type="hidden" name="itemId" value={itemId} />

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label block" htmlFor={`rev-url-${itemId}`}>Student review link</label>
          <a href={`${REVIEWS_BASE}/trainer`} target="_blank" rel="noreferrer noopener" className="chip">
            ⚡ CREATE ON PXL REVIEWS ↗
          </a>
        </div>
        <input
          id={`rev-url-${itemId}`}
          name="reviewUrl"
          type="url"
          value={reviewUrl}
          onChange={(e) => setReviewUrl(e.target.value)}
          placeholder={`${REVIEWS_BASE}/r/…`}
          className="field font-mono text-sm"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={reviewCode}
          onChange={(e) => setReviewCode(e.target.value)}
          placeholder="Or paste review code from PXL Reviews (e.g. ABC123)"
          className="field min-w-48 flex-1 py-1.5 font-mono text-xs"
        />
        <button type="button" onClick={applyCode} className="chip cursor-pointer">
          BUILD LINK
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={pending}>✓ SAVE STUDENT REVIEW LINK</SubmitButton>
        {reviewUrl && (
          <button
            type="button"
            onClick={() => setReviewUrl("")}
            className="chip cursor-pointer"
          >
            CLEAR
          </button>
        )}
      </div>
      <FormResult state={state} />
    </form>
  );
}

