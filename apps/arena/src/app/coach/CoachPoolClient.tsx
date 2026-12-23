"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Handle } from "@/components/Handle";
import { UserText } from "@/components/UserText";
import { withdrawOfferAction } from "./actions";
import { OfferForm } from "./forms";

export type PoolCandidate = {
  id: string;
  handle: string;
  name: string;
  rating: number | null;
  note: string | null;
  joinedLabel: string;
  joinedMs: number;
  starredMe: boolean;
  recent: number;
  weak: string[];
  offerId: string | null;
};

type Filter = "all" | "starred" | "offered" | "noted";
type Sort = "starred" | "oldest" | "rating-desc" | "rating-asc" | "active";

const pill = (active: boolean) =>
  `border-2 border-line px-2.5 py-1 font-pixel text-[8px] leading-relaxed cursor-pointer transition-colors ${
    active ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/50"
  }`;

/**
 * Searchable, filterable coaching pool for approved coaches: find students who
 * starred you, filter by weak topics or note, and send or withdraw offers.
 */
export function CoachPoolClient({
  members,
  freeSlots,
  writable = true,
}: {
  members: PoolCandidate[];
  freeSlots: number;
  writable?: boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("starred");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    let starred = 0;
    let offered = 0;
    let noted = 0;
    for (const m of members) {
      if (m.starredMe) starred++;
      if (m.offerId) offered++;
      if (m.note) noted++;
    }
    return { all: members.length, starred, offered, noted };
  }, [members]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = members.filter((m) => {
      if (filter === "starred" && !m.starredMe) return false;
      if (filter === "offered" && !m.offerId) return false;
      if (filter === "noted" && !m.note) return false;
      if (q) {
        const hay = `${m.handle} ${m.name} ${m.note ?? ""} ${m.weak.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === "starred") return Number(b.starredMe) - Number(a.starredMe) || a.joinedMs - b.joinedMs;
      if (sort === "oldest") return a.joinedMs - b.joinedMs;
      if (sort === "rating-desc") return (b.rating ?? -1) - (a.rating ?? -1);
      if (sort === "rating-asc") return (a.rating ?? 99999) - (b.rating ?? 99999);
      return b.recent - a.recent;
    });
  }, [members, filter, sort, query]);

  if (members.length === 0) {
    return (
      <div className="border-2 border-dashed border-line/40 bg-surface/60 p-6 text-center">
        <p className="font-term text-2xl text-ink/75">&gt; nobody is looking for a coach right now.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter pool">
          <button type="button" onClick={() => setFilter("all")} className={pill(filter === "all")}>
            ALL ({counts.all})
          </button>
          <button type="button" onClick={() => setFilter("starred")} className={pill(filter === "starred")}>
            ★ STARRED YOU ({counts.starred})
          </button>
          <button type="button" onClick={() => setFilter("offered")} className={pill(filter === "offered")}>
            OFFER SENT ({counts.offered})
          </button>
          <button type="button" onClick={() => setFilter("noted")} className={pill(filter === "noted")}>
            HAS NOTE ({counts.noted})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search handle, topic, note…"
            aria-label="Search students in the pool"
            className="field min-w-48 flex-1 py-1 text-sm sm:w-56 sm:flex-none"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort pool"
            className="field w-auto py-1 text-sm"
          >
            <option value="starred">Sort: Starred you first</option>
            <option value="oldest">Sort: Waiting longest</option>
            <option value="rating-desc">Sort: Rating high → low</option>
            <option value="rating-asc">Sort: Rating low → high</option>
            <option value="active">Sort: Most active (30d)</option>
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; no students match that filter.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {shown.map((m) => (
            <article
              key={m.id}
              className={`flex flex-col justify-between gap-3 border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] ${
                m.starredMe ? "border-l-[6px] border-l-amber" : ""
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Handle handle={m.handle} rating={m.rating} />
                      <span className="font-term text-lg text-ink/70">{m.rating ?? "unrated"}</span>
                      {m.starredMe && (
                        <span className="border border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] text-console">
                          ★ STARRED YOU
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink/65">
                      {m.name} · waiting since {m.joinedLabel} · {m.recent} solve{m.recent === 1 ? "" : "s"} (30d)
                    </p>
                  </div>
                </div>

                {m.weak.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-ink/65">Weak topics:</span>
                    {m.weak.map((tag) => (
                      <span key={tag} className="border border-line/50 bg-panel px-1.5 py-0.5 text-xs">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {m.note && (
                  <div className="border-l-2 border-acm bg-panel/60 px-3 py-2 text-sm text-ink/85">
                    <UserText text={m.note} />
                  </div>
                )}
              </div>

              <div className="border-t border-ink/10 pt-3">
                {m.offerId ? (
                  writable ? (
                    <form action={withdrawOfferAction} className="flex flex-wrap items-center justify-between gap-2">
                      <input type="hidden" name="offer" value={m.offerId} />
                      <div className="space-y-0.5">
                        <span className="inline-block border border-acm/60 bg-sky/40 px-2 py-0.5 font-pixel text-[8px] text-acm-dark">
                          ✓ OFFER SENT
                        </span>
                        <p className="text-xs text-ink/65">Waiting for {m.handle} to accept or decline.</p>
                      </div>
                      <button className="chip">WITHDRAW OFFER</button>
                    </form>
                  ) : (
                    <div className="space-y-0.5">
                      <span className="inline-block border border-acm/60 bg-sky/40 px-2 py-0.5 font-pixel text-[8px] text-acm-dark">
                        ✓ OFFER SENT
                      </span>
                      <p className="text-xs text-ink/65">Coaching is currently read-only.</p>
                    </div>
                  )
                ) : !writable ? (
                  <p className="text-xs text-ink/65">Coaching is currently read-only — new offers are paused.</p>
                ) : freeSlots > 0 ? (
                  <OfferForm trainee={m.id} handle={m.handle} />
                ) : (
                  <p className="text-xs text-ink/65">
                    No free slots — raise your capacity in{" "}
                    <Link href="/coach?tab=settings" className="underline hover:text-ink">
                      Coach Settings
                    </Link>{" "}
                    to send offers.
                  </p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
