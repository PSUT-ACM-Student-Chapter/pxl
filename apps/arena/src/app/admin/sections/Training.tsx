import Link from "next/link";
import { Window } from "@/components/Window";
import { discordConfigured, getDiscordConfig, guildTextChannels } from "@/lib/discord";
import { allSemesters, currentSemester, headsOf, semesterQuery } from "@/lib/semesters";
import { nextSemesterName } from "@/lib/track-input";
import { trackOverview } from "@/lib/tracks";
import { removeHeadOfTraining, removeTrainer } from "../actions";
import { ConfirmButton, HeadOfTrainingForm, NewSemesterForm, TrackSettingsForm, TrainerForm } from "../forms";

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Amman" });

/**
 * Training: the current semester (and starting the next), its head(s) of
 * training, each track's trainers, description and Discord channel. Trainers
 * edit the content themselves.
 */
export async function Training() {
  const config = discordConfigured() ? await getDiscordConfig() : null;
  const semester = await currentSemester();
  const [list, heads, semesters, channels] = await Promise.all([
    trackOverview(semester.id),
    headsOf(semester.id),
    allSemesters(),
    config?.guildId ? guildTextChannels(config.guildId).catch(() => null) : Promise.resolve(null),
  ]);
  return (
    <div className="space-y-6">
      <p className="text-sm">
        Trainers post lectures, resources and announcements for their track and keep a list of their students, from the trainer panel on{" "}
        <Link href="/training" className="underline">/training</Link>. Every member can read every track.
      </p>
      <Window title="SEMESTER.EXE">
        <div className="space-y-4">
          <p className="font-term text-xl">
            &gt; now: <strong>{semester.name}</strong> (since {dayFmt.format(semester.startsAt)}). Trainers, students, the head of training and every post below belong to it.
          </p>
          {semesters.length > 1 && (
            <p className="text-sm">
              <span className="text-ink/70">Archive: </span>
              {semesters
                .filter((s) => !s.isCurrent)
                .map((s, i) => (
                  <span key={s.id}>
                    {i > 0 && ", "}
                    <Link href={`/training${semesterQuery(s)}`} className="underline">{s.name}</Link>
                  </span>
                ))}
            </p>
          )}
          <details>
            <summary className="chip cursor-pointer">START THE NEXT SEMESTER…</summary>
            <div className="mt-3 space-y-3">
              <p className="text-sm">Checklist for each semester and for passing the site to a new committee: <a href="https://github.com/PSUT-ACM-Student-Chapter/pxl-arena/blob/main/HANDOVER.md" target="_blank" rel="noreferrer" className="underline">HANDOVER.md ↗</a></p>
              <NewSemesterForm suggested={nextSemesterName(semester.name)} current={semester.name} />
            </div>
          </details>
        </div>
      </Window>
      <Window title="HEAD_OF_TRAINING.EXE">
        <div className="space-y-4">
          {heads.length === 0 ? (
            <p className="text-sm text-ink/70">No head of training for {semester.name} yet.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10 text-sm">
              {heads.map((h) => (
                <li key={h.userId} className="flex flex-wrap items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-semibold">{h.handle ?? h.name}</span> <span className="text-ink/70">{h.email}</span>
                  </span>
                  <form action={removeHeadOfTraining}>
                    <input type="hidden" name="user" value={h.userId} />
                    <ConfirmButton message={`Remove ${h.handle ?? h.name} as head of training? Their posts stay.`}>REMOVE</ConfirmButton>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <HeadOfTrainingForm />
        </div>
      </Window>
      <Window title="TRACKS.TBL">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <thead>
              <tr className="text-left font-pixel text-[8px] text-ink/70">
                <th className="py-1 pr-2">TRACK</th>
                <th className="py-1 pr-2">TRAINERS</th>
                <th className="py-1 pr-2 text-right">STUDENTS</th>
                <th className="py-1 pr-2 text-right">LECTURES</th>
                <th className="py-1">DISCORD</th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-ink/10">
              {list.map((t) => (
                <tr key={t.slug}>
                  <td className="py-1.5 pr-2">
                    <a href={`#track-${t.slug}`} className="font-semibold hover:underline">L{Math.max(0, t.position - 1)} · {t.name}</a>
                  </td>
                  <td className={`py-1.5 pr-2 ${t.trainers.length ? "" : "text-signal"}`}>{t.trainers.length ? t.trainers.map((tr) => tr.handle ?? tr.name).join(", ") : "none yet"}</td>
                  <td className="py-1.5 pr-2 text-right font-term text-lg">{t.students}</td>
                  <td className="py-1.5 pr-2 text-right font-term text-lg">{t.lectures}</td>
                  <td className="py-1.5">{t.discordChannelId ? "✓" : <span className="text-ink/70">not posted</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Window>
      {list.map((t) => (
        <section key={t.slug} id={`track-${t.slug}`} className="scroll-mt-24">
        <Window title={`${t.name.toUpperCase()}.TRK`}>
          <div className="space-y-5">
            <p className="font-term text-lg text-ink/75">
              &gt; {t.lectures} lectures · {t.resources} resources · {t.students} students ·{" "}
              <Link href={`/training/${t.slug}/manage`} className="underline">open its panel</Link>
            </p>
            <div>
              <h3 className="label">Trainers</h3>
              {t.trainers.length === 0 ? (
                <p className="mt-1 text-sm text-ink/70">No trainers yet.</p>
              ) : (
                <ul className="mt-1 divide-y-2 divide-ink/10 text-sm">
                  {t.trainers.map((tr) => (
                    <li key={tr.userId} className="flex flex-wrap items-center gap-3 py-1.5">
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-semibold">{tr.handle ?? tr.name}</span> <span className="text-ink/70">{tr.email}</span>
                      </span>
                      <form action={removeTrainer}>
                        <input type="hidden" name="track" value={t.slug} />
                        <input type="hidden" name="user" value={tr.userId} />
                        <ConfirmButton message={`Remove ${tr.handle ?? tr.name} as a ${t.name} trainer? Their posts stay.`}>REMOVE</ConfirmButton>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <TrainerForm track={t.slug} />
            <details>
              <summary className="chip cursor-pointer">DESCRIPTION &amp; DISCORD CHANNEL…</summary>
              <div className="mt-3">
                <TrackSettingsForm track={t.slug} description={t.description ?? ""} channel={t.discordChannelId} channels={channels} />
              </div>
            </details>
          </div>
        </Window>
        </section>
      ))}
    </div>
  );
}
