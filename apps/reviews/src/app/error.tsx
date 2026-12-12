"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@/lib/stale-action";

// Friendly fallback instead of a blank "Application error" page.
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = isStaleDeploymentError(error);

  useEffect(() => {
    if (stale) tryReloadForStaleDeployment();
  }, [stale]);

  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Pxl mood="wow" size={130} />
      <Window title={stale ? "UPDATE.LOG" : "ERROR.LOG"} className="max-w-md">
        <p className="font-pixel text-xs leading-relaxed text-navy">
          {stale ? "NEW VERSION LIVE" : "SOMETHING WENT WRONG"}
        </p>
        <p className="mt-3">
          {stale
            ? "A new version of PXL Reviews was just deployed, so this tab is out of date. Reload to continue — nothing was saved."
            : "That didn't work — usually a field had something unexpected in it. Nothing was saved."}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          {stale ? (
            <>
              <button type="button" className="btn" onClick={() => window.location.reload()}>
                ↻ RELOAD PAGE
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- hard navigation required to drop stale client bundle */}
              <a href="/" className="btn btn-ghost">
                ◀ HOME
              </a>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => reset()}>
                ↻ TRY AGAIN
              </button>
              <Link href="/" className="btn btn-ghost">
                ◀ HOME
              </Link>
            </>
          )}
        </div>
      </Window>
    </div>
  );
}
