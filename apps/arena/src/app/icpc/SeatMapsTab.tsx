"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { dateTimeFmt } from "@/components/format";
import {
  MAX_SEAT_MAP_TEMPLATES,
  type SeatMapTemplateMeta,
} from "@/lib/icpc-seat-map";
import {
  createSeatMapTemplateAction,
  deleteSeatMapTemplateAction,
  duplicateSeatMapTemplateAction,
} from "./seat-maps/actions";

export function SeatMapsTab({
  templates,
}: {
  templates: SeatMapTemplateMeta[];
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setFlash(null);
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      try {
        const res = await createSeatMapTemplateAction(fd);
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        setCreating(false);
        if (res.data?.id) {
          router.push(`/icpc/seat-maps/${encodeURIComponent(res.data.id)}`);
        } else {
          router.refresh();
        }
      } catch {
        setFlash({ kind: "err", text: "Network error creating seat map." });
      }
    });
  }

  function handleDuplicate(templateId: string) {
    if (pending) return;
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await duplicateSeatMapTemplateAction(templateId);
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        setFlash({ kind: "ok", text: res.message });
        router.refresh();
      } catch {
        setFlash({ kind: "err", text: "Network error duplicating seat map." });
      }
    });
  }

  function handleDelete(templateId: string) {
    if (pending) return;
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await deleteSeatMapTemplateAction(templateId);
        if (!res.ok) {
          setFlash({ kind: "err", text: res.error });
          return;
        }
        setConfirmDeleteId(null);
        setFlash({ kind: "ok", text: res.message });
        router.refresh();
      } catch {
        setFlash({ kind: "err", text: "Network error deleting seat map." });
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-2 border-line bg-panel p-5 shadow-hard">
        <div className="space-y-1">
          <h2 className="font-pixel text-sm text-title">REUSABLE LAB SEAT MAPS</h2>
          <p className="font-term text-base text-ink/75">
            &gt; Configure your physical lab layouts ahead of time, then attach them when creating a contest or load them inside any contest&apos;s seat map.
          </p>
        </div>
        {!creating && (
          <button
            type="button"
            disabled={templates.length >= MAX_SEAT_MAP_TEMPLATES}
            onClick={() => {
              setFlash(null);
              setCreating(true);
            }}
            className="btn btn-primary disabled:opacity-50"
          >
            + NEW SEAT MAP
          </button>
        )}
      </div>

      {flash && (
        <div
          className={`flex items-center justify-between border-2 px-4 py-2 font-mono text-xs ${
            flash.kind === "ok"
              ? "border-emerald-600 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-600 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="opacity-70 hover:opacity-100">
            ✕
          </button>
        </div>
      )}

      {creating && (
        <form
          onSubmit={handleCreate}
          className="border-2 border-line bg-panel p-5 shadow-hard space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line/30 pb-2.5">
            <h3 className="font-pixel text-xs text-title">CREATE REUSABLE SEAT MAP</h3>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="btn btn-ghost text-xs"
            >
              CANCEL
            </button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block font-term text-sm uppercase text-ink/75">Seat Map Name</label>
              <input
                name="name"
                required
                maxLength={80}
                placeholder="e.g. PSUT CS Labs (301 + 302)"
                className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-term text-sm uppercase text-ink/75">First Lab Name</label>
              <input
                name="initialLabName"
                maxLength={60}
                defaultValue="Lab 1"
                placeholder="e.g. Lab 301"
                className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="block font-term text-sm uppercase text-ink/75">Notes / Description (optional)</label>
              <input
                name="description"
                maxLength={240}
                placeholder="e.g. Spaced seating for 3-member teams with floor plan"
                className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={pending} className="btn btn-primary">
              {pending ? "CREATING…" : "CREATE & OPEN EDITOR →"}
            </button>
          </div>
        </form>
      )}

      {templates.length === 0 ? (
        <div className="border-2 border-line bg-panel p-8 text-center space-y-2">
          <p className="font-pixel text-sm text-title">NO SAVED SEAT MAPS YET</p>
          <p className="font-term text-base text-ink/70">
            Create a reusable seat map above, or open any existing contest&apos;s Seat Map and click &ldquo;Save as Template&rdquo;.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {templates.map((tpl) => {
            const confirming = confirmDeleteId === tpl.id;
            return (
              <div
                key={tpl.id}
                className="border-2 border-line bg-panel p-5 shadow-hard flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="font-pixel text-sm text-title leading-relaxed">{tpl.name}</h3>
                    <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-[11px] font-bold text-ink/80">
                      {tpl.labCount} {tpl.labCount === 1 ? "LAB" : "LABS"}
                    </span>
                  </div>
                  {tpl.description && (
                    <p className="font-term text-base text-ink/75">{tpl.description}</p>
                  )}
                  <p className="font-mono text-xs text-ink/75">
                    🖥 {tpl.totalPcs} active PCs · 🪑 {tpl.totalChairs} chairs
                  </p>
                  <p className="font-mono text-[11px] text-ink/55">
                    Updated {dateTimeFmt.format(new Date(tpl.updatedAt))}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-3">
                  <Link
                    href={`/icpc/seat-maps/${encodeURIComponent(tpl.id)}`}
                    className="btn btn-primary text-xs"
                  >
                    🛠 CONFIGURE MAP →
                  </Link>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={pending || templates.length >= MAX_SEAT_MAP_TEMPLATES}
                      onClick={() => handleDuplicate(tpl.id)}
                      className="btn btn-ghost text-xs disabled:opacity-50"
                    >
                      DUPLICATE
                    </button>
                    {confirming ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => handleDelete(tpl.id)}
                          className="border-2 border-signal bg-signal px-2.5 py-1 font-mono text-xs font-bold text-white"
                        >
                          CONFIRM DELETE
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => setConfirmDeleteId(null)}
                          className="font-mono text-xs text-ink/70 underline"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => setConfirmDeleteId(tpl.id)}
                        className="font-mono text-xs text-signal underline"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
