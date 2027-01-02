import { eq } from "drizzle-orm";
import Link from "next/link";
import { db, semesters, trainers, type Lecture } from "@/db";
import { semesterQuery } from "@/lib/semesters";
import { deleteLecture, setLectureOpen } from "@/app/lecture-actions";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Meter } from "@/components/Meter";
import { UndoForm } from "@/components/UndoToast";
import { Window } from "@pxl/ui/window";
import { portalBase, type Portal } from "@/lib/access";
import { baseUrl } from "@/lib/base-url";
import { acceptingReviews, CRITERIA, REVIEW_WINDOW_MINUTES } from "@/lib/criteria";
import { ammanDateTime } from "@/lib/dates";
import { liveCodeBatch, ROTATE_SECONDS } from "@/lib/live-code";
import { fmt, heldCommentCount, lectureComments, overAttendance, responseRate, singleLectureStats } from "@/lib/stats";
import { AttendanceForm } from "./AttendanceForm";
import { CommentCard } from "./CommentCard";
import { LiveCode } from "./LiveCode";

/** Call only after the caller's access to `lecture` has been checked. */
export async function LectureDetail({ lecture, portal }: { lecture: Lecture; portal: Portal }) {
  const base = portalBase(portal);
  const open = acceptingReviews(lecture);
  const [[trainer], statsRow, [semester], comments, heldCount, origin] = await Promise.all([
    db.select({ name: trainers.name }).from(trainers).where(eq(trainers.id, lecture.trainerId)),
    singleLectureStats(lecture.id),
    db.select({ slug: semesters.slug, isCurrent: semesters.isCurrent }).from(semesters).where(eq(semesters.id, lecture.semesterId)),
    lectureComments(lecture.id, { includeHidden: portal === "admin" }),
    // Admins see held comments in the list itself; trainers just get a count.
    portal === "trainer" ? heldCommentCount(lecture.id) : Promise.resolve(0),
    open && lecture.attendance != null ? baseUrl() : Promise.resolve(""),
  ]);
  const stats = statsRow!;
  const suspicious = overAttendance(stats);
  const canDelete = portal === "admin" || stats.reviews === 0;
  // Back to the lecture list of its own semester (an archived one keeps its ?semester=).
  const back = `${portal === "admin" ? `/admin/trainers/${lecture.trainerId}` : "/trainer"}${semesterQuery(semester)}`;
  const initialBatch = open && lecture.attendance != null ? { origin, ...liveCodeBatch(lecture.id) } : undefined;

  return (
    <div className="space-y-6">
      <div>
        <Link href={back} className="font-term text-xl text-acm-dark hover:underline">
          ◀ {portal === "admin" ? trainer.name : "my lectures"}
        </Link>
        <h1 className="font-pixel text-base leading-relaxed text-navy">{lecture.title}</h1>
      </div>

      {suspicious && (
        <p role="alert" className="border-[3px] border-ink bg-signal p-3 font-pixel text-[10px] leading-relaxed text-white shadow-pixel">
          ⚠ {stats.reviews} REVIEWS BUT ONLY {stats.attendance} ATTENDEES — SOME REVIEWS MAY BE FAKE.
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-[auto_1fr]">
        <Window title="LIVE_CODE" bodyClassName="flex flex-col items-center gap-3 p-5">
          {open && lecture.attendance == null ? (
            <p className="max-w-56 border-2 border-signal bg-signal/5 p-3 text-center text-sm">
              <strong>Enter the attendance first</strong> (below). The code appears once you&apos;ve saved how many students
              are in the room.
            </p>
          ) : open ? (
            <>
              <LiveCode portal={portal} lectureId={lecture.id} rotateSeconds={ROTATE_SECONDS} initial={initialBatch} />
              <Link href={`${base}/lectures/${lecture.id}/present`} className="btn w-full">▶ PRESENT</Link>
            </>
          ) : (
            <p className="crt px-4 py-3 text-2xl">REVIEWS CLOSED</p>
          )}
        </Window>

        <Window title="RESULTS.DAT" bodyClassName="space-y-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="font-term text-xl">
              &gt; {stats.reviews} review(s) · difficulty: {stats.tooEasy} too easy / {stats.justRight} just right /{" "}
              {stats.tooHard} too hard
            </p>
            {stats.reviews > 0 && (
              <a href={`/export?portal=${portal}&lecture=${lecture.id}`} className="btn btn-ghost !px-3 !py-2 !text-[10px]" download>
                ⇩ CSV
              </a>
            )}
          </div>
          {CRITERIA.map((c) => (
            <div key={c.key} className="flex items-center justify-between border-b-2 border-ink/10 pb-2">
              <span className="label">{c.label}</span>
              <span className="flex items-center gap-2 font-term text-xl">
                <Meter value={stats.averages[c.key]} /> {fmt(stats.averages[c.key])}
              </span>
            </div>
          ))}
        </Window>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="WINDOW.CFG" bodyClassName="space-y-4 p-5">
          <p className="text-sm">
            {open
              ? lecture.closesAt
                ? <>Accepting reviews until <strong>{ammanDateTime(lecture.closesAt)}</strong>.</>
                : <>Accepting reviews (no auto-close).</>
              : <>Reviews are <strong>closed</strong>.</>}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            {open && (
              <UndoForm
                action={setLectureOpen}
                undoAction={setLectureOpen}
                undoFields={{ portal, id: lecture.id, isOpen: "true" }}
                undoMessage="Reviews closed for this lecture."
                undoLabel="REOPEN"
              >
                <input type="hidden" name="portal" value={portal} />
                <input type="hidden" name="id" value={lecture.id} />
                <input type="hidden" name="isOpen" value="false" />
                <ConfirmSubmit
                  label="■ CLOSE NOW"
                  title="CLOSE REVIEWS NOW?"
                  message="Close the review window for this lecture immediately? Students with the link will no longer be able to submit reviews."
                  confirmLabel="CLOSE REVIEWS"
                  className="btn btn-ghost"
                />
              </UndoForm>
            )}
            {!open && (
              <form action={setLectureOpen}>
                <input type="hidden" name="portal" value={portal} />
                <input type="hidden" name="id" value={lecture.id} />
                <input type="hidden" name="isOpen" value="true" />
                <ConfirmSubmit
                  label={`▶ REOPEN FOR ${REVIEW_WINDOW_MINUTES} MIN`}
                  title="REOPEN REVIEW WINDOW?"
                  message={`Reopen reviews for this lecture for the next ${REVIEW_WINDOW_MINUTES} minutes? Students with the link will be able to submit new reviews immediately.`}
                  confirmLabel={`REOPEN (${REVIEW_WINDOW_MINUTES} MIN)`}
                  className="btn"
                  danger={false}
                />
              </form>
            )}
          </div>
        </Window>

        <Window title="ATTENDANCE.LOG" bodyClassName="space-y-3 p-5">
          <AttendanceForm portal={portal} lectureId={lecture.id} attendance={lecture.attendance} reviews={stats.reviews} />
          <p className="font-term text-xl">
            &gt; response rate: <span className={suspicious ? "text-signal" : ""}>{responseRate(stats)}</span>
            {lecture.attendance != null && stats.reviews >= lecture.attendance && (
              <span className="ml-2 text-acm-dark">· FULL</span>
            )}
          </p>
          {lecture.blockedReviews > 0 && (
            <p className="border-2 border-signal bg-signal/5 p-2 text-sm">
              <strong className="text-signal">{lecture.blockedReviews} review(s) were turned away</strong> because the
              lecture was full. If more students attended than {lecture.attendance}, the count was too low.
            </p>
          )}
        </Window>
      </div>

      <Window title="COMMENTS.TXT" bodyClassName="paper-lines space-y-3 p-5">
        {comments.length === 0 && heldCount === 0 && <p className="font-term text-xl">&gt; no written comments yet.</p>}
        {heldCount > 0 && (
          <p className="font-term text-lg text-ink/70">
            &gt; {heldCount} comment(s) are with the committee for review and hidden for now.
          </p>
        )}
        {comments.map((c) => (
          <CommentCard key={c.id} c={c} portal={portal} />
        ))}
      </Window>

      {canDelete ? (
        <form action={deleteLecture} className="text-right">
          <input type="hidden" name="portal" value={portal} />
          <input type="hidden" name="id" value={lecture.id} />
          <ConfirmSubmit
            label="🗑 MOVE LECTURE TO TRASH"
            title="MOVE_TO_TRASH.EXE"
            message={
              <>
                Move <strong>{lecture.title}</strong>
                {stats.reviews > 0 ? (
                  <> and its <strong className="text-signal">{stats.reviews} review(s)</strong> to Trash? You can restore it for 30 days.</>
                ) : (
                  <> to Trash? You can restore it for 30 days.</>
                )}
              </>
            }
            confirmLabel="MOVE TO TRASH"
          />
        </form>
      ) : (
        <p className="text-right font-term text-lg text-ink/60">&gt; lectures with reviews can only be deleted by the committee.</p>
      )}
    </div>
  );
}
