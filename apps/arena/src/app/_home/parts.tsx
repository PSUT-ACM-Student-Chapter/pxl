import Link from "next/link";
import { Meter } from "@/components/Meter";
import { ButtonLink } from "@/components/ui";
import type { Today } from "@/lib/today";

// Pieces the three home designs share (the data is the same; the layout differs).

function span(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
/** "5h 12m" until a time, and since one. */
export const until = (ms: number) => span((ms - Date.now()) / 1000);
export const ago = (ms: number) => span((Date.now() - ms) / 1000);

export const TIER_COLOR: Record<number, string> = { 800: "bg-phosphor", 1200: "bg-acm text-white", 1600: "bg-amber", 2000: "bg-signal text-white" };

/** Today's four Daily Gud problems, ticked when you've solved them. */
export function DailyList({ t }: { t: Today }) {
  return (
    <ul className="space-y-1.5">
      {t.daily.tiers.map((d) => (
        <li key={d.tier} className="flex items-center gap-2 text-sm">
          <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center border-2 border-line font-sans text-xs font-bold ${d.mine ? "bg-phosphor" : "bg-surface"}`}>
            {d.mine ? "✓" : ""}
          </span>
          <span className={`shrink-0 border border-line px-1 font-sans text-xs font-semibold ${TIER_COLOR[d.tier] ?? "bg-sky"}`}>{d.tier}</span>
          <Link href="/daily" className="min-w-0 flex-1 truncate hover:underline">
            {d.name}
          </Link>
          <span className="shrink-0 text-xs text-ink/75">
            {d.mine ? `#${d.mine.rank}` : `${d.solvers} solved`}
            <span className="sr-only">{d.mine ? " (you solved it)" : " (not solved by you yet)"}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function dailyDone(t: Today) {
  return t.daily.tiers.filter((d) => d.mine).length;
}

/** Your current gitgud, or a nudge to roll one. */
export function QuestBox({ t }: { t: Today }) {
  if (!t.quest)
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink/85">No gitgud rolled. Pick a rating and PXL finds you a problem you&apos;ve never solved.</p>
        <ButtonLink href="/gitgud" variant="primary" size="sm">
          <span aria-hidden>▶</span> Roll a Gitgud
        </ButtonLink>
      </div>
    );
  return (
    <div className="space-y-2.5">
      <p className="text-sm">
        <span className="font-semibold text-title">
          {t.quest.key.replace("-", "")} · {t.quest.name}
        </span>{" "}
        {t.quest.rating && <span className="text-ink/75">({t.quest.rating})</span>}
      </p>
      <p className="text-xs text-ink/75">Rolled {ago(t.quest.rolledAt)} ago. Solve it fast for the speed bonus.</p>
      <div className="flex flex-wrap gap-2">
        <ButtonLink href="/gitgud" variant="primary" size="sm">
          <span aria-hidden>✓</span> I solved it
        </ButtonLink>
      </div>
    </div>
  );
}

/** Duels waiting on you (challenges to accept, duels in progress). */
export function DuelList({ t }: { t: Today }) {
  if (!t.duels.length)
    return (
      <p className="text-sm">
        No open duels.{" "}
        <Link href="/duels" className="underline">
          Challenge someone
        </Link>
        .
      </p>
    );
  return (
    <ul className="space-y-1.5 text-sm">
      {t.duels.map((d) => (
        <li key={d.id} className="flex items-center gap-2">
          <span className={`shrink-0 border border-line px-1 font-sans text-xs font-semibold ${d.status === "active" ? "bg-signal text-white" : d.incoming ? "bg-amber" : "bg-sky"}`}>
            {d.status === "active" ? "LIVE" : d.incoming ? "FOR YOU" : "SENT"}
          </span>
          <span className="min-w-0 flex-1 truncate">vs {d.vs}</span>
          <Link href={d.status === "active" ? `/duels/${d.id}` : "/duels"} className="chip">
            {d.status === "active" ? "JOIN ▶" : d.incoming ? "ANSWER ▶" : "VIEW"}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function LevelMeter({ t }: { t: Today }) {
  return (
    <Meter label={`Level ${t.level.level}`} value={t.level.into} max={t.level.need}>
      {t.level.into}/{t.level.need} GP to level {t.level.level + 1}
    </Meter>
  );
}

export function NextRound({ t }: { t: Today }) {
  if (!t.nextContest) return <p className="text-sm">No Codeforces rounds announced for the next two weeks.</p>;
  return (
    <p className="text-sm">
      <span className="font-semibold">{t.nextContest.name}</span>
      <span className="block text-ink/75">starts in {until(t.nextContest.start)}</span>
      <Link href="/contests" className="chip mt-2">
        ALL ROUNDS ▶
      </Link>
    </p>
  );
}
