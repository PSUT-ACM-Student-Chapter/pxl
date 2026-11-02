import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { rankInk } from "@/lib/scoring";
import { linksText, toAmmanInput } from "@/lib/track-input";
import { semesterFor, semesterQuery } from "@/lib/semesters";
import { canManage, getTrack, roster, trackContent } from "@/lib/tracks";
import { deleteItem, removeStudent } from "../../actions";
import { ConfirmSubmit, ItemForm, StudentsForm } from "../../forms";
import { Item } from "../../Item";

export const metadata: Metadata = { title: "Trainer panel · PXL Arena" };

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });

/** The trainer panel: post and edit the track's content, and keep the list of students. Trainers of this track and admins only. */
export default async function ManagePage({ params, searchParams }: PageProps<"/training/[track]/manage">) {
  const me = await requireUser();
  const track = await getTrack((await params).track);
  const semester = await semesterFor((await searchParams).semester);
  if (!track || !(await canManage(me, track.slug, semester))) notFound();
  const q = semesterQuery(semester);
  const [content, students, now] = await Promise.all([trackContent(track.slug, semester.id), roster(track.slug, semester.id), serverNow()]);
  const items = [...content.announcements, ...content.lectures, ...content.resources];
  const active = students.filter((s) => s.week > 0).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-term text-lg text-ink/70">
            <Link href={`/training${q}`} className="hover:underline">TRAINING · {semester.name.toUpperCase()}</Link> / <Link href={`/training/${track.slug}${q}`} className="hover:underline">{track.name.toUpperCase()}</Link> /
          </p>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{semester.isCurrent ? "TRAINER PANEL" : `ARCHIVE · ${semester.name.toUpperCase()}`}</h1>
          <p className="font-term text-xl text-acm-dark">&gt; post lectures and resources for {track.name}, and keep an eye on your students.</p>
        </div>
        <Link href={`/training/${track.slug}${q}`} className="btn btn-ghost">VIEW AS A MEMBER ▶</Link>
      </div>

      <Window title="NEW_POST.EXE">
        <ItemForm track={track.slug} semester={semester.slug} discord={semester.isCurrent && Boolean(track.discordChannelId)} />
      </Window>

      <Window title={`POSTS (${items.length})`}>
        {items.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nothing posted yet. add the first lecture above.</p>
        ) : (
          <div className="space-y-3">
            {items.map((it) => (
              <Item key={it.id} item={it} author={it.author} now={now}>
                <div className="mt-3 flex flex-wrap items-start gap-2 border-t-2 border-ink/10 pt-3">
                  <span className="chip">{it.kind.toUpperCase()}</span>
                  <details className="min-w-0 flex-1">
                    <summary className="chip cursor-pointer">✎ EDIT</summary>
                    <div className="mt-3">
                      <ItemForm
                        track={track.slug}
                        semester={semester.slug}
                        discord={false}
                        initial={{
                          id: it.id,
                          kind: it.kind,
                          title: it.title,
                          body: it.body ?? "",
                          links: linksText(it.links),
                          when: it.happensAt ? toAmmanInput(it.happensAt) : "",
                          pinned: it.pinned,
                        }}
                      />
                    </div>
                  </details>
                  <form action={deleteItem}>
                    <input type="hidden" name="track" value={track.slug} />
                    <input type="hidden" name="semester" value={semester.slug} />
                    <input type="hidden" name="id" value={it.id} />
                    <ConfirmSubmit message={`Delete "${it.title}"? Members won't see it anymore.`}>DELETE</ConfirmSubmit>
                  </form>
                </div>
              </Item>
            ))}
          </div>
        )}
      </Window>

      <Window title={`STUDENTS (${students.length})`}>
        <div className="space-y-4">
          <StudentsForm track={track.slug} semester={semester.slug} />
          {students.length > 0 && (
            <>
              <p className="font-term text-lg text-ink/75">&gt; {active} of {students.length} solved something in the last 7 days.</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                  <thead>
                    <tr className="text-left font-pixel text-[8px] text-ink/70">
                      <th className="py-1 pr-2">STUDENT</th>
                      <th className="py-1 pr-2 text-right">RATING</th>
                      <th className="py-1 pr-2 text-right">7 DAYS</th>
                      <th className="py-1 pr-2 text-right">30 DAYS</th>
                      <th className="py-1 pr-2 text-right">TOTAL</th>
                      <th className="py-1 pr-2">LAST SOLVE</th>
                      <th className="py-1" />
                    </tr>
                  </thead>
                  <tbody className="divide-y-2 divide-ink/10">
                    {students.map((s) => (
                      <tr key={s.id} className={s.week === 0 ? "bg-signal/5" : ""}>
                        <td className="max-w-0 truncate py-1.5 pr-2">
                          <Link href={`/u/${encodeURIComponent(s.handle ?? "")}`} className="font-semibold hover:underline" style={{ color: rankInk(s.rating) }}>
                            {s.handle}
                          </Link>
                          <span className="block truncate text-xs text-ink/70">{s.name}</span>
                        </td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg">{s.rating ?? "—"}</td>
                        <td className={`py-1.5 pr-2 text-right font-term text-lg ${s.week === 0 ? "text-signal" : ""}`}>{s.week}</td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg">{s.month}</td>
                        <td className="py-1.5 pr-2 text-right font-term text-lg">{s.total}</td>
                        <td className="py-1.5 pr-2 font-term text-lg">{s.last ? dayFmt.format(s.last) : "never"}</td>
                        <td className="py-1.5 text-right">
                          <form action={removeStudent}>
                            <input type="hidden" name="track" value={track.slug} />
                    <input type="hidden" name="semester" value={semester.slug} />
                            <input type="hidden" name="user" value={s.id} />
                            <ConfirmSubmit message={`Remove ${s.handle} from ${track.name}?`}>REMOVE</ConfirmSubmit>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </Window>
    </div>
  );
}
