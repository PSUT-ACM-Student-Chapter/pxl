import Link from "next/link";
import { fullDateFmt } from "@/components/format";
import { Window } from "@/components/Window";
import { discordConfigured, getDiscordConfig, guildTextChannels } from "@/lib/discord";
import { HANDOVER_DOC_URL } from "@/lib/handover-core";
import { allSemesters, currentSemester, headsOf, semesterQuery } from "@/lib/semesters";
import { nextSemesterName } from "@/lib/track-input";
import { trackOverview } from "@/lib/tracks";
import { removeHeadOfTraining, removeTrainer } from "../actions";
import { ConfirmButton, HeadOfTrainingForm, NewSemesterForm, TrackSettingsForm, TrainerForm } from "../forms";

/**
 * Training: semester KPIs, current semester & head(s) of training, and a
 * 2-column track card grid with collapsible trainer & Discord settings.
 */
export async function Training({ canOpenHandover = false }: { canOpenHandover?: boolean }) {
  const [config, semester] = await Promise.all([
    discordConfigured() ? getDiscordConfig() : Promise.resolve(null),
    currentSemester(),
  ]);
  const [list, heads, semesters, channels] = await Promise.all([
    trackOverview(semester.id),
    headsOf(semester.id),
    allSemesters(),
    config?.guildId ? guildTextChannels(config.guildId).catch(() => null) : Promise.resolve(null),
  ]);

  const totalStudents = list.reduce((a, t) => a + t.students, 0);
  const totalLectures = list.reduce((a, t) => a + t.lectures, 0);
  const totalResources = list.reduce((a, t) => a + t.resources, 0);
  const totalTrainers = new Set(list.flatMap((t) => t.trainers.map((tr) => tr.userId))).size;
  const untrainedCount = list.filter((t) => t.trainers.length === 0).length;

  return (
    <div className="space-y-6">
      {/* Semester KPI strip */}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">SEMESTER</span>
          <span className="mt-1 block font-pixel text-sm leading-snug text-title">{semester.name.toUpperCase()}</span>
          <span className="block font-term text-base text-ink/75">since {fullDateFmt.format(semester.startsAt)}</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">ENROLLED</span>
          <span className="mt-1 block font-pixel text-xl text-title">{totalStudents}</span>
          <span className="block font-term text-base text-ink/75">across {list.length} tracks</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">CONTENT</span>
          <span className="mt-1 block font-pixel text-xl text-title">{totalLectures}</span>
          <span className="block font-term text-base text-ink/75">lectures · {totalResources} resources</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">STAFF</span>
          <span className="mt-1 block font-pixel text-xl text-title">{totalTrainers}</span>
          <span className={`block font-term text-base ${untrainedCount > 0 ? "text-signal" : "text-ink/75"}`}>
            {heads.length} head{heads.length === 1 ? "" : "s"}
            {untrainedCount > 0 ? ` · ${untrainedCount} track${untrainedCount === 1 ? "" : "s"} unstaffed` : " · all tracks staffed"}
          </span>
        </li>
      </ul>

      {/* Semester & Head of Training side by side */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Window title="SEMESTER_CONTROL">
          <div className="space-y-4">
            <p className="text-sm text-ink/85">
              Trainers post lectures, resources and student lists from{" "}
              <Link href="/training" className="underline">
                /training
              </Link>
              . Everything below belongs to <strong>{semester.name}</strong>.
            </p>
            {semesters.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-pixel text-[8px] text-ink/70">ARCHIVE:</span>
                {semesters
                  .filter((s) => !s.isCurrent)
                  .map((s) => (
                    <Link key={s.id} href={`/training${semesterQuery(s)}`} className="chip">
                      {s.name} ↗
                    </Link>
                  ))}
              </div>
            )}
            {canOpenHandover && (
              <div className="flex flex-wrap items-center gap-2">
                <Link href="/admin?section=system&tab=handover" className="btn !text-[8px]">
                  🎓 START NEW SEMESTER &amp; HANDOVER WIZARD →
                </Link>
              </div>
            )}
            <details>
              <summary className="chip cursor-pointer">QUICK ROLLOVER FORM…</summary>
              <div className="mt-3 space-y-3 border-t-2 border-ink/10 pt-3">
                <p className="text-sm">
                  Semester handover checklist:{" "}
                  <a
                    href={HANDOVER_DOC_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    HANDOVER.md ↗
                  </a>
                </p>
                <NewSemesterForm suggested={nextSemesterName(semester.name)} current={semester.name} />
              </div>
            </details>
          </div>
        </Window>

        <Window title={`HEAD_OF_TRAINING (${heads.length})`}>
          <div className="space-y-4">
            {heads.length === 0 ? (
              <p className="font-term text-lg text-signal">&gt; no head of training assigned for {semester.name} yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {heads.map((h) => (
                  <li key={h.userId} className="inline-flex items-center gap-1.5 border-2 border-line bg-surface pl-2.5 text-sm">
                    <span className="py-1 font-semibold">{h.handle ?? h.name}</span>
                    <form action={removeHeadOfTraining}>
                      <input type="hidden" name="user" value={h.userId} />
                      <ConfirmButton
                        message={`Remove ${h.handle ?? h.name} as head of training? Their posts stay.`}
                        className="border-l-2 border-line px-2 py-1 text-xs text-signal hover:bg-signal hover:text-white"
                      >
                        ✕
                      </ConfirmButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <HeadOfTrainingForm />
          </div>
        </Window>
      </div>

      {/* Track Card Grid */}
      <div className="grid gap-5 md:grid-cols-2 [&>*]:min-w-0">
        {list.map((t) => (
          <section key={t.slug} id={`track-${t.slug}`} className="scroll-mt-24">
            <Window title={`L${Math.max(0, t.position - 1)} · ${t.name.toUpperCase()}`}>
              <div className="space-y-4">
                {/* Track metrics + quick link */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5 font-term text-base">
                    <span className="border border-line/50 bg-surface px-2 py-0.5">
                      <strong>{t.students}</strong> students
                    </span>
                    <span className="border border-line/50 bg-surface px-2 py-0.5">
                      <strong>{t.lectures}</strong> lectures
                    </span>
                    <span className="border border-line/50 bg-surface px-2 py-0.5">
                      <strong>{t.resources}</strong> resources
                    </span>
                    <span className={`px-2 py-0.5 ${t.discordChannelId ? "bg-phosphor/40 text-ink" : "bg-beige text-ink/70"}`}>
                      {t.discordChannelId ? "Discord ✓" : "No Discord"}
                    </span>
                  </div>
                  <Link href={`/training/${t.slug}/manage`} className="chip">
                    MANAGE PANEL ↗
                  </Link>
                </div>

                {/* Assigned trainers */}
                <div>
                  <span className="label block">Trainers ({t.trainers.length})</span>
                  {t.trainers.length === 0 ? (
                    <p className="mt-1 font-term text-lg text-signal">&gt; none assigned yet</p>
                  ) : (
                    <ul className="mt-1.5 flex flex-wrap gap-2">
                      {t.trainers.map((tr) => (
                        <li key={tr.userId} className="inline-flex items-center gap-1 border-2 border-line bg-surface pl-2 text-xs">
                          <span className="py-1 font-semibold">{tr.handle ?? tr.name}</span>
                          <form action={removeTrainer}>
                            <input type="hidden" name="track" value={t.slug} />
                            <input type="hidden" name="user" value={tr.userId} />
                            <ConfirmButton
                              message={`Remove ${tr.handle ?? tr.name} as a ${t.name} trainer? Their posts stay.`}
                              className="border-l-2 border-line px-1.5 py-1 text-signal hover:bg-signal hover:text-white"
                            >
                              ✕
                            </ConfirmButton>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Collapsible add-trainer & settings */}
                <details className="border-t-2 border-ink/10 pt-3">
                  <summary className="chip cursor-pointer">ADD TRAINER &amp; SETTINGS ▾</summary>
                  <div className="mt-3 space-y-4">
                    <TrainerForm track={t.slug} />
                    <div className="border-t-2 border-ink/10 pt-3">
                      <TrackSettingsForm track={t.slug} description={t.description ?? ""} channel={t.discordChannelId} channels={channels} />
                    </div>
                  </div>
                </details>
              </div>
            </Window>
          </section>
        ))}
      </div>
    </div>
  );
}
