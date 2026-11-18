"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export const BUSY_WAIT_MS = 6000;

/** If the profile's data is stale, pull fresh Codeforces data in the background, then re-render. */
export function ProfileRefresher({ handle, stale }: { handle: string; stale: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"syncing" | "done" | "failed" | null>(stale ? "syncing" : null);

  useEffect(() => {
    if (!stale) return;
    let cancelled = false;
    fetch(`/api/refresh/${encodeURIComponent(handle)}`, { method: "POST" })
      .then(async (res) => {
        if (cancelled) return;
        const body = (await res.json().catch(() => ({}))) as { updated?: boolean; busy?: boolean };
        // Another refresh of this member is running (another tab or viewer): pick up its result a little later.
        if (body.busy) await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
        if (cancelled) return;
        setState(res.ok ? "done" : "failed");
        if (body.updated || body.busy) router.refresh();
      })
      .catch(() => !cancelled && setState("failed"));
    return () => {
      cancelled = true;
    };
  }, [handle, stale, router]);

  if (!state) return null;
  return (
    <p className="font-term text-lg text-acm-dark" role="status">
      {state === "syncing" && <>↻ syncing with Codeforces…</>}
      {state === "done" && <>✓ up to date with Codeforces</>}
      {state === "failed" && <>Codeforces didn&apos;t answer; showing the last synced data.</>}
    </p>
  );
}
