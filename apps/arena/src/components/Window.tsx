export function Window({
  title,
  children,
  className = "",
  bodyClassName = "p-5 sm:p-6",
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`window ${className}`}>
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
