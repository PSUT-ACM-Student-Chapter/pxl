import Link from "next/link";
import { redirect } from "next/navigation";
import { QuestThis } from "@/components/QuestThis";
import { Window } from "@/components/Window";
import { problemUrl } from "@/lib/cf";
import { sheetBoard, sheetPick, sheetProgress, suggestedLevel } from "@/lib/sheet";
import { rankInk } from "@/lib/scoring";
import { SHEET_RATINGS, SHEET_URL } from "@/lib/tle-sheet";
import { PickCard } from "./pick-card";

// The TLE bot's ;tle and ;tle_lb as a GIT GUD section: the CP-31 sheet with
// your progress, "pick one for me" at a rating or in a range, and the PSUT sheet board.

export async function Sheet({ sp, userId, cfRating }: { sp: Record<string, string | string[] | undefined>; userId: string; cfRating: number | null }) {
  const [{ levels, done, total }, board] = await Promise.all([sheetProgress(userId), sheetBoard()]);
  const asked = Number(sp.r);
  const rating = SHEET_RATINGS.includes(asked) ? asked : suggestedLevel(levels, cfRating);
  const level = levels.find((l) => l.rating === rating)!;
  const href = (r: number, extra = "") => `/gitgud?tab=sheet&r=${r}${extra}`;
  // Pick once, then keep the pick in the URL: "make it my gitgud" re-renders
  // the page, and a fresh roll there would show a different problem.
  // "Pick one for me" works at the open rating, or anywhere in a range of sheet
  // ratings (`from`/`to`), which stays in the URL so ↻ ANOTHER rolls in it too.
  const ends = [Number(sp.from), Number(sp.to)];
  const range = ends.every((r) => SHEET_RATINGS.includes(r)) ? [Math.min(...ends), Math.max(...ends)] : null;
  const [lo, hi] = range ?? [rating, rating];
  const inRange = range ? `&from=${lo}&to=${hi}` : "";
  if (sp.pick === "1") {
    const rolled = sheetPick(levels, lo, hi, typeof sp.skip === "string" ? sp.skip : undefined);
    redirect(href(rating, `${inRange}${rolled ? `&show=${rolled.key}` : "&show=none"}`));
  }
  const pick = typeof sp.show === "string" ? (levels.flatMap((l) => l.problems).find((p) => p.key === sp.show) ?? null) : null;

  return (
    <div className="space-y-6">
      {typeof sp.show === "string" && (
        <Window title="TLE_PICK.TXT">
          {!pick ? (
            <p className="font-term text-xl text-acm-dark">&gt; {lo === hi ? `you cleared every ${lo} on the sheet. move up a level!` : `you cleared every sheet problem from ${lo} to ${hi}. move up!`}</p>
          ) : (
            <PickCard pick={pick} another={href(rating, `${inRange}&pick=1&skip=${pick.key}`)}>
              <p className="text-lg opacity-80">CP-31 sheet · {pick.rating}</p>
            </PickCard>
          )}
        </Window>
      )}

      <Window title="CP31_SHEET.EXE">
        <div className="space-y-4">
          <p className="font-term text-xl text-acm-dark">
            &gt; the{" "}
            <a href={SHEET_URL} target="_blank" rel="noreferrer" className="underline">TLE Eliminators CP-31 sheet</a>: 31 hand-picked problems at every rating from 800 to 1900.
            your solves tick themselves off after the sync.
          </p>
          <div>
            <div className="flex items-baseline justify-between font-pixel text-[9px]">
              <span>OVERALL</span>
              <span>{done}/{total}</span>
            </div>
            <div className="mt-1 h-3 border-2 border-line bg-surface">
              <div className="h-full bg-phosphor" style={{ width: `${(100 * done) / total}%` }} />
            </div>
          </div>
          <nav aria-label="Sheet ratings" className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {levels.map((l) => (
              <Link
                key={l.rating}
                href={href(l.rating)}
                aria-current={l.rating === rating ? "page" : undefined}
                className={`border-2 border-line px-2 py-1 text-center ${l.rating === rating ? "bg-acm text-white" : l.done === l.problems.length ? "bg-phosphor" : "bg-surface hover:bg-beige"}`}
              >
                <span className="block font-pixel text-[9px]">{l.rating}</span>
                <span className="block font-term text-base">{l.done === l.problems.length ? "✓ done" : `${l.done}/${l.problems.length}`}</span>
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-3">
            <Link href={href(rating, "&pick=1")} className="btn btn-danger">▶ PICK A {rating} FOR ME</Link>
            <span className="font-term text-lg text-ink/75">make it your gitgud to earn GP for it.</span>
          </div>
          <form method="get" action="/gitgud" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="tab" value="sheet" />
            <input type="hidden" name="r" value={rating} />
            <input type="hidden" name="pick" value="1" />
            <div>
              <label className="label block" htmlFor="sheet-from">Rating from</label>
              <select id="sheet-from" name="from" defaultValue={lo} className="field mt-1 w-auto">
                {SHEET_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="label block" htmlFor="sheet-to">to</label>
              <select id="sheet-to" name="to" defaultValue={hi} className="field mt-1 w-auto">
                {SHEET_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <button type="submit" className="btn btn-danger">▶ PICK FROM THIS RANGE</button>
          </form>
        </div>
      </Window>

      <Window title={`SHEET_${rating}.TXT`}>
        <ol className="divide-y-2 divide-ink/10">
          {level.problems.map((p, i) => (
            <li key={p.key} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="w-6 shrink-0 text-right font-term text-lg text-ink/60">{i + 1}</span>
              <span aria-label={p.solved ? "solved" : "not solved"} className={`grid size-5 shrink-0 place-items-center border-2 border-line font-pixel text-[8px] ${p.solved ? "bg-phosphor" : "bg-surface"}`}>
                {p.solved ? "✓" : ""}
              </span>
              <a href={problemUrl(p.key)} target="_blank" rel="noreferrer" className={`min-w-0 flex-1 truncate font-semibold hover:underline ${p.solved ? "text-ink/60 line-through decoration-2" : ""}`}>
                {p.key.replace("-", "")} · {p.name}
              </a>
              {!p.solved && (
                <>
                  <a href={`/ide/open?problem=${encodeURIComponent(p.key)}`} className="chip" title="Open in PXL IDE">⌨ IDE</a>
                  <QuestThis problemKey={p.key} compact />
                </>
              )}
            </li>
          ))}
        </ol>
      </Window>

      <Window title="SHEET_BOARD.TXT">
        {board.length === 0 ? (
          <p className="font-term text-xl text-acm-dark">&gt; nobody has a sheet problem yet. be the first!</p>
        ) : (
          <ol className="divide-y-2 divide-ink/10">
            {board.map((b, i) => (
              <li key={b.handle} className="flex items-center gap-3 py-1.5">
                <span className="w-6 shrink-0 text-right font-pixel text-[9px]">{i + 1}</span>
                <Link href={`/u/${encodeURIComponent(b.handle!)}`} className="min-w-0 flex-1 truncate font-semibold hover:underline" style={{ color: rankInk(b.rating) }}>
                  {b.handle}
                </Link>
                <span className="font-term text-lg">{b.solved}/{total}</span>
              </li>
            ))}
          </ol>
        )}
      </Window>
    </div>
  );
}
