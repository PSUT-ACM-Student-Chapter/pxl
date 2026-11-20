"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { UserText } from "@/components/UserText";

const noop = () => () => {};

/** DOWNLOAD (.txt) and SAVE AS PDF (the browser's print of the sheet alone, black on white; globals.css). */
export function SheetExport({ handle, body, saved }: { handle: string; body: string; saved: string }) {
  const mounted = useSyncExternalStore(noop, () => true, () => false);

  const download = () => {
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `cheatsheet-${handle}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const print = () => {
    const html = document.documentElement;
    html.dataset.print = "sheet";
    window.addEventListener("afterprint", () => delete html.dataset.print, { once: true });
    window.print();
  };

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" className="btn btn-ghost" onClick={download}>
        DOWNLOAD
      </button>
      <button type="button" className="btn btn-ghost" onClick={print}>
        SAVE AS PDF
      </button>
      {mounted &&
        // A direct child of <body>, so the print styles can hide everything else.
        createPortal(
          <div className="print-sheet">
            <h1 className="text-xl font-bold">Cheat sheet · {handle}</h1>
            <p className="mb-4 text-sm">Saved {saved}</p>
            <UserText className="whitespace-pre-wrap font-mono text-sm" text={body} />
          </div>,
          document.body,
        )}
    </div>
  );
}
