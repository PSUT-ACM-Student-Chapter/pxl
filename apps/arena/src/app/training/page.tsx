import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { rankInk } from "@/lib/scoring";
import { headsOfTraining, manageableTracks, myTrackSlugs, trackOverview } from "@/lib/tracks";

export const metadata: Metadata = { title: "Training · PXL Arena" };

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });
const COLORS = ["bg-phosphor", "bg-sky", "bg-grape text-white", "bg-amber"];

/** The club's training tracks: every member can open any of them. */
export default async function TrainingPage() {
  const me = await requireUser();
  const [tracks, mine, manage, heads] = await Promise.all([trackOverview(), myTrackSlugs(me.id), manageableTracks(me), headsOfTraining()]);

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">TRAINING</h1>
          <p className="font-term text-xl text-acm-dark">&gt; the PSUT ACM lectures: slides, recordings and problems for every level.</p>
        </div>
      </div>

      {heads.length > 0 && (
        <p className="text-sm">
          <span className="text-ink/70">Head of training: </span>
          {heads.map((h, n) => (
            <span key={h.userId}>
              {n > 0 && ", "}
              {h.handle ? (
                <Link href={`/u/${encodeURIComponent(h.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(h.rating) }}>
                  {h.handle}
                </Link>
              ) : (
                h.name
              )}
            </span>
          ))}
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        {tracks.map((t, i) => (
          <Window key={t.slug} title={`${t.name.toUpperCase()}.TRK`}>
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <span className={`chip ${COLORS[i % COLORS.length]}`}>LEVEL {i + 1}</span>
                {mine.includes(t.slug) && <span className="chip bg-acm text-white">YOUR TRACK</span>}
              </div>
              {t.description && <p className="text-sm leading-relaxed">{t.description}</p>}
              <p className="font-term text-lg text-ink/75">
                {t.lectures} lecture{t.lectures === 1 ? "" : "s"} · {t.resources} resource{t.resources === 1 ? "" : "s"} · {t.students} student{t.students === 1 ? "" : "s"}
                {t.lastPost ? ` · updated ${dayFmt.format(t.lastPost)}` : ""}
              </p>
              <p className="text-sm">
                <span className="text-ink/70">Trainers: </span>
                {t.trainers.length ? (
                  t.trainers.map((tr, n) => (
                    <span key={tr.userId}>
                      {n > 0 && ", "}
                      {tr.handle ? (
                        <Link href={`/u/${encodeURIComponent(tr.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(tr.rating) }}>
                          {tr.handle}
                        </Link>
                      ) : (
                        tr.name
                      )}
                    </span>
                  ))
                ) : (
                  <span className="text-ink/70">to be announced</span>
                )}
              </p>
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                <Link href={`/training/${t.slug}`} className="btn">OPEN ▶</Link>
                {manage.includes(t.slug) && (
                  <Link href={`/training/${t.slug}/manage`} className="btn btn-ghost">✎ TRAINER PANEL</Link>
                )}
              </div>
            </div>
          </Window>
        ))}
      </div>
    </div>
  );
}
