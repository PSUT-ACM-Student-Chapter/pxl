import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { canManage, getTrack, myTrackSlugs, trackContent, trainersOf } from "@/lib/tracks";
import { Item, LectureRow, searchText } from "../Item";
import { SearchSections } from "../SearchSections";
import { TrackHeader } from "./TrackHeader";
import { TrackTabs } from "./TrackTabs";

export async function generateMetadata({ params }: PageProps<"/training/[track]">): Promise<Metadata> {
  const track = await getTrack((await params).track);
  return { title: `${track?.name ?? "Training"} · PXL Arena` };
}

/** One track: its announcements, then LECTURES / RESOURCES tabs (?tab=resources), each searchable. Read-only for members. */
export default async function TrackPage({ params, searchParams }: PageProps<"/training/[track]">) {
  const me = await requireUser();
  const track = await getTrack((await params).track);
  if (!track) notFound();
  const sp = await searchParams;
  const semester = await semesterFor(sp.semester);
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
  const row = (l: (typeof content.lectures)[number]) => ({
    key: l.id,
    text: searchText(l, number.get(l.id)),
    node: <LectureRow item={l} number={number.get(l.id)!} href={lectureHref(l.id)} now={now} />,
  });

  return (
    <div className="space-y-6">
      <TrackHeader track={track} semester={semester} q={q} trainers={trainers} mine={mine.includes(track.slug)} manage={manage} />

      {content.announcements.length > 0 && (
        <Window title="ANNOUNCEMENTS.TXT">
          <div className="space-y-3">
            {content.announcements.slice(0, 5).map((a) => <Item key={a.id} item={a} author={a.author} now={now} />)}
          </div>
        </Window>
      )}

      <TrackTabs
        initial={sp.tab === "resources" ? "resources" : "lectures"}
        counts={{ lectures: content.lectures.length, resources: content.resources.length }}
        lectures={
            <SearchSections
              label={`Search ${track.name} lectures`}
              placeholder="Search lectures: title, topic, #3, slides…"
              sections={[
                ...(upcoming.length
                  ? [{ title: "UPCOMING.TXT", empty: "", items: upcoming.map((l) => row(l)) }]
                  : []),
                {
                  title: upcoming.length ? "PAST_LECTURES.LOG" : "LECTURES.LOG",
                  empty: upcoming.length ? "no past lectures yet: the first one is above." : semester.isCurrent ? "no lectures here yet. the trainers will post them as the track goes." : "no lectures were recorded for this track that semester.",
                  items: lectures.map((l) => row(l)),
                },
              ]}
            />
        }
        resources={
          <SearchSections
            label={`Search ${track.name} resources`}
            placeholder="Search resources: sheet, video, dp…"
            sections={[
              {
                title: "RESOURCES.DIR",
                layout: "grid",
                empty: semester.isCurrent ? "no resources yet. the trainers will add sheets, videos and books here." : "no resources were recorded for this track that semester.",
                items: content.resources.map((r) => ({ key: r.id, text: searchText(r), node: <Item item={r} now={now} /> })),
              },
            ]}
          />
        }
      />
    </div>
  );
}
