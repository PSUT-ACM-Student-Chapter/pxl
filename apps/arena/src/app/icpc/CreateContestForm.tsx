"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { SeatMapTemplateMeta } from "@/lib/icpc-seat-map";
import { createIcpcContestAction } from "./actions";

export function CreateContestForm({
  seatMapTemplates = [],
}: {
  seatMapTemplates?: SeatMapTemplateMeta[];
}) {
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
          <label className="block font-term text-sm uppercase text-ink/75">Start Time (local, optional)</label>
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
          <label htmlFor="create-judging-mode" className="block font-term text-sm uppercase text-ink/75">
            Default Judging Mode
          </label>
          <select
            id="create-judging-mode"
            name="judgingMode"
            defaultValue="auto"
            aria-describedby="create-judging-mode-hint"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
          >
            <option value="auto">Autojudge (Instant Verdicts)</option>
            <option value="auto_manual">Autojudge + Manual Review (Hybrid)</option>
            <option value="manual">Manual Only (Human Verdict, Switch Anytime)</option>
          </select>
          <p id="create-judging-mode-hint" className="font-term text-xs text-ink/70">
            Switch any problem live between Auto, Hybrid, and Manual without restarting or rejudging.
          </p>
        </div>

        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="create-judge-backend" className="block font-term text-sm uppercase text-ink/75">
            Judge Engine
          </label>
          <select
            id="create-judge-backend"
            name="judgeBackend"
            defaultValue="domjudge"
            aria-describedby="create-judge-backend-hint"
            className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
          >
            <option value="domjudge">DOMjudge (Current Default)</option>
            <option value="shadow">Shadow Mode (Native + DOMjudge Backup)</option>
            <option value="native">Native PXL Judge (Scalable Workers)</option>
          </select>
          <p id="create-judge-backend-hint" className="font-term text-xs text-ink/70">
            You can switch engines or sync problem packages anytime from Admin Studio.
          </p>
        </div>

        <div className="space-y-1 sm:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block font-term text-sm uppercase text-ink/75">Seat Map Template (optional)</label>
            <Link href="/icpc?tab=seat-maps" className="font-mono text-[11px] text-acm underline">
              Configure Seat Maps →
            </Link>
          </div>
          {seatMapTemplates.length > 0 ? (
            <select
              name="seatMapTemplateId"
              defaultValue=""
              className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
            >
              <option value="">None (configure seat map later)</option>
              {seatMapTemplates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.labCount} {tpl.labCount === 1 ? "lab" : "labs"} · {tpl.totalPcs} PCs)
                </option>
              ))}
            </select>
          ) : (
            <p className="border border-line/30 bg-surface/60 px-3 py-2 font-mono text-xs text-ink/65">
              No saved seat maps yet — configure one in{" "}
              <Link href="/icpc?tab=seat-maps" className="underline text-ink">
                Seat Maps
              </Link>{" "}
              to attach it automatically to new contests.
            </p>
          )}
        </div>

        {!linkExistingDj && <input type="hidden" name="autoCreateDomjudge" value="on" />}
        <input type="hidden" name="showSubmissionDetails" value="on" />

        <details className="sm:col-span-2 border border-line/30 bg-surface/60 px-3.5 py-2.5">
          <summary className="cursor-pointer font-mono text-xs font-bold uppercase text-ink/75 select-none">
            Customize slug, short code &amp; advanced options
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block font-term text-xs uppercase text-ink/75">URL Slug (auto-generated if blank)</label>
              <input
                name="slug"
                placeholder="psut-winter-2026"
                className="w-full border border-line/50 bg-surface px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="block font-term text-xs uppercase text-ink/75">Short Lab Code (/c/CODE)</label>
              <input
                name="shortCode"
                placeholder="PSUT26"
                className="w-full border border-line/50 bg-surface px-2.5 py-1.5 font-mono text-xs uppercase"
              />
            </div>

            <div className="sm:col-span-2 space-y-2 border-t border-line/20 pt-2">
              <label className="flex items-center gap-2 font-term text-xs text-ink/80">
                <input type="checkbox" name="blockPostAcSubmissions" className="h-3.5 w-3.5 accent-acm" />
                Block re-submissions after Accepted (otherwise allow with warning &amp; no penalty)
              </label>

              <label className="flex items-center gap-2 font-term text-xs text-ink/80">
                <input
                  type="checkbox"
                  checked={linkExistingDj}
                  onChange={(e) => setLinkExistingDj(e.target.checked)}
                  className="h-3.5 w-3.5 accent-acm"
                />
                <span>Link to an existing DOMjudge contest instead of auto-creating one</span>
              </label>

              {linkExistingDj && (
                <input
                  name="domjudgeContestId"
                  placeholder="Existing DOMjudge External ID or CID (e.g. pcpc25)"
                  className="w-full border border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                />
              )}
            </div>
          </div>
        </details>

        <p className="sm:col-span-2 font-mono text-[11px] text-ink/65">
          Auto-provisions DOMjudge contest (+2h headroom), short lab login URL, and Projector key in one step.
        </p>

        {error && (
          <p className="sm:col-span-2 border-2 border-signal bg-signal/10 px-3 py-2 font-term text-base text-signal">
            {error}
          </p>
        )}

        <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
          <button type="submit" disabled={pending} className="btn btn-primary">
            {pending ? "PROVISIONING…" : "CREATE & AUTO-PROVISION ▶"}
          </button>
        </div>
      </form>
    </div>
  );
}
