import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { rankInk } from "@/lib/scoring";
import type { Semester } from "@/lib/semesters";
import type { Track } from "@/lib/tracks";

// The top of a track's page: name, level, trainers and the archive note.

type Trainer = { userId: string; handle: string | null; name: string; rating: number | null };

export function TrackHeader({
  track,
  semester,
  q,
  trainers,
  mine,
  manage,
}: {
  track: Track;
  semester: Semester;
  q: string;
  trainers: Trainer[];
  mine: boolean;
  manage: boolean;
}) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="wow" size={56} />
          <div>
            <p className="font-term text-lg text-ink/70">
              <Link href={`/training${q}`} className="hover:underline">TRAINING · {semester.name.toUpperCase()}</Link> / LEVEL {Math.max(0, track.position - 1)}
            </p>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{track.name.toUpperCase()}</h1>
            {track.description && <p className="font-term text-xl text-acm-dark">&gt; {track.description}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {mine && <span className="inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle bg-acm text-white">{semester.isCurrent ? "YOUR TRACK" : "YOU WERE HERE"}</span>}
          {manage && semester.isCurrent && (
            <Link
              href={`/contest-mode?scope=track&track=${encodeURIComponent(track.slug)}&title=${encodeURIComponent(`${track.name} Contest`)}`}
              className="btn btn-ghost"
            >
              ● IDE CONTEST MODE
            </Link>
          )}
          {manage && <Link href={`/training/${track.slug}/manage${q}`} className="btn">✎ {semester.isCurrent ? "TRAINER PANEL" : "EDIT ARCHIVE"}</Link>}
        </div>
      </div>

      {!semester.isCurrent && (
        <p className="border-2 border-line bg-amber/40 px-3 py-2 font-term text-lg">
          &gt; archive: {track.name} in {semester.name}. Read-only. <Link href={`/training/${track.slug}`} className="underline">This semester ▶</Link>
        </p>
      )}

      <p className="text-sm">
        <span className="text-ink/70">Trainers: </span>
        {trainers.length
          ? trainers.map((t, i) => (
              <span key={t.userId}>
                {i > 0 && ", "}
                {t.handle ? (
                  <Link href={`/u/${encodeURIComponent(t.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(t.rating) }}>
                    {t.handle}
                  </Link>
                ) : (
                  t.name
                )}
              </span>
            ))
          : "to be announced"}
      </p>

    </>
  );
}
