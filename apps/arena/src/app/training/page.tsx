import type { Metadata } from "next";
import Link from "next/link";
import { dayMonthFmt, weekdayTimeFmt } from "@/components/format";
import { Pxl } from "@/components/Pxl";
import { Badge, Button, ButtonLink, FilterBar, PageHeader, type BadgeTone } from "@/components/ui";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { coachingMenu } from "@/lib/coaching";
import { checkFeature } from "@/lib/policy";
import { rankInk } from "@/lib/scoring";
import { allSemesters, canAnnounce, headsOf, semesterFor, semesterQuery } from "@/lib/semesters";
import { allTracksProgress, globalSearchItems, manageableTracks, myTrackSlugs, nextLectures, trackOverview } from "@/lib/tracks";
import { setMyTrack } from "./actions";
import { TrainingSearch } from "./TrainingSearch";

export const metadata: Metadata = { title: "Training · PXL Arena" };

const LEVEL_TONES: BadgeTone[] = ["success", "info", "accent", "warning"];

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
  const [semester, now, coachingGate] = await Promise.all([
    semesterFor((await searchParams).semester),
    serverNow(),
    checkFeature("coaching"),
  ]);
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
    coachingGate.visible ? coachingMenu(me.id) : Promise.resolve(null),
  ]);
  const q = semesterQuery(semester);
  const myTracks = tracks.filter((t) => mine.includes(t.slug));

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<Pxl mood="happy" size={56} />}
        title={`Training · ${semester.name}`}
        badge={!semester.isCurrent ? <Badge tone="warning">Archive</Badge> : undefined}
        subtitle="Lectures, live walkthroughs, resources, and problem sets for every level."
        actions={
          announcer && !me.isAdmin ? (
            <ButtonLink href="/training/announce" variant="secondary" size="sm">
              📣 Site announcement
            </ButtonLink>
          ) : undefined
        }
      />

      {/* Pinned active semester track for fast resume */}
      {semester.isCurrent && myTracks.length > 0 && (
        <Window title={myTracks.length === 1 ? "Your Current Track" : "Your Current Tracks"}>
          <div className="space-y-3">
            {myTracks.map((t) => {
              const prog = progressMap.get(t.slug);
              const pct = prog && prog.total > 0 ? Math.round((prog.solved / prog.total) * 100) : 0;
              const upcoming = next.get(t.slug);
              return (
                <div
                  key={`pinned-${t.slug}`}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border-2 border-acm/45 bg-subtle p-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={LEVEL_TONES[Math.max(0, t.position - 1) % LEVEL_TONES.length]}>
                        Level {Math.max(0, t.position - 1)}
                      </Badge>
                      <span className="font-pixel text-xs text-title">{t.name}</span>
                      {t.liveLecture && <Badge tone="danger">● Live now</Badge>}
                    </div>
                    {prog && prog.total > 0 && (
                      <div className="max-w-sm space-y-1">
                        <div className="flex justify-between font-mono text-xs text-ink/75">
                          <span>Track progress</span>
                          <span>
                            {prog.solved}/{prog.total} solved ({pct}%)
                          </span>
                        </div>
                        <div
                          role="progressbar"
                          aria-label={`${t.name} progress`}
                          aria-valuenow={prog.solved}
                          aria-valuemin={0}
                          aria-valuemax={prog.total}
                          className="h-2 w-full border border-line-soft bg-surface"
                        >
                          <div className="h-full bg-phosphor" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )}
                    {t.liveLecture ? (
                      <p className="text-xs text-ink/85">
                        Live session:{" "}
                        <Link href={`/training/${t.slug}/lecture/${t.liveLecture.id}`} className="font-semibold text-signal hover:underline">
                          {t.liveLecture.title}
                        </Link>
                      </p>
                    ) : upcoming ? (
                      <p className="text-xs text-ink/75">
                        Next lecture: <strong>{upcoming.title}</strong> · {weekdayTimeFmt.format(upcoming.at)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ButtonLink href={`/training/${t.slug}${q}`} variant="primary" size="sm">
                      Continue lectures ▶
                    </ButtonLink>
                    <ButtonLink href={`/training/${t.slug}?tab=resources${q.replace("?", "&")}`} variant="secondary" size="sm">
                      Resources
                    </ButtonLink>
                    {manage.includes(t.slug) && (
                      <ButtonLink href={`/training/${t.slug}/manage${q}`} variant="ghost" size="sm">
                        ✎ Trainer panel
                      </ButtonLink>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Window>
      )}

      {coaching && (
        <aside
          aria-label="1-on-1 Coaching"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 px-4 py-3 ${
            coaching.pending > 0 ? "border-amber bg-amber/25" : "border-line-soft bg-subtle"
          }`}
        >
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">🧑‍🏫 1-on-1 Coaching:</span>{" "}
            {coaching.pending > 0
              ? `You have ${coaching.pending} ${coaching.pending === 1 ? "update" : "updates"} waiting (an offer or semester check-in).`
              : coaching.hasCoach && me.cfHandle
                ? "Your personal problem plan, topics, goals, and notebook."
                : coaching.trainees.length > 0
                  ? `Mentoring ${coaching.trainees.length} ${coaching.trainees.length === 1 ? "trainee" : "trainees"} this semester.`
                  : "Get a coach who picks your problems and tracks your progress — or volunteer to coach others."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {coaching.hasCoach && me.cfHandle && coaching.pending === 0 && (
              <ButtonLink href={`/coach/${encodeURIComponent(me.cfHandle)}`} variant="primary" size="sm">
                My plan ▶
              </ButtonLink>
            )}
            <ButtonLink
              href={coaching.trainees.length > 0 && !coaching.hasCoach && coaching.pending === 0 ? "/coach?tab=coach" : "/coach"}
              variant={coaching.hasCoach && me.cfHandle && coaching.pending === 0 ? "secondary" : "primary"}
              size="sm"
            >
              {coaching.pending > 0
                ? "Open coaching ▶"
                : coaching.hasCoach && me.cfHandle
                  ? "Coaching"
                  : coaching.trainees.length > 0
                    ? "My trainees ▶"
                    : "Explore coaching ▶"}
            </ButtonLink>
          </div>
        </aside>
      )}

      <TrainingSearch items={searchItems} />

      {semesters.length > 1 && (
        <FilterBar className="items-center">
          <nav aria-label="Semesters" data-tour="training-semesters" className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase text-ink/70">Semesters</span>
            {semesters.map((s) => (
              <Link
                key={s.id}
                href={`/training${semesterQuery(s)}`}
                aria-current={s.id === semester.id ? "page" : undefined}
                className={`inline-flex min-h-8 items-center rounded-[2px] border-2 px-2.5 py-1 font-mono text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                  s.id === semester.id
                    ? "border-control bg-acm text-white"
                    : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                }`}
              >
                {s.name}
                {s.isCurrent ? " · now" : ""}
              </Link>
            ))}
          </nav>
        </FilterBar>
      )}

      {!semester.isCurrent && (
        <p className="rounded-[2px] border-2 border-amber bg-amber/20 px-3.5 py-2.5 text-sm text-ink">
          Archive: <strong>{semester.name}</strong> ({dayMonthFmt.format(semester.startsAt)} – {semester.endsAt ? dayMonthFmt.format(semester.endsAt) : "?"}). Read-only.{" "}
          <Link href="/training" className="font-semibold text-title underline">
            Back to this semester ▶
          </Link>
        </p>
      )}

      {semester.isCurrent && myTracks.length === 0 && tracks.length > 0 && (
        <p className="rounded-[2px] border-2 border-acm/40 bg-sky/30 px-3.5 py-2.5 text-sm text-ink">
          Pick your training level below so your Home page recommends the right lectures, problems, and resources for you.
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
            <Window key={t.slug} title={t.name}>
              <div className="flex h-full flex-col gap-3">
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={LEVEL_TONES[Math.max(0, t.position - 1) % LEVEL_TONES.length]}>
                    Level {Math.max(0, t.position - 1)}
                  </Badge>
                  {isMine && (
                    <Badge tone="info">
                      {semester.isCurrent ? "Your level" : "You were here"}
                    </Badge>
                  )}
                  {t.liveLecture && <Badge tone="danger">● Live</Badge>}
                </div>

                {t.description && <p className="text-sm leading-relaxed text-ink/85">{t.description}</p>}

                <p className="text-xs text-ink/75">
                  {t.lectures} lecture{t.lectures === 1 ? "" : "s"} · {t.resources} resource{t.resources === 1 ? "" : "s"} · {t.students} student{t.students === 1 ? "" : "s"}
                  {t.lastPost ? ` · updated ${dayMonthFmt.format(t.lastPost)}` : ""}
                </p>

                {prog && prog.total > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between font-mono text-xs text-ink/75">
                      <span>Your progress</span>
                      <span>{prog.solved}/{prog.total} solved</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${t.name} progress`}
                      aria-valuenow={prog.solved}
                      aria-valuemin={0}
                      aria-valuemax={prog.total}
                      className="h-2.5 w-full border border-line-soft bg-surface"
                    >
                      <div className="h-full bg-phosphor" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}

                {t.liveLecture ? (
                  <Link href={`/training/${t.slug}/lecture/${t.liveLecture.id}`} className="block rounded-[2px] border-2 border-signal/50 bg-signal/10 px-2.5 py-1.5 text-sm hover:bg-signal/20">
                    <span className="font-mono text-[11px] font-bold uppercase text-signal">● Live session</span>
                    <span className="block truncate font-semibold text-title">{t.liveLecture.title}</span>
                  </Link>
                ) : next.get(t.slug) ? (
                  <div className="block rounded-[2px] border-2 border-line-soft bg-amber/20 px-2.5 py-1.5 text-sm">
                    <span className="font-mono text-[11px] font-semibold uppercase text-ink/80">🔒 Upcoming lecture</span>
                    <span className="block truncate font-semibold text-title">{next.get(t.slug)!.title}</span>
                    <span className="text-xs text-ink/75">{weekdayTimeFmt.format(next.get(t.slug)!.at)}</span>
                  </div>
                ) : null}

                <p className="text-sm">
                  <span className="text-ink/70">Trainers: </span>
                  <People list={t.trainers} empty={semester.isCurrent ? "to be announced" : "none recorded"} />
                </p>

                <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
                  <ButtonLink href={`/training/${t.slug}${q}`} variant={isMine ? "primary" : "secondary"} size="sm" fullWidth>
                    Lectures
                  </ButtonLink>
                  <ButtonLink href={`/training/${t.slug}?tab=resources${q.replace("?", "&")}`} variant="ghost" size="sm" fullWidth>
                    Resources
                  </ButtonLink>
                  {semester.isCurrent && !isMine && (
                    <form action={setMyTrack} className="col-span-2">
                      <input type="hidden" name="track" value={t.slug} />
                      <Button type="submit" variant="secondary" size="sm" fullWidth>
                        {myTracks.length > 0 ? "⇄ Switch to this level" : "★ Set as my level"}
                      </Button>
                    </form>
                  )}
                  {manage.includes(t.slug) && (
                    <ButtonLink href={`/training/${t.slug}/manage${q}`} variant="ghost" size="sm" fullWidth className="col-span-2">
                      ✎ {semester.isCurrent ? "Trainer panel" : "Edit archive"}
                    </ButtonLink>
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
