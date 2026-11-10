import { SectionHead } from "@/components/SectionHead";
import { PROGRAMS } from "@/data/site";

export function Programs() {
  return (
    <section aria-labelledby="programs-h">
      <SectionHead id="programs" kicker="ls ./programs" title="WHAT WE DO">
        From your first loop to the ICPC World Finals.
      </SectionHead>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {PROGRAMS.map((p) => (
          <li key={p.title} className="window lift flex flex-col">
            <div className="flex items-center gap-3 border-b-[3px] border-ink bg-sky px-4 py-3">
              <span aria-hidden className="grid h-10 w-10 place-items-center border-[3px] border-ink bg-paper text-xl">
                {p.icon}
              </span>
              <h3 className="font-pixel text-[10px] leading-relaxed">{p.title.toUpperCase()}</h3>
            </div>
            <p className="flex-1 p-4 text-sm">{p.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
