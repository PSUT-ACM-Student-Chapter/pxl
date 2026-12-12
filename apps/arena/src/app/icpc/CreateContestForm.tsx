"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createIcpcContestAction } from "./actions";

export function CreateContestForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [linkExistingDj, setLinkExistingDj] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn btn-primary">
        + NEW ICPC CONTEST
      </button>
    );
  }

  return (
    <div className="border-2 border-line bg-panel p-6 shadow-hard space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-line/30 pb-3">
        <h2 className="font-pixel text-sm text-title">CREATE ICPC CONTEST</h2>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setLinkExistingDj(false);
            setOpen(false);
          }}
          className="btn btn-ghost text-xs"
        >
          CANCEL
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          const fd = new FormData(e.currentTarget);
          if (linkExistingDj) {
            const trimmedDjId = String(fd.get("domjudgeContestId") ?? "").trim();
            if (!trimmedDjId) {
              setError("Enter an existing DOMjudge Contest ID.");
              return;
            }
            fd.set("domjudgeContestId", trimmedDjId);
          }
          const rawStart = String(fd.get("startsAt") ?? "").trim();
          if (rawStart) {
            const parsed = new Date(rawStart);
            if (!Number.isNaN(parsed.getTime())) {
              fd.set("startsAtIso", parsed.toISOString());
            }
          }
          start(async () => {
            try {
              const res = await createIcpcContestAction(fd);
              if (!res.ok) {
                setError(res.error);
                return;
              }
              setLinkExistingDj(false);
              setOpen(false);
              if (res.data?.slug) router.push(`/icpc/${res.data.slug}/admin`);
              else router.refresh();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not create contest.");
            }
          });
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="space-y-1 sm:col-span-2">
          <label className="block font-term text-sm uppercase text-ink/75">Contest Title</label>
          <input
            name="title"
            required
            placeholder="e.g. PSUT Winter ICPC 2026"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
          />
        </div>

        <div className="space-y-1">
          <label className="block font-term text-sm uppercase text-ink/75">URL Slug (optional)</label>
          <input
            name="slug"
            placeholder="psut-winter-2026"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block font-term text-sm uppercase text-ink/75">Short Lab Code (/c/CODE)</label>
          <input
            name="shortCode"
            placeholder="PSUT26"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm uppercase"
          />
        </div>

        <div className="space-y-1">
          <label className="block font-term text-sm uppercase text-ink/75">Start Time (local)</label>
          <input
            name="startsAt"
            type="datetime-local"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block font-term text-sm uppercase text-ink/75">Duration (hours)</label>
          <input
            name="durationHours"
            type="number"
            step="0.5"
            min="0.5"
            max="24"
            defaultValue="5"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
          />
        </div>

        <div className="space-y-1">
          <label className="block font-term text-sm uppercase text-ink/75">IDE &amp; Proctoring Policy</label>
          <select name="idePolicy" defaultValue="strict_ide" className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base">
            <option value="strict_ide">Strict PXL IDE Only (Contest Lockdown)</option>
            <option value="open_ide">Open IDE (PXL IDE + Local Upload)</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="block font-term text-sm uppercase text-ink/75">Judging Mode</label>
          <select name="judgingMode" defaultValue="auto" className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base">
            <option value="auto">Autojudge (Instant DOMjudge Verdicts)</option>
            <option value="auto_manual">Autojudge + Manual Verdict (Hybrid Review)</option>
          </select>
          <label className="flex items-center gap-2 pt-1 font-term text-xs text-ink/75">
            <input type="checkbox" name="blockPostAcSubmissions" className="h-3.5 w-3.5 accent-acm" />
            Block re-submissions after Accepted (otherwise allow with warning &amp; no penalty)
          </label>
          <label className="flex items-center gap-2 pt-1 font-term text-xs text-ink/75">
            <input type="checkbox" name="showSubmissionDetails" defaultChecked className="h-3.5 w-3.5 accent-acm" />
            Allow teams to open their own submission details (code, verdict, time/memory, sample I/O only)
          </label>
        </div>

        <div className="space-y-1.5">
          <label className="block font-term text-sm uppercase text-ink/75">DOMjudge Contest</label>
          {!linkExistingDj ? (
            <>
              <input type="hidden" name="autoCreateDomjudge" value="on" />
              <p className="border-2 border-line/30 bg-surface/60 px-3 py-2 font-term text-sm text-ink/80">
                A matching contest will be created &amp; linked in DOMjudge automatically.
              </p>
            </>
          ) : (
            <>
              <input
                name="domjudgeContestId"
                required
                placeholder="Existing DOMjudge External ID or CID (e.g. pcpc25)"
                className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
              />
              <p className="font-term text-xs text-ink/70">
                Must already exist in DOMjudge — Arena will link to it instead of creating a new one.
              </p>
            </>
          )}
          <label className="flex items-center gap-2 pt-1 font-term text-xs text-ink/75">
            <input
              type="checkbox"
              checked={linkExistingDj}
              onChange={(e) => setLinkExistingDj(e.target.checked)}
              className="h-3.5 w-3.5 accent-acm"
            />
            <span>Link to an existing DOMjudge contest instead</span>
          </label>
        </div>

        {error && (
          <p className="sm:col-span-2 border-2 border-signal bg-signal/10 px-3 py-2 font-term text-base text-signal">
            {error}
          </p>
        )}

        <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
          <button type="submit" disabled={pending} className="btn btn-primary">
            {pending ? "CREATING..." : "CREATE & OPEN STUDIO →"}
          </button>
        </div>
      </form>
    </div>
  );
}
