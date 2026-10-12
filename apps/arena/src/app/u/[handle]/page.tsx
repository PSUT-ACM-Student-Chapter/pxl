import { and, eq, or } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
import { DifficultyChart } from "@/components/DifficultyChart";
import { Heatmap } from "@/components/Heatmap";
import { RatingChart } from "@/components/RatingChart";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { profile } from "@/lib/boards";
import { problemUrl, profileUrl } from "@/lib/cf";
import { rankColor } from "@/lib/scoring";

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="border-[3px] border-ink bg-white px-3 py-2 shadow-[3px_3px_0_0_var(--color-ink)]">
      <div className="label text-ink/60">{label}</div>
      <div className="mt-1 font-pixel text-base text-navy">{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-ink/60">{sub}</div>}
    </div>
  );
}

type Badge = { name: string; icon: string; desc: string; earned: boolean };

export default async function ProfilePage({ params }: PageProps<"/u/[handle]">) {
  const { handle } = await params;
  const viewer = await currentUser();
  const p = await profile(decodeURIComponent(handle), viewer?.id);
  if (!p) notFound();
  const { member } = p;
  const isMe = viewer?.id === member.id;

  // Head-to-head record between the viewer and this member.
  let h2h: { w: number; l: number; d: number } | null = null;
  if (viewer && !isMe) {
    const games = await db
      .select({ winnerId: duels.winnerId })
      .from(duels)
      .where(
        and(
          eq(duels.status, "finished"),
          or(
            and(eq(duels.challengerId, viewer.id), eq(duels.opponentId, member.id)),
            and(eq(duels.challengerId, member.id), eq(duels.opponentId, viewer.id)),
          ),
        ),
      );
    h2h = {
      w: games.filter((g) => g.winnerId === viewer.id).length,
      l: games.filter((g) => g.winnerId === member.id).length,
      d: games.filter((g) => !g.winnerId).length,
    };
  }

  const badges: Badge[] = [
    { name: "FIRST AC", icon: "✔", desc: "Solve a problem", earned: p.totalSolved >= 1 },
    { name: "CENTURY", icon: "C", desc: "100 solves", earned: p.totalSolved >= 100 },
    { name: "500 CLUB", icon: "D", desc: "500 solves", earned: p.totalSolved >= 500 },
    { name: "1K CLUB", icon: "M", desc: "1000 solves", earned: p.totalSolved >= 1000 },
    { name: "ON FIRE", icon: "▲", desc: "7-day solve streak", earned: p.bestStreak >= 7 },
    { name: "GIANT SLAYER", icon: "⚡", desc: "Solve a problem ~600 above your rating", earned: p.giantSlayer },
    { name: "CONTENDER", icon: "♜", desc: "10 rated contests", earned: p.contests >= 10 },
    { name: "DUELIST", icon: "⚔", desc: "Win a duel", earned: member.duelWins >= 1 },
    { name: "GLADIATOR", icon: "♛", desc: "Win 10 duels", earned: member.duelWins >= 10 },
    { name: "MASTERMIND", icon: "★", desc: "Reach 2100 rating", earned: (member.cfMaxRating ?? 0) >= 2100 },
  ];
  const earned = badges.filter((b) => b.earned).length;
  const maxTag = p.tags[0]?.[1] ?? 1;
  const history = p.history.map((h) => ({
    at: h.at.toISOString(),
    newRating: h.newRating,
    oldRating: h.oldRating,
    contestName: h.contestName,
    contestId: h.contestId,
    rank: h.rank,
  }));

  return (
    <div className="space-y-6">
      {/* Header card */}
      <section className="window">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
          <Avatar seed={member.cfHandle!} size={96} label={`${member.cfHandle}'s avatar`} />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-term text-lg capitalize" style={{ color: rankColor(member.cfRating) }}>
              {member.cfRank ?? "unrated"}
            </p>
            <h1 className="truncate font-pixel text-lg leading-relaxed sm:text-xl" style={{ color: rankColor(member.cfRating) }}>
              {member.cfHandle}
            </h1>
            <p className="text-sm">
              {member.name}
              {member.batch ? ` · batch ${member.batch}` : ""}
              {member.kind !== "student" && <span className="text-grape"> · {member.kind}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className={`border-2 border-ink px-1.5 py-0.5 font-pixel text-[8px] ${p.league.color}`}>{p.league.name.toUpperCase()} LEAGUE</span>
              {p.weekRank && (
                <Link href="/leaderboard" className="border-2 border-ink bg-amber px-1.5 py-0.5 font-pixel text-[8px] hover:brightness-110">
                  #{p.weekRank} THIS WEEK
                </Link>
              )}
              {p.streak > 0 && <span className="border-2 border-ink bg-signal px-1.5 py-0.5 font-pixel text-[8px] text-white">{p.streak}-DAY STREAK</span>}
            </div>
            {member.hidden && <p className="text-sm text-signal">Hidden: only you can see this page.</p>}
          </div>
          <div className="flex flex-wrap gap-2 sm:flex-col">
            {viewer?.cfHandle && !isMe && (
              <Link href={`/duels?vs=${encodeURIComponent(member.cfHandle!)}`} className="btn">⚔ CHALLENGE</Link>
            )}
            {isMe && <Link href="/me" className="btn btn-ghost">⚙ SETTINGS</Link>}
            <a href={profileUrl(member.cfHandle!)} target="_blank" rel="noreferrer" className="btn btn-ghost">CODEFORCES ↗</a>
          </div>
        </div>
      </section>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Rating" value={member.cfRating ?? "—"} sub={`max ${member.cfMaxRating ?? "—"} · ${p.contests} contests`} />
        <Stat label="Solved" value={p.totalSolved} sub={p.hardest ? `hardest: ${p.hardest.problemRating}` : "no solves yet"} />
        <Stat label="This week" value={`${p.weekPoints} pts`} sub={`${p.monthPoints} pts this month`} />
        <Stat label="Streak" value={`${p.streak} day${p.streak === 1 ? "" : "s"}`} sub={`best ${p.bestStreak}`} />
        <Stat label="Duel rating" value={member.duelRating} sub={`${member.duelWins}W ${member.duelLosses}L ${member.duelDraws}D`} />
        {h2h ? (
          <Stat label="You vs them" value={`${h2h.w}–${h2h.l}`} sub={h2h.d ? `${h2h.d} draws` : h2h.w + h2h.l ? "head to head" : "no duels yet"} />
        ) : (
          <Stat label="Badges" value={`${earned}/${badges.length}`} sub="see below" />
        )}
        <Stat
          label="Hardest solve"
          value={
            p.hardest ? (
              <a href={problemUrl(p.hardest.problemKey)} target="_blank" rel="noreferrer" className="hover:underline">
                {p.hardest.problemRating}
              </a>
            ) : (
              "—"
            )
          }
          sub={p.hardest ? `${p.hardest.problemKey.replace("-", "")} · ${p.hardest.problemName}` : undefined}
        />
        <Stat label="Member since" value={member.createdAt.getFullYear()} sub={member.createdAt.toLocaleDateString("en-GB", { month: "long", timeZone: "Asia/Amman" })} />
      </div>

      <Window title="ACTIVITY.MAP">
        <Heatmap perDay={p.perDay} />
      </Window>

      <Window title="RATING.GRAPH">
        <RatingChart history={history} />
      </Window>

      <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
        <Window title="DIFFICULTY.SPREAD">
          <DifficultyChart buckets={p.buckets} unrated={p.unrated} />
        </Window>
        <Window title="TOP_TAGS.TXT">
          {p.tags.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no solves yet</p>
          ) : (
            <ul className="space-y-1.5">
              {p.tags.map(([tag, n]) => (
                <li key={tag} className="grid grid-cols-[minmax(0,8rem)_1fr_2.5rem] items-center gap-2 text-sm">
                  <span className="truncate" title={tag}>{tag}</span>
                  <span className="h-3 bg-ink/10">
                    <span className="block h-full rounded-r-[4px] bg-acm" style={{ width: `${(n / maxTag) * 100}%` }} />
                  </span>
                  <span className="text-right font-term text-lg" style={{ fontVariantNumeric: "tabular-nums" }}>{n}</span>
                </li>
              ))}
            </ul>
          )}
        </Window>
      </div>

      <Window title={`BADGES · ${earned}/${badges.length}`}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {badges.map((b) => (
            <li
              key={b.name}
              className={`flex flex-col items-center gap-1 border-[3px] px-2 py-3 text-center ${b.earned ? "border-ink bg-white shadow-[3px_3px_0_0_var(--color-ink)]" : "border-dashed border-ink/40 opacity-60"}`}
              title={b.desc}
            >
              <span className={`grid h-10 w-10 place-items-center border-2 border-ink font-pixel text-sm ${b.earned ? "bg-amber" : "bg-beige/50 text-ink/50"}`} aria-hidden>
                {b.earned ? b.icon : "?"}
              </span>
              <span className="font-pixel text-[8px] leading-relaxed">{b.name}</span>
              <span className="text-xs text-ink/70">
                <span className="sr-only">{b.earned ? "Earned: " : "Locked: "}</span>
                {b.desc}
              </span>
            </li>
          ))}
        </ul>
      </Window>

      <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
        <Window title="RECENT_SOLVES.LOG">
          {p.recent.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; nothing yet<span className="blink">_</span></p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {p.recent.slice(0, 8).map((s) => (
                <li key={s.problemKey} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="w-14 shrink-0 font-term text-lg text-ink/60">
                    {s.solvedAt.toLocaleDateString("en-GB", { timeZone: "Asia/Amman", day: "2-digit", month: "short" })}
                  </span>
                  <a href={problemUrl(s.problemKey)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                    {s.problemKey.replace("-", "")} · {s.problemName}
                  </a>
                  <span className="shrink-0 font-term text-lg">{s.problemRating ?? "?"}</span>
                  <span className="w-10 shrink-0 text-right font-pixel text-[10px] text-acm-dark">+{s.points}</span>
                </li>
              ))}
            </ul>
          )}
        </Window>

        <Window title="RECENT_DUELS.LOG">
          {p.recentDuels.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no duels yet</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {p.recentDuels.map((d) => (
                <li key={d.id} className="flex items-center gap-3 py-1.5 text-sm">
                  <span
                    className={`w-12 shrink-0 border-2 border-ink text-center font-pixel text-[8px] ${d.result === "win" ? "bg-phosphor" : d.result === "loss" ? "bg-signal text-white" : "bg-beige"}`}
                  >
                    {d.result.toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    vs{" "}
                    <Link href={`/u/${d.opponent}`} className="font-semibold hover:underline" style={{ color: rankColor(d.opponentRating) }}>
                      {d.opponent}
                    </Link>{" "}
                    · {d.problemRating}
                  </span>
                  {d.rated && d.delta != null && (
                    <span className={`font-term text-lg ${d.delta >= 0 ? "text-acm-dark" : "text-signal"}`}>
                      {d.delta > 0 ? "+" : ""}
                      {d.delta}
                    </span>
                  )}
                  <Link href={`/duels/${d.id}`} className="underline">replay</Link>
                </li>
              ))}
            </ul>
          )}
        </Window>
      </div>
    </div>
  );
}
