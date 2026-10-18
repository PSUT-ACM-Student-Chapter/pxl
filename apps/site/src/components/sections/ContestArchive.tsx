import { SectionHead } from "@/components/SectionHead";
import { Window } from "@/components/Window";
import contests from "@/data/contests.json";

// One window per section, in this order. A contest whose `section` isn't listed here is not shown.
const ARCHIVE_SECTIONS = ["Marathons", "Mini Marathons", "Contests", "Groups"] as const;

/** Links to every past PSUT contest, grouped by kind, newest first. */
export function ContestArchive() {
  return (
    <section aria-labelledby="archive-h">
      <SectionHead id="archive" kicker="ls ./archive" title="CONTEST ARCHIVE">
        Every PSUT Coding Marathon and Mini Marathon is still online. Practice on the real thing.
      </SectionHead>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {ARCHIVE_SECTIONS.map((sec) => (
          <Window key={sec} title={sec.toUpperCase().replace(" ", "_")} bodyClassName="p-3">
            <ul className="space-y-1">
              {contests
                .filter((c) => c.section === sec)
                // Entries without a year (e.g. ongoing training groups) go last.
                .sort((a, b) => (b.year || "0").localeCompare(a.year || "0"))
                .map((c) => (
                  <li key={c.url}>
                    <a href={c.url} rel="noopener" className="flex items-baseline justify-between gap-2 px-1 py-0.5 text-sm hover:bg-sky">
                      <span>{c.name.replace("PSUT ", "")}</span>
                      <span className="shrink-0 font-term text-lg text-ink/60">{c.year}</span>
                    </a>
                  </li>
                ))}
            </ul>
          </Window>
        ))}
      </div>
    </section>
  );
}
