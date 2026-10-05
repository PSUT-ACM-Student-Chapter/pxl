import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { z } from "zod";
import { db, lectures, trainers } from "@/db";
import { Meter } from "@/components/Meter";
import { Window } from "@/components/Window";
import { CRITERIA } from "@/lib/criteria";
import { fmt, lectureComments, lectureStats } from "@/lib/stats";
import { deleteLecture, setLectureOpen } from "../../../actions";

async function baseUrl() {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

export default async function LecturePage({ params }: PageProps<"/admin/lectures/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [row] = await db
    .select({ lecture: lectures, trainer: trainers })
    .from(lectures)
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .where(eq(lectures.id, id));
  if (!row) notFound();
  const { lecture, trainer } = row;

  const stats = (await lectureStats(trainer.id)).find((l) => l.id === id)!;
  const comments = await lectureComments(id);
  const url = `${await baseUrl()}/r/${lecture.code}`;
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, color: { dark: "#13162b", light: "#f5f0e3" } });

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/admin/trainers/${trainer.id}`} className="font-term text-xl text-acm-dark hover:underline">
          ◀ {trainer.name}
        </Link>
        <h1 className="font-pixel text-base leading-relaxed text-navy">{lecture.title}</h1>
      </div>

      <div className="grid gap-6 md:grid-cols-[auto_1fr]">
        <Window title="SHOW_ON_PROJECTOR" bodyClassName="flex flex-col items-center gap-3 p-5">
          <div className="w-56" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="crt px-4 py-1 text-5xl tracking-[0.3em]">{lecture.code}</div>
          <p className="max-w-56 break-all text-center text-xs">{url}</p>
        </Window>

        <Window title="RESULTS.DAT" bodyClassName="space-y-3 p-5">
          <p className="font-term text-xl">
            &gt; {stats.reviews} review(s) · difficulty: {stats.tooEasy} too easy / {stats.justRight} just right /{" "}
            {stats.tooHard} too hard
          </p>
          {CRITERIA.map((c) => (
            <div key={c.key} className="flex items-center justify-between border-b-2 border-ink/10 pb-2">
              <span className="label">{c.label}</span>
              <span className="flex items-center gap-2 font-term text-xl">
                <Meter value={stats.averages[c.key]} /> {fmt(stats.averages[c.key])}
              </span>
            </div>
          ))}
          <div className="flex flex-wrap gap-3 pt-2">
            <form action={setLectureOpen}>
              <input type="hidden" name="id" value={lecture.id} />
              <input type="hidden" name="isOpen" value={String(!lecture.isOpen)} />
              <button className={`btn ${lecture.isOpen ? "btn-ghost" : ""}`}>
                {lecture.isOpen ? "■ CLOSE REVIEWS" : "▶ REOPEN REVIEWS"}
              </button>
            </form>
            <form action={deleteLecture}>
              <input type="hidden" name="id" value={lecture.id} />
              <button className="btn btn-danger">✕ DELETE</button>
            </form>
          </div>
          <p className="text-xs text-ink/60">
            Drive: {lecture.driveSyncedAt ? `synced ${lecture.driveSyncedAt.toLocaleString("en-GB")}` : "not synced yet"}
          </p>
        </Window>
      </div>

      <Window title="COMMENTS.TXT" bodyClassName="paper-lines space-y-3 p-5">
        {comments.length === 0 && <p className="font-term text-xl">&gt; no written comments yet.</p>}
        {comments.map((c, i) => (
          <div key={i} className="border-2 border-ink bg-white p-3 text-sm shadow-pixel-sm">
            <div className="mb-1 font-pixel text-[9px] text-ink/60">OVERALL {c.overall}/5</div>
            {c.liked && <p><span className="font-semibold text-acm-dark">+ </span>{c.liked}</p>}
            {c.improve && <p><span className="font-semibold text-signal">△ </span>{c.improve}</p>}
          </div>
        ))}
      </Window>
    </div>
  );
}
