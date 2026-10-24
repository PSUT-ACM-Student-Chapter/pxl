"use client";

import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";

// Friendly fallback instead of a blank "Application error" page.
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Pxl mood="wow" size={130} />
      <Window title="ERROR.LOG" className="max-w-md">
        <p className="font-pixel text-xs leading-relaxed text-title">SOMETHING WENT WRONG</p>
        <p className="mt-3">That didn&apos;t work — usually a field had something unexpected in it. Nothing was saved.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <button className="btn" onClick={() => reset()}>↻ TRY AGAIN</button>
          <Link href="/" className="btn btn-ghost">◀ HOME</Link>
        </div>
      </Window>
    </div>
  );
}
