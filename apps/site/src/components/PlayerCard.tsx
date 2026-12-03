export type Member = { name: string; role: string; photo?: string; linkedin?: string };
export type Committee = { year: number; members: Member[] };

/** One member as a "player select" card. */
export function PlayerCard({ m, small = false }: { m: Member; small?: boolean }) {
  const body = (
    <>
      <div className={`pixel-frame mx-auto overflow-hidden ${small ? "h-20 w-20" : "h-28 w-28 sm:h-32 sm:w-32"}`}>
        {m.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.photo} alt="" loading="lazy" decoding="async" width={128} height={128} className="h-full w-full object-cover" />
        ) : (
          <span className="grid h-full w-full place-items-center font-pixel text-lg text-navy">
            {m.name
              .split(" ")
              .map((p) => p[0])
              .slice(0, 2)
              .join("")}
          </span>
        )}
      </div>
      <p className={`mt-3 font-semibold leading-snug ${small ? "text-xs" : "text-sm"}`}>{m.name}</p>
      <p className={`font-term leading-tight text-acm-dark ${small ? "text-base" : "text-lg"}`}>{m.role}</p>
      {m.linkedin && <span className="font-term text-base text-ink/60">LinkedIn →</span>}
    </>
  );
  return m.linkedin ? (
    <a href={m.linkedin} rel="noopener" className="lift block border-[3px] border-transparent p-2 text-center hover:border-ink hover:bg-paper" aria-label={`${m.name}, ${m.role}, on LinkedIn`}>
      {body}
    </a>
  ) : (
    <div className="p-2 text-center">{body}</div>
  );
}
