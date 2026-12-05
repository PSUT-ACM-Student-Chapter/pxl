import type { Metadata } from "next";
import Link from "next/link";
import { dayMonthFmt, weekdayTimeFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { coachingMenu } from "@/lib/coaching";
import { rankInk } from "@/lib/scoring";
import { allSemesters, canAnnounce, headsOf, semesterFor, semesterQuery } from "@/lib/semesters";
import { allTracksProgress, globalSearchItems, manageableTracks, myTrackSlugs, nextLectures, trackOverview } from "@/lib/tracks";
import { setMyTrack } from "./actions";
import { TrainingSearch } from "./TrainingSearch";

export const metadata: Metadata = { title: "Training · PXL Arena" };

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
  const [tracks, mine, manage, heads, semesters, announcer, next, progressMap, searchItems, coaching] = await Promise.all([
    trackOverview(semester.id),
    myTrackSlugs(me.id, semester.id),
    manageableTracks(me, semester),
    headsOf(semester.id),
    allSemesters(),
    canAnnounce(me),
    nextLectures(semester.id, now),
    allTracksProgress(me.id, semester.id),
    globalSearchItems(semester.id),
    coachingMenu(me.id),
  ]);
  const q = semesterQuery(semester);
  const myTracks = tracks.filter((t) => mine.includes(t.slug));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">TRAINING · {semester.name.toUpperCase()}</h1>
            <p className="font-term text-xl text-acm-dark">&gt; lectures, live walkthroughs, resources and problem sets for every level.</p>
          </div>
        </div>
        {announcer && !me.isAdmin && (
          <Link href="/training/announce" className="btn btn-ghost">📣 SITE ANNOUNCEMENT</Link>
        )}
      </div>

      <aside
        aria-label="1-on-1 Coaching"
        className={`flex flex-wrap items-center justify-between gap-3 border-2 border-line px-4 py-3 ${coaching.pending > 0 ? "bg-amber/40" : "bg-surface"}`}
      >
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-semibold">🧑‍🏫 1-on-1 Coaching:</span>{" "}
          {coaching.pending > 0
            ? `You have ${coaching.pending} ${coaching.pending === 1 ? "update" : "updates"} waiting (an offer or semester check-in).`
            : coaching.hasCoach && me.cfHandle
              ? "Your personal problem plan, topics, goals and notebook."
              : coaching.trainees.length > 0
                ? `Mentoring ${coaching.trainees.length} ${coaching.trainees.length === 1 ? "trainee" : "trainees"} this semester.`
                : "Get a coach who picks your problems and tracks your progress — or volunteer to coach others."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {coaching.hasCoach && me.cfHandle && coaching.pending === 0 && (
            <Link href={`/coach/${encodeURIComponent(me.cfHandle)}`} className="btn">
              MY PLAN ▶
            </Link>
          )}
          <Link
            href={coaching.trainees.length > 0 && !coaching.hasCoach && coaching.pending === 0 ? "/coach?tab=coach" : "/coach"}
            className={coaching.hasCoach && me.cfHandle && coaching.pending === 0 ? "btn btn-ghost" : "btn"}
          >
            {coaching.pending > 0
              ? "OPEN COACHING ▶"
              : coaching.hasCoach && me.cfHandle
                ? "COACHING"
                : coaching.trainees.length > 0
                  ? "MY TRAINEES ▶"
                  : "EXPLORE COACHING ▶"}
          </Link>
        </div>
      </aside>

      <TrainingSearch items={searchItems} />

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
          &gt; archive: {semester.name} ({dayMonthFmt.format(semester.startsAt)} – {semester.endsAt ? dayMonthFmt.format(semester.endsAt) : "?"}). Read-only.{" "}
          <Link href="/training" className="underline">Back to this semester ▶</Link>
        </p>
      )}

      {semester.isCurrent && myTracks.length === 0 && tracks.length > 0 && (
        <p className="border-2 border-line bg-sky/30 px-3 py-2 font-term text-lg">
          &gt; Pick your training level below so your Home page recommends the right lectures, problems, and resources for you.
        </p>
      )}

      <p className="text-sm">
        <span className="text-ink/70">Head of training: </span>
        <People list={heads} empty="to be announced" />
      </p>

      <div className="grid gap-6 md:grid-cols-3" data-tour="training-tracks">
        {tracks.map((t) => {
          const prog = progressMap.get(t.slug);
          const pct = prog && prog.total > 0 ? Math.round((prog.solved / prog.total) * 100) : 0;
          const isMine = mine.includes(t.slug);
          return (
            <Window key={t.slug} title={`${t.name.toUpperCase()}.TRK`}>
              <div className="flex h-full flex-col gap-3">
                <div className="flex flex-wrap gap-2">
                  <span className={`inline-block border-2 border-line px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed ${COLORS[Math.max(0, t.position - 1) % COLORS.length]}`}>
                    LEVEL {Math.max(0, t.position - 1)}
                  </span>
                  {isMine && (
                    <span className="inline-block border-2 border-line bg-acm px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed text-white">
                      {semester.isCurrent ? "YOUR LEVEL" : "YOU WERE HERE"}
                    </span>
                  )}
                  {t.liveLecture && (
                    <span className="inline-block border-2 border-line bg-signal px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed text-white">
                      ● LIVE
                    </span>
                  )}
                </div>

                {t.description && <p className="text-sm leading-relaxed">{t.description}</p>}

                <p className="font-term text-lg text-ink/75">
                  {t.lectures} lecture{t.lectures === 1 ? "" : "s"} · {t.resources} resource{t.resources === 1 ? "" : "s"} · {t.students} student{t.students === 1 ? "" : "s"}
                  {t.lastPost ? ` · updated ${dayMonthFmt.format(t.lastPost)}` : ""}
                </p>

                {prog && prog.total > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between font-term text-base text-ink/75">
                      <span>Your progress</span>
                      <span>{prog.solved}/{prog.total} solved</span>
                    </div>
                    <div className="h-2.5 w-full border-2 border-line bg-surface">
                      <div className="h-full bg-phosphor" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}

                {t.liveLecture ? (
                  <Link href={`/training/${t.slug}/lecture/${t.liveLecture.id}`} className="block border-2 border-line bg-signal/15 px-2.5 py-1.5 text-sm hover:bg-signal/25">
                    <span className="font-pixel text-[8px] text-signal">● LIVE SESSION</span>
                    <span className="block truncate font-semibold">{t.liveLecture.title}</span>
                  </Link>
                ) : next.get(t.slug) ? (
                  <div className="block border-2 border-line bg-amber/30 px-2.5 py-1.5 text-sm">
                    <span className="font-pixel text-[8px]">🔒 UPCOMING LECTURE</span>
                    <span className="block truncate font-semibold">{next.get(t.slug)!.title}</span>
                    <span className="font-term text-base text-ink/75">{weekdayTimeFmt.format(next.get(t.slug)!.at)}</span>
                  </div>
                ) : null}

                <p className="text-sm">
                  <span className="text-ink/70">Trainers: </span>
                  <People list={t.trainers} empty={semester.isCurrent ? "to be announced" : "none recorded"} />
                </p>

                <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
                  <Link href={`/training/${t.slug}${q}`} className="btn justify-center px-2 text-center">LECTURES</Link>
                  <Link href={`/training/${t.slug}?tab=resources${q.replace("?", "&")}`} className="btn btn-ghost justify-center px-2 text-center">RESOURCES</Link>
                  {semester.isCurrent && !isMine && (
                    <form action={setMyTrack} className="col-span-2">
                      <input type="hidden" name="track" value={t.slug} />
                      <button type="submit" className="btn btn-ghost w-full justify-center text-center">
                        {myTracks.length > 0 ? "⇄ SWITCH TO THIS LEVEL" : "★ SET AS MY LEVEL"}
                      </button>
                    </form>
                  )}
                  {manage.includes(t.slug) && (
                    <Link href={`/training/${t.slug}/manage${q}`} className="btn btn-ghost col-span-2 justify-center text-center">
                      ✎ {semester.isCurrent ? "TRAINER PANEL" : "EDIT ARCHIVE"}
                    </Link>
                  )}
                </div>
              </div>
            </Window>
          );
        })}
      </div>
    </div>
  );
}
