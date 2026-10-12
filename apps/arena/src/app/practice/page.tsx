import type { Metadata } from "next";
import Link from "next/link";
import { Pxl } from "@/components/Pxl";
import { QuestThis } from "@/components/QuestThis";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { allTags, DIVISIONS, type DivisionId, gimme, retryList, upsolveList } from "@/lib/practice";

export const metadata: Metadata = { title: "Practice · PXL Arena" };

const TABS = [
  { id: "gimme", label: "GIMME", hint: "a problem for you, your filters" },
  { id: "upsolve", label: "UPSOLVE", hint: "unsolved from your contests" },
  { id: "retry", label: "RETRY", hint: "tried, never accepted" },
] as const;
const RATINGS = Array.from({ length: 28 }, (_, i) => 800 + i * 100);

function list(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
}

export default async function PracticePage({ searchParams }: PageProps<"/practice">) {
  const me = await requireMember();
  const sp = await searchParams;
  const tab = TABS.find((t) => t.id === sp.tab)?.id ?? "gimme";
  const myRating = Math.min(3500, Math.max(800, Math.round((me.cfRating || 800) / 100) * 100));

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="think" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-navy sm:text-xl">PRACTICE</h1>
          <p className="font-term text-xl text-acm-dark">&gt; the TLE bot&apos;s ;gimme, ;upsolve and ;retry. anything you like can become your GIT GUD quest.</p>
        </div>
      </div>

      <nav aria-label="Practice tools" className="grid gap-3 sm:grid-cols-3">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/practice?tab=${t.id}`}
            aria-current={t.id === tab ? "page" : undefined}
            className={`border-[3px] border-ink px-3 py-2 shadow-[4px_4px_0_0_var(--color-ink)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
              t.id === tab ? "bg-navy text-paper" : "bg-paper hover:bg-beige"
            }`}
          >
            <span className="block font-pixel text-[10px]">{t.label}</span>
            <span className={`block font-term text-lg ${t.id === tab ? "text-sky" : "text-ink/70"}`}>{t.hint}</span>
          </Link>
        ))}
      </nav>

      {tab === "gimme" && <Gimme sp={sp} userId={me.id} myRating={myRating} />}
      {tab === "upsolve" && <Upsolve userId={me.id} />}
      {tab === "retry" && <Retry userId={me.id} handle={me.cfHandle} />}
    </div>
  );
}

async function Gimme({ sp, userId, myRating }: { sp: Record<string, string | string[] | undefined>; userId: string; myRating: number }) {
  const tags = await allTags();
  const asked = sp.go === "1";
  const from = Math.max(800, Math.min(3500, Number(sp.from) || myRating));
  const to = Math.max(from, Math.min(3500, Number(sp.to) || from));
  const want = list(sp.t).filter((t) => tags.includes(t));
  const ban = list(sp.x).filter((t) => tags.includes(t));
  const div = DIVISIONS.find((d) => d.id === sp.div)?.id as DivisionId | undefined;
  const pick = asked ? await gimme(userId, { from, to, tags: want, ban, div, skip: typeof sp.skip === "string" ? sp.skip : undefined }) : null;
  const again = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of list(v)) if (k !== "skip") again.append(k, x);
  // Skipping the current pick also makes the URL differ, so "another" always re-rolls.
  if (pick) again.set("skip", pick.key);

  return (
    <div className="grid gap-6 lg:grid-cols-[3fr_2fr] [&>*]:min-w-0">
      <Window title="GIMME.EXE">
        <form method="get" action="/practice" className="space-y-4">
          <input type="hidden" name="tab" value="gimme" />
          <input type="hidden" name="go" value="1" />
          <div className="flex flex-wrap gap-3">
            <div>
              <label className="label block" htmlFor="from">Rating from</label>
              <select id="from" name="from" defaultValue={from} className="field mt-1 w-auto">
                {RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="label block" htmlFor="to">to</label>
              <select id="to" name="to" defaultValue={to} className="field mt-1 w-auto">
                {RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="label block" htmlFor="div">Division</label>
              <select id="div" name="div" defaultValue={div ?? ""} className="field mt-1 w-auto">
                <option value="">any</option>
                {DIVISIONS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </div>
          </div>
          <fieldset>
            <legend className="label">Must have tags (+)</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {tags.slice(0, 24).map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-1 border-2 border-ink bg-white px-2 py-0.5 text-sm has-[:checked]:bg-acm has-[:checked]:text-white">
                  <input type="checkbox" name="t" value={t} defaultChecked={want.includes(t)} className="sr-only" />
                  {t}
                </label>
              ))}
            </div>
          </fieldset>
          <details open={ban.length > 0}>
            <summary className="label cursor-pointer">Exclude tags (~)</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {tags.slice(0, 24).map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-1 border-2 border-ink bg-white px-2 py-0.5 text-sm has-[:checked]:bg-signal has-[:checked]:text-white">
                  <input type="checkbox" name="x" value={t} defaultChecked={ban.includes(t)} className="sr-only" />
                  {t}
                </label>
              ))}
            </div>
          </details>
          <button className="btn btn-danger">▶ GIMME</button>
        </form>
      </Window>

      <Window title="SUGGESTION.TXT">
        {!asked ? (
          <p className="font-term text-xl text-ink/70">&gt; set your filters and press GIMME.</p>
        ) : !pick ? (
          <p className="font-term text-xl text-signal">&gt; nothing unsolved matches those filters. loosen them up!</p>
        ) : (
          <div className="space-y-3">
            <div className="crt px-4 py-3 text-xl">
              <a href={problemUrl(pick.key)} target="_blank" rel="noreferrer" className="text-paper underline hover:text-phosphor">
                {pick.key.replace("-", "")} · {pick.name} ↗
              </a>
              <p className="text-lg opacity-80">{pick.contest}</p>
              <p className="text-lg">
                rating:{" "}
                {from === to ? (
                  <span className="text-amber">{pick.rating}</span>
                ) : (
                  <details className="inline">
                    <summary className="inline cursor-pointer underline">reveal (spoiler)</summary> <span className="text-amber">{pick.rating}</span>
                  </details>
                )}
              </p>
              {want.length > 0 && <p className="text-lg opacity-80">matched: {want.join(", ")}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <QuestThis problemKey={pick.key} />
              <Link href={`/practice?${again}`} className="btn btn-ghost">↻ ANOTHER</Link>
            </div>
          </div>
        )}
      </Window>
    </div>
  );
}

async function Upsolve({ userId }: { userId: string }) {
  const rows = await upsolveList(userId);
  return (
    <Window title="UPSOLVE.LOG">
      <p className="mb-3 font-term text-xl text-acm-dark">&gt; problems from rated contests you entered that you still haven&apos;t solved, easiest first.</p>
      {rows.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; nothing to upsolve. either you cleared everything or you haven&apos;t played a rated round yet.</p>
      ) : (
        <ProblemTable rows={rows.map((r) => ({ key: r.key, name: r.name, rating: r.rating, note: r.contest }))} />
      )}
    </Window>
  );
}

async function Retry({ userId, handle }: { userId: string; handle: string }) {
  let rows: Awaited<ReturnType<typeof retryList>> = [];
  let failed = false;
  try {
    rows = await retryList(userId, handle);
  } catch {
    failed = true;
  }
  return (
    <Window title="RETRY.LOG">
      <p className="mb-3 font-term text-xl text-acm-dark">&gt; unfinished business: problems from your last 500 submissions that never got accepted.</p>
      {failed ? (
        <p className="font-term text-xl text-signal">&gt; Codeforces didn&apos;t answer. try again in a minute.</p>
      ) : rows.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; no unfinished business. clean!</p>
      ) : (
        <ProblemTable rows={rows.map((r) => ({ key: r.key, name: r.name, rating: r.rating, note: `${r.fails} failed attempt${r.fails === 1 ? "" : "s"}` }))} />
      )}
    </Window>
  );
}

function ProblemTable({ rows }: { rows: { key: string; name: string; rating: number | null; note: string }[] }) {
  return (
    <ul className="divide-y-2 divide-ink/10">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-wrap items-center gap-3 py-2 text-sm">
          <span className="w-12 shrink-0 font-term text-lg">{r.rating ?? "?"}</span>
          <span className="min-w-0 flex-1">
            <a href={problemUrl(r.key)} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
              {r.key.replace("-", "")} · {r.name}
            </a>
            <span className="block truncate text-xs text-ink/60">{r.note}</span>
          </span>
          {r.rating != null && <QuestThis problemKey={r.key} compact />}
        </li>
      ))}
    </ul>
  );
}
