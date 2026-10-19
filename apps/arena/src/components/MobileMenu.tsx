"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Phones: a MENU button in the top bar that opens the site menu as a panel.
 * It closes again on navigation (and with Esc), so it never covers the page
 * you just opened.
 */
export function MobileMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // Close after following a link: the layout (and this component) stays mounted across pages.
  const [seen, setSeen] = useState(`${pathname}?${search}`);
  if (seen !== `${pathname}?${search}`) {
    setSeen(`${pathname}?${search}`);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="mobile-menu"
        onClick={() => setOpen((o) => !o)}
        className="border-[3px] border-paper bg-acm px-3 py-2 font-pixel text-[9px] text-white"
      >
        {open ? "✕ CLOSE" : "☰ MENU"}
      </button>
      {open && (
        <div id="mobile-menu" className="absolute inset-x-0 top-full z-50 max-h-[80vh] overflow-y-auto border-b-[3px] border-ink bg-sky p-4 text-ink shadow-[0_6px_0_0_var(--color-ink)]">
          {children}
        </div>
      )}
    </div>
  );
}
