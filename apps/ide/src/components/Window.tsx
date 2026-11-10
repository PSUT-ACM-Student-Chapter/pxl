export function Window({
  title,
  children,
  className = "",
  bodyClassName = "p-5 sm:p-6",
  tour,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Marks the window for PXL's tour (data-tour). */
  tour?: string;
}) {
  return (
    <section className={`window ${className}`} data-tour={tour}>
      <header className="window-bar">
        <span aria-hidden>▣</span>
        <span>{title}</span>
        <span className="dots" aria-hidden>
          <i />
          <i />
        </span>
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
