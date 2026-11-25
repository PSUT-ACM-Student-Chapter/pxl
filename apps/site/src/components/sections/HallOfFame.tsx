import { SectionHead } from "@/components/SectionHead";
import { HIGH_SCORES } from "@/data/timeline";

// The first photo is shown wide across the top; the rest sit in a row of three under it.
const GALLERY = [
  { src: "/photos/img4.webp", caption: "ACPC 2019: first and second place" },
  { src: "/photos/img1.webp", caption: "ACPC 2018: first place" },
  { src: "/photos/img3.webp", caption: "In the contest hall" },
  { src: "/photos/img2.webp", caption: "ACPC medals" },
];

/** The arcade "HIGH SCORES" table of the chapter's best results, next to a photo gallery. */
export function HallOfFame() {
  return (
    <section aria-labelledby="fame-h">
      <SectionHead id="fame" kicker="cat HIGHSCORES.DAT" title="HALL OF FAME">
        PSUT teams have represented Jordan at the ICPC World Finals three times, and won the ACPC, the JCPC and
        IEEEXtreme.
      </SectionHead>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.1fr]">
        <div className="crt overflow-x-auto p-4">
          <p className="text-center font-pixel text-xs">★ HIGH SCORES ★</p>
          <table className="mt-4 w-full text-lg leading-tight">
            <thead>
              <tr className="text-left opacity-75">
                <th className="pb-2 pr-3 font-normal">RANK</th>
                <th className="pb-2 pr-3 font-normal">TEAM</th>
                <th className="pb-2 pr-3 font-normal">CONTEST</th>
                <th className="pb-2 font-normal">YEAR</th>
              </tr>
            </thead>
            <tbody>
              {HIGH_SCORES.map((h, i) => (
                <tr key={i} className={i === 0 ? "text-amber" : ""}>
                  <td className="py-1 pr-3 align-top">{h.rank}</td>
                  <td className="py-1 pr-3 align-top">{h.who}</td>
                  <td className="py-1 pr-3 align-top opacity-90">{h.what}</td>
                  <td className="py-1 align-top">{h.year}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-center text-base opacity-70">
            + the 2015/16 ACM Excellence Award for Outstanding Community Service
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {GALLERY.map((g, i) => (
            <figure key={g.src} className={`pixel-frame overflow-hidden ${i === 0 ? "col-span-3" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.src} alt={g.caption} loading="lazy" decoding="async" className={`w-full object-cover ${i === 0 ? "aspect-[16/7]" : "aspect-[4/3]"}`} />
              <figcaption className="border-t-[3px] border-ink bg-paper px-2 py-1 font-term text-base leading-tight sm:text-lg">{g.caption}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
