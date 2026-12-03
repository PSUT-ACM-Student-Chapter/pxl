export function Window({
  title,
  children,
  className = "",
  bodyClassName = "p-3.5 sm:p-5",
  tour,
  barRight,
  barProps,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Marks the window for PXL's tour (data-tour). */
  tour?: string;
  /** Optional controls on the right edge of the title bar (e.g. drag handle). */
  barRight?: React.ReactNode;
  /** Optional attributes for the title bar header (e.g. drag handle cursor/events). */
  barProps?: React.HTMLAttributes<HTMLElement>;
}) {
  const { className: barClassName = "", ...restBarProps } = barProps ?? {};
  return (
    <section className={`window ${className}`} data-tour={tour}>
      <header className={`window-bar ${barClassName}`} {...restBarProps}>
        <span aria-hidden>▣</span>
        <span className="min-w-0 truncate">{title}</span>
        {barRight && <div className="ml-auto flex shrink-0 items-center gap-1">{barRight}</div>}
        <span className="dots" aria-hidden>
          <i />
          <i />
        </span>
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
