import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import Link from "next/link";
import { after } from "next/server";
import { db, problems, users } from "@/db";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { DURATIONS, duelsFor, expireStale, pollAbandoned, recentDuels } from "@/lib/duels";
import { checkFeature } from "@/lib/policy";
import { cancelDuel, declineDuel, acceptDuel } from "./actions";
import { ChallengeForm } from "./ChallengeForm";
import { Empty } from "@/components/Empty";

export default async function DuelsPage({ searchParams }: PageProps<"/duels">) {
  const me = await requireUser();
  const gate = await checkFeature("duels");
  if (!gate.visible) return <FeatureUnavailable title="1v1 Duels" decision={gate} />;
  const { vs, problem } = await searchParams;
  if (!me.cfHandle) {
    return (
      <div className="flex flex-col items-center gap-6 text-center">
        <Pxl mood="think" size={120} />
        <Window title="NO_HANDLE.ERR" className="max-w-md">
          <p>Link your Codeforces handle before you can duel.</p>
          <Link href="/me" className="btn mt-4">▶ LINK HANDLE</Link>
        </Window>
      </div>
    );
  }

  await expireStale();
  after(() => pollAbandoned().catch((e) => console.error("[duels] background poll failed", e)));
  const [mine, feed, members] = await Promise.all([
    duelsFor(me.id, 30),
    recentDuels(8),
    db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating })
      .from(users)
      .where(and(isNotNull(users.cfHandle), ne(users.id, me.id), eq(users.banned, false)))
      .orderBy(asc(users.cfHandleLower)),
  ]);
  const fixedProblem =
    typeof problem === "string"
      ? ((await db.select().from(problems).where(eq(problems.key, problem)))[0] ?? null)
      : null;
  const byId = new Map(members.map((m) => [m.id, m]));
  byId.set(me.id, { id: me.id, handle: me.cfHandle, name: me.name, rating: me.cfRating });
  const other = (d: (typeof mine)[number]) => byId.get(d.challengerId === me.id ? d.opponentId : d.challengerId);

  const active = mine.find((d) => d.status === "active");
  const incoming = mine.filter((d) => d.status === "pending" && d.opponentId === me.id);
  const outgoing = mine.filter((d) => d.status === "pending" && d.challengerId === me.id);
  const history = mine.filter((d) => d.status === "finished").slice(0, 10);
  const defaultRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-4">
        <Pxl mood="wow" size={64} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">DUEL ARENA</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; same problem, same clock. CPC rules: time + 20 min per wrong try. compile errors are free.
          </p>
        </div>
      </div>

      {active && (
        <Flash kind="info">
          ⚔ You&apos;re in a duel vs {other(active)?.handle}.{" "}
          <Link href={`/duels/${active.id}`} className="chip ml-1 align-middle">GO TO THE DUEL ▶</Link>
        </Flash>
      )}

      {incoming.length > 0 && (
        <Window title="INCOMING_CHALLENGES!">
          <ul className="space-y-3">
            {incoming.map((d) => {
              const o = other(d);
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3">
                  <span className="flex-1">
                    {o?.handle && <Handle handle={o.handle} rating={o.rating} />} challenges you: {d.targetRating} · {d.durationMin} min
                    {d.rated ? " · rated" : " · unrated"}
                  </span>
                  <form action={acceptDuel}>
                    <input type="hidden" name="id" value={d.id} />
                    <button className="btn">ACCEPT</button>
                  </form>
                  <form action={declineDuel}>
                    <input type="hidden" name="id" value={d.id} />
                    <button className="btn btn-ghost">DECLINE</button>
                  </form>
                </li>
              );
            })}
          </ul>
        </Window>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Window title="NEW_CHALLENGE.EXE" tour="duel-new">
          <ChallengeForm
            members={members.filter((m) => m.handle).map((m) => ({ handle: m.handle!, name: m.name }))}
            defaultOpponent={typeof vs === "string" ? vs : undefined}
            defaultRating={defaultRating}
            durations={DURATIONS}
            fixedProblem={fixedProblem?.rating ? { key: fixedProblem.key, name: fixedProblem.name, rating: fixedProblem.rating } : null}
          />
          <p className="mt-4 text-xs text-ink/70">
            The problem is picked at random from Codeforces at that rating, one neither of you has ever tried. Challenges
            expire after 15 minutes, so send them when you&apos;re both ready. Duels are blocked while an official
            Codeforces round is running.
          </p>
        </Window>

        <div className="space-y-6">
          {outgoing.length > 0 && (
            <Window title="WAITING_FOR_ANSWER">
              <ul className="space-y-2">
                {outgoing.map((d) => {
                  const o = other(d);
                  return (
                    <li key={d.id} className="flex items-center gap-3">
                      <span className="flex-1">
                        vs {o?.handle && <Handle handle={o.handle} rating={o.rating} />} · {d.targetRating} · {d.durationMin} min
                      </span>
                      <Link href={`/duels/${d.id}`} className="chip">OPEN ▶</Link>
                      <form action={cancelDuel}>
                        <input type="hidden" name="id" value={d.id} />
                        <ConfirmButton message="Cancel this duel challenge?">CANCEL</ConfirmButton>
                      </form>
                    </li>
                  );
                })}
              </ul>
            </Window>
          )}

          <Window title="MY_DUELS.LOG" tour="duel-mine">
            {history.length === 0 ? (
              <Empty action={{ href: "/leaderboard?view=rating", label: "FIND SOMEONE AT YOUR RATING ▶" }}>no duels yet. challenge someone near your rating!</Empty>
            ) : (
              <ul className="divide-y-2 divide-ink/10">
                {history.map((d) => {
                  const o = other(d);
                  const won = d.winnerId === me.id;
                  const delta = d.challengerId === me.id ? d.challengerDelta : d.opponentDelta;
                  return (
                    <li key={d.id} className="flex items-center gap-3 py-1.5 text-sm">
                      <span className={`w-14 shrink-0 border-2 border-line text-center font-pixel text-[8px] ${won ? "bg-phosphor" : d.winnerId ? "bg-signal text-white" : "bg-beige"}`}>
                        {won ? "WIN" : d.winnerId ? "LOSS" : "DRAW"}
                      </span>
                      <span className="flex-1 truncate">
                        vs {o?.handle && <Handle handle={o.handle} rating={o.rating} />} · {d.problemRating ?? d.targetRating}
                      </span>
                      {d.rated && delta != null && <span className="font-term text-lg">{delta > 0 ? `+${delta}` : delta}</span>}
                      <Link href={`/duels/${d.id}`} className="chip">REPLAY ▶</Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Window>

          <Window title="ARENA_FEED.LOG" bodyClassName="p-0">
            <div className="crt px-4 py-3 text-lg">
              {feed.length === 0 ? (
                <p>&gt; no duels finished yet<span className="blink">_</span></p>
              ) : (
                <ul>
                  {feed.map(({ duel, a, b }) => {
                    const [w, l] = duel.winnerId === duel.opponentId ? [b!, a!] : [a!, b!];
                    return (
                      <li key={duel.id} className="truncate">
                        &gt; <Link href={`/duels/${duel.id}`} className="hover:underline">
                          {duel.winnerId ? `${w.handle} beat ${l.handle}` : `${a!.handle} drew ${b!.handle}`}
                        </Link>{" "}
                        <span className="opacity-60">[{duel.problemRating}]</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Window>
        </div>
      </div>
    </div>
  );
}
