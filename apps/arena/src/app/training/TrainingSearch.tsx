"use client";

import { useState } from "react";
import Link from "next/link";

export type GlobalSearchEntry = {
  id: string;
  kind: "lecture" | "resource";
  trackSlug: string;
  trackName: string;
  title: string;
  topics: string[];
  href: string;
  searchText: string;
};

/** Instant search across every track's lectures and resources from the /training hub. */
export function TrainingSearch({ items }: { items: GlobalSearchEntry[] }) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = words.length
    ? items.filter((it) => words.every((w) => it.searchText.includes(w))).slice(0, 12)
    : [];

  if (!items.length) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="🔍 Search all tracks: binary search, dp, graphs, slides, templates…"
          aria-label="Search all training lectures and resources"
          className="field min-w-48 flex-1"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} className="chip cursor-pointer">
            ✕ CLEAR
          </button>
        )}
      </div>

      {words.length > 0 && (
        <div className="border-2 border-line bg-surface p-3">
          {matches.length === 0 ? (
            <p className="font-term text-lg text-ink/70">&gt; no lectures or resources match &quot;{query}&quot;.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {matches.map((m) => (
                <li key={m.id}>
                  <Link href={m.href} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-1 py-2 hover:bg-beige/60">
                    <span className={`inline-block border border-line px-1.5 py-0.5 font-pixel text-[7px] ${m.kind === "lecture" ? "bg-sky" : "bg-phosphor"}`}>
                      {m.kind.toUpperCase()}
                    </span>
                    <span className="border border-line/60 bg-beige/70 px-1.5 py-0.5 font-term text-sm leading-none">
                      {m.trackName}
                    </span>
                    <span className="min-w-0 flex-1 font-semibold">{m.title}</span>
                    {m.topics.slice(0, 2).map((t) => (
                      <span key={t} className="font-term text-sm text-ink/65">
                        #{t}
                      </span>
                    ))}
                    <span className="chip">OPEN ▶</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
