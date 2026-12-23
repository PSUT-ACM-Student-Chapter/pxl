"use client";

import { useMemo, useState } from "react";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { UserText } from "@/components/UserText";
import { starAction } from "./actions";

export type OpenCoachItem = {
  id: string;
  handle: string;
  name: string;
  rating: number | null;
  capacity: number;
  trainees: number;
  bio: string | null;
  starred: boolean;
};

type Filter = "all" | "starred";
type Sort = "starred" | "slots" | "rating" | "handle";

const pill = (active: boolean) =>
  `border-2 border-line px-2.5 py-1 font-pixel text-[8px] leading-relaxed cursor-pointer transition-colors ${
    active ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/50"
  }`;

/**
 * Searchable, sortable directory of coaches with open slots for students in the pool.
 */
export function TraineeCoachesClient({ coaches, writable = true }: { coaches: OpenCoachItem[]; writable?: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("starred");
  const [query, setQuery] = useState("");

  const starredCount = useMemo(() => coaches.filter((c) => c.starred).length, [coaches]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = coaches.filter((c) => {
      if (filter === "starred" && !c.starred) return false;
      if (q && !`${c.handle} ${c.name} ${c.bio ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === "starred") return Number(b.starred) - Number(a.starred) || (b.capacity - b.trainees) - (a.capacity - a.trainees);
      if (sort === "slots") return (b.capacity - b.trainees) - (a.capacity - a.trainees);
      if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      return a.handle.localeCompare(b.handle);
    });
  }, [coaches, filter, sort, query]);

  if (coaches.length === 0) {
    return (
      <div className="border-2 border-dashed border-line/40 bg-surface/60 p-6 text-center">
        <p className="font-term text-xl text-ink/75">&gt; no coach has a free slot right now. stay in the pool: they&apos;ll see you as soon as a spot opens.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter coaches">
          <button type="button" onClick={() => setFilter("all")} className={pill(filter === "all")}>
            ALL ({coaches.length})
          </button>
          <button type="button" onClick={() => setFilter("starred")} className={pill(filter === "starred")}>
            ★ STARRED ({starredCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search handle or bio…"
            aria-label="Search available coaches"
            className="field min-w-44 flex-1 py-1 text-sm sm:w-52 sm:flex-none"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort coaches"
            className="field w-auto py-1 text-sm"
          >
            <option value="starred">Sort: Starred first</option>
            <option value="slots">Sort: Most free slots</option>
            <option value="rating">Sort: Highest rating</option>
            <option value="handle">Sort: Handle (A–Z)</option>
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; no coaches match that filter.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {shown.map((c) => {
            const free = c.capacity - c.trainees;
            return (
              <article
                key={c.id}
                className={`flex flex-col justify-between gap-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] ${
                  c.starred ? "border-l-[6px] border-l-amber" : ""
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Handle handle={c.handle} rating={c.rating} />
                        <span className="font-term text-lg text-ink/70">{c.rating ?? "unrated"}</span>
                      </div>
                      <p className="text-xs text-ink/65">{c.name}</p>
                    </div>
                    {writable ? (
                      <form action={starAction}>
                        <input type="hidden" name="coach" value={c.id} />
                        <input type="hidden" name="on" value={c.starred ? "0" : "1"} />
                        <button
                          className={`border-2 border-line px-2.5 py-1 font-pixel text-[8px] shadow-[2px_2px_0_0_var(--color-shadow)] cursor-pointer ${
                            c.starred ? "bg-amber text-console" : "bg-panel text-ink hover:bg-sky/50"
                          }`}
                          aria-pressed={c.starred}
                        >
                          {c.starred ? "★ STARRED" : "☆ STAR"}
                        </button>
                      </form>
                    ) : c.starred ? (
                      <span className="border-2 border-line bg-amber px-2.5 py-1 font-pixel text-[8px] text-console">
                        ★ STARRED
                      </span>
                    ) : null}
                  </div>

                  <Meter label="Open capacity" value={c.trainees} max={c.capacity} color="bg-acm">
                    {free} free slot{free === 1 ? "" : "s"} ({c.trainees}/{c.capacity} filled)
                  </Meter>

                  {c.bio ? (
                    <div className="border-l-2 border-line/30 bg-panel/60 px-3 py-2 text-sm text-ink/85">
                      <UserText text={c.bio} />
                    </div>
                  ) : (
                    <p className="text-xs text-ink/55">No bio written yet.</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
