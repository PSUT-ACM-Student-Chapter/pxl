import { Pxl } from "@/components/Pxl";
import { SectionHead } from "@/components/SectionHead";
import { MAP_URL, SOCIAL } from "@/data/site";

export function Contact() {
  return (
    <section aria-labelledby="contact-h" className="grid items-center gap-8 lg:grid-cols-[auto_1fr]">
      <Pxl mood="wow" size={120} className="mx-auto" />
      <div>
        <SectionHead id="contact" kicker="ping psutacm" title="SAY HI" />
        <div className="flex flex-wrap gap-3">
          {SOCIAL.map((s) => (
            <a key={s.href} href={s.href} rel="noopener" className="btn">
              {s.short.toUpperCase()} ↗
            </a>
          ))}
          <a href={MAP_URL} rel="noopener" className="btn btn-ghost">
            📍 FIND PSUT
          </a>
        </div>
        <p className="mt-4 text-sm text-ink/75">Princess Sumaya University for Technology, Al-Jubaiha, Amman, Jordan.</p>
      </div>
    </section>
  );
}
