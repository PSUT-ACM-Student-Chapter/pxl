"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Pxl } from "@/components/Pxl";
import { loadsPage } from "@/lib/nav";

const SHOW_AFTER_MS = 100;
const GIVE_UP_MS = 10_000;

/**
 * The amber bar under the header, with PXL walking on its tip, while a page or
 * form is loading. Starts on a same-site link click or a form submit; ends when
 * the URL changes, on `pxl:done` (a SubmitButton's action returned) or after 10 s.
 */
export function LoadingBar() {
  const [state, setState] = useState<"off" | "on" | "done">("off");
  const timers = useRef<number[]>([]);
  const finishRef = useRef<() => void>(null);
  const url = `${usePathname()}?${useSearchParams()}`;

  useEffect(() => {
    const clear = () => timers.current.splice(0).forEach(clearTimeout);
    const start = () => {
      clear();
      setState("off");
      timers.current.push(window.setTimeout(() => setState("on"), SHOW_AFTER_MS), window.setTimeout(finish, GIVE_UP_MS));
    };
    const finish = () => {
      clear();
      setState((s) => (s === "on" ? "done" : s));
      timers.current.push(window.setTimeout(() => setState("off"), 300));
    };
    finishRef.current = finish;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      if (loadsPage(a.href, location.href)) start();
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      if (!form.target || form.target === "_self") start();
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("pxl:done", finish);
    window.addEventListener("pageshow", finish);
    return () => {
      clear();
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("pxl:done", finish);
      window.removeEventListener("pageshow", finish);
    };
  }, []);

  // A new URL means the page arrived.
  useEffect(() => finishRef.current?.(), [url]);

  if (state === "off") return null;
  return (
    <div aria-hidden className={`loading-bar ${state === "done" ? "loading-bar-done" : ""}`}>
      <Pxl size={14} mood="happy" className="loading-pxl" />
    </div>
  );
}
