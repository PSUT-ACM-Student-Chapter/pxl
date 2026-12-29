import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LectureFriendCat } from "@/components/CatCompanions";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { isCatId } from "@/lib/cats";
import { serverNow } from "@/lib/clock";
import { getSemester, semesterQuery } from "@/lib/semesters";
import { currentZenPractice } from "@/lib/theme";
import { canManage, finishedLectureIds, getItem, getTrack, problemsForItems, resourcesForLecture, sortLectures, studentProblemStatuses, trackContent } from "@/lib/tracks";
import { toggleLectureDone } from "../../../actions";
import { Item, StatusBadge } from "../../../Item";
import { LectureTabs } from "./LectureTabs";

const REVIEWS_BASE = (process.env.NEXT_PUBLIC_REVIEWS_URL ?? "https://reviews.psutacm.com").replace(/\/+$/, "");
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

/** One lecture: clean header, Mark Finished button, quick action strip, tabbed Notes / Training Arena / Resources, and prev/next navigation. */
export default async function LecturePage({ params }: PageProps<"/training/[track]/lecture/[id]">) {
  const [me, zenPractice] = await Promise.all([requireUser(), currentZenPractice()]);
  const { track: slug, id } = await params;
  const found = await load(slug, id);
  if (!found) notFound();
  const { track, item, semester } = found;
  const manage = await canManage(me, track.slug, semester);
  const now = await serverNow();
  const isUpcoming = (l: { status: string; happensAt: Date | null }) =>
    l.status === "scheduled" || (l.status !== "live" && Boolean(l.happensAt && l.happensAt.getTime() > now));
  if ((item.status === "draft" || isUpcoming(item)) && !manage) notFound();

  const q = semesterQuery(semester);
  const [content, probs, attachedResources, doneSet] = await Promise.all([
    trackContent(track.slug, semester.id, { includeDrafts: manage }),
    problemsForItems([item.id]),
    resourcesForLecture(item.id),
    finishedLectureIds(me.id, [item.id]),
  ]);
  const finished = doneSet.has(item.id);
  const statusesMap = await studentProblemStatuses(me.id, probs);
  const statuses = Object.fromEntries(statusesMap.entries());
  const solvedCount = probs.filter((p) => statuses[p.id]?.status === "solved").length;

  const order = sortLectures(content.lectures, track.sortMode).filter((l) => manage || !isUpcoming(l));
  const at = order.findIndex((l) => l.id === item.id);
  const prev = at > 0 ? order[at - 1] : null;
  const next = at >= 0 && at < order.length - 1 ? order[at + 1] : null;
  const author = content.lectures.find((l) => l.id === item.id)?.author ?? null;
  const rv = item.reviewSummary;
  const lectureCat = isCatId(item.lectureCat) ? item.lectureCat : null;

  return (
    <div className="space-y-6">
      <div data-focus-hide="true" className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={`/training/${track.slug}${q}`} className="btn btn-ghost">
            ← ALL LECTURES
          </Link>
          {manage && (
            <Link href={`/training/${track.slug}/manage?tab=lectures&lecture=${item.id}${q.replace("?", "&")}`} className="btn btn-ghost">
              ✎ MANAGE LECTURE
            </Link>
          )}
        </div>

        <div className="space-y-2.5">
          <p className="font-term text-lg text-ink/70">
            <Link href={`/training${q}`} className="hover:underline">TRAINING · {semester.name.toUpperCase()}</Link> /{" "}
            <Link href={`/training/${track.slug}${q}`} className="hover:underline">{track.name.toUpperCase()}</Link> / LECTURE #{at + 1}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
              <StatusBadge item={item} now={now} />
              {item.title}
            </h1>
            {finished && (
              <span className="inline-block border-2 border-line bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-console">
                ✓ COMPLETED
              </span>
            )}
          </div>
          {lectureCat && (
            <LectureFriendCat
              cat={lectureCat}
              finished={finished}
              solvedCount={solvedCount}
              totalProblems={probs.length}
            />
          )}
        </div>

        {item.status === "draft" && (
          <p className="border-2 border-line bg-beige px-3.5 py-2.5 font-term text-lg">
            &gt; draft preview: only trainers and admins can see this lecture until you publish it.
          </p>
        )}

        {isUpcoming(item) && manage && (
          <p className="border-2 border-line bg-amber/40 px-3.5 py-2.5 font-term text-lg">
            &gt; upcoming lecture preview: students see this as locked on the syllabus and cannot open it until the session starts or you switch it to <strong>Live</strong>.
          </p>
        )}

        {!semester.isCurrent && (
          <p className="border-2 border-line bg-amber/40 px-3.5 py-2.5 font-term text-lg">
            &gt; archive: this lecture was given in {semester.name}.
          </p>
        )}

        {/* Quick follow-along action strip */}
        {(item.liveCodeUrl || item.reviewUrl) && (
          <div className="flex flex-wrap gap-2.5">
            {item.liveCodeUrl && (
              <a href={item.liveCodeUrl} target="_blank" rel="noreferrer noopener" className="btn px-3.5 py-1.5 text-xs">
                💻 OPEN LIVE CODE ↗
              </a>
            )}
            {item.reviewUrl && (
              <a href={item.reviewUrl} target="_blank" rel="noreferrer noopener" className="btn btn-ghost px-3.5 py-1.5 text-xs">
                ⭐ RATE THIS LECTURE ↗
              </a>
            )}
          </div>
        )}

        {/* Trainer-only Review Results Snapshot */}
        {manage && (rv || item.reviewUrl) && (
          <Window title="TRAINER_ONLY · REVIEW_RESULTS">
            <div className="space-y-3">
              {rv ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    <div className="border-2 border-line bg-surface p-2.5 text-center">
                      <p className="font-pixel text-[7px] text-ink/70">RESPONSES</p>
                      <p className="mt-1 font-pixel text-sm text-title">{rv.responses}</p>
                    </div>
                    <div className="border-2 border-line bg-phosphor/30 p-2.5 text-center">
                      <p className="font-pixel text-[7px] text-ink/70">OVERALL</p>
                      <p className="mt-1 font-pixel text-sm text-title">{rv.overall ?? "—"}</p>
                    </div>
                    <div className="border-2 border-line bg-surface p-2.5 text-center">
                      <p className="font-pixel text-[7px] text-ink/70">CLARITY</p>
                      <p className="mt-1 font-pixel text-sm text-title">{rv.clarity ?? "—"}</p>
                    </div>
                    <div className="border-2 border-line bg-surface p-2.5 text-center">
                      <p className="font-pixel text-[7px] text-ink/70">PACE</p>
                      <p className="mt-1 font-pixel text-sm text-title">{rv.pace ?? "—"}</p>
                    </div>
                    <div className="border-2 border-line bg-surface p-2.5 text-center">
                      <p className="font-pixel text-[7px] text-ink/70">INTERACTIVE</p>
                      <p className="mt-1 font-pixel text-sm text-title">{rv.interactivity ?? "—"}</p>
                    </div>
                  </div>
                  {rv.takeaways && <p className="text-sm text-ink/85">{rv.takeaways}</p>}
                </>
              ) : (
                <p className="font-term text-lg text-ink/75">&gt; student review link is active — view anonymous student results on PXL Reviews.</p>
              )}
              <div className="flex flex-wrap gap-2">
                <a href={`${REVIEWS_BASE}/trainer`} target="_blank" rel="noreferrer noopener" className="chip">
                  VIEW STUDENT RESULTS ON PXL REVIEWS ↗
                </a>
                <Link href={`/training/${track.slug}/manage?tab=lectures&lecture=${item.id}&sub=reviews${q.replace("?", "&")}`} className="chip">
                  ⭐ MANAGE REVIEW LINK
                </Link>
              </div>
            </div>
          </Window>
        )}
      </div>

      <LectureTabs
        lectureTitle={`Lecture #${at + 1} · ${item.title}`}
        trackName={track.name}
        trackSlug={track.slug}
        itemId={item.id}
        problems={probs}
        statuses={statuses}
        hasCfHandle={Boolean(me.cfHandle)}
        solvedCount={solvedCount}
        resourceCount={attachedResources.length}
        defaultFocused={zenPractice}
        notes={
          <Window title={`LECTURE_${at + 1}.MD`}>
            <Item item={item} author={author} now={now} showEmbeds />
            {!item.body && !item.links.length && (
              <p className="mt-3 font-term text-xl text-ink/70">&gt; no notes or links for this lecture yet.</p>
            )}
          </Window>
        }
        resources={
          <Window title={`RESOURCES (${attachedResources.length})`}>
            <div className="grid gap-4 md:grid-cols-2">
              {attachedResources.map((r) => (
                <Item key={r.id} item={r} author={r.author} now={now} />
              ))}
            </div>
          </Window>
        }
      />

      <div data-focus-hide="true" className="space-y-6">
        {/* Prominent, natural student completion callout */}
        <div
          className={`flex flex-wrap items-center justify-between gap-4 border-[3px] border-line p-4 shadow-[3px_3px_0_0_var(--color-shadow)] ${
            finished ? "bg-phosphor/30" : "bg-sky/20"
          }`}
        >
          <div className="space-y-0.5">
            <p className="font-pixel text-[10px] text-title">
              {finished ? "✓ LECTURE COMPLETED!" : "FINISHED THIS LECTURE?"}
            </p>
            <p className="text-sm text-ink/80">
              {finished
                ? "Nice work — your progress for this level is updated."
                : "Mark it as done once you've attended or read through the notes to track your progress."}
            </p>
          </div>
          <form action={toggleLectureDone}>
            <input type="hidden" name="track" value={track.slug} />
            <input type="hidden" name="itemId" value={item.id} />
            <button
              type="submit"
              className={finished ? "btn btn-ghost cursor-pointer" : "btn cursor-pointer"}
            >
              {finished ? "↺ UNMARK DONE" : "✓ MARK LECTURE AS DONE"}
            </button>
          </form>
        </div>

        {/* Previous / Next lecture navigation */}
        {(prev || next) && (
          <nav aria-label="Adjacent lectures" className="grid gap-4 pt-2 sm:grid-cols-2">
            {prev ? (
              <Link href={`/training/${track.slug}/lecture/${prev.id}`} className="border-2 border-line bg-surface p-3.5 hover:bg-subtle hover:text-title">
                <span className="block font-pixel text-[8px] text-ink/60">← PREVIOUS · LECTURE #{at}</span>
                <span className="mt-1 block truncate font-semibold">{prev.title}</span>
              </Link>
            ) : (
              <div />
            )}
            {next && (
              <Link href={`/training/${track.slug}/lecture/${next.id}`} className="border-2 border-line bg-surface p-3.5 text-right hover:bg-subtle hover:text-title">
                <span className="block font-pixel text-[8px] text-ink/60">NEXT · LECTURE #{at + 2} →</span>
                <span className="mt-1 block truncate font-semibold">{next.title}</span>
              </Link>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
