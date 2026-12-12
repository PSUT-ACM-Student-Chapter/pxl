import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { dayMonthFmt, weekdayTimeFmt } from "@/components/format";
import { ReminderRuleForm } from "@/components/ReminderRuleForm";
import { Tabs, type TabLink } from "@/components/Tabs";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { getNotifyConfig, previewAudienceReach } from "@/lib/notify";
import { getReminderRulesForScope } from "@/lib/reminders";
import { rankInk } from "@/lib/scoring";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { linksText, toAmmanInput } from "@/lib/track-input";
import {
  canManage,
  getTrack,
  homeworkMatrix,
  pastTrackSemesters,
  problemsForItems,
  roster,
  sortLectures,
  sortResources,
  templatesForTrainer,
  trackContent,
  trackDashboardStats,
  type TrackItem,
} from "@/lib/tracks";
import { deleteItem, moveItem, removeStudent } from "../../actions";
import { CloneSemesterForm, ConfirmSubmit, ItemForm, StudentsForm, type ItemInitial } from "../../forms";
import { LectureWorkspace, type ManagedLecture } from "./LectureWorkspace";
import { SortableManageList } from "./SortableManageList";

export const metadata: Metadata = { title: "Trainer panel · PXL Arena" };

const REVIEWS_BASE = (process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com").replace(/\/+$/, "");

type ManageTab = "dashboard" | "lectures" | "resources" | "students" | "archive";

function toInitial(it: TrackItem): ItemInitial {
  return {
    id: it.id,
    kind: it.kind,
    status: it.status,
    position: it.position,
    title: it.title,
    body: it.body ?? "",
    prepNotes: it.prepNotes ?? "",
    topics: it.topics.join(", "),
    category: it.category ?? "",
    evergreen: it.evergreen,
    lectureId: it.lectureId ?? "",
    liveCodeUrl: it.liveCodeUrl ?? "",
    lectureCat: it.lectureCat ?? "",
    reviewUrl: it.reviewUrl ?? "",
    links: linksText(it.links),
    when: it.happensAt ? toAmmanInput(it.happensAt) : "",
    pinned: it.pinned,
  };
}

/** 5-tab Unified Trainer Panel: Dashboard, Unified Lectures Workspace, Resources, Students, Past Semesters Archive. */
export default async function ManagePage({ params, searchParams }: PageProps<"/training/[track]/manage">) {
  const me = await requireUser();
  const track = await getTrack((await params).track);
  const sp = await searchParams;
  const semester = await semesterFor(sp.semester);
  if (!track || !(await canManage(me, track.slug, semester))) notFound();

  const rawTab = typeof sp.tab === "string" ? sp.tab : "dashboard";
  const tab: ManageTab =
    rawTab === "lectures" || rawTab === "plan"
      ? "lectures"
      : rawTab === "resources" || rawTab === "students" || rawTab === "archive"
        ? rawTab
        : "dashboard";
  const initialLectureId = typeof sp.lecture === "string" ? sp.lecture : undefined;
  const startCreating = sp.new === "1";
  const rawSub = typeof sp.sub === "string" ? sp.sub : undefined;
  const initialSubTab =
    rawSub === "details" || rawSub === "problems" || rawSub === "resources" || rawSub === "reviews" ? rawSub : undefined;
  const q = semesterQuery(semester);
  const tabHref = (t: ManageTab) => `/training/${track.slug}/manage?tab=${t}${q.replace("?", "&")}`;
  const newLectureHref = `/training/${track.slug}/manage?tab=lectures&new=1${q.replace("?", "&")}`;

  const [content, students, pastSemesters, savedTemplates, trackReminderRules, notifyGlobal] = await Promise.all([
    trackContent(track.slug, semester.id, { includeDrafts: true }),
    roster(track.slug, semester.id),
    pastTrackSemesters(track.slug, semester.id),
    templatesForTrainer(me.id, me.isAdmin),
    tab === "dashboard" && semester.isCurrent ? getReminderRulesForScope(track.slug) : null,
    getNotifyConfig(),
  ]);
  const studentReach =
    semester.isCurrent && (tab === "lectures" || tab === "resources") && students.length
      ? await previewAudienceReach(
          students.map((s) => s.id).filter((id) => id !== me.id),
          { category: "training", trackSlug: track.slug },
        )
      : { total: 0, inApp: 0, discord: 0, emailBackup: 0 };

  const rawArchiveSlug = typeof sp.from === "string" ? sp.from : undefined;
  const archiveSem =
    tab === "archive"
      ? pastSemesters.find((s) => s.slug === rawArchiveSlug) ?? pastSemesters[0] ?? null
      : null;
  const archiveContent = archiveSem ? await trackContent(track.slug, archiveSem.id, { includeDrafts: true }) : null;
  const archiveLectures = archiveContent ? sortLectures(archiveContent.lectures, track.sortMode) : [];
  const archiveProbs = archiveLectures.length ? await problemsForItems(archiveLectures.map((l) => l.id)) : [];
  const archiveProbCounts = new Map<string, number>();
  for (const p of archiveProbs) archiveProbCounts.set(p.itemId, (archiveProbCounts.get(p.itemId) ?? 0) + 1);

  const orderedLectures = sortLectures(content.lectures, track.sortMode);
  const number = new Map(orderedLectures.map((l, i) => [l.id, i + 1]));
  const lectureOptions = orderedLectures.map((l, i) => ({ id: l.id, number: i + 1, title: l.title }));

  const studentIds = students.map((s) => s.id);
  const [allProblems, matrix] = await Promise.all([
    problemsForItems(orderedLectures.map((l) => l.id)),
    homeworkMatrix(track.slug, semester.id, studentIds),
  ]);
  const dash = await trackDashboardStats(orderedLectures, allProblems, studentIds);

  const probsByLecture = new Map<string, typeof allProblems>();
  for (const p of allProblems) {
    const arr = probsByLecture.get(p.itemId) ?? [];
    arr.push(p);
    probsByLecture.set(p.itemId, arr);
  }

  const editableResources = sortResources(
    content.resources.filter((r) => r.semesterId === semester.id),
    track.sortMode,
  );
  const resourcesByLecture = new Map<string, typeof editableResources>();
  for (const r of editableResources) {
    if (!r.lectureId) continue;
    const arr = resourcesByLecture.get(r.lectureId) ?? [];
    arr.push(r);
    resourcesByLecture.set(r.lectureId, arr);
  }

  const otherItems = [...content.announcements, ...editableResources];
  const activeStudents = students.filter((s) => s.week > 0).length;
  const quietStudents = students.filter((s) => s.week === 0);
  const hasDiscord = semester.isCurrent && Boolean(track.discordChannelId);

  const managedLectures: ManagedLecture[] = orderedLectures.map((l) => ({
    id: l.id,
    number: number.get(l.id)!,
    title: l.title,
    status: l.status,
    whenLabel: l.happensAt ? weekdayTimeFmt.format(l.happensAt) : "unscheduled",
    sortDate: (l.happensAt ?? l.createdAt).getTime(),
    sortUpdated: l.updatedAt.getTime(),
    announced: Boolean(l.announcedAt),
    reviewUrl: l.reviewUrl,
    reviewSummary: l.reviewSummary ?? null,
    initial: toInitial(l),
    problems: probsByLecture.get(l.id) ?? [],
    attachedResources: (resourcesByLecture.get(l.id) ?? []).map((r) => ({ id: r.id, title: r.title, category: r.category })),
  }));

  const tabs: TabLink[] = [
    { href: tabHref("dashboard"), icon: "📊", label: "DASHBOARD", current: tab === "dashboard" },
    {
      href: tabHref("lectures"),
      icon: "📚",
      label: "LECTURES",
      current: tab === "lectures",
      count: orderedLectures.length,
      live: orderedLectures.some((l) => l.status === "live"),
    },
    { href: tabHref("resources"), icon: "🔗", label: "RESOURCES", current: tab === "resources", count: otherItems.length },
    { href: tabHref("students"), icon: "👥", label: "STUDENTS", current: tab === "students", count: students.length },
    { href: tabHref("archive"), icon: "🗂", label: "ARCHIVE", current: tab === "archive", count: pastSemesters.length },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-term text-lg text-ink/70">
            <Link href={`/training${q}`} className="hover:underline">TRAINING · {semester.name.toUpperCase()}</Link> /{" "}
            <Link href={`/training/${track.slug}${q}`} className="hover:underline">{track.name.toUpperCase()}</Link> /
          </p>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
            {semester.isCurrent ? "TRAINER PANEL" : `ARCHIVE · ${semester.name.toUpperCase()}`}
          </h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; monitor student engagement and manage lectures, problems, and resources for {track.name}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link href={newLectureHref} className="btn">
            + NEW LECTURE
          </Link>
          <Link href={`/training/${track.slug}${q}`} className="btn btn-ghost">
            VIEW AS A MEMBER ▶
          </Link>
        </div>
      </div>

      <Tabs label="Trainer panel sections" tabs={tabs} tour="trainer-tabs" wrap />

      {/* TAB 1: TEACHER DASHBOARD */}
      {tab === "dashboard" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="border-[3px] border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <p className="font-pixel text-[8px] text-ink/70">ACTIVE THIS WEEK</p>
              <p className="mt-2 font-pixel text-xl text-title">
                {activeStudents}/{students.length}
              </p>
              <p className="mt-1 font-term text-base text-ink/75">
                {students.length ? `${Math.round((activeStudents / students.length) * 100)}% solved in last 7d` : "no students enrolled yet"}
              </p>
            </div>
            <div className="border-[3px] border-line bg-phosphor/20 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <p className="font-pixel text-[8px] text-ink/70">TRAINING SOLVE RATE</p>
              <p className="mt-2 font-pixel text-xl text-title">{dash.avgSolvePct}%</p>
              <p className="mt-1 font-term text-base text-ink/75">across {allProblems.length} track problem{allProblems.length === 1 ? "" : "s"}</p>
            </div>
            <div className="border-[3px] border-line bg-sky/20 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <p className="font-pixel text-[8px] text-ink/70">LECTURES FINISHED</p>
              <p className="mt-2 font-pixel text-xl text-title">{dash.avgFinishPct}%</p>
              <p className="mt-1 font-term text-base text-ink/75">students marking lectures done</p>
            </div>
            <div className="border-[3px] border-line bg-amber/20 p-4 shadow-[3px_3px_0_0_var(--color-shadow)]">
              <div className="flex items-center justify-between gap-2">
                <p className="font-pixel text-[8px] text-ink/70">STUDENT REVIEWS</p>
                <a href={`${REVIEWS_BASE}/trainer`} target="_blank" rel="noreferrer noopener" className="font-pixel text-[7px] text-acm-dark underline">
                  PORTAL ↗
                </a>
              </div>
              <p className="mt-2 font-pixel text-xl text-title">
                {orderedLectures.filter((l) => Boolean(l.reviewUrl)).length}/{orderedLectures.length}
              </p>
              <p className="mt-1 font-term text-base text-ink/75">
                {orderedLectures.some((l) => Boolean(l.reviewUrl))
                  ? "lectures with active review link"
                  : "no review links attached yet"}
              </p>
            </div>
          </div>

          {semester.isCurrent && trackReminderRules && (
            <Window title="SMART_REMINDERS.AUTO" tour="trainer-reminders">
              <div className="space-y-3">
                <p className="text-sm text-ink/80">
                  Automatically nudge enrolled students who haven&apos;t finished the latest published lecture&apos;s problem set (cooldown-protected so nobody gets spammed).
                </p>
                <ReminderRuleForm
                  kind="track_lecture_incomplete"
                  scopeId={track.slug}
                  initial={trackReminderRules.get("track_lecture_incomplete")}
                />
              </div>
            </Window>
          )}

          {/* Per-Lecture Health Table + Create Lecture CTA */}
          <Window title={`LECTURE_HEALTH (${dash.lectures.length})`} tour="trainer-health">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-term text-lg text-ink/75">
                  &gt; track completion, problem solve rates, and student review status for each lecture.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link href={newLectureHref} className="btn px-3.5 py-1.5 text-xs">
                    + NEW LECTURE
                  </Link>
                  <a href={`${REVIEWS_BASE}/trainer`} target="_blank" rel="noreferrer noopener" className="btn btn-ghost px-3.5 py-1.5 text-xs">
                    ⭐ PXL REVIEWS ↗
                  </a>
                  <Link href={tabHref("lectures")} className="btn btn-ghost px-3.5 py-1.5 text-xs">
                    OPEN WORKSPACE ▶
                  </Link>
                </div>
              </div>

              {dash.lectures.length === 0 ? (
                <p className="border-2 border-line bg-beige/25 p-4 font-term text-xl text-ink/75">
                  &gt; no lectures yet. Click <strong>+ NEW LECTURE</strong> above to open the lecture workspace.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[40rem] text-sm">
                    <thead>
                      <tr className="text-left font-pixel text-[8px] text-ink/70">
                        <th className="py-2 pr-3">LECTURE</th>
                        <th className="py-2 pr-3 text-right">FINISHED</th>
                        <th className="py-2 pr-3 text-right">SOLVE AVG</th>
                        <th className="py-2 pr-3">LEAST SOLVED PROBLEM</th>
                        <th className="py-2 pr-3">REVIEWS</th>
                        <th className="py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y-2 divide-ink/10">
                      {dash.lectures.map((l) => {
                        const raw = orderedLectures.find((x) => x.id === l.id);
                        const hasReview = Boolean(raw?.reviewUrl);
                        return (
                          <tr key={l.id}>
                            <td className="py-2.5 pr-3 font-semibold">
                              <span className="mr-2 font-pixel text-[8px] text-ink/60">#{l.number}</span>
                              {l.title}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-term text-lg">
                              {students.length ? `${l.finishedCount}/${students.length}` : "—"}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-term text-lg">
                              {l.solvePct !== null ? `${l.solvePct}%` : "—"}
                            </td>
                            <td className="max-w-[14rem] truncate py-2.5 pr-3 text-xs text-ink/80">
                              {l.hardest ? `${l.hardest.title} (${l.hardest.solved}/${students.length})` : "—"}
                            </td>
                            <td className="py-2.5 pr-3">
                              {hasReview ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="inline-block border border-line bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px]">
                                    {l.reviewOverall ? `⭐ ${l.reviewOverall}` : "✓ LINKED"}
                                  </span>
                                  <a
                                    href={`${REVIEWS_BASE}/trainer`}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="text-xs font-semibold text-acm-dark hover:underline"
                                  >
                                    Results ↗
                                  </a>
                                </div>
                              ) : (
                                <Link
                                  href={`/training/${track.slug}/manage?tab=lectures&lecture=${l.id}&sub=reviews${q.replace("?", "&")}`}
                                  className="text-xs font-semibold text-ink/70 hover:text-title hover:underline"
                                >
                                  + Add review link
                                </Link>
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              <Link href={`/training/${track.slug}/manage?tab=lectures&lecture=${l.id}${q.replace("?", "&")}`} className="chip">
                                OPEN WORKSPACE ▶
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Window>

          {/* Quiet Students (Needs Attention) */}
          {quietStudents.length > 0 && (
            <Window title={`NEEDS_ATTENTION · ${quietStudents.length} QUIET THIS WEEK`}>
              <p className="mb-3 font-term text-lg text-ink/75">
                &gt; enrolled students with 0 solves in the last 7 days — good candidates for a quick check-in.
              </p>
              <div className="flex flex-wrap gap-2">
                {quietStudents.map((s) => (
                  <Link
                    key={s.id}
                    href={`/u/${encodeURIComponent(s.handle ?? "")}`}
                    className="border-2 border-line bg-signal/10 px-2.5 py-1.5 text-xs font-semibold hover:bg-signal/20"
                  >
                    <span style={{ color: rankInk(s.rating) }}>{s.handle}</span>
                    <span className="ml-1.5 text-ink/65">· last: {s.last ? dayMonthFmt.format(s.last) : "never"}</span>
                  </Link>
                ))}
              </div>
            </Window>
          )}
        </div>
      )}

      {/* TAB 2: UNIFIED MASTER-DETAIL LECTURE WORKSPACE (Create + Reorder + Edit + Problems + Resources + Reviews) */}
      {tab === "lectures" && (
        <div data-tour="trainer-lectures">
          <LectureWorkspace
            track={track.slug}
            trackName={track.name}
            semester={semester.slug}
            sortMode={track.sortMode}
            hasDiscord={hasDiscord}
            studentReach={studentReach}
            discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
            lectures={managedLectures}
            allResources={editableResources.map((r) => ({ id: r.id, title: r.title, lectureId: r.lectureId }))}
            pastSemesters={pastSemesters}
            savedTemplates={savedTemplates}
            initialLectureId={initialLectureId}
            initialSubTab={initialSubTab}
            startCreating={startCreating}
          />
        </div>
      )}

      {/* TAB 3: SEARCHABLE & DRAGGABLE RESOURCES & ANNOUNCEMENTS */}
      {tab === "resources" && (
        <div className="space-y-6">
          <details open={otherItems.length === 0} className="border-2 border-line bg-surface p-4">
            <summary className="cursor-pointer font-pixel text-[10px] text-title">+ NEW RESOURCE OR ANNOUNCEMENT</summary>
            <div className="mt-4">
              <ItemForm
                track={track.slug}
                trackName={track.name}
                semester={semester.slug}
                defaultKind="resource"
                defaultStatus="published"
                lectures={lectureOptions}
                savedTemplates={savedTemplates}
                discord={hasDiscord}
                studentReach={studentReach}
                discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
              />
            </div>
          </details>

          <SortableManageList
            track={track.slug}
            semester={semester.slug}
            kind="resource"
            title="RESOURCES_AND_ANNOUNCEMENTS.DIR"
            empty="no resources or announcements yet."
            label="Search resources and announcements"
            placeholder="Search by title, category, topic…"
            filters={[
              { id: "kind:resource", label: "Resources", count: editableResources.length },
              { id: "kind:announcement", label: "Announcements", count: content.announcements.length },
              ...(editableResources.some((r) => r.evergreen)
                ? [{ id: "evergreen", label: "Evergreen", count: editableResources.filter((r) => r.evergreen).length }]
                : []),
            ].filter((f) => f.count > 0)}
            sortOptions={[
              { id: "default", label: "Manual Order" },
              { id: "updated_desc", label: "Last Modified" },
              { id: "date_desc", label: "Newest Added" },
              { id: "title_asc", label: "Title (A–Z)" },
            ]}
            items={otherItems.map((it) => {
              const assignedNum = it.lectureId ? number.get(it.lectureId) : undefined;
              const resIdx = it.kind === "resource" ? editableResources.findIndex((r) => r.id === it.id) : -1;
              return {
                id: it.id,
                draggable: it.kind === "resource",
                text: `${it.title} ${it.kind} ${it.category ?? ""} ${it.topics.join(" ")}`.toLowerCase(),
                tags: [`kind:${it.kind}`, ...(it.evergreen ? ["evergreen"] : [])],
                sortDate: it.createdAt.getTime(),
                sortUpdated: it.updatedAt.getTime(),
                sortTitle: it.title,
                node: (
                  <div id={`item-${it.id}`} className="scroll-mt-24 space-y-2 px-2 py-3">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {it.kind === "resource" && resIdx >= 0 && (
                        <div className="flex shrink-0 items-center gap-1">
                          <form action={moveItem}>
                            <input type="hidden" name="track" value={track.slug} />
                            <input type="hidden" name="semester" value={semester.slug} />
                            <input type="hidden" name="id" value={it.id} />
                            <input type="hidden" name="dir" value="up" />
                            <button
                              type="submit"
                              disabled={resIdx === 0}
                              title="Move resource up"
                              className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              ↑
                            </button>
                          </form>
                          <form action={moveItem}>
                            <input type="hidden" name="track" value={track.slug} />
                            <input type="hidden" name="semester" value={semester.slug} />
                            <input type="hidden" name="id" value={it.id} />
                            <input type="hidden" name="dir" value="down" />
                            <button
                              type="submit"
                              disabled={resIdx === editableResources.length - 1}
                              title="Move resource down"
                              className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              ↓
                            </button>
                          </form>
                        </div>
                      )}
                      <span className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${it.kind === "resource" ? "bg-phosphor" : "bg-amber"}`}>
                        {it.kind.toUpperCase()}
                      </span>
                      {assignedNum && (
                        <span className="inline-block border-2 border-line bg-sky/70 px-1.5 py-0.5 font-pixel text-[8px]">
                          L#{assignedNum}
                        </span>
                      )}
                      {it.evergreen && (
                        <span className="inline-block border-2 border-line bg-sky px-1.5 py-0.5 font-pixel text-[8px]">EVERGREEN</span>
                      )}
                      <span className="min-w-0 flex-1 font-semibold">
                        {it.pinned && "📌 "}
                        {it.title}
                      </span>
                      <span className="font-term text-base text-ink/70">
                        {it.links.length} link{it.links.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-start gap-2">
                      <details className="min-w-0 flex-1">
                        <summary className="chip cursor-pointer">✎ EDIT</summary>
                        <div className="mt-2.5 border-2 border-line bg-surface p-3.5">
                          <ItemForm
                            track={track.slug}
                            trackName={track.name}
                            semester={semester.slug}
                            lectures={lectureOptions}
                            savedTemplates={savedTemplates}
                            discord={false}
                            studentReach={studentReach}
                            discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
                            initial={toInitial(it)}
                          />
                        </div>
                      </details>
                      <form action={deleteItem}>
                        <input type="hidden" name="track" value={track.slug} />
                        <input type="hidden" name="semester" value={semester.slug} />
                        <input type="hidden" name="id" value={it.id} />
                        <ConfirmSubmit message={`Delete "${it.title}"?`}>DELETE</ConfirmSubmit>
                      </form>
                    </div>
                  </div>
                ),
              };
            })}
          />
        </div>
      )}

      {/* TAB 4: STUDENTS & TRAINING PROGRESS MATRIX */}
      {tab === "students" && (
        <div className="space-y-6">
          <Window title={`STUDENTS (${students.length})`} tour="trainer-students">
            <div className="space-y-4">
              <StudentsForm track={track.slug} semester={semester.slug} />
              {students.length > 0 && (
                <>
                  <p className="font-term text-lg text-ink/75">
                    &gt; {activeStudents} of {students.length} solved something in the last 7 days.
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[34rem] text-sm">
                      <thead>
                        <tr className="text-left font-pixel text-[8px] text-ink/70">
                          <th className="py-1.5 pr-2">STUDENT</th>
                          <th className="py-1.5 pr-2 text-right">RATING</th>
                          <th className="py-1.5 pr-2 text-right">7 DAYS</th>
                          <th className="py-1.5 pr-2 text-right">30 DAYS</th>
                          <th className="py-1.5 pr-2 text-right">TOTAL</th>
                          <th className="py-1.5 pr-2">LAST SOLVE</th>
                          <th className="py-1.5" />
                        </tr>
                      </thead>
                      <tbody className="divide-y-2 divide-ink/10">
                        {students.map((s) => (
                          <tr key={s.id} className={s.week === 0 ? "bg-signal/5" : ""}>
                            <td className="max-w-0 truncate py-2 pr-2">
                              <Link href={`/u/${encodeURIComponent(s.handle ?? "")}`} className="font-semibold hover:underline" style={{ color: rankInk(s.rating) }}>
                                {s.handle}
                              </Link>
                              <span className="block truncate text-xs text-ink/70">{s.name}</span>
                            </td>
                            <td className="py-2 pr-2 text-right font-term text-lg">{s.rating ?? "—"}</td>
                            <td className={`py-2 pr-2 text-right font-term text-lg ${s.week === 0 ? "text-signal" : ""}`}>{s.week}</td>
                            <td className="py-2 pr-2 text-right font-term text-lg">{s.month}</td>
                            <td className="py-2 pr-2 text-right font-term text-lg">{s.total}</td>
                            <td className="py-2 pr-2 font-term text-lg">{s.last ? dayMonthFmt.format(s.last) : "never"}</td>
                            <td className="py-2 text-right">
                              <form action={removeStudent}>
                                <input type="hidden" name="track" value={track.slug} />
                                <input type="hidden" name="semester" value={semester.slug} />
                                <input type="hidden" name="user" value={s.id} />
                                <ConfirmSubmit message={`Remove ${s.handle} from ${track.name}?`}>REMOVE</ConfirmSubmit>
                              </form>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </Window>

          {students.length > 0 && matrix.lectures.length > 0 && (
            <Window title={`TRAINING_PROGRESS · ${matrix.totalProblems} PROBLEMS`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead>
                    <tr className="text-left font-pixel text-[8px] text-ink/70">
                      <th className="py-1.5 pr-3">STUDENT</th>
                      {matrix.lectures.map((l) => (
                        <th key={l.id} title={l.title} className="px-2 py-1.5 text-center">
                          L#{l.number}
                          <span className="block font-term text-sm font-normal text-ink/60">/{l.total}</span>
                        </th>
                      ))}
                      <th className="py-1.5 pl-2 text-right">TOTAL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y-2 divide-ink/10">
                    {students.map((s) => {
                      const rec = matrix.solvedByStudent.get(s.id) ?? {};
                      const sum = Object.values(rec).reduce((a, b) => a + b, 0);
                      return (
                        <tr key={s.id}>
                          <td className="py-2 pr-3 font-semibold">
                            <Link href={`/u/${encodeURIComponent(s.handle ?? "")}`} className="hover:underline" style={{ color: rankInk(s.rating) }}>
                              {s.handle}
                            </Link>
                          </td>
                          {matrix.lectures.map((l) => {
                            const got = rec[l.id] ?? 0;
                            const cellBg = got >= l.total ? "bg-phosphor/40" : got > 0 ? "bg-sky/30" : "";
                            return (
                              <td key={l.id} className={`px-2 py-2 text-center font-term text-lg ${cellBg}`}>
                                {got}/{l.total}
                              </td>
                            );
                          })}
                          <td className="py-2 pl-2 text-right font-term text-lg font-semibold">
                            {sum}/{matrix.totalProblems}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Window>
          )}
        </div>
      )}

      {/* TAB 5: PAST SEMESTERS ARCHIVE (Browse & reuse previous semesters' lectures & problems) */}
      {tab === "archive" && (
        <div className="space-y-6">
          {pastSemesters.length === 0 ? (
            <Window title="PAST_SEMESTERS.ARC" tour="trainer-archive">
              <p className="font-term text-xl text-ink/75">
                &gt; no previous semesters with lectures for {track.name} yet. Once a semester finishes, its lectures, notes, and problem sets will automatically appear here for trainers to reference or clone into future semesters.
              </p>
            </Window>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-pixel text-[8px] text-ink/70">SEMESTER ARCHIVE:</span>
                  {pastSemesters.map((s) => (
                    <Link
                      key={s.id}
                      href={`/training/${track.slug}/manage?tab=archive&from=${encodeURIComponent(s.slug)}${q.replace("?", "&")}`}
                      className={`border-2 border-line px-3 py-1 text-xs font-semibold ${
                        archiveSem?.id === s.id ? "bg-acm text-white" : "bg-surface hover:bg-beige"
                      }`}
                    >
                      {s.name} ({s.lectures})
                    </Link>
                  ))}
                </div>
                {archiveSem && (
                  <Link href={`/training/${track.slug}?semester=${encodeURIComponent(archiveSem.slug)}`} className="chip">
                    OPEN FULL ARCHIVE PAGE ▶
                  </Link>
                )}
              </div>

              <Window title="CLONE_INTO_THIS_SEMESTER" tour="trainer-archive">
                <div className="space-y-2">
                  <p className="text-sm text-ink/80">
                    Copy all lectures and problem sets from a past semester into <strong>{semester.name}</strong> as drafts so you can tweak dates and notes before publishing.
                  </p>
                  <CloneSemesterForm track={track.slug} semester={semester.slug} past={pastSemesters} />
                </div>
              </Window>

              {archiveSem && (
                <Window title={`${archiveSem.name.toUpperCase()} · ${archiveLectures.length} LECTURE${archiveLectures.length === 1 ? "" : "S"}`}>
                  {archiveLectures.length === 0 ? (
                    <p className="font-term text-xl text-ink/70">&gt; no lectures recorded in {archiveSem.name}.</p>
                  ) : (
                    <ul className="divide-y-2 divide-ink/10">
                      {archiveLectures.map((l, idx) => {
                        const pCount = archiveProbCounts.get(l.id) ?? 0;
                        return (
                          <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-pixel text-[8px] text-ink/60">#{idx + 1}</span>
                                <span className="font-semibold">{l.title}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink/70">
                                <span>{weekdayTimeFmt.format(l.happensAt ?? l.createdAt)}</span>
                                <span>· {pCount} problem{pCount === 1 ? "" : "s"}</span>
                                {l.links.length > 0 && <span>· {l.links.length} link{l.links.length === 1 ? "" : "s"}</span>}
                                {l.topics.slice(0, 4).map((t) => (
                                  <span key={t} className="border border-line/40 bg-beige/60 px-1.5 py-0.5 font-term text-sm leading-none">
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <Link href={`/training/${track.slug}/lecture/${l.id}`} className="chip">
                              VIEW LECTURE ▶
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Window>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
