/**
 * The heading every page section starts with: a terminal-style kicker line
 * ("> ls ./programs"), the pixel-font title, and an optional intro sentence.
 * `id` is the anchor the nav links to; the h2 gets `${id}-h` so the section
 * can point `aria-labelledby` at it.
 */
export function SectionHead({ id, kicker, title, children }: { id: string; kicker: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-8 max-w-2xl" id={id}>
      <p className="font-term text-xl text-acm-dark">&gt; {kicker}</p>
      <h2 id={`${id}-h`} className="section-title mt-1">{title}</h2>
      {children && <p className="mt-3 text-ink/80">{children}</p>}
    </div>
  );
}
