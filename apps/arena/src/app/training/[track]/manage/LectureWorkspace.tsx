"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CopyButton } from "@/components/CopyButton";
import { Window } from "@pxl/ui/window";
import type { ReviewSummary } from "@/db";
import type { AudienceReach } from "@/lib/notify-rules";
import { confirmLectureStatus } from "@/lib/state-confirm";
import type { SavedTemplate, TrackItem, TrackProblem } from "@/lib/tracks";
import { assignResourceToLecture, deleteItem, reorderItems, setLectureStatus, setTrackSortMode } from "../../actions";
import { CloneSemesterForm, ConfirmSubmit, ItemForm, ReviewLinkForm, type ItemInitial } from "../../forms";
import { LectureProblemsEditor } from "./LectureProblemsEditor";

const REVIEWS_BASE = (process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com").replace(/\/+$/, "");

const STATUS_DOT = {
  draft: "bg-beige",
  scheduled: "bg-amber",
  live: "bg-signal",
  published: "bg-phosphor",
} as const;

export type ManagedLecture = {
  id: string;
  number: number;
  title: string;
  status: TrackItem["status"];
  whenLabel: string;
  sortDate: number;
  sortUpdated: number;
  announced: boolean;
  reviewUrl: string | null;
  reviewSummary: ReviewSummary | null;
  initial: ItemInitial;
  problems: TrackProblem[];
  attachedResources: { id: string; title: string; category: string | null }[];
};

type SubTab = "details" | "problems" | "resources" | "reviews";
type SidebarSort = "manual" | "date_desc" | "date_asc" | "updated_desc" | "title_asc";

/**
 * Unified Master-Detail Lecture Workspace for trainers:
 * Left sidebar = prominent + NEW LECTURE button, search, filter, sort & drag-to-reorder list.
 * Right pane = either Create New Lecture or the selected lecture's focused Details / Problems / Resources / Reviews workspace.
 */
export function LectureWorkspace({
  track,
  trackName,
  semester,
  sortMode,
  hasDiscord,
  studentReach,
  discordInviteUrl,
  lectures,
  allResources,
  pastSemesters,
  savedTemplates = [],
  initialLectureId,
  initialSubTab,
  startCreating = false,
}: {
  track: string;
  trackName?: string;
  semester: string;
  sortMode: "manual" | "date";
  hasDiscord: boolean;
  studentReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
  lectures: ManagedLecture[];
  allResources: { id: string; title: string; lectureId: string | null }[];
  pastSemesters: { id: string; slug: string; name: string; lectures: number }[];
  savedTemplates?: SavedTemplate[];
  initialLectureId?: string;
  initialSubTab?: SubTab;
  startCreating?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sidebarSort, setSidebarSort] = useState<SidebarSort>("manual");
  const [creating, setCreating] = useState<boolean>(startCreating || lectures.length === 0);
  const [selectedId, setSelectedId] = useState<string>(
    (initialLectureId && lectures.some((l) => l.id === initialLectureId) ? initialLectureId : lectures[0]?.id) ?? "",
  );
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab ?? "details");
  const [order, setOrder] = useState<string[]>(() => lectures.map((l) => l.id));
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [reorderMsg, setReorderMsg] = useState<string | null>(null);
  const [savingOrder, startOrderTransition] = useTransition();

  // Keep local drag order in sync with server-rendered lectures when items are added/deleted.
  const serverIds = lectures.map((l) => l.id);
  const effectiveOrder = [
    ...order.filter((id) => serverIds.includes(id)),
    ...serverIds.filter((id) => !order.includes(id)),
  ];
  const byId = new Map(lectures.map((l) => [l.id, l]));
  const orderedLectures = effectiveOrder.map((id) => byId.get(id)!).filter(Boolean);

  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const filtered = orderedLectures.filter((l) => {
    if (statusFilter !== "all" && l.status !== statusFilter) return false;
    if (!words.length) return true;
    const hay = `#${l.number} ${l.title} ${l.initial.topics} ${l.status}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });

  const sorted = [...filtered].sort((a, b) => {
    if (sidebarSort === "date_desc") return b.sortDate - a.sortDate;
    if (sidebarSort === "date_asc") return a.sortDate - b.sortDate;
    if (sidebarSort === "updated_desc") return b.sortUpdated - a.sortUpdated;
    if (sidebarSort === "title_asc") return a.title.localeCompare(b.title);
    return 0;
  });

  const canDrag = sidebarSort === "manual" && !words.length && statusFilter === "all" && orderedLectures.length > 1;
  const active = !creating ? orderedLectures.find((l) => l.id === selectedId) ?? sorted[0] ?? null : null;
  const attachable = active ? allResources.filter((r) => r.lectureId !== active.id) : [];

  const handleDrop = (targetId: string) => {
    if (!draggingId || draggingId === targetId || !canDrag) {
      setDraggingId(null);
      setOverId(null);
      return;
    }
    const next = [...effectiveOrder];
    const fromIdx = next.indexOf(draggingId);
    const toIdx = next.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setOrder(next);
    setDraggingId(null);
    setOverId(null);
    setReorderMsg("Saving order…");
    startOrderTransition(async () => {
      const res = await reorderItems(track, semester, "lecture", next);
      setReorderMsg(res.ok ? "Order saved." : res.error ?? "Could not save order.");
    });
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[20rem_1fr]">
      {/* Left Sidebar: Unified Lecture List + Prominent Create CTA */}
      <aside className="space-y-3 border-2 border-line bg-surface p-3.5 lg:sticky lg:top-20">
        <button
          type="button"
          onClick={() => {
            setCreating(true);
            setSubTab("details");
          }}
          className={`btn w-full justify-center text-center ${creating ? "ring-2 ring-acm" : ""}`}
        >
          + NEW LECTURE
        </button>

        {lectures.length > 0 && (
          <>
            <div className="space-y-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="🔍 Find lecture (#2, dp…)"
                aria-label="Search lectures"
                className="field py-1.5 text-sm"
              />
              <div className="flex flex-wrap gap-1">
                {(["all", "draft", "live", "published"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`cursor-pointer border border-line px-2 py-0.5 font-pixel text-[7px] uppercase ${
                      statusFilter === st ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <select
                aria-label="Sort lectures"
                value={sidebarSort}
                onChange={(e) => setSidebarSort(e.target.value as SidebarSort)}
                className="field py-1 text-xs font-semibold"
              >
                <option value="manual">Sort: Manual Order (drag ⋮⋮)</option>
                <option value="date_desc">Sort: Date (Newest)</option>
                <option value="date_asc">Sort: Date (Oldest)</option>
                <option value="updated_desc">Sort: Last Modified</option>
                <option value="title_asc">Sort: Title (A–Z)</option>
              </select>
            </div>

            {reorderMsg && (
              <p className="font-term text-sm text-acm-dark">{savingOrder ? "⏳ " : "✓ "}{reorderMsg}</p>
            )}

            <ul className="max-h-[28rem] divide-y-2 divide-ink/10 overflow-y-auto">
              {sorted.length === 0 ? (
                <li className="py-4 text-center font-term text-lg text-ink/60">No matching lectures</li>
              ) : (
                sorted.map((l, idx) => {
                  const isSelected = !creating && active?.id === l.id;
                  const isOver = overId === l.id && draggingId !== l.id;
                  return (
                    <li
                      key={l.id}
                      draggable={canDrag}
                      onDragStart={() => setDraggingId(l.id)}
                      onDragOver={(e) => {
                        if (!canDrag) return;
                        e.preventDefault();
                        setOverId(l.id);
                      }}
                      onDragLeave={() => setOverId(null)}
                      onDrop={() => handleDrop(l.id)}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setOverId(null);
                      }}
                      className={isOver ? "border-t-4 border-acm" : ""}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCreating(false);
                          setSelectedId(l.id);
                        }}
                        className={`flex w-full cursor-pointer items-start gap-2 px-2 py-2.5 text-left transition-colors ${
                          isSelected ? "bg-acm text-white" : "hover:bg-beige/70"
                        }`}
                      >
                        {canDrag && (
                          <span
                            title="Drag to reorder"
                            className={`mt-0.5 cursor-grab select-none text-xs ${isSelected ? "text-white/70" : "text-ink/45"}`}
                          >
                            ⋮⋮
                          </span>
                        )}
                        <span className="mt-1 font-pixel text-[8px] opacity-75">#{idx + 1}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{l.title}</p>
                          <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${isSelected ? "text-white/80" : "text-ink/65"}`}>
                            <span className={`inline-block h-2 w-2 rounded-full border border-line ${STATUS_DOT[l.status]}`} />
                            <span>{l.problems.length} probs</span>
                            <span>·</span>
                            <span>{l.attachedResources.length} res</span>
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>

            {/* Student-facing default order toggle */}
            <div className="border-t-2 border-line/15 pt-2.5">
              <p className="mb-1.5 font-pixel text-[7px] text-ink/65">STUDENTS SEE ORDER BY:</p>
              <div className="grid grid-cols-2 gap-1.5">
                <form action={setTrackSortMode}>
                  <input type="hidden" name="track" value={track} />
                  <input type="hidden" name="semester" value={semester} />
                  <input type="hidden" name="mode" value="manual" />
                  <button
                    type="submit"
                    className={`w-full cursor-pointer border-2 border-line px-2 py-1 font-pixel text-[7px] ${
                      sortMode === "manual" ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                    }`}
                  >
                    ↕ MANUAL
                  </button>
                </form>
                <form action={setTrackSortMode}>
                  <input type="hidden" name="track" value={track} />
                  <input type="hidden" name="semester" value={semester} />
                  <input type="hidden" name="mode" value="date" />
                  <button
                    type="submit"
                    className={`w-full cursor-pointer border-2 border-line px-2 py-1 font-pixel text-[7px] ${
                      sortMode === "date" ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                    }`}
                  >
                    📅 DATE
                  </button>
                </form>
              </div>
            </div>
          </>
        )}

        {pastSemesters.length > 0 && (
          <details className="border-t-2 border-line/15 pt-2.5">
            <summary className="cursor-pointer font-pixel text-[8px] text-ink/75 hover:text-title">
              ⧉ CLONE FROM PAST SEMESTER
            </summary>
            <div className="mt-2.5">
              <CloneSemesterForm track={track} semester={semester} past={pastSemesters} />
            </div>
          </details>
        )}
      </aside>

      {/* Right Pane: Create New Lecture OR Edit Selected Lecture in the same calm workspace */}
      {creating ? (
        <Window title="NEW_LECTURE.MD">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/15 pb-3">
              <div>
                <p className="font-pixel text-xs text-title">CREATE A NEW LECTURE</p>
                <p className="mt-0.5 text-sm text-ink/75">
                  Start with a template or write your notes below. After saving, this lecture opens right here so you can add problems, resources, and a student review link.
                </p>
              </div>
              {lectures.length > 0 && (
                <button type="button" onClick={() => setCreating(false)} className="chip cursor-pointer">
                  ← BACK TO LECTURES
                </button>
              )}
            </div>
            <ItemForm
              key="create-lecture"
              track={track}
              trackName={trackName}
              semester={semester}
              lockKind="lecture"
              studentReach={studentReach}
              discordInviteUrl={discordInviteUrl}
              defaultKind="lecture"
              defaultStatus="draft"
              savedTemplates={savedTemplates}
              discord={hasDiscord}
              onCreated={(newId) => {
                setCreating(false);
                setSelectedId(newId);
                setSubTab("details");
              }}
            />
          </div>
        </Window>
      ) : active ? (
        <Window title={`LECTURE #${active.number} · ${active.title.toUpperCase()}`}>
          <div className="space-y-5">
            {/* Interactive Status Switcher + Quick Actions */}
            <div className="space-y-3 border-b-2 border-line/15 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-term text-lg text-ink/75">{active.whenLabel}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/training/${track}/lecture/${active.id}`} className="chip">
                    PREVIEW ▶
                  </Link>
                  <form action={deleteItem}>
                    <input type="hidden" name="track" value={track} />
                    <input type="hidden" name="semester" value={semester} />
                    <input type="hidden" name="id" value={active.id} />
                    <ConfirmSubmit message={`Delete "${active.title}" and all its problems?`}>DELETE</ConfirmSubmit>
                  </form>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                {(
                  [
                    { id: "draft", label: "📝 DRAFT", cls: "bg-beige text-ink", desc: "Hidden from students" },
                    { id: "live", label: "● LIVE NOW", cls: "bg-signal text-white", desc: "Highlighted for follow-along" },
                    {
                      id: "published",
                      label: hasDiscord && !active.announced ? "✓ PUBLISH & DISCORD" : "✓ PUBLISHED",
                      cls: "bg-phosphor text-ink",
                      desc: "Visible to all members",
                    },
                  ] as const
                ).map((st) => {
                  const isCurrent = active.status === st.id;
                  const willAnnounceDiscord = st.id === "published" && hasDiscord && !active.announced;
                  const copy = confirmLectureStatus({
                    lectureTitle: active.title,
                    next: st.id,
                    willAnnounceDiscord,
                  });
                  return (
                    <form key={st.id} action={setLectureStatus}>
                      <input type="hidden" name="track" value={track} />
                      <input type="hidden" name="semester" value={semester} />
                      <input type="hidden" name="id" value={active.id} />
                      <input type="hidden" name="status" value={st.id} />
                      {willAnnounceDiscord && <input type="hidden" name="announce" value="1" />}
                      <ConfirmButton
                        title={copy.title}
                        message={copy.message}
                        confirmLabel={copy.confirmLabel}
                        danger={copy.danger}
                        disabled={isCurrent}
                        ariaPressed={isCurrent}
                        className={`w-full border-2 border-line px-3 py-2 text-left transition-all focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                          isCurrent
                            ? `cursor-default ${st.cls} shadow-[3px_3px_0_0_var(--color-shadow)]`
                            : "cursor-pointer bg-surface opacity-75 hover:bg-beige hover:opacity-100"
                        }`}
                      >
                        <span className="block font-pixel text-[8px]">{st.label}</span>
                        <span className={`mt-0.5 block text-xs ${isCurrent && st.id === "live" ? "text-white/90" : "text-ink/75"}`}>
                          {st.desc}
                        </span>
                      </ConfirmButton>
                    </form>
                  );
                })}
              </div>
            </div>

            {/* 4 Focused Sub-tabs */}
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lecture editor sections">
              {(
                [
                  { id: "details", label: "✎ Details & Notes" },
                  { id: "problems", label: `⚡ Problems (${active.problems.length})` },
                  { id: "resources", label: `🔗 Resources (${active.attachedResources.length})` },
                  { id: "reviews", label: active.reviewUrl ? "⭐ Reviews · Linked" : "⭐ Reviews" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={subTab === t.id}
                  onClick={() => setSubTab(t.id)}
                  className={`cursor-pointer border-2 border-line px-3.5 py-1.5 text-sm font-semibold ${
                    subTab === t.id ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Sub-tab 1: Details & Notes (NO Review URL clutter) */}
            {subTab === "details" && (
              <div className="pt-1">
                <ItemForm
                  key={active.id}
                  track={track}
                  trackName={trackName}
                  semester={semester}
                  lockKind="lecture"
                  savedTemplates={savedTemplates}
                  discord={false}
                  studentReach={studentReach}
                  discordInviteUrl={discordInviteUrl}
                  initial={active.initial}
                />
              </div>
            )}

            {/* Sub-tab 2: Drag-and-Drop In-Class & Training Problems */}
            {subTab === "problems" && (
              <LectureProblemsEditor
                key={`probs-${active.id}`}
                track={track}
                semester={semester}
                itemId={active.id}
                problems={active.problems}
              />
            )}

            {/* Sub-tab 3: Attached Resources */}
            {subTab === "resources" && (
              <div className="space-y-5 pt-1">
                {active.attachedResources.length > 0 ? (
                  <ul className="space-y-2">
                    {active.attachedResources.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3 py-2 text-sm">
                        <span className="min-w-0 flex-1 font-semibold">
                          {r.category && (
                            <span className="mr-2 inline-block border border-line bg-sky/60 px-1.5 py-0.5 font-pixel text-[7px]">
                              {r.category.toUpperCase()}
                            </span>
                          )}
                          {r.title}
                        </span>
                        <form action={assignResourceToLecture}>
                          <input type="hidden" name="track" value={track} />
                          <input type="hidden" name="semester" value={semester} />
                          <input type="hidden" name="resourceId" value={r.id} />
                          <input type="hidden" name="lectureId" value="" />
                          <button type="submit" className="chip cursor-pointer">DETACH</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-term text-lg text-ink/70">&gt; no resources attached to this lecture yet.</p>
                )}

                {attachable.length > 0 && (
                  <form action={assignResourceToLecture} className="flex flex-wrap items-end gap-2.5 border-t-2 border-line/15 pt-4">
                    <input type="hidden" name="track" value={track} />
                    <input type="hidden" name="semester" value={semester} />
                    <input type="hidden" name="lectureId" value={active.id} />
                    <div className="min-w-48 flex-1">
                      <label className="label block" htmlFor={`attach-${active.id}`}>Attach existing track resource</label>
                      <select id={`attach-${active.id}`} name="resourceId" className="field mt-1">
                        {attachable.map((r) => (
                          <option key={r.id} value={r.id}>{r.title}</option>
                        ))}
                      </select>
                    </div>
                    <button type="submit" className="btn btn-ghost">+ ATTACH</button>
                  </form>
                )}

                <div className="border-t-2 border-line/15 pt-4">
                  <p className="mb-3 font-pixel text-[9px] text-title">+ CREATE NEW RESOURCE FOR THIS LECTURE</p>
                  <ItemForm
                    key={`res-${active.id}`}
                    track={track}
                    trackName={trackName}
                    semester={semester}
                    defaultKind="resource"
                    defaultStatus="published"
                    lockedLectureId={active.id}
                    savedTemplates={savedTemplates}
                    discord={false}
                    studentReach={studentReach}
                    discordInviteUrl={discordInviteUrl}
                  />
                </div>
              </div>
            )}

            {/* Sub-tab 4: Anonymous Student Reviews (Student-only, NO manual score entry) */}
            {subTab === "reviews" && (
              <div className="space-y-5 pt-1">
                <div className="border-2 border-line bg-beige/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="font-pixel text-[9px] text-title">ANONYMOUS STUDENT REVIEWS</p>
                      <p className="text-sm text-ink/80">
                        Reviews are submitted anonymously by students on PXL Reviews. Attach the lecture&apos;s review link below so students see a 1-click &ldquo;Rate Lecture&rdquo; button on the lecture page.
                      </p>
                    </div>
                    <a href={`${REVIEWS_BASE}/trainer`} target="_blank" rel="noreferrer noopener" className="btn btn-ghost shrink-0 px-3 py-1.5 text-xs">
                      VIEW STUDENT RESULTS ↗
                    </a>
                  </div>

                  {active.reviewUrl && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3 py-2">
                      <a href={active.reviewUrl} target="_blank" rel="noreferrer noopener" className="min-w-0 flex-1 truncate font-mono text-xs text-acm-dark underline">
                        {active.reviewUrl}
                      </a>
                      <CopyButton text={active.reviewUrl} label="COPY STUDENT LINK" />
                    </div>
                  )}
                </div>

                {active.reviewSummary && (
                  <div className="space-y-2">
                    <p className="font-pixel text-[8px] text-ink/70">STUDENT REVIEW RESULTS</p>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                      <div className="border-2 border-line bg-surface p-2.5 text-center">
                        <p className="font-pixel text-[7px] text-ink/70">RESPONSES</p>
                        <p className="mt-1 font-pixel text-sm text-title">{active.reviewSummary.responses}</p>
                      </div>
                      <div className="border-2 border-line bg-phosphor/30 p-2.5 text-center">
                        <p className="font-pixel text-[7px] text-ink/70">OVERALL</p>
                        <p className="mt-1 font-pixel text-sm text-title">{active.reviewSummary.overall ?? "—"}</p>
                      </div>
                      <div className="border-2 border-line bg-surface p-2.5 text-center">
                        <p className="font-pixel text-[7px] text-ink/70">CLARITY</p>
                        <p className="mt-1 font-pixel text-sm text-title">{active.reviewSummary.clarity ?? "—"}</p>
                      </div>
                      <div className="border-2 border-line bg-surface p-2.5 text-center">
                        <p className="font-pixel text-[7px] text-ink/70">PACE</p>
                        <p className="mt-1 font-pixel text-sm text-title">{active.reviewSummary.pace ?? "—"}</p>
                      </div>
                      <div className="border-2 border-line bg-surface p-2.5 text-center">
                        <p className="font-pixel text-[7px] text-ink/70">INTERACTIVE</p>
                        <p className="mt-1 font-pixel text-sm text-title">{active.reviewSummary.interactivity ?? "—"}</p>
                      </div>
                    </div>
                  </div>
                )}

                <div className="border-t-2 border-line/15 pt-4">
                  <ReviewLinkForm
                    key={`rev-link-${active.id}`}
                    track={track}
                    semester={semester}
                    itemId={active.id}
                    initialUrl={active.reviewUrl}
                  />
                </div>
              </div>
            )}
          </div>
        </Window>
      ) : null}
    </div>
  );
}
