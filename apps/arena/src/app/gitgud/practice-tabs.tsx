import { QuestThis } from "@/components/QuestThis";
import { Window } from "@pxl/ui/window";
import { Button, ProblemRow } from "@/components/ui";
import { problemUrl } from "@/lib/cf";
import { LETTERS, MAX_POSITIONS, parsePositions, positionLabel } from "@/lib/gitgud";
import { allTags, cachedRetryList, DIVISIONS, type DivisionId, gimme, type RetryRow, upsolveList } from "@/lib/practice";
import { PROBLEM_RATINGS } from "@/lib/scoring";
import { Empty } from "@/components/Empty";
import { OpenInIdeLink } from "@/components/OpenInIdeLink";
import { PickCard } from "./pick-card";

// The TLE bot's ;gimme, ;upsolve and ;retry, as tabs of the GIT GUD page.

function list(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
}

export async function Gimme({ sp, userId, myRating }: { sp: Record<string, string | string[] | undefined>; userId: string; myRating: number }) {
  const tags = await allTags();
  const asked = sp.go === "1";
  const from = Math.max(800, Math.min(3500, Number(sp.from) || myRating));
  const to = Math.max(from, Math.min(3500, Number(sp.to) || from));
  const want = list(sp.t).filter((t) => tags.includes(t));
  const ban = list(sp.x).filter((t) => tags.includes(t));
  const div = DIVISIONS.find((d) => d.id === sp.div)?.id as DivisionId | undefined;
  // BY LETTER, like gitgud's: division + letter picks ("div2:C") at any rating, kept secret.
  const byLetter = sp.by === "letter";
  const positions = list(sp.p).flatMap((p) => parsePositions(`@${p}`) ?? []).slice(0, MAX_POSITIONS);
  const picked = new Set(positions.map((p) => `${p.div}:${p.letter}`));
  const skip = typeof sp.skip === "string" ? sp.skip : undefined;
  const pick = !asked
    ? null
    : !byLetter
      ? await gimme(userId, { from, to, tags: want, ban, div, skip })
      : positions.length
        ? await gimme(userId, { from: 800, to: 3500, tags: want, ban, positions, skip })
        : null;
  const again = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of list(v)) if (k !== "skip") again.append(k, x);
  // Skipping the current pick also makes the URL differ, so "another" always re-rolls.
  if (pick) again.set("skip", pick.key);

  return (
    <div className="space-y-6">
      {/* The pick goes first: after pressing GIMME the page reloads at the top. */}
      {asked && (
        <Window title="Suggestion">
          {!pick ? (
            <p className="font-term text-xl text-signal">
              &gt; {byLetter && !positions.length ? "pick at least one division and letter." : "nothing unsolved matches those filters. loosen them up!"}
            </p>
          ) : (
            <PickCard pick={pick} another={`/gitgud?${again}`}>
              <p className="text-lg opacity-80">{pick.contest}</p>
              <div className="text-lg">
                rating:{" "}
                {!byLetter && from === to ? (
                  <span className="text-amber">{pick.rating}</span>
                ) : (
                  <details className="inline">
                    <summary className="chip chip-dark">REVEAL (SPOILER)</summary> <span className="text-amber">{pick.rating}</span>
                  </details>
                )}
              </div>
              {want.length > 0 && <p className="text-lg opacity-80">matched: {want.join(", ")}</p>}
            </PickCard>
          )}
        </Window>
      )}
      <Window title="Gimme Picker">
        {/* BY RATING or BY LETTER is a radio in the form: CSS (`group-has`) shows that part, no JavaScript. */}
        <form method="get" action="/gitgud" className="group space-y-4">
          <input type="hidden" name="tab" value="gimme" />
          <input type="hidden" name="go" value="1" />
          <fieldset className="inline-flex border-[3px] border-line shadow-[3px_3px_0_0_var(--color-shadow)]">
            <legend className="sr-only">How to pick</legend>
            {(
              [
                { id: "rating", label: "BY RATING" },
                { id: "letter", label: "BY LETTER" },
              ] as const
            ).map((m, i) => (
              <label
                key={m.id}
                className={`cursor-pointer bg-surface px-3 py-1.5 font-pixel text-[9px] leading-relaxed hover:bg-beige has-[:checked]:bg-acm has-[:checked]:text-white has-[:focus-visible]:outline-2 ${i > 0 ? "border-l-[3px] border-line" : ""}`}
              >
                <input type="radio" id={`by-${m.id}`} name="by" value={m.id} defaultChecked={byLetter === (m.id === "letter")} className="sr-only" />
                {m.label}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-3 group-has-[#by-letter:checked]:hidden">
            <div>
              <label className="label block" htmlFor="from">Rating from</label>
              <select id="from" name="from" defaultValue={from} className="field mt-1 w-auto">
                {PROBLEM_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="label block" htmlFor="to">to</label>
              <select id="to" name="to" defaultValue={to} className="field mt-1 w-auto">
                {PROBLEM_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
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
          <fieldset className="hidden group-has-[#by-letter:checked]:block">
            <legend className="label">Pick up to {MAX_POSITIONS}: PXL picks one at random (D also covers D1, the easy version; the rating stays hidden)</legend>
            <div className="-mx-4 overflow-x-auto px-4">
              <table className="mt-2 border-separate border-spacing-1 font-pixel text-[9px]">
                <thead>
                  <tr>
                    <td />
                    {LETTERS.map((l) => <th key={l} scope="col">{l}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {DIVISIONS.map((d) => (
                    <tr key={d.id}>
                      <th scope="row" className="pr-2 text-left font-sans text-sm font-semibold">{d.label}</th>
                      {LETTERS.map((l) => (
                        <td key={l}>
                          <label className="flex size-8 cursor-pointer items-center justify-center border-2 border-line bg-surface hover:bg-beige has-[:checked]:bg-acm has-[:checked]:text-white has-[:focus-visible]:outline-2">
                            <input type="checkbox" name="p" value={`${d.id}:${l}`} defaultChecked={picked.has(`${d.id}:${l}`)} aria-label={positionLabel({ div: d.id, letter: l })} className="sr-only" />
                            {l}
                          </label>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </fieldset>
          <fieldset>
            <legend className="label">Must have tags (+)</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {tags.slice(0, 24).map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-1 border-2 border-line-soft bg-surface px-2 py-0.5 text-sm has-[:checked]:border-line has-[:checked]:bg-acm has-[:checked]:text-white">
                  <input type="checkbox" name="t" value={t} defaultChecked={want.includes(t)} className="sr-only" />
                  {t}
                </label>
              ))}
            </div>
          </fieldset>
          <details open={ban.length > 0}>
            <summary className="chip">Exclude tags (~)</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {tags.slice(0, 24).map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-1 border-2 border-line-soft bg-surface px-2 py-0.5 text-sm has-[:checked]:border-line has-[:checked]:bg-signal has-[:checked]:text-white">
                  <input type="checkbox" name="x" value={t} defaultChecked={ban.includes(t)} className="sr-only" />
                  {t}
                </label>
              ))}
            </div>
          </details>
          <Button type="submit" variant="primary">
            <span aria-hidden>▶</span> Gimme a problem
          </Button>
        </form>
      </Window>

    </div>
  );
}

export async function Upsolve({ userId }: { userId: string }) {
  const rows = await upsolveList(userId);
  return (
    <Window title="Upsolve">
      <p className="mb-3 text-sm text-ink/75">Problems from rated contests you entered that you still haven&apos;t solved, easiest first.</p>
      {rows.length === 0 ? (
        <Empty action={{ href: "/contests", label: "NEXT ROUNDS ▶" }}>nothing to upsolve. either you cleared everything or you haven&apos;t played a rated round yet.</Empty>
      ) : (
        <ProblemTable rows={rows.map((r) => ({ key: r.key, name: r.name, rating: r.rating, note: r.contest }))} />
      )}
    </Window>
  );
}

/** What Retry shows while Codeforces answers (the rest of the tab is already there). */
export function RetryLoading() {
  return (
    <Window title="Retry">
      <p className="mb-3 text-sm text-ink/75">Unfinished business: problems from your last 500 submissions that never got accepted.</p>
      <p className="animate-pulse font-term text-xl text-ink/70" role="status">&gt; asking Codeforces…</p>
    </Window>
  );
}

export async function Retry({ userId, handle }: { userId: string; handle: string }) {
  let rows: RetryRow[] = [];
  let failed = false;
  try {
    rows = await cachedRetryList(userId, handle);
  } catch {
    failed = true;
  }
  return (
    <Window title="Retry">
      <p className="mb-3 text-sm text-ink/75">Unfinished business: problems from your last 500 submissions that never got accepted.</p>
      {failed ? (
        <p className="font-term text-xl text-signal">&gt; Codeforces didn&apos;t answer. try again in a minute.</p>
      ) : rows.length === 0 ? (
        <Empty mood="happy">no unfinished business. clean!</Empty>
      ) : (
        <ProblemTable rows={rows.map((r) => ({ key: r.key, name: r.name, rating: r.rating, note: `${r.fails} failed attempt${r.fails === 1 ? "" : "s"}` }))} />
      )}
    </Window>
  );
}

function ProblemTable({ rows }: { rows: { key: string; name: string; rating: number | null; note: string }[] }) {
  return (
    <ul className="divide-y divide-line-soft">
      {rows.map((r) => (
        <ProblemRow
          key={r.key}
          code={r.key.replace("-", "")}
          name={r.name}
          href={problemUrl(r.key)}
          rating={r.rating}
          meta={r.note}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <OpenInIdeLink
                problem={{
                  source: "upsolve",
                  key: r.key.replace("-", ""),
                  label: r.name,
                  url: problemUrl(r.key),
                }}
                sourcePage="upsolve"
              />
              {r.rating != null && <QuestThis problemKey={r.key} compact />}
            </div>
          }
        />
      ))}
    </ul>
  );
}
