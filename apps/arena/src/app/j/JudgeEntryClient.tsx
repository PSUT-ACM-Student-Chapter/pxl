"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatRoomCode, normalizeRoomCode } from "@/lib/icpc-judge-invite-utils";

export function JudgeEntryClient() {
  const router = useRouter();
  const [roomCode, setRoomCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = normalizeRoomCode(roomCode);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (normalized.length < 6) {
      setError("Enter all 6 characters of the Judge Room Code (e.g. 7K4-M9P).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/j/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomCode: normalized }),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; redirectTo: string }
        | { ok: false; error?: string }
        | null;
      if (!res.ok || !data || !data.ok) {
        setError((data && !data.ok && data.error) || "Could not find an active judge room with that code.");
        return;
      }
      router.push(data.redirectTo);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="judge-room-code" className="block font-mono text-xs font-bold uppercase text-ink/80">
          Judge Room Code
        </label>
        <input
          id="judge-room-code"
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          value={roomCode}
          onChange={(e) => {
            setRoomCode(formatRoomCode(e.target.value));
            if (error) setError(null);
          }}
          placeholder="7K4-M9P"
          maxLength={20}
          className="w-full border-2 border-line bg-surface px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.22em] text-title uppercase focus:border-acm focus:outline-none"
        />
        <p className="font-term text-xs text-ink/70">
          Get the 6-character code from the judge room whiteboard or contest organizer.
        </p>
      </div>

      {error && (
        <div role="alert" className="border-2 border-signal bg-signal/10 px-3.5 py-2.5 font-mono text-xs text-signal">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={busy || normalized.length < 6}
        className="inline-flex w-full items-center justify-center border-2 border-line bg-acm px-4 py-3 font-mono text-sm font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "CHECKING CODE…" : "CONTINUE TO JUDGE ROOM →"}
      </button>
    </form>
  );
}
