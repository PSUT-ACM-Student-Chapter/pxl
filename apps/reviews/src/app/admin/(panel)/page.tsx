import Link from "next/link";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { Sparkline } from "@/components/portal/Sparkline";
import { SemesterAttendance, WeeklyAttendance } from "@/components/AttendanceChart";
import { SemesterNav } from "@/components/SemesterNav";
import { allSemesters, semesterFor, semesterQuery, semesterTotals, semesterTrainerIds } from "@/lib/semesters";
import { attendanceByWeek, flaggedLectures, fmt, moderationCount, overallByLecture, trainerOverview } from "@/lib/stats";
import { db, trainers } from "@/db";
import { asc, eq } from "drizzle-orm";
import { NewTrainerForm } from "./NewTrainerForm";
import { RenameSemesterForm, StartSemesterForm } from "./SemesterForms";

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Amman" });

/** The committee dashboard for one semester (?semester=<slug>, the current one by default). */
export default async function Dashboard({ searchParams }: PageProps<"/admin">) {
  const semester = await semesterFor((await searchParams).semester);
  const ids = await semesterTrainerIds(semester);
  const archived = !semester.isCurrent;
  const [rows, flagged, pending, trends, weeks, list, totals, active] = await Promise.all([
    trainerOverview(semester.id, ids, { archived }),
    flaggedLectures(semester.id),
    moderationCount(),
    overallByLecture(semester.id, { archived }),
    attendanceByWeek(semester.id, { archived }),
    allSemesters(),
    semesterTotals(),
    semester.isCurrent
      ? db.select({ id: trainers.id, name: trainers.name }).from(trainers).where(eq(trainers.active, true)).orderBy(asc(trainers.name))
      : Promise.resolve([]),
  ]);
  const totalReviews = rows.reduce((s, r) => s + r.reviews, 0);
  const totalLectures = rows.reduce((s, r) => s + r.lectures, 0);
  const students = weeks.reduce((s, w) => s + w.attendance, 0);
  const q = semesterQuery(semester);

  return (
    <div className="space-y-6">
      {pending > 0 && (
        <Link
          href="/admin/moderation"
          className="block border-[3px] border-ink bg-signal p-3 font-pixel text-[10px] leading-relaxed text-white shadow-pixel hover:brightness-110"
        >
          ⚑ {pending} COMMENT{pending > 1 ? "S" : ""} NEED{pending > 1 ? "" : "S"} REVIEW — HIDDEN FROM TRAINERS UNTIL YOU DECIDE ▶
        </Link>
      )}
      {flagged.length > 0 && (
        <div role="alert" className="border-[3px] border-ink bg-signal p-3 text-white shadow-pixel">
          <p className="font-pixel text-[10px]">⚠ CHECK THESE ATTENDANCE COUNTS:</p>
          <ul className="mt-2 space-y-1 text-sm">
            {flagged.map((l) => (
              <li key={l.id}>
                <Link href={`/admin/lectures/${l.id}`} className="underline">{l.title}</Link> ({l.trainer}) —{" "}
                {l.reviews} reviews / {l.attendance} attendees
                {l.blocked > 0 && <> · {l.blocked} turned away (lecture full)</>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <SemesterNav semesters={list} current={semester} href={(s) => `/admin${semesterQuery(s)}`} />
      {!semester.isCurrent && (
        <p className="border-[3px] border-ink bg-amber/40 px-3 py-2 font-term text-lg">
          &gt; archive: {semester.name} ({day(semester.startsAt)} – {semester.endsAt ? day(semester.endsAt) : "?"}). New lectures go to the
          current semester. <Link href="/admin" className="underline">Back to now ▶</Link>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["TRAINERS", rows.length],
          ["LECTURES", totalLectures],
          ["STUDENTS", students],
          ["REVIEWS", totalReviews],
        ].map(([label, value]) => (
          <div key={label} className="crt px-4 py-3">
            <div className="text-lg opacity-80">{label}</div>
            <div className="text-5xl leading-none">{value}</div>
          </div>
        ))}
      </div>

      <Window title="TRAINERS.DB" bodyClassName="overflow-x-auto">
        <table className="w-full min-w-[780px] text-sm">
          <thead className="bg-sky font-pixel text-[9px] uppercase">
            <tr>
              <th className="p-3 text-left">Trainer</th>
              <th className="p-3">Lectures</th>
              <th className="p-3">Reviews</th>
              <th className="p-3 text-left">Overall</th>
              <th className="p-3 text-left" title="Overall rating per lecture, oldest to newest; change from first to latest lectures">Trend</th>
              <th className="p-3">Clarity</th>
              <th className="p-3">Pace</th>
              <th className="p-3">Interactivity</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-t-2 border-ink/20 hover:bg-white">
                <td className="p-3">
                  <Link href={`/admin/trainers/${t.id}${q}`} className="font-semibold text-acm-dark hover:underline">
                    {t.name}
                  </Link>
                  {!t.active && <span className="ml-2 text-xs text-ink/50">(inactive)</span>}
                </td>
                <td className="p-3 text-center">{t.lectures}</td>
                <td className="p-3 text-center">{t.reviews}</td>
                <td className="p-3">
                  <span className="flex items-center gap-2">
                    <Meter value={t.averages.overall} /> {fmt(t.averages.overall)}
                  </span>
                </td>
                <td className="p-3">
                  <Sparkline points={trends.get(t.id) ?? []} />
                </td>
                <td className="p-3 text-center">{fmt(t.averages.clarity)}</td>
                <td className="p-3 text-center">{fmt(t.averages.pace)}</td>
                <td className="p-3 text-center">{fmt(t.averages.interactivity)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center font-term text-xl">&gt; {semester.isCurrent ? "no trainers yet. add one below." : "no lectures in this semester."}</td>
              </tr>
            )}
          </tbody>
        </table>
      </Window>

      <Window title={`ATTENDANCE.PLOT · ${semester.name.toUpperCase()}`}>
        <p className="mb-3 text-sm">Students in the room each week, all levels together, from the head counts entered for each lecture.</p>
        <WeeklyAttendance rows={weeks} />
      </Window>

      <div className="grid gap-6 md:grid-cols-2">
        {semester.isCurrent && (
          <Window title="NEW_TRAINER.EXE">
            <NewTrainerForm />
          </Window>
        )}
        <Window title="EXPORT.CSV">
          <p className="mb-4 text-sm">
            Download reviews as a spreadsheet (opens in Excel or Google Sheets). Each trainer&apos;s page and each lecture page has
            its own download too.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href={`/export?portal=admin&semester=${semester.slug}`} className="btn" download>
              ⇩ {semester.name.toUpperCase()}
            </a>
            <a href="/export?portal=admin" className="btn btn-ghost" download>
              ⇩ EVERY SEMESTER
            </a>
          </div>
        </Window>
      </div>

      <Window title="SEMESTERS.ARCHIVE" bodyClassName="space-y-4 p-5">
        <p className="text-sm">Every semester stays here for the years after: its trainers, lectures, reviews and attendance.</p>
        <SemesterAttendance rows={totals} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-sky font-pixel text-[9px] uppercase">
              <tr>
                <th className="p-3 text-left">Semester</th>
                <th className="p-3">Trainers</th>
                <th className="p-3">Lectures</th>
                <th className="p-3">Students</th>
                <th className="p-3">Reviews</th>
                <th className="p-3">Overall</th>
              </tr>
            </thead>
            <tbody>
              {[...totals].reverse().map((s) => (
                <tr key={s.id} className="border-t-2 border-ink/20 hover:bg-white">
                  <td className="p-3">
                    <Link href={`/admin${semesterQuery(s)}`} className="font-semibold text-acm-dark hover:underline">{s.name}</Link>
                    {s.isCurrent && <span className="ml-2 font-pixel text-[8px]">NOW</span>}
                  </td>
                  <td className="p-3 text-center">{s.trainers}</td>
                  <td className="p-3 text-center">{s.lectures}</td>
                  <td className="p-3 text-center">{s.attendance}</td>
                  <td className="p-3 text-center">{s.reviews}</td>
                  <td className="p-3 text-center">{fmt(s.overall)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <RenameSemesterForm key={semester.id} id={semester.id} name={semester.name} />
        </div>
        {semester.isCurrent && (
          <details className="border-2 border-ink bg-white p-3">
            <summary className="cursor-pointer font-pixel text-[10px]">▶ START THE NEXT SEMESTER</summary>
            <div className="mt-3">
              <StartSemesterForm current={semester.name} trainers={active} today={new Date().toISOString().slice(0, 10)} />
            </div>
          </details>
        )}
      </Window>
    </div>
  );
}
