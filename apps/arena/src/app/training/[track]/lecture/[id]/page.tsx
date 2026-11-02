import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { getSemester, semesterQuery } from "@/lib/semesters";
import { canManage, getItem, getTrack, trackContent } from "@/lib/tracks";
import { Item } from "../../../Item";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function load(slug: string, id: string) {
  if (!UUID.test(id)) return null;
  const [track, item] = await Promise.all([getTrack(slug), getItem(id)]);
  if (!track || !item || item.trackSlug !== track.slug || item.kind !== "lecture") return null;
  const semester = await getSemester(item.semesterId);
  return semester ? { track, item, semester } : null;
}

export async function generateMetadata({ params }: PageProps<"/training/[track]/lecture/[id]">): Promise<Metadata> {
  const { track, id } = await params;
  const found = await load(track, id);
  return { title: found ? `${found.item.title} · ${found.track.name} · PXL Arena` : "Lecture · PXL Arena" };
}

/** One lecture: its notes and every link (slides, recording, problems), with the previous and next lecture. */
export default async function LecturePage({ params }: PageProps<"/training/[track]/lecture/[id]">) {
  const me = await requireUser();
  const { track: slug, id } = await params;
  const found = await load(slug, id);
  if (!found) notFound();
  const { track, item, semester } = found;
  const q = semesterQuery(semester);
  const [content, manage, now] = await Promise.all([trackContent(track.slug, semester.id), canManage(me, track.slug, semester), serverNow()]);
  // Teaching order (oldest is #1), for the number and previous/next.
  const order = [...content.lectures].sort((a, b) => (a.happensAt ?? a.createdAt).getTime() - (b.happensAt ?? b.createdAt).getTime());
  const at = order.findIndex((l) => l.id === item.id);
  const prev = order[at - 1];
  const next = order[at + 1];
  const author = content.lectures.find((l) => l.id === item.id)?.author ?? null;
  const href = (lid: string) => `/training/${track.slug}/lecture/${lid}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="font-term text-lg text-ink/70">
            <Link href={`/training${q}`} className="hover:underline">TRAINING · {semester.name.toUpperCase()}</Link> /{" "}
            <Link href={`/training/${track.slug}${q}`} className="hover:underline">{track.name.toUpperCase()}</Link> / LECTURE #{at + 1}
          </p>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{item.title}</h1>
        </div>
        {manage && <Link href={`/training/${track.slug}/manage${q}#item-${item.id}`} className="btn btn-ghost">✎ EDIT</Link>}
      </div>

      {!semester.isCurrent && (
        <p className="border-2 border-line bg-amber/40 px-3 py-2 font-term text-lg">&gt; archive: this lecture was given in {semester.name}.</p>
      )}

      <Window title={`LECTURE_${at + 1}.TXT`}>
        <Item item={item} author={author} now={now} />
        {!item.body && !item.links.length && <p className="mt-3 font-term text-xl text-ink/70">&gt; no notes or links for this lecture yet.</p>}
      </Window>

      <nav aria-label="Other lectures" className="flex flex-wrap items-center justify-between gap-3">
        {prev ? <Link href={href(prev.id)} className="btn btn-ghost">◀ #{at} {prev.title.length > 40 ? `${prev.title.slice(0, 38)}…` : prev.title}</Link> : <span />}
        <Link href={`/training/${track.slug}${q}`} className="btn btn-ghost">ALL LECTURES</Link>
        {next ? <Link href={href(next.id)} className="btn btn-ghost">#{at + 2} {next.title.length > 40 ? `${next.title.slice(0, 38)}…` : next.title} ▶</Link> : <span />}
      </nav>
    </div>
  );
}
