import Link from "next/link";
import { Window } from "@/components/Window";
import { discordConfigured, getDiscordConfig, guildTextChannels } from "@/lib/discord";
import { headsOfTraining, trackOverview } from "@/lib/tracks";
import { removeHeadOfTraining, removeTrainer } from "../actions";
import { ConfirmButton, HeadOfTrainingForm, TrackSettingsForm, TrainerForm } from "../forms";

/** Training tracks: each track's trainers, description and Discord channel. Trainers edit the content themselves. */
export async function Training() {
  const config = discordConfigured() ? await getDiscordConfig() : null;
  const [list, heads, channels] = await Promise.all([
    trackOverview(),
    headsOfTraining(),
    config?.guildId ? guildTextChannels(config.guildId).catch(() => null) : Promise.resolve(null),
  ]);
  return (
    <div className="space-y-6">
      <p className="text-sm">
        Trainers post lectures, resources and announcements for their track and keep a list of their students, from the trainer panel on{" "}
        <Link href="/training" className="underline">/training</Link>. Every member can read every track.
      </p>
      <Window title="HEAD_OF_TRAINING.EXE">
        <div className="space-y-4">
          {heads.length === 0 ? (
            <p className="text-sm text-ink/70">No head of training yet.</p>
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
      {list.map((t) => (
        <Window key={t.slug} title={`${t.name.toUpperCase()}.TRK`}>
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
            <TrackSettingsForm track={t.slug} description={t.description ?? ""} channel={t.discordChannelId} channels={channels} />
          </div>
        </Window>
      ))}
    </div>
  );
}
