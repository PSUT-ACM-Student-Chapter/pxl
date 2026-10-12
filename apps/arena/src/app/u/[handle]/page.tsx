import { and, desc, eq, or } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db, duels } from "@/db";
import { Avatar } from "@/components/Avatar";
import { Handle } from "@/components/Handle";
import { Heatmap } from "@/components/Heatmap";
import { RatingChart } from "@/components/RatingChart";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { profile } from "@/lib/boards";
import { problemUrl, profileUrl } from "@/lib/cf";

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-[3px] border-ink bg-white px-3 py-2">
      <div className="label text-ink/70">{label}</div>
      <div className="mt-1 font-pixel text-sm text-navy">{value}</div>
    </div>
  );
}

export default async function ProfilePage({ params }: PageProps<"/u/[handle]">) {
  const { handle } = await params;
  const viewer = await currentUser();
  const p = await profile(decodeURIComponent(handle), viewer?.id);
  if (!p) notFound();
  const { member } = p;

  // Head-to-head record between the viewer and this member.
  let h2h: { w: number; l: number; d: number } | null = null;
  if (viewer && viewer.id !== member.id) {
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
      )
      .orderBy(desc(duels.finishedAt));
    h2h = {
      w: games.filter((g) => g.winnerId === viewer.id).length,
      l: games.filter((g) => g.winnerId === member.id).length,
      d: games.filter((g) => !g.winnerId).length,
    };
  }
  const maxTag = p.tags[0]?.[1] ?? 1;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center gap-4">
        <Avatar src={member.cfAvatar} size={88} alt={`${member.cfHandle}'s Codeforces avatar`} />
        <div className="min-w-0 flex-1">
          <h1 className="font-pixel text-base leading-relaxed sm:text-lg">
            <Handle handle={member.cfHandle!} rating={member.cfRating} />
          </h1>
          <p className="text-sm">
            {member.name}
            {member.batch ? ` · batch ${member.batch}` : ""} · {member.cfRank ?? "unrated"} ·{" "}
            <span className={`border border-ink px-1 font-pixel text-[8px] ${p.league.color}`}>{p.league.name.toUpperCase()} LEAGUE</span>
            {member.kind !== "student" && <span className="text-grape"> · {member.kind}</span>}
          </p>
          <p className="mt-1 text-sm">
            <a href={profileUrl(member.cfHandle!)} target="_blank" rel="noreferrer" className="underline">Codeforces profile ↗</a>
            {member.hidden && <span className="ml-2 text-signal">(hidden — only you can see this page)</span>}
          </p>
        </div>
        {viewer?.cfHandle && viewer.id !== member.id && (
          <Link href={`/duels?vs=${encodeURIComponent(member.cfHandle!)}`} className="btn">⚔ CHALLENGE</Link>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Rating" value={`${member.cfRating ?? "-"} (max ${member.cfMaxRating ?? "-"})`} />
        <Stat label="Solved" value={p.totalSolved} />
        <Stat label="Week / Month" value={`${p.weekPoints} / ${p.monthPoints} pts`} />
        <Stat label="Streak" value={`${p.streak}d (best ${p.bestStreak})`} />
        <Stat label="Duel rating" value={member.duelRating} />
        <Stat label="Duels W/L/D" value={`${member.duelWins}/${member.duelLosses}/${member.duelDraws}`} />
        <Stat
          label="Hardest solve"
          value={
            p.hardest ? (
              <a href={problemUrl(p.hardest.problemKey)} target="_blank" rel="noreferrer" className="hover:underline">
                {p.hardest.problemRating}
              </a>
            ) : (
              "-"
            )
          }
        />
        {h2h ? <Stat label="You vs them" value={`${h2h.w}W ${h2h.l}L ${h2h.d}D`} /> : <Stat label="Member since" value={member.createdAt.getFullYear()} />}
      </div>

      <Window title="ACTIVITY.MAP">
        <Heatmap perDay={p.perDay} />
      </Window>

      <div className="grid gap-6 md:grid-cols-[3fr_2fr]">
        <Window title="RATING.GRAPH">
          <RatingChart history={p.history} />
        </Window>
        <Window title="TOP_TAGS.TXT">
          {p.tags.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no solves yet</p>
          ) : (
            <ul className="space-y-1.5">
              {p.tags.map(([tag, n]) => (
                <li key={tag} className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-2 text-sm">
                  <span className="truncate">{tag}</span>
                  <span className="h-3 border-2 border-ink bg-white">
                    <span className="block h-full bg-acm" style={{ width: `${(n / maxTag) * 100}%` }} />
                  </span>
                  <span className="text-right font-term text-lg">{n}</span>
                </li>
              ))}
            </ul>
          )}
        </Window>
      </div>

      <Window title="RECENT_SOLVES.LOG">
        {p.recent.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nothing yet<span className="blink">_</span></p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {p.recent.map((s) => (
              <li key={s.problemKey} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="w-20 shrink-0 font-term text-lg text-ink/60">
                  {s.solvedAt.toLocaleDateString("en-GB", { timeZone: "Asia/Amman", day: "2-digit", month: "short" })}
                </span>
                <a href={problemUrl(s.problemKey)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                  {s.problemKey.replace("-", "")} · {s.problemName}
                </a>
                <span className="shrink-0 font-term text-lg">{s.problemRating ?? "?"}</span>
                <span className="w-12 shrink-0 text-right font-pixel text-[10px] text-acm-dark">+{s.points}</span>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
