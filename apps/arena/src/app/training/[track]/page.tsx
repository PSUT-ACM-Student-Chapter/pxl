import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Empty } from "@/components/Empty";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { canManage, getTrack, myTrackSlugs, trackContent, trainersOf } from "@/lib/tracks";
import { Item, LectureRow } from "../Item";
import { TrackHeader } from "./TrackHeader";

export async function generateMetadata({ params }: PageProps<"/training/[track]">): Promise<Metadata> {
  const track = await getTrack((await params).track);
  return { title: `${track?.name ?? "Training"} · PXL Arena` };
}

/** One track's lectures (and its announcements); resources have their own tab. Read-only for members. */
export default async function TrackPage({ params, searchParams }: PageProps<"/training/[track]">) {
  const me = await requireUser();
  const track = await getTrack((await params).track);
  if (!track) notFound();
  const semester = await semesterFor((await searchParams).semester);
  const q = semesterQuery(semester);
  const [content, trainers, mine, manage, now] = await Promise.all([
    trackContent(track.slug, semester.id),
    trainersOf(semester.id, track.slug),
    myTrackSlugs(me.id, semester.id),
    canManage(me, track.slug, semester),
    serverNow(),
  ]);
  const upcoming = content.lectures.filter((l) => l.happensAt && l.happensAt.getTime() > now).sort((a, b) => a.happensAt!.getTime() - b.happensAt!.getTime());
  const lectures = content.lectures.filter((l) => !upcoming.includes(l));
  // Lecture numbers in teaching order (oldest is #1).
  const order = [...content.lectures].sort((a, b) => (a.happensAt ?? a.createdAt).getTime() - (b.happensAt ?? b.createdAt).getTime());
  const number = new Map(order.map((l, i) => [l.id, i + 1]));
  const lectureHref = (id: string) => `/training/${track.slug}/lecture/${id}`;

  return (
    <div className="space-y-6">
      <TrackHeader track={track} semester={semester} q={q} trainers={trainers} mine={mine.includes(track.slug)} manage={manage} tab="lectures" counts={{ lectures: content.lectures.length, resources: content.resources.length }} />

      {content.announcements.length > 0 && (
        <Window title="ANNOUNCEMENTS.TXT">
          <div className="space-y-3">
            {content.announcements.slice(0, 5).map((a) => <Item key={a.id} item={a} author={a.author} now={now} />)}
          </div>
        </Window>
      )}

      {upcoming.length > 0 && (
        <Window title="UPCOMING.TXT">
          <ul className="divide-y-2 divide-ink/10">
            {upcoming.map((l) => <LectureRow key={l.id} item={l} number={number.get(l.id)!} href={lectureHref(l.id)} now={now} />)}
          </ul>
        </Window>
      )}
      <Window title={upcoming.length ? "PAST_LECTURES.LOG" : "LECTURES.LOG"}>
        {lectures.length === 0 ? (
          <Empty>{upcoming.length ? "no past lectures yet: the first one is above." : semester.isCurrent ? "no lectures here yet. the trainers will post them as the track goes." : "no lectures were recorded for this track that semester."}</Empty>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {lectures.map((l) => <LectureRow key={l.id} item={l} number={number.get(l.id)!} href={lectureHref(l.id)} now={now} />)}
          </ul>
        )}
      </Window>
    </div>
  );
}
