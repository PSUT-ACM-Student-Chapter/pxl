import { SectionHead } from "@/components/SectionHead";
import { Window } from "@/components/Window";
import { MISSION, STORY } from "@/data/site";

export function About() {
  return (
    <section aria-labelledby="about-h">
      <SectionHead id="about" kicker="cat README.TXT" title="WHO WE ARE" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Window title="OUR_STORY.TXT">
          <p>{STORY}</p>
          <p className="mt-3">
            By encouraging student chapters on campuses, ACM introduces students to the benefits of a professional
            organization. At PSUT, that has meant more than a decade of training, contests and community.
          </p>
        </Window>
        <Window title="MISSION.TXT" bodyClassName="p-5 paper-lines">
          {MISSION.map((p) => (
            <p key={p.slice(0, 20)} className="mb-3 last:mb-0">
              {p}
            </p>
          ))}
        </Window>
      </div>
    </section>
  );
}
