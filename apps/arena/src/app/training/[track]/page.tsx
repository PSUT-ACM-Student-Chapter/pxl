import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Empty } from "@/components/Empty";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { rankInk } from "@/lib/scoring";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { canManage, getTrack, myTrackSlugs, trackContent, trainersOf } from "@/lib/tracks";
import { Item, LectureRow } from "../Item";

export async function generateMetadata({ params }: PageProps<"/training/[track]">): Promise<Metadata> {
  const track = await getTrack((await params).track);
  return { title: `${track?.name ?? "Training"} · PXL Arena` };
}

/** One track: announcements, lectures (newest first) and resources. Read-only for members. */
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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="wow" size={56} />
          <div>
            <p className="font-term text-lg text-ink/70">
              <Link href={`/training${q}`} className="hover:underline">TRAINING · {semester.name.toUpperCase()}</Link> / LEVEL {Math.max(0, track.position - 1)}
            </p>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{track.name.toUpperCase()}</h1>
            {track.description && <p className="font-term text-xl text-acm-dark">&gt; {track.description}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {mine.includes(track.slug) && <span className="chip bg-acm text-white">{semester.isCurrent ? "YOUR TRACK" : "YOU WERE HERE"}</span>}
          {manage && <Link href={`/training/${track.slug}/manage${q}`} className="btn">✎ {semester.isCurrent ? "TRAINER PANEL" : "EDIT ARCHIVE"}</Link>}
        </div>
      </div>

      {!semester.isCurrent && (
        <p className="border-2 border-line bg-amber/40 px-3 py-2 font-term text-lg">
          &gt; archive: {track.name} in {semester.name}. Read-only. <Link href={`/training/${track.slug}`} className="underline">This semester ▶</Link>
        </p>
      )}

      <p className="text-sm">
        <span className="text-ink/70">Trainers: </span>
        {trainers.length
          ? trainers.map((t, i) => (
              <span key={t.userId}>
                {i > 0 && ", "}
                {t.handle ? (
                  <Link href={`/u/${encodeURIComponent(t.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(t.rating) }}>
                    {t.handle}
                  </Link>
                ) : (
                  t.name
                )}
              </span>
            ))
          : "to be announced"}
      </p>

      {content.announcements.length > 0 && (
        <Window title="ANNOUNCEMENTS.TXT">
          <div className="space-y-3">
            {content.announcements.slice(0, 5).map((a) => <Item key={a.id} item={a} author={a.author} now={now} />)}
          </div>
        </Window>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-6">
          {upcoming.length > 0 && (
            <Window title="NEXT_LECTURE.TXT">
              <ul className="divide-y-2 divide-ink/10">
                {upcoming.map((l) => <LectureRow key={l.id} item={l} number={number.get(l.id)!} href={lectureHref(l.id)} now={now} />)}
              </ul>
            </Window>
          )}
          <Window title="LECTURES.LOG">
            {lectures.length === 0 ? (
              <Empty>{semester.isCurrent ? "no lectures here yet. the trainers will post them as the track goes." : "no lectures were recorded for this track that semester."}</Empty>
            ) : (
              <ul className="divide-y-2 divide-ink/10">
                {lectures.map((l) => <LectureRow key={l.id} item={l} number={number.get(l.id)!} href={lectureHref(l.id)} now={now} />)}
              </ul>
            )}
          </Window>
        </div>
        <Window title="RESOURCES.DIR">
          {content.resources.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; nothing yet.</p>
          ) : (
            <div className="space-y-3">
              {content.resources.map((r) => <Item key={r.id} item={r} now={now} />)}
            </div>
          )}
        </Window>
      </div>
    </div>
  );
}
