"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Empty } from "@/components/Empty";
import { Window } from "@/components/Window";
import { rankInk } from "@/lib/scoring";

export type SerializedSolve = {
  key: string;
  name: string;
  rating: number | null;
  tags: string[];
  at: string;
};

export type StalkPayload =
  | { error: string }
  | { handle: string; rating: number | null; member: boolean; solves: SerializedSolve[] };

const PAGE = 50;

function problemUrl(key: string) {
  const [c, i] = key.split("-");
  const n = Number(c);
  return n >= 100000 ? `https://codeforces.com/gym/${c}/problem/${i}` : `https://codeforces.com/problemset/problem/${c}/${i}`;
}

function ago(iso: string, nowMs: number) {
  const d = new Date(iso);
  const days = Math.max(0, Math.floor((nowMs - d.getTime()) / 86400_000));
  return days === 0 ? "today" : days === 1 ? "yesterday" : days < 60 ? `${days}d ago` : d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
}

export function StalkView({
  initialHandle,
  initialSort,
  initialFrom,
  initialTo,
  initialTag,
  initialPage,
  data,
  nowMs,
}: {
  initialHandle: string;
  initialSort: "recent" | "hardest";
  initialFrom: number;
  initialTo: number;
  initialTag: string;
  initialPage: number;
  data: StalkPayload | null;
  nowMs: number;
}) {
  const router = useRouter();
  const [handleInput, setHandleInput] = useState(initialHandle);
  const [sort, setSort] = useState<"recent" | "hardest">(initialSort);
  const [from, setFrom] = useState(initialFrom ? String(initialFrom) : "");
  const [to, setTo] = useState(initialTo < 4000 ? String(initialTo) : "");
  const [tag, setTag] = useState(initialTag);
  const [page, setPage] = useState(initialPage);

  const tags = useMemo(() => {
    if (!data || "error" in data) return [];
    return [...new Set(data.solves.flatMap((s) => s.tags))].filter((t) => t !== "*special").sort();
  }, [data]);

  const rows = useMemo(() => {
    if (!data || "error" in data) return [];
    const fromN = Number(from) || 0;
    const toN = Number(to) || 4000;
    const out = data.solves.filter((s) => {
      if (fromN && (s.rating == null || s.rating < fromN)) return false;
      if (toN < 4000 && (s.rating == null || s.rating > toN)) return false;
      if (tag && !s.tags.includes(tag)) return false;
      return true;
    });
    if (sort === "hardest") {
      return [...out].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.at.localeCompare(a.at));
    }
    return [...out].sort((a, b) => b.at.localeCompare(a.at));
  }, [data, sort, from, to, tag]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const safePage = Math.min(Math.max(1, page), pages);
  const shown = rows.slice((safePage - 1) * PAGE, safePage * PAGE);

  const syncUrl = (next: { sort: "recent" | "hardest"; from: string; to: string; tag: string; page: number }) => {
    if (!initialHandle) return;
    const q = new URLSearchParams({ handle: initialHandle, sort: next.sort });
    if (Number(next.from)) q.set("from", next.from);
    if (Number(next.to) && Number(next.to) < 4000) q.set("to", next.to);
    if (next.tag) q.set("tag", next.tag);
    if (next.page > 1) q.set("page", String(next.page));
    window.history.replaceState(null, "", `/stalk?${q}`);
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = handleInput.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === initialHandle.toLowerCase()) {
      setPage(1);
      syncUrl({ sort, from, to, tag, page: 1 });
      return;
    }
    const q = new URLSearchParams({ handle: trimmed, sort });
    if (Number(from)) q.set("from", from);
    if (Number(to) && Number(to) < 4000) q.set("to", to);
    if (tag) q.set("tag", tag);
    router.push(`/stalk?${q}`);
  };

  return (
    <>
      <Window title="STALK.EXE" tour="stalk">
        <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label block" htmlFor="handle">Handle</label>
            <input
              id="handle"
              name="handle"
              required
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              className="field mt-1 w-48"
              placeholder="tourist"
              autoComplete="off"
            />
          </div>
          <div>
            <label className="label block" htmlFor="sort">Sort</label>
            <select
              id="sort"
              name="sort"
              value={sort}
              onChange={(e) => {
                const next = e.target.value === "hardest" ? "hardest" : "recent";
                setSort(next);
                setPage(1);
                syncUrl({ sort: next, from, to, tag, page: 1 });
              }}
              className="field mt-1 w-auto"
            >
              <option value="recent">most recent</option>
              <option value="hardest">hardest</option>
            </select>
          </div>
          <div>
            <label className="label block" htmlFor="from">Rating ≥</label>
            <input
              id="from"
              name="from"
              type="number"
              step={100}
              min={0}
              max={3500}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
                syncUrl({ sort, from: e.target.value, to, tag, page: 1 });
              }}
              className="field mt-1 w-24"
            />
          </div>
          <div>
            <label className="label block" htmlFor="to">Rating ≤</label>
            <input
              id="to"
              name="to"
              type="number"
              step={100}
              min={800}
              max={4000}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
                syncUrl({ sort, from, to: e.target.value, tag, page: 1 });
              }}
              className="field mt-1 w-24"
            />
          </div>
          {tags.length > 0 && (
            <div>
              <label className="label block" htmlFor="tag">Tag</label>
              <select
                id="tag"
                name="tag"
                value={tag}
                onChange={(e) => {
                  setTag(e.target.value);
                  setPage(1);
                  syncUrl({ sort, from, to, tag: e.target.value, page: 1 });
                }}
                className="field mt-1 w-auto"
              >
                <option value="">any</option>
                {tags.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          )}
          <button className="btn">▶ STALK</button>
        </form>
      </Window>

      {data && "error" in data && <p className="font-term text-xl text-signal">&gt; {data.error}</p>}
      {data && !("error" in data) && (
        <Window title={`${data.handle.toUpperCase()}.SOLVED`}>
          <p className="mb-3 font-term text-xl">
            &gt; <span className="font-semibold" style={{ color: rankInk(data.rating) }}>{data.handle}</span> · {rows.length} of {data.solves.length} solved problems
            {data.member ? (
              <>
                {" "}<Link href={`/u/${data.handle}`} className="chip ml-1 align-middle">ARENA PROFILE ▶</Link>
              </>
            ) : (
              " · not in the arena (live from Codeforces)"
            )}
          </p>
          {shown.length === 0 ? (
            <Empty>nothing matches. try fewer filters.</Empty>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {shown.map((s) => (
                <li key={s.key} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="w-12 shrink-0 font-term text-lg" style={{ color: s.rating ? rankInk(s.rating) : undefined }}>{s.rating ?? "?"}</span>
                  <a href={problemUrl(s.key)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                    {s.key.replace("-", "")} · {s.name}
                  </a>
                  <span className="shrink-0 font-term text-lg text-ink/75">{ago(s.at, nowMs)}</span>
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center gap-3 font-term text-xl">
              {safePage > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const p = safePage - 1;
                    setPage(p);
                    syncUrl({ sort, from, to, tag, page: p });
                  }}
                  className="chip"
                >
                  ◀ PREV
                </button>
              )}
              <span>page {safePage}/{pages}</span>
              {safePage < pages && (
                <button
                  type="button"
                  onClick={() => {
                    const p = safePage + 1;
                    setPage(p);
                    syncUrl({ sort, from, to, tag, page: p });
                  }}
                  className="chip"
                >
                  NEXT ▶
                </button>
              )}
            </nav>
          )}
        </Window>
      )}
    </>
  );
}
