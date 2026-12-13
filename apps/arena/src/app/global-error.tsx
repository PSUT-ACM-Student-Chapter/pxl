"use client";

import { useEffect } from "react";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@/lib/stale-action";
import "./globals.css";

// Catches errors thrown inside RootLayout (e.g. navbar actions) that bypass app/error.tsx.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = isStaleDeploymentError(error);

  useEffect(() => {
    if (stale) tryReloadForStaleDeployment();
  }, [stale]);

  return (
    <html lang="en" data-theme="system" className="h-full">
      <body className="flex min-h-full items-center justify-center p-6 font-sans antialiased">
        <div className="flex flex-col items-center gap-6 text-center">
          <Pxl mood="wow" size={130} />
          <Window title={stale ? "UPDATE.LOG" : "ERROR.LOG"} className="max-w-md">
            <p className="font-pixel text-xs leading-relaxed text-title">
              {stale ? "NEW VERSION LIVE" : "SOMETHING WENT WRONG"}
            </p>
            <p className="mt-3">
              {stale
                ? "A new version of PXL Arena was just deployed, so this tab is out of date. Reload to continue — nothing was saved."
                : "Something went wrong while loading this page. Try again or return home."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                className="btn"
                onClick={() => (stale ? window.location.reload() : reset())}
              >
                {stale ? "↻ RELOAD PAGE" : "↻ TRY AGAIN"}
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- hard navigation required after root layout error */}
              <a href="/" className="btn btn-ghost">
                ◀ HOME
              </a>
            </div>
          </Window>
        </div>
      </body>
    </html>
  );
}
