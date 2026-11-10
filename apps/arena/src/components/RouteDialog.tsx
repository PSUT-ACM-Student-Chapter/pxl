"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * A modal whose open state lives in the URL (e.g. /daily?day=…), so it can be
 * shared and survives a reload. The server renders it only when the URL asks
 * for it; closing it (✕, Esc or a click on the backdrop) goes to `closeHref`.
 */
export function RouteDialog({ closeHref, label, children }: { closeHref: string; label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={() => router.replace(closeHref, { scroll: false })}
      // A click outside the box lands on the <dialog> itself (its backdrop).
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="m-auto w-[calc(100%-2rem)] max-w-5xl bg-transparent p-0 backdrop:bg-ink/60"
    >
      <div className="relative">
        <button
          type="button"
          onClick={() => ref.current?.close()}
          className="absolute right-2 top-1.5 z-10 border-2 border-paper bg-signal px-2 py-0.5 font-pixel text-[9px] text-white hover:bg-console"
        >
          ✕ CLOSE
        </button>
        {children}
      </div>
    </dialog>
  );
}
