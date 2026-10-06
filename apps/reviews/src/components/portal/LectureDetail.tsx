import { eq } from "drizzle-orm";
import Link from "next/link";
import { db, trainers, type Lecture } from "@/db";
import { deleteLecture, setAttendance, setLectureOpen } from "@/app/lecture-actions";
import { setCommentHidden } from "@/app/admin/actions";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Meter } from "@/components/Meter";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { portalBase, type Portal } from "@/lib/access";
import { acceptingReviews, CRITERIA, DEFAULT_REVIEW_WINDOW_HOURS, REVIEW_WINDOWS_HOURS } from "@/lib/criteria";
import { ROTATE_SECONDS } from "@/lib/live-code";
import { fmt, lectureComments, lectureStats, overAttendance, responseRate } from "@/lib/stats";
import { LiveCode } from "./LiveCode";

const when = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Amman" });

/** Call only after the caller's access to `lecture` has been checked. */
export async function LectureDetail({ lecture, portal }: { lecture: Lecture; portal: Portal }) {
  const base = portalBase(portal);
  const [trainer] = await db.select({ name: trainers.name }).from(trainers).where(eq(trainers.id, lecture.trainerId));
  const stats = (await lectureStats(lecture.trainerId)).find((l) => l.id === lecture.id)!;
  const comments = await lectureComments(lecture.id, { includeHidden: portal === "admin" });
  const open = acceptingReviews(lecture);
  const suspicious = overAttendance(stats);
  const canDelete = portal === "admin" || stats.reviews === 0;
  const back = portal === "admin" ? `/admin/trainers/${lecture.trainerId}` : "/trainer";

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
          {open ? (
            <>
              <LiveCode portal={portal} lectureId={lecture.id} rotateSeconds={ROTATE_SECONDS} />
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
                ? <>Accepting reviews until <strong>{when(lecture.closesAt)}</strong>.</>
                : <>Accepting reviews (no auto-close).</>
              : <>Reviews are <strong>closed</strong>.</>}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            {open && (
              <form action={setLectureOpen}>
                <input type="hidden" name="portal" value={portal} />
                <input type="hidden" name="id" value={lecture.id} />
                <input type="hidden" name="isOpen" value="false" />
                <SubmitButton className="btn btn-ghost">■ CLOSE NOW</SubmitButton>
              </form>
            )}
            <form action={setLectureOpen} className="flex items-end gap-2">
              <input type="hidden" name="portal" value={portal} />
              <input type="hidden" name="id" value={lecture.id} />
              <input type="hidden" name="isOpen" value="true" />
              <select name="windowHours" defaultValue={DEFAULT_REVIEW_WINDOW_HOURS} className="field !w-auto" aria-label="Review window">
                {REVIEW_WINDOWS_HOURS.map((h) => (
                  <option key={h} value={h}>{h}h</option>
                ))}
              </select>
              <SubmitButton>{open ? "↻ EXTEND" : "▶ REOPEN"}</SubmitButton>
            </form>
          </div>
        </Window>

        <Window title="ATTENDANCE.LOG" bodyClassName="space-y-3 p-5">
          <form action={setAttendance} className="flex items-end gap-3">
            <input type="hidden" name="portal" value={portal} />
            <input type="hidden" name="id" value={lecture.id} />
            <div className="flex-1 space-y-2">
              <label htmlFor="attendance" className="label block">Students in the room</label>
              <input id="attendance" name="attendance" type="number" min={0} max={2000} defaultValue={lecture.attendance ?? ""} className="field" />
            </div>
            <SubmitButton className="btn btn-ghost">SAVE</SubmitButton>
          </form>
          <p className="font-term text-xl">
            &gt; response rate: <span className={suspicious ? "text-signal" : ""}>{responseRate(stats)}</span>
          </p>
        </Window>
      </div>

      <Window title="COMMENTS.TXT" bodyClassName="paper-lines space-y-3 p-5">
        {comments.length === 0 && <p className="font-term text-xl">&gt; no written comments yet.</p>}
        {comments.map((c) => (
          <div key={c.id} className={`border-2 border-ink p-3 text-sm shadow-pixel-sm ${c.hidden ? "bg-ink/10 text-ink/50" : "bg-white"}`}>
            <div className="mb-1 flex items-center gap-2 font-pixel text-[9px] text-ink/60">
              OVERALL {c.overall}/5
              {c.hidden && <span className="text-signal">· HIDDEN FROM TRAINER</span>}
              {portal === "admin" && (
                <form action={setCommentHidden} className="ml-auto">
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="hidden" value={String(!c.hidden)} />
                  <SubmitButton className="btn btn-ghost !px-2 !py-1 !text-[8px] !shadow-none" pendingText="…">
                    {c.hidden ? "UNHIDE" : "HIDE"}
                  </SubmitButton>
                </form>
              )}
            </div>
            {c.liked && <p className="break-words"><span className="font-semibold text-acm-dark">+ </span>{c.liked}</p>}
            {c.improve && <p className="break-words"><span className="font-semibold text-signal">△ </span>{c.improve}</p>}
          </div>
        ))}
      </Window>

      {canDelete ? (
        <form action={deleteLecture} className="text-right">
          <input type="hidden" name="portal" value={portal} />
          <input type="hidden" name="id" value={lecture.id} />
          <ConfirmSubmit
            label="✕ DELETE LECTURE"
            title="DELETE_LECTURE.EXE"
            message={
              <>
                Delete <strong>{lecture.title}</strong>
                {stats.reviews > 0 ? (
                  <> and its <strong className="text-signal">{stats.reviews} review(s)</strong>? This can&apos;t be undone.</>
                ) : (
                  <>? It has no reviews yet.</>
                )}
              </>
            }
            confirmLabel="DELETE FOREVER"
          />
        </form>
      ) : (
        <p className="text-right font-term text-lg text-ink/60">&gt; lectures with reviews can only be deleted by the committee.</p>
      )}
    </div>
  );
}
