import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { rankInk } from "@/lib/scoring";
import { allSemesters, canAnnounce, headsOf, semesterFor, semesterQuery } from "@/lib/semesters";
import { manageableTracks, myTrackSlugs, nextLectures, trackOverview } from "@/lib/tracks";
import { serverNow } from "@/lib/clock";

export const metadata: Metadata = { title: "Training · PXL Arena" };

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });
const nextFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Amman" });
const COLORS = ["bg-phosphor", "bg-sky", "bg-grape text-white", "bg-amber"];

function People({ list, empty }: { list: { userId: string; handle: string | null; name: string; rating: number | null }[]; empty: string }) {
  if (!list.length) return <span className="text-ink/70">{empty}</span>;
  return (
    <>
      {list.map((p, n) => (
        <span key={p.userId}>
          {n > 0 && ", "}
          {p.handle ? (
            <Link href={`/u/${encodeURIComponent(p.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(p.rating) }}>
              {p.handle}
            </Link>
          ) : (
            p.name
          )}
        </span>
      ))}
    </>
  );
}

/**
 * The club's training tracks for one semester (?semester=<slug>, the current
 * one by default). Past semesters are the archive: read-only, kept forever.
 */
export default async function TrainingPage({ searchParams }: PageProps<"/training">) {
  const me = await requireUser();
  const semester = await semesterFor((await searchParams).semester);
  const now = await serverNow();
  const [tracks, mine, manage, heads, semesters, announcer, next] = await Promise.all([
    trackOverview(semester.id),
    myTrackSlugs(me.id, semester.id),
    manageableTracks(me, semester),
    headsOf(semester.id),
    allSemesters(),
    canAnnounce(me),
    nextLectures(semester.id, now),
  ]);
  const q = semesterQuery(semester);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">TRAINING · {semester.name.toUpperCase()}</h1>
            <p className="font-term text-xl text-acm-dark">&gt; the PSUT ACM lectures: slides, recordings and problems for every level.</p>
          </div>
        </div>
        {announcer && !me.isAdmin && (
          <Link href="/training/announce" className="btn btn-ghost">📣 SITE ANNOUNCEMENT</Link>
        )}
      </div>

      {semesters.length > 1 && (
        <nav aria-label="Semesters" data-tour="training-semesters" className="flex flex-wrap items-center gap-2">
          <span className="font-pixel text-[8px] text-ink/70">SEMESTERS</span>
          {semesters.map((s) => (
            <Link
              key={s.id}
              href={`/training${semesterQuery(s)}`}
              aria-current={s.id === semester.id ? "page" : undefined}
              className={`border-2 border-line px-2.5 py-1 text-xs font-semibold ${s.id === semester.id ? "bg-acm text-white" : "bg-surface hover:bg-sky/60"}`}
            >
              {s.name}
              {s.isCurrent ? " · NOW" : ""}
            </Link>
          ))}
        </nav>
      )}

      {!semester.isCurrent && (
        <p className="border-2 border-line bg-amber/40 px-3 py-2 font-term text-lg">
          &gt; archive: {semester.name} ({dayFmt.format(semester.startsAt)} – {semester.endsAt ? dayFmt.format(semester.endsAt) : "?"}). Read-only.{" "}
          <Link href="/training" className="underline">Back to this semester ▶</Link>
        </p>
      )}

      <p className="text-sm">
        <span className="text-ink/70">Head of training: </span>
        <People list={heads} empty="to be announced" />
      </p>

      <div className="grid gap-6 md:grid-cols-3" data-tour="training-tracks">
        {tracks.map((t) => (
          <Window key={t.slug} title={`${t.name.toUpperCase()}.TRK`}>
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <span className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle ${COLORS[Math.max(0, t.position - 1) % COLORS.length]}`}>LEVEL {Math.max(0, t.position - 1)}</span>
                {mine.includes(t.slug) && <span className="inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle bg-acm text-white">{semester.isCurrent ? "YOUR TRACK" : "YOU WERE HERE"}</span>}
              </div>
              {t.description && <p className="text-sm leading-relaxed">{t.description}</p>}
              <p className="font-term text-lg text-ink/75">
                {t.lectures} lecture{t.lectures === 1 ? "" : "s"} · {t.resources} resource{t.resources === 1 ? "" : "s"} · {t.students} student{t.students === 1 ? "" : "s"}
                {t.lastPost ? ` · updated ${dayFmt.format(t.lastPost)}` : ""}
              </p>
              {next.get(t.slug) && (
                <Link href={`/training/${t.slug}/lecture/${next.get(t.slug)!.id}`} className="block border-2 border-line bg-amber/30 px-2 py-1 text-sm hover:bg-amber/50">
                  <span className="font-pixel text-[8px]">NEXT LECTURE</span>
                  <span className="block truncate font-semibold">{next.get(t.slug)!.title}</span>
                  <span className="font-term text-base text-ink/75">{nextFmt.format(next.get(t.slug)!.at)}</span>
                </Link>
              )}
              <p className="text-sm">
                <span className="text-ink/70">Trainers: </span>
                <People list={t.trainers} empty={semester.isCurrent ? "to be announced" : "none recorded"} />
              </p>
              <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
                <Link href={`/training/${t.slug}${q}`} className="btn justify-center px-2 text-center">LECTURES</Link>
                <Link href={`/training/${t.slug}?tab=resources${q.replace("?", "&")}`} className="btn btn-ghost justify-center px-2 text-center">RESOURCES</Link>
                {manage.includes(t.slug) && (
                  <Link href={`/training/${t.slug}/manage${q}`} className="btn btn-ghost col-span-2 justify-center text-center">✎ {semester.isCurrent ? "TRAINER PANEL" : "EDIT ARCHIVE"}</Link>
                )}
              </div>
            </div>
          </Window>
        ))}
      </div>
    </div>
  );
}
