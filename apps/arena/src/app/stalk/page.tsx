import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { db, solves, users } from "@/db";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import * as cf from "@/lib/cf";
import { rankColor } from "@/lib/scoring";

export const metadata: Metadata = { title: "Stalk · PXL Arena" };

// TLE's ;stalk: what has someone solved? Members come from our database;
// any other Codeforces handle is fetched live (one API call).

type Solve = { key: string; name: string; rating: number | null; tags: string[]; at: Date };
const PAGE = 50;
const HANDLE_RE = /^[A-Za-z0-9_.\-]{3,24}$/;

function ago(d: Date) {
  const days = Math.floor((Date.now() - d.getTime()) / 86400_000);
  return days === 0 ? "today" : days === 1 ? "yesterday" : days < 60 ? `${days}d ago` : d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
}

async function load(handle: string): Promise<{ handle: string; rating: number | null; member: boolean; solves: Solve[] } | { error: string }> {
  const [m] = await db.select().from(users).where(and(eq(users.cfHandleLower, handle.toLowerCase()), eq(users.hidden, false), eq(users.banned, false)));
  if (m?.cfHandle) {
    // Private group problems (seen through the member's API key) are counted but never listed.
    const rows = await db.select().from(solves).where(and(eq(solves.userId, m.id), eq(solves.private, false)));
    return {
      handle: m.cfHandle,
      rating: m.cfRating,
      member: true,
      solves: rows.map((r) => ({ key: r.problemKey, name: r.problemName, rating: r.problemRating, tags: r.tags, at: r.solvedAt })),
    };
  }
  try {
    const [info] = await cf.userInfo([handle]);
    const subs = await cf.userStatus(info.handle);
    const first = new Map<string, Solve>();
    for (const s of subs.filter((x) => x.verdict === "OK" && x.problem.contestId).sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)) {
      const key = cf.problemKey(s.problem);
      if (!first.has(key)) first.set(key, { key, name: s.problem.name, rating: s.problem.rating ?? null, tags: s.problem.tags ?? [], at: new Date(s.creationTimeSeconds * 1000) });
    }
    return { handle: info.handle, rating: info.rating ?? null, member: false, solves: [...first.values()] };
  } catch (e) {
    return { error: cf.missingHandle(e) ? `No Codeforces user called "${handle}".` : "Codeforces didn't answer. Try again in a minute." };
  }
}

export default async function StalkPage({ searchParams }: PageProps<"/stalk">) {
  const sp = await searchParams;
  const handle = typeof sp.handle === "string" ? sp.handle.trim() : "";
  const sort = sp.sort === "hardest" ? "hardest" : "recent";
  const from = Number(sp.from) || 0;
  const to = Number(sp.to) || 4000;
  const tag = typeof sp.tag === "string" ? sp.tag : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const data = handle && HANDLE_RE.test(handle) ? await load(handle) : null;

  let rows: Solve[] = [];
  let tags: string[] = [];
  if (data && !("error" in data)) {
    tags = [...new Set(data.solves.flatMap((s) => s.tags))].filter((t) => t !== "*special").sort();
    rows = data.solves
      .filter((s) => (s.rating ?? 0) >= from && (s.rating ?? 0) <= to && (!tag || s.tags.includes(tag)))
      .sort((a, b) => (sort === "hardest" ? (b.rating ?? 0) - (a.rating ?? 0) || b.at.getTime() - a.at.getTime() : b.at.getTime() - a.at.getTime()));
  }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const link = (p: number) => {
    const q = new URLSearchParams({ handle, sort, ...(from ? { from: String(from) } : {}), ...(to < 4000 ? { to: String(to) } : {}), ...(tag ? { tag } : {}), page: String(p) });
    return `/stalk?${q}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="wow" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">STALK</h1>
          <p className="font-term text-xl text-acm-dark">&gt; what has someone been solving? works for any Codeforces handle.</p>
        </div>
      </div>

      <Window title="STALK.EXE">
        <form method="get" action="/stalk" className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label block" htmlFor="handle">Handle</label>
            <input id="handle" name="handle" required defaultValue={handle} className="field mt-1 w-48" placeholder="tourist" autoComplete="off" />
          </div>
          <div>
            <label className="label block" htmlFor="sort">Sort</label>
            <select id="sort" name="sort" defaultValue={sort} className="field mt-1 w-auto">
              <option value="recent">most recent</option>
              <option value="hardest">hardest</option>
            </select>
          </div>
          <div>
            <label className="label block" htmlFor="from">Rating ≥</label>
            <input id="from" name="from" type="number" step={100} min={0} max={3500} defaultValue={from || ""} className="field mt-1 w-24" />
          </div>
          <div>
            <label className="label block" htmlFor="to">Rating ≤</label>
            <input id="to" name="to" type="number" step={100} min={800} max={4000} defaultValue={to < 4000 ? to : ""} className="field mt-1 w-24" />
          </div>
          {tags.length > 0 && (
            <div>
              <label className="label block" htmlFor="tag">Tag</label>
              <select id="tag" name="tag" defaultValue={tag} className="field mt-1 w-auto">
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
            &gt; <span className="font-semibold" style={{ color: rankColor(data.rating) }}>{data.handle}</span> · {rows.length} of {data.solves.length} solved problems
            {data.member ? (
              <>
                {" "}· <Link href={`/u/${data.handle}`} className="text-acm-dark underline">arena profile</Link>
              </>
            ) : (
              " · not in the arena (live from Codeforces)"
            )}
          </p>
          {shown.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; nothing matches.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {shown.map((s) => (
                <li key={s.key} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="w-12 shrink-0 font-term text-lg" style={{ color: s.rating ? rankColor(s.rating) : undefined }}>{s.rating ?? "?"}</span>
                  <a href={cf.problemUrl(s.key)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                    {s.key.replace("-", "")} · {s.name}
                  </a>
                  <span className="shrink-0 font-term text-lg text-ink/75">{ago(s.at)}</span>
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center gap-2 font-term text-xl">
              {page > 1 && <Link href={link(page - 1)} className="underline">◀ prev</Link>}
              <span>page {page}/{pages}</span>
              {page < pages && <Link href={link(page + 1)} className="underline">next ▶</Link>}
            </nav>
          )}
        </Window>
      )}
    </div>
  );
}
