import Link from "next/link";

export type TabLink = {
  href: string;
  icon: string;
  label: string;
  current: boolean;
  /** A count beside the label (open rounds, upcoming contests…). */
  count?: number;
  /** A red LIVE tag. */
  live?: boolean;
};

/**
 * A page's tabs: links (so each tab has its own address), scrolling sideways
 * on phones. With `wrap`, they wrap onto more lines from tablet width instead.
 */
export function Tabs({ label, tabs, tour, wrap = false }: { label: string; tabs: TabLink[]; tour?: string; wrap?: boolean }) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto border-b-2 border-line/20 px-4" data-tour={tour}>
      <ul className={`flex min-w-max gap-1${wrap ? " md:min-w-0 md:flex-wrap" : ""}`}>
        {tabs.map((t) => (
          <li key={t.label}>
            <Link
              href={t.href}
              aria-current={t.current ? "page" : undefined}
              className={`-mb-[2px] flex min-h-10 items-center gap-2 border-b-[3px] px-3.5 py-2 text-sm font-semibold transition-colors ${
                t.current
                  ? "border-acm bg-panel/80 text-title"
                  : "border-transparent text-ink/70 hover:border-line/30 hover:bg-panel/40 hover:text-ink"
              }`}
            >
              <span aria-hidden className="text-base leading-none">{t.icon}</span>
              {t.label}
              {t.count !== undefined && (
                <span className={`rounded-none border px-1.5 font-mono text-xs leading-tight ${t.current ? "border-acm/50 bg-sky/40 text-title" : "border-line/25 text-ink/70"}`}>
                  {t.count}
                </span>
              )}
              {t.live && <span className="bg-signal px-1 font-pixel text-[7px] text-white">LIVE</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
