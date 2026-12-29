import Link from "next/link";
import { Meter } from "@/components/Meter";
import { Badge, ButtonLink } from "@/components/ui";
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
      <div className="space-y-3">
        <p className="text-sm text-ink/85">No open duels right now. Race a friend on the same problem with CPC scoring.</p>
        <ButtonLink href="/duels" variant="primary" size="sm">
          <span aria-hidden>⚔</span> Challenge someone
        </ButtonLink>
      </div>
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
  const icpc = t.nextIcpcContest;
  const cf = t.nextContest;

  if (!icpc && !cf) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink/85">No upcoming PSUT or Codeforces rounds announced right now.</p>
        <ButtonLink href="/contests" variant="primary" size="sm">
          Browse contests <span aria-hidden>→</span>
        </ButtonLink>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      {icpc && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={icpc.live ? "live" : "accent"}>{icpc.live ? "● LIVE PSUT" : "PSUT"}</Badge>
            <Badge tone="neutral">{icpc.formatLabel}</Badge>
            {icpc.registered && <Badge tone="success">Registered ✓</Badge>}
          </div>
          <Link href={icpc.hubHref} className="block font-semibold text-title hover:underline">
            {icpc.title}
          </Link>
          <span className="block text-xs text-ink/75">
            {icpc.live ? "Running now" : `starts in ${until(icpc.start)}`}
          </span>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {icpc.registered ? (
              <ButtonLink href={icpc.hubHref} variant={icpc.live ? "primary" : "secondary"} size="sm">
                {icpc.live ? "Enter Contest →" : "Contest hub →"}
              </ButtonLink>
            ) : icpc.canRegisterNow ? (
              <ButtonLink href={icpc.registerHref} variant="primary" size="sm">
                Register →
              </ButtonLink>
            ) : (
              <ButtonLink href={icpc.hubHref} variant="secondary" size="sm">
                View details →
              </ButtonLink>
            )}
          </div>
        </div>
      )}

      {cf && (
        <div className={icpc ? "border-t border-line-soft pt-2.5" : undefined}>
          <span className="font-semibold">{cf.name}</span>
          <span className="block text-ink/75">starts in {until(cf.start)}</span>
        </div>
      )}

      <div>
        <ButtonLink href="/contests" variant="ghost" size="sm">
          All rounds →
        </ButtonLink>
      </div>
    </div>
  );
}
