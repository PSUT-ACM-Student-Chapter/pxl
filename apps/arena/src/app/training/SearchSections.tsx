"use client";

import { useId, useState } from "react";
import { Empty } from "@/components/Empty";
import { Window } from "@/components/Window";

// A search box over a track's lectures or resources: filters as you type
// (every word must match the title, notes, link names or "#n"). The rows are
// rendered on the server; this only hides the ones that don't match.

export type SearchItem = { key: string; text: string; node: React.ReactNode };
type Section = { title: string; empty: string; items: SearchItem[]; layout?: "list" | "grid" };

export function SearchSections({ label, placeholder, sections }: { label: string; placeholder: string; sections: Section[] }) {
  const [query, setQuery] = useState("");
  const id = useId();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // "#1" means lecture 1 exactly, not #10–#19.
  const matches = (i: SearchItem) => words.every((w) => (/^#\d+$/.test(w) ? ` ${i.text} `.includes(` ${w} `) : i.text.includes(w)));
  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const found = sections.reduce((n, s) => n + s.items.filter(matches).length, 0);
  const visible = sections.filter((s) => s.items.length > 0 || !words.length);

  return (
    <div className="space-y-6">
      {total > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <input
            id={id}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            className="field min-w-0 flex-1 sm:max-w-md"
          />
          {words.length > 0 && (
            <span className="font-term text-lg text-ink/75" aria-live="polite">
              {found} of {total} match
            </span>
          )}
        </div>
      )}
      {visible.map((s) => {
        const shown = s.items.filter(matches);
        if (words.length && !shown.length) return null;
        return (
          <Window key={s.title} title={s.title}>
            {s.items.length === 0 ? (
              <Empty>{s.empty}</Empty>
            ) : s.layout === "grid" ? (
              <div className="grid gap-3 md:grid-cols-2">{shown.map((i) => <div key={i.key}>{i.node}</div>)}</div>
            ) : (
              <ul className="divide-y-2 divide-ink/10">{shown.map((i) => <li key={i.key}>{i.node}</li>)}</ul>
            )}
          </Window>
        );
      })}
      {words.length > 0 && found === 0 && <p className="font-term text-xl text-ink/70">&gt; nothing matches &quot;{query}&quot;.</p>}
    </div>
  );
}
