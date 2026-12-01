import { PastCommittees } from "@/components/Committees";
import { type Committee, PlayerCard } from "@/components/PlayerCard";
import { SectionHead } from "@/components/SectionHead";
import { Window } from "@/components/Window";
import committeesData from "@/data/committees.json";

// committees.json is ordered oldest first: the last entry is this year's committee,
// and the rest are shown newest first under PAST_COMMITTEES.LOG.
const committees = committeesData as Committee[];
const current = committees[committees.length - 1];
const past = committees.slice(0, -1).reverse();

/** This year's committee (group photo + player cards) and every past committee. */
export function Team() {
  return (
    <section aria-labelledby="team-h">
      <SectionHead id="team" kicker="select PLAYER" title={`THE ${current.year}–${current.year + 1} COMMITTEE`}>
        The students running the chapter this year. Tap a card to find them on LinkedIn.
      </SectionHead>
      <figure className="pixel-frame mb-8 overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/photos/committee-${current.year}.webp`} alt={`The ${current.year}–${current.year + 1} committee`} loading="lazy" decoding="async" className="aspect-[16/7] w-full object-cover" />
      </figure>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {current.members.map((m) => (
          <PlayerCard key={m.name + m.role} m={m} />
        ))}
      </div>

      <Window title="PAST_COMMITTEES.LOG" className="mt-12">
        <p className="mb-4 text-sm">Every committee since the chapter was founded in 2014. Thank you, all of you.</p>
        <PastCommittees committees={past} />
      </Window>
    </section>
  );
}
