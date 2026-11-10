"use client";

import { useEffect, useRef, useState } from "react";
import { THEMES, type ThemeId, applyTheme, currentTheme } from "@/lib/themes";

// The title bar's File menu: share a link, download the file, and pick a color
// theme. Closes on a pick, a click outside, or Escape.
export function FileMenu({ onShare, onDownload }: { onShare: () => void; onDownload: () => void }) {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeId>("pxl-light");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const pick = (fn: () => void) => () => {
    fn();
    setOpen(false);
  };
  const item = "flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-sm hover:bg-acm hover:text-white";

  const group = (dark: boolean) => (
    <>
      <p className="px-3 pt-2 pb-1 font-pixel text-[8px] tracking-widest text-ink/70">{dark ? "DARK" : "LIGHT"}</p>
      {THEMES.filter((t) => t.dark === dark).map((t) => (
        <button
          key={t.id}
          type="button"
          role="menuitemradio"
          aria-checked={theme === t.id}
          onClick={() => {
            applyTheme(t.id);
            setTheme(t.id);
          }}
          className={item}
        >
          <span className="w-3 shrink-0">{theme === t.id ? "✓" : ""}</span>
          {t.label}
        </button>
      ))}
    </>
  );

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          if (!open) setTheme(currentTheme());
          setOpen(!open);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`h-8 px-2 font-term text-lg hover:text-phosphor ${open ? "text-phosphor" : ""}`}
      >
        file ▾
      </button>
      {open && (
        <div
          role="menu"
          aria-label="File"
          className="absolute top-full left-0 z-50 mt-1 max-h-[80dvh] w-56 overflow-y-auto border-[3px] border-line bg-panel py-1 text-ink shadow-[4px_4px_0_0_var(--color-shadow)]"
        >
          <button type="button" role="menuitem" onClick={pick(onShare)} className={item} title="Copy a link to this file">
            <span className="w-3 shrink-0">⇪</span>Share link
          </button>
          <button type="button" role="menuitem" onClick={pick(onDownload)} className={item} title="Download this file">
            <span className="w-3 shrink-0">⇩</span>Download
          </button>
          <div className="my-1 border-t-2 border-line/30" />
          <p className="px-3 pt-1 font-pixel text-[8px] tracking-widest text-ink">THEME</p>
          {group(false)}
          {group(true)}
        </div>
      )}
    </div>
  );
}
