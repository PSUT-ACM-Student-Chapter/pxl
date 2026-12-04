import Link from "next/link";

/**
 * Unified workspace switcher shown to admins and heads of training on both
 * /coach (MY COACHING) and /coach/manage (COACHING MANAGER), keeping the
 * transition in one consistent spot without duplicate header/sidebar links.
 */
export function CoachingModeSwitch({
  mode,
  pendingApprovals = 0,
}: {
  mode: "personal" | "manage";
  pendingApprovals?: number;
}) {
  const item = (active: boolean) =>
    `flex min-h-11 items-center gap-2 px-4 py-2 font-pixel text-[9px] leading-relaxed transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
      active ? "bg-navy text-paper" : "bg-panel text-ink hover:bg-sky/50"
    }`;

  return (
    <nav aria-label="Coaching workspace" className="inline-grid grid-cols-2 border-[3px] border-line bg-panel shadow-[3px_3px_0_0_var(--color-shadow)]">
      <Link href="/coach" aria-current={mode === "personal" ? "page" : undefined} className={`justify-center ${item(mode === "personal")}`}>
        <span aria-hidden>🧑‍🏫</span>
        <span>MY COACHING</span>
      </Link>
      <Link
        href="/coach/manage"
        aria-current={mode === "manage" ? "page" : undefined}
        className={`justify-center border-l-[3px] border-line ${item(mode === "manage")}`}
      >
        <span aria-hidden>◉</span>
        <span>COACHING MANAGER</span>
        {pendingApprovals > 0 && (
          <span
            className={`border px-1.5 py-0.5 font-pixel text-[8px] leading-none ${
              mode === "manage" ? "border-paper bg-signal text-white" : "border-line bg-signal text-white"
            }`}
            title={`${pendingApprovals} coach application${pendingApprovals === 1 ? "" : "s"} waiting for approval`}
          >
            {pendingApprovals}
          </span>
        )}
      </Link>
    </nav>
  );
}
