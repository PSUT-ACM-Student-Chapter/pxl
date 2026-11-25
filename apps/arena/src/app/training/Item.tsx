import Link from "next/link";
import { fullDateFmt, weekdayTimeFmt } from "@/components/format";
import { Markdown } from "@/components/Markdown";
import { TIME_ZONE } from "@/lib/scoring";
import { embedForUrl } from "@/lib/track-input";
import type { TrackItem } from "@/lib/tracks";

// One lecture, resource or announcement, as members see it (and trainers, above their edit controls).

const whenFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: TIME_ZONE,
});

const CATEGORY_LABEL: Record<string, string> = {
  slides: "SLIDES",
  video: "VIDEO",
  article: "ARTICLE",
  sheet: "SHEET",
  template: "TEMPLATE",
  book: "BOOK",
  other: "RESOURCE",
};

/** Status badge for a lecture or item. */
export function StatusBadge({ item, now }: { item: TrackItem; now: number }) {
  if (item.status === "draft") {
    return <span className="mr-1.5 inline-block border-2 border-line bg-beige px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed">DRAFT</span>;
  }
  if (item.status === "live") {
    return <span className="mr-1.5 inline-block border-2 border-line bg-signal px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed text-white">● LIVE</span>;
  }
  if (item.happensAt && item.happensAt.getTime() > now) {
    return <span className="mr-1.5 inline-block border-2 border-line bg-amber px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed">UPCOMING</span>;
  }
  return null;
}

/** `now` (ms) marks lectures that haven't happened yet as UPCOMING. */
export function Item({
  item,
  author,
  now,
  showEmbeds = false,
  children,
}: {
  item: TrackItem;
  author?: string | null;
  now: number;
  showEmbeds?: boolean;
  children?: React.ReactNode;
}) {
  const embeds = showEmbeds
    ? item.links
        .map((l) => embedForUrl(l.url, l.label))
        .filter((e): e is NonNullable<typeof e> => Boolean(e))
    : [];

  return (
    <article id={`item-${item.id}`} className="scroll-mt-24 border-2 border-line bg-surface p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 font-semibold">
          {item.pinned && <span className="mr-1.5 inline-block border-2 border-line bg-surface px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed">📌 PINNED</span>}
          <StatusBadge item={item} now={now} />
          {item.category && (
            <span className="mr-1.5 inline-block border-2 border-line bg-sky/70 px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed">
              {CATEGORY_LABEL[item.category] ?? item.category.toUpperCase()}
            </span>
          )}
          {item.evergreen && (
            <span className="mr-1.5 inline-block border-2 border-line bg-phosphor px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed">
              EVERGREEN
            </span>
          )}
          {item.title}
        </h3>
        <span className="font-term text-lg text-ink/70">
          {item.happensAt ? whenFmt.format(item.happensAt) : fullDateFmt.format(item.createdAt)}
          {author ? ` · ${author}` : ""}
        </span>
      </div>

      {item.topics.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {item.topics.map((t) => (
            <span key={t} className="border border-line/60 bg-beige/70 px-1.5 py-0.5 font-term text-sm leading-none">
              #{t}
            </span>
          ))}
        </div>
      )}

      {item.body && (
        <div className="mt-3">
          <Markdown text={item.body} />
        </div>
      )}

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

      {embeds.length > 0 && (
        <div className="mt-4 space-y-3">
          {embeds.map((em) => (
            <details key={em.src} className="border-2 border-line bg-beige/30">
              <summary className="cursor-pointer px-3 py-2 font-pixel text-[9px]">
                {em.kind === "youtube" ? "▶ WATCH" : "📊 VIEW"} · {em.title.toUpperCase()}
              </summary>
              <div className="aspect-video w-full border-t-2 border-line bg-black">
                <iframe
                  src={em.src}
                  title={em.title}
                  className="h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            </details>
          ))}
        </div>
      )}

      {children}
    </article>
  );
}

/** A lecture as one spacious, scannable curriculum row in a track's list. */
export function LectureRow({
  item,
  number,
  href,
  now,
  progress,
  finished = false,
  locked = false,
}: {
  item: TrackItem;
  number: number;
  href: string;
  now: number;
  progress?: { solved: number; total: number; cleared?: boolean };
  finished?: boolean;
  locked?: boolean;
}) {
  if (locked) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-beige/20 px-3 py-3.5 opacity-85">
        <span className="grid h-9 w-9 shrink-0 place-items-center border-2 border-line bg-amber/40 font-pixel text-[10px]" title="Upcoming lecture">
          🔒
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-base font-semibold leading-snug">
            <StatusBadge item={item} now={now} />
            {item.title}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink/70">
            <span>#{number}</span>
            <span>· {weekdayTimeFmt.format(item.happensAt ?? item.createdAt)}</span>
            {item.topics.slice(0, 3).map((t) => (
              <span key={t} className="border border-line/40 bg-beige/60 px-1.5 py-0.5 font-term text-sm leading-none">
                #{t}
              </span>
            ))}
          </div>
        </div>
        <span className="inline-block border-2 border-line bg-amber/40 px-2.5 py-1 font-pixel text-[8px] leading-none">
          🔒 LOCKED UNTIL SESSION
        </span>
      </div>
    );
  }

  const done = Boolean(progress && progress.total > 0 && (progress.cleared || progress.solved >= progress.total));
  return (
    <Link href={href} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3.5 transition-colors hover:bg-beige/55">
      <span className={`grid h-9 w-9 shrink-0 place-items-center border-2 border-line font-pixel text-[9px] ${finished ? "bg-phosphor" : "bg-beige/50 text-ink/80"}`}>
        {finished ? "✓" : `#${number}`}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-base font-semibold leading-snug">
          {item.pinned && <span className="mr-1.5 inline-block border-2 border-line bg-surface px-1.5 py-0.5 align-middle font-pixel text-[8px] leading-relaxed">📌</span>}
          <StatusBadge item={item} now={now} />
          {item.title}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink/70">
          <span>#{number}</span>
          <span>· {weekdayTimeFmt.format(item.happensAt ?? item.createdAt)}</span>
          {item.liveCodeUrl && <span className="text-acm-dark">· 💻 Live code</span>}
          {item.links.length > 0 && (
            <span>
              · {item.links.length} link{item.links.length === 1 ? "" : "s"}
            </span>
          )}
          {item.topics.slice(0, 3).map((t) => (
            <span key={t} className="border border-line/40 bg-beige/60 px-1.5 py-0.5 font-term text-sm leading-none">
              #{t}
            </span>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {finished && (
          <span className="inline-block border-2 border-line bg-phosphor/60 px-2 py-1 font-pixel text-[8px] leading-none">
            ✓ FINISHED
          </span>
        )}
        {progress && progress.total > 0 && (
          <span
            className={`inline-block border-2 border-line px-2 py-1 font-pixel text-[8px] leading-none ${
              done ? "bg-phosphor" : progress.solved > 0 ? "bg-sky/70" : "bg-surface text-ink/75"
            }`}
          >
            {done ? "★ CLEARED" : `${progress.solved}/${progress.total}`}
          </span>
        )}
        <span className="chip">OPEN ▶</span>
      </div>
    </Link>
  );
}

/** What a track search matches for an item: "#n", title, topics, category, notes, link names and its date. */
export function searchText(item: TrackItem, number?: number) {
  return [
    number ? `#${number}` : "",
    item.title,
    ...item.topics,
    item.category ?? "",
    item.evergreen ? "evergreen" : "",
    item.body ?? "",
    ...item.links.map((l) => l.label),
    weekdayTimeFmt.format(item.happensAt ?? item.createdAt),
  ]
    .join(" ")
    .toLowerCase();
}
