import Link from "next/link";
import { redirect } from "next/navigation";
import { QuestThis } from "@/components/QuestThis";
import { Window } from "@/components/Window";
import { ProblemRow, buttonClasses } from "@/components/ui";
import { problemUrl } from "@/lib/cf";
import { sheetBoard, sheetPick, sheetProgress, suggestedLevel } from "@/lib/sheet";
import { rankInk } from "@/lib/scoring";
import { SHEET_RATINGS, SHEET_URL } from "@/lib/tle-sheet";
import { PickCard } from "./pick-card";
import { SheetRange } from "./sheet-range";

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
  // "to" never goes below "from" (the form only offers ratings at or above it).
  const [f, t] = [Number(sp.from), Number(sp.to)];
  const range = SHEET_RATINGS.includes(f) && SHEET_RATINGS.includes(t) ? [f, Math.max(f, t)] : null;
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
        <Window title="Sheet Pick">
          {!pick ? (
            <p className="font-term text-xl text-acm-dark">&gt; {lo === hi ? `you cleared every ${lo} on the sheet. move up a level!` : `you cleared every sheet problem from ${lo} to ${hi}. move up!`}</p>
          ) : (
            <PickCard pick={pick} another={href(rating, `${inRange}&pick=1&skip=${pick.key}`)} range={lo < hi ? [lo, hi] : undefined}>
              {/* From a range, the rating stays a secret (as in a range gitgud) until you reveal it. */}
              <div className="text-lg opacity-80">
                CP-31 sheet · {lo < hi ? `${lo}–${hi}` : pick.rating}
                {lo < hi && (
                  <>
                    {" "}
                    <details className="inline">
                      <summary className="chip chip-dark">REVEAL (SPOILER)</summary> <span className="text-amber">{pick.rating}</span>
                    </details>
                  </>
                )}
              </div>
            </PickCard>
          )}
        </Window>
      )}

      <Window title="CP-31 Sheet">
        <div className="space-y-4">
          <p className="text-sm text-ink/80">
            The{" "}
            <a href={SHEET_URL} target="_blank" rel="noreferrer noopener" className="font-semibold text-acm-dark underline">
              TLE Eliminators CP-31 sheet
            </a>
            : 31 hand-picked problems at every rating from 800 to 1900. Your solves tick themselves off after the sync.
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
                className={`rounded-[2px] border-2 px-2 py-1 text-center transition-colors ${l.rating === rating ? "border-line bg-acm text-white" : l.done === l.problems.length ? "border-line bg-phosphor text-console" : "border-line-soft bg-surface hover:border-line hover:bg-panel"}`}
              >
                <span className="block font-pixel text-[9px]">{l.rating}</span>
                <span className="block font-term text-base">{l.done === l.problems.length ? "✓ done" : `${l.done}/${l.problems.length}`}</span>
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-3">
            <a href={href(rating, "&pick=1")} className={buttonClasses({ variant: "primary", size: "sm" })}>
              <span aria-hidden>▶</span> Pick a {rating} for me
            </a>
            <span className="text-xs text-ink/75">Make it your gitgud to earn GP for it.</span>
          </div>
          <SheetRange ratings={SHEET_RATINGS} rating={rating} from={range?.[0]} to={range?.[1]} />
        </div>
      </Window>

      <Window title={`Sheet · ${rating}`}>
        <ol className="divide-y divide-line-soft">
          {level.problems.map((p, i) => (
            <ProblemRow
              key={p.key}
              code={p.key.replace("-", "")}
              name={p.name}
              href={problemUrl(p.key)}
              solved={p.solved}
              leading={
                <>
                  <span className="w-6 text-right font-mono text-xs text-ink/60">{i + 1}</span>
                  <span
                    aria-label={p.solved ? "solved" : "not solved"}
                    className={`grid size-5 place-items-center border-2 border-line font-pixel text-[8px] ${p.solved ? "bg-phosphor text-console" : "bg-surface"}`}
                  >
                    {p.solved ? "✓" : ""}
                  </span>
                </>
              }
              actions={!p.solved ? <QuestThis problemKey={p.key} compact /> : undefined}
            />
          ))}
        </ol>
      </Window>

      <Window title="Sheet Leaderboard">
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
