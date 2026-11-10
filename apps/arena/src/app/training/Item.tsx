import type { TrackItem } from "@/lib/tracks";
import { TIME_ZONE } from "@/lib/scoring";

// One lecture, resource or announcement, as members see it (and trainers, above their edit controls).

const whenFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });
const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TIME_ZONE });

/** `now` (ms) marks lectures that haven't happened yet as UPCOMING. */
export function Item({ item, author, now, children }: { item: TrackItem; author?: string | null; now: number; children?: React.ReactNode }) {
  const upcoming = item.happensAt && item.happensAt.getTime() > now;
  return (
    <article id={`item-${item.id}`} className="scroll-mt-24 border-2 border-line bg-surface p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 font-semibold">
          {item.pinned && <span className="mr-1.5 inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle bg-surface">📌 PINNED</span>}
          {upcoming && <span className="mr-1.5 inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle bg-amber">UPCOMING</span>}
          {item.title}
        </h3>
        <span className="font-term text-lg text-ink/70">
          {item.happensAt ? whenFmt.format(item.happensAt) : dayFmt.format(item.createdAt)}
          {author ? ` · ${author}` : ""}
        </span>
      </div>
      {item.body && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{item.body}</p>}
      {item.links.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {item.links.map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noreferrer noopener" className="btn btn-ghost px-3 py-1 text-sm">
                {l.label} ↗
              </a>
            </li>
          ))}
        </ul>
      )}
      {children}
    </article>
  );
}

const shortFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });

/** A lecture as one compact row in a track's list; its page has the notes and links. */
export function LectureRow({ item, number, href, now }: { item: TrackItem; number: number; href: string; now: number }) {
  const upcoming = item.happensAt && item.happensAt.getTime() > now;
  return (
    <a href={href} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 py-2 hover:bg-beige/60">
        <span className="w-8 shrink-0 text-right font-pixel text-[9px] text-ink/60">#{number}</span>
        <span className="min-w-0 flex-1 font-semibold">
          {item.pinned && <span className="mr-1.5 inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle bg-surface">📌</span>}
          {upcoming && <span className="mr-1.5 inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle bg-amber">UPCOMING</span>}
          {item.title}
        </span>
        <span className="font-term text-lg text-ink/70">
          {shortFmt.format(item.happensAt ?? item.createdAt)}
          {item.links.length ? ` · ${item.links.length} link${item.links.length === 1 ? "" : "s"}` : ""}
        </span>
        <span className="chip">OPEN ▶</span>
    </a>
  );
}

/** What a track search matches for an item: "#n", title, notes, link names and its date. */
export function searchText(item: TrackItem, number?: number) {
  return [number ? `#${number}` : "", item.title, item.body ?? "", ...item.links.map((l) => l.label), shortFmt.format(item.happensAt ?? item.createdAt)].join(" ").toLowerCase();
}

