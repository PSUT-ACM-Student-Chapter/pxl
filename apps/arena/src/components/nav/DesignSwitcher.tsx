"use client";

import { savePref } from "./prefs";

// Only while comparing the redesigns (DESIGN_PREVIEW=1): flip between them.
const NAMES = { a: "A · Refined retro", b: "B · Arcade", c: "C · Clean modern" } as const;

export function DesignSwitcher({ current }: { current: keyof typeof NAMES }) {
  const pick = (d: string) => {
    savePref("pxl-design", d);
    location.reload();
  };
  return (
    <div
      role="group"
      aria-label="Design preview"
      className="fixed right-3 bottom-20 z-50 border-2 border-ink bg-amber p-2 font-sans text-xs text-ink shadow-[3px_3px_0_0_#13162b] md:bottom-3"
    >
      <p className="mb-1 font-semibold">DESIGN PREVIEW</p>
      <div className="flex flex-col gap-1">
        {(Object.keys(NAMES) as (keyof typeof NAMES)[]).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => pick(d)}
            aria-pressed={current === d}
            className={`border border-ink px-2 py-1 text-left ${current === d ? "bg-ink font-semibold text-paper" : "bg-white hover:bg-paper"}`}
          >
            {NAMES[d]}
          </button>
        ))}
      </div>
    </div>
  );
}
