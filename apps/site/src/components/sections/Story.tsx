import { SectionHead } from "@/components/SectionHead";
import { Storyline } from "@/components/Storyline";
import { TIMELINE } from "@/data/timeline";

export function Story() {
  return (
    <section aria-labelledby="story-h">
      <SectionHead id="story" kicker="load SAVEFILE" title="OUR STORY">
        Pick a year. ★ marks the big ones.
      </SectionHead>
      <Storyline years={TIMELINE} />
    </section>
  );
}
