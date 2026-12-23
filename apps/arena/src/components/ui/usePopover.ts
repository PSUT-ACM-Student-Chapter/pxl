"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

/**
 * Shared popover state and keyboard/outside-click behavior for menus (`ActionMenu`,
 * `Dropdown`, `AccountMenu`, `NotificationBell`). Closes on Escape, pointerdown
 * outside, and route change; supports ArrowDown/ArrowUp while focus is inside.
 */
export function usePopover({ arrows = true }: { arrows?: boolean } = {}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  if (open && openedAt !== pathname) {
    setOpen(false);
    setOpenedAt(pathname);
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector<HTMLButtonElement>("button")?.focus();
        return;
      }
      if (!arrows || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      if (!box.current?.contains(document.activeElement)) return;
      const focusables = [...(panel.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)") ?? [])];
      if (!focusables.length) return;
      e.preventDefault();
      const idx = focusables.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "ArrowDown" ? (idx + 1) % focusables.length : (idx <= 0 ? focusables.length - 1 : idx - 1);
      focusables[next]?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, arrows]);

  const toggle = () => {
    setOpen((v) => !v);
    setOpenedAt(pathname);
  };
  const close = () => setOpen(false);

  return { pathname, open, box, panel, id, toggle, close };
}
