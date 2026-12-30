import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@pxl/ui/window";
import { PostHogTrackMount } from "@/components/PostHogTrackMount";
import { FocusModeShell } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { rankInk } from "@/lib/scoring";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { trackRank } from "@/lib/track-input";
import { canManage, finishedLectureIds, getTrack, myTrackSlugs, sortLectures, sortResources, trackContent, trackProgress, trackTrainingBoard, trainersOf } from "@/lib/tracks";
import { Item, LectureRow, searchText } from "../Item";
import { SearchSections, type FilterOption } from "../SearchSections";
import { TrackHeader } from "./TrackHeader";
import { TrackTabs } from "./TrackTabs";

export async function generateMetadata({ params }: PageProps<"/training/[track]">): Promise<Metadata> {
  const track = await getTrack((await params).track);
  return { title: `${track?.name ?? "Training"} · PXL Arena` };
}

/** One track: live banner, gamified XP/rank strip, announcements, then LECTURES / RESOURCES / LEADERBOARD tabs. */
export default async function TrackPage({ params, searchParams }: PageProps<"/training/[track]">) {
  const me = await requireUser();
  const track = await getTrack((await params).track);
  if (!track) notFound();
  const sp = await searchParams;
  const semester = await semesterFor(sp.semester);
  const q = semesterQuery(semester);
  const [content, trainers, mine, manage, now, progress, board] = await Promise.all([
    trackContent(track.slug, semester.id),
    trainersOf(semester.id, track.slug),
    myTrackSlugs(me.id, semester.id),
    canManage(me, track.slug, semester),
    serverNow(),
    trackProgress(me.id, track.slug, semester.id),
    trackTrainingBoard(track.slug, semester.id),
  ]);

  const doneSet = await finishedLectureIds(me.id, content.lectures.map((l) => l.id));
  const order = sortLectures(content.lectures, track.sortMode);
  const orderedResources = sortResources(content.resources, track.sortMode);
  const number = new Map(order.map((l, i) => [l.id, i + 1]));
  const live = order.filter((l) => l.status === "live");
  const upcoming = order.filter((l) => l.status !== "live" && l.happensAt && l.happensAt.getTime() > now);
  const past = (track.sortMode === "manual" ? order : [...order].reverse()).filter((l) => l.status !== "live" && !upcoming.includes(l));

  const lectureHref = (id: string) => `/training/${track.slug}/lecture/${id}`;
  const lectureTags = (l: (typeof content.lectures)[number]) => {
    const prog = progress.byLecture.get(l.id);
    const tags = l.topics.map((t) => `topic:${t}`);
    if (doneSet.has(l.id)) tags.push("state:finished");
    if (prog?.cleared) tags.push("state:cleared");
    else if (prog && prog.total > 0) tags.push("state:todo");
    if (l.status === "live" || (l.happensAt && l.happensAt.getTime() > now)) tags.push("state:upcoming");
    return tags;
  };
  const row = (l: (typeof content.lectures)[number]) => ({
    key: l.id,
    text: searchText(l, number.get(l.id)),
    tags: lectureTags(l),
    sortDate: (l.happensAt ?? l.createdAt).getTime(),
    sortUpdated: l.updatedAt.getTime(),
    sortTitle: l.title,
    node: (
      <LectureRow
        item={l}
        number={number.get(l.id)!}
        href={lectureHref(l.id)}
        now={now}
        progress={progress.byLecture.get(l.id)}
        finished={doneSet.has(l.id)}
        locked={!manage && (l.status === "scheduled" || (l.status !== "live" && Boolean(l.happensAt && l.happensAt.getTime() > now)))}
      />
    ),
  });

  // Build clickable filter chips for Lectures (status + top topics).
  const topicCounts = new Map<string, number>();
  for (const l of content.lectures) for (const t of l.topics) topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1);
  const topTopics = [...topicCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const lectureFilters: FilterOption[] = [
    ...(doneSet.size > 0 ? [{ id: "state:finished", label: "✓ Finished", count: doneSet.size }] : []),
    ...(progress.lecturesCleared > 0 ? [{ id: "state:cleared", label: "★ Cleared", count: progress.lecturesCleared }] : []),
    ...(progress.totalLecturesWithProblems - progress.lecturesCleared > 0
      ? [{ id: "state:todo", label: "In Progress", count: progress.totalLecturesWithProblems - progress.lecturesCleared }]
      : []),
    ...(upcoming.length + live.length > 0 ? [{ id: "state:upcoming", label: "Upcoming / Live", count: upcoming.length + live.length }] : []),
    ...topTopics.map(([t, c]) => ({ id: `topic:${t}`, label: `#${t}`, count: c })),
  ];

  // Build clickable filter chips for Resources (categories + evergreen).
  const catCounts = new Map<string, number>();
  let evergreenCount = 0;
  for (const r of orderedResources) {
    if (r.category) catCounts.set(r.category, (catCounts.get(r.category) ?? 0) + 1);
    if (r.evergreen) evergreenCount++;
  }
  const resourceFilters: FilterOption[] = [
    ...(evergreenCount > 0 ? [{ id: "evergreen", label: "Evergreen", count: evergreenCount }] : []),
    ...[...catCounts.entries()].map(([cat, c]) => ({ id: `cat:${cat}`, label: cat[0].toUpperCase() + cat.slice(1), count: c })),
  ];

  const pct = progress.total > 0 ? Math.round((progress.solved / progress.total) * 100) : 0;
  const rank = trackRank(progress.solved, progress.total);
  const initialTab = sp.tab === "resources" ? "resources" : sp.tab === "board" ? "board" : "lectures";

  const boardNode = board.leaders.length > 0 ? (
    <Window title={`TRAINING_BOARD · TOP ${board.leaders.length}`}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[26rem] text-sm">
          <thead>
            <tr className="text-left font-pixel text-[8px] text-ink/70">
              <th className="py-2 pr-2">#</th>
              <th className="py-2 pr-2">PLAYER</th>
              <th className="py-2 pr-2">RANK</th>
              <th className="py-2 pr-2 text-right">SOLVED</th>
              <th className="py-2 pr-2 text-right">CLEARED</th>
              <th className="py-2 text-right">XP</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-ink/10">
            {board.leaders.map((l, idx) => (
              <tr key={l.userId} className={l.userId === me.id ? "bg-sky/25" : ""}>
                <td className="py-2 pr-2 font-pixel text-[9px] text-ink/70">{idx + 1}</td>
                <td className="py-2 pr-2 font-semibold">
                  <Link href={`/u/${encodeURIComponent(l.handle)}`} className="hover:underline" style={{ color: rankInk(l.rating) }}>
                    {l.handle}
                  </Link>
                </td>
                <td className="py-2 pr-2">
                  <span className={`inline-block border border-line px-1.5 py-0.5 font-pixel text-[7px] ${l.rank.color}`}>
                    {l.rank.label}
                  </span>
                </td>
                <td className="py-2 pr-2 text-right font-term text-lg">
                  {l.solved}/{board.totalProblems}
                </td>
                <td className="py-2 pr-2 text-right font-term text-lg">★ {l.cleared}</td>
                <td className="py-2 text-right font-pixel text-[9px] text-acm-dark">⚡ {l.xp}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Window>
  ) : undefined;

  return (
    <div className="space-y-6">
      <PostHogTrackMount event="training_track_viewed" properties={{ track: track.slug }} />
      <div data-focus-hide="true" className="space-y-6">
        <TrackHeader track={track} semester={semester} q={q} trainers={trainers} mine={mine.includes(track.slug)} manage={manage} />

        {/* Live session follow-along banner */}
        {live.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-line bg-signal/15 px-4 py-3.5 shadow-[4px_4px_0_0_var(--color-shadow)]">
            <div className="min-w-0">
              <span className="inline-block border-2 border-line bg-signal px-1.5 py-0.5 font-pixel text-[8px] text-white">● LIVE SESSION</span>
              <p className="mt-1 font-semibold">
                Lecture #{number.get(l.id)}: {l.title}
              </p>
            </div>
            <Link href={lectureHref(l.id)} className="btn btn-danger">
              FOLLOW ALONG ▶
            </Link>
          </div>
        ))}

        {/* Gamified Track XP & Rank Banner */}
        {progress.total > 0 && (
          <div className="border-[3px] border-line bg-surface px-4 py-3.5 shadow-[3px_3px_0_0_var(--color-shadow)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[9px] ${rank.color}`}>
                  {rank.label}
                </span>
                <span className="font-pixel text-[10px] text-acm-dark">
                  ⚡ {progress.xpEarned} / {progress.xpPossible} XP
                </span>
              </div>
              <span className="font-term text-lg text-ink/80">
                {progress.solved}/{progress.total} solved ({pct}%) · ★ {progress.lecturesCleared}/{progress.totalLecturesWithProblems} cleared
              </span>
            </div>
            <div className="mt-2 h-3.5 w-full border-2 border-line bg-beige/40">
              <div className="h-full bg-phosphor transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        {content.announcements.length > 0 && (
          <Window title="ANNOUNCEMENTS.TXT">
            <div className="space-y-3">
              {content.announcements.slice(0, 5).map((a) => <Item key={a.id} item={a} author={a.author} now={now} />)}
            </div>
          </Window>
        )}
      </div>

      <FocusModeShell
        title={track.name}
        subtitle={`${semester.name} · Track syllabus & resources`}
        mode="practice"
        defaultFocused={false}
        showTimer={false}
      >
        <TrackTabs
          initial={initialTab}
          counts={{ lectures: content.lectures.length, resources: content.resources.length, board: board.leaders.length }}
          lectures={
            <SearchSections
              label={`Search ${track.name} lectures`}
              placeholder="Search lectures by title, topic, #3, slides…"
              filters={lectureFilters}
              sortOptions={[
                { id: "default", label: "Track Order" },
                { id: "date_desc", label: "Lecture Date (Newest)" },
                { id: "date_asc", label: "Lecture Date (Oldest)" },
                { id: "updated_desc", label: "Last Modified" },
                { id: "title_asc", label: "Title (A–Z)" },
              ]}
              sections={[
                ...(live.length ? [{ title: "LIVE_NOW.EXE", empty: "", items: live.map((l) => row(l)) }] : []),
                ...(upcoming.length ? [{ title: "UPCOMING.TXT", empty: "", items: upcoming.map((l) => row(l)) }] : []),
                {
                  title: upcoming.length || live.length ? "PAST_LECTURES.LOG" : "LECTURES.LOG",
                  empty:
                    upcoming.length || live.length
                      ? "no past lectures yet: the active one is above."
                      : semester.isCurrent
                        ? "no lectures here yet. the trainers will post them as the track goes."
                        : "no lectures were recorded for this track that semester.",
                  items: past.map((l) => row(l)),
                },
              ]}
            />
          }
          resources={
            <SearchSections
              label={`Search ${track.name} resources`}
              placeholder="Search resources: sheet, video, template, dp…"
              filters={resourceFilters}
              sortOptions={[
                { id: "default", label: "Track Order" },
                { id: "updated_desc", label: "Last Modified" },
                { id: "date_desc", label: "Newest Added" },
                { id: "title_asc", label: "Title (A–Z)" },
              ]}
              sections={[
                {
                  title: "RESOURCES.DIR",
                  layout: "grid",
                  empty: semester.isCurrent
                    ? "no resources yet. the trainers will add sheets, videos and templates here."
                    : "no resources were recorded for this track that semester.",
                  items: orderedResources.map((r) => ({
                    key: r.id,
                    text: searchText(r),
                    tags: [...(r.category ? [`cat:${r.category}`] : []), ...(r.evergreen ? ["evergreen"] : [])],
                    sortDate: r.createdAt.getTime(),
                    sortUpdated: r.updatedAt.getTime(),
                    sortTitle: r.title,
                    node: <Item item={r} now={now} />,
                  })),
                },
              ]}
            />
          }
          board={boardNode}
        />
      </FocusModeShell>
    </div>
  );
}
