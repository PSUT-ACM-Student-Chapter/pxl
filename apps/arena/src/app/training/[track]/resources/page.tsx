import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Empty } from "@/components/Empty";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { canManage, getTrack, myTrackSlugs, trackContent, trainersOf } from "@/lib/tracks";
import { Item } from "../../Item";
import { TrackHeader } from "../TrackHeader";

export async function generateMetadata({ params }: PageProps<"/training/[track]/resources">): Promise<Metadata> {
  const track = await getTrack((await params).track);
  return { title: `${track?.name ?? "Training"} resources · PXL Arena` };
}

/** One track's resources (sheets, videos, books…), pinned first, on their own page. */
export default async function TrackResourcesPage({ params, searchParams }: PageProps<"/training/[track]/resources">) {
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

  return (
    <div className="space-y-6">
      <TrackHeader
        track={track}
        semester={semester}
        q={q}
        trainers={trainers}
        mine={mine.includes(track.slug)}
        manage={manage}
        tab="resources"
        counts={{ lectures: content.lectures.length, resources: content.resources.length }}
      />
      <Window title="RESOURCES.DIR">
        {content.resources.length === 0 ? (
          <Empty>{semester.isCurrent ? "no resources yet. the trainers will add sheets, videos and books here." : "no resources were recorded for this track that semester."}</Empty>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {content.resources.map((r) => <Item key={r.id} item={r} now={now} />)}
          </div>
        )}
      </Window>
    </div>
  );
}
