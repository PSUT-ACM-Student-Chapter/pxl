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
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 pb-1" data-tour={tour}>
      <ul className={`flex min-w-max gap-2${wrap ? " md:min-w-0 md:flex-wrap" : ""}`}>
        {tabs.map((t) => (
          <li key={t.label}>
            <Link
              href={t.href}
              aria-current={t.current ? "page" : undefined}
              className={`flex min-h-11 items-center gap-2 border-2 border-line px-4 py-2 text-sm font-semibold ${t.current ? "bg-navy text-paper" : "bg-panel hover:bg-sky/60"}`}
            >
              <span aria-hidden>{t.icon}</span>
              {t.label}
              {t.count !== undefined && (
                <span className={`border border-current px-1.5 font-term text-base leading-tight ${t.current ? "" : "text-ink/75"}`}>{t.count}</span>
              )}
              {t.live && <span className="bg-signal px-1 font-pixel text-[7px] text-white">LIVE</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
