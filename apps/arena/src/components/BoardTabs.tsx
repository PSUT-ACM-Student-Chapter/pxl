import Link from "next/link";
import type { SubItem } from "./sections";

/**
 * The scoreboards as one row of tabs (grouped: points, classic, habits). It
 * scrolls sideways on phones; the current board is marked.
 */
export function BoardTabs({ groups, current, href }: { groups: { title: string; items: SubItem[] }[]; current: string; href: (id: string) => string }) {
  return (
    <nav aria-label="Scoreboards" className="-mx-4 overflow-x-auto px-4 pb-2">
      <div className="flex min-w-max items-end gap-4 md:min-w-0 md:flex-wrap">
        {groups.map((g) => (
          <div key={g.title}>
            <p className="mb-1 font-pixel text-[8px] tracking-widest text-ink/70">{g.title}</p>
            <ul className="flex flex-wrap gap-2">
              {g.items.map((b) => {
                const here = b.id === current;
                return (
                  <li key={b.id}>
                    <Link
                      href={href(b.id)}
                      aria-current={here ? "page" : undefined}
                      title={b.hint}
                      className={`flex min-h-11 items-center gap-2 border-2 border-ink px-3 py-1.5 font-pixel text-[9px] leading-relaxed ${
                        here ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]" : "bg-panel shadow-[3px_3px_0_0_var(--color-shadow)] hover:bg-sky/60"
                      }`}
                    >
                      <span aria-hidden className={`grid h-6 w-6 place-items-center border-2 border-ink font-sans text-xs font-bold ${b.color}`}>
                        {b.icon}
                      </span>
                      {b.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
