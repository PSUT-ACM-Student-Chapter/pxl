"use client";

import { useActionState } from "react";
import { runDriveSync, type SyncState } from "../actions";

export function SyncButton({ configured }: { configured: boolean }) {
  const [state, action, pending] = useActionState<SyncState>(runDriveSync, {});
  return (
    <form action={action} className="space-y-2">
      <button className="btn" disabled={pending || !configured}>
        {pending ? "SYNCING…" : "⇪ SYNC TO DRIVE"}
      </button>
      {!configured && <p className="font-term text-lg">Google Drive env vars not set — see README.</p>}
      {state.message && <p className="font-term text-lg text-acm-dark">&gt; {state.message}</p>}
      {state.error && <p className="font-term text-lg text-signal">! {state.error}</p>}
    </form>
  );
}
