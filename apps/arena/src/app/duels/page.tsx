import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import Link from "next/link";
import { after } from "next/server";
import { db, problems, users } from "@/db";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Empty } from "@/components/Empty";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { Pxl } from "@/components/Pxl";
import { Badge, Button, ButtonLink, PageHeader } from "@/components/ui";
import { ClientTabs } from "@/components/ui/ClientTabs";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { duelProblemHref, formatDuelProblemBadge } from "@/lib/duel-problems";
import { DURATIONS, duelsFor, expireStale, pollAbandoned, recentDuels } from "@/lib/duels";
import { checkFeature } from "@/lib/policy";
import { acceptDuel, cancelDuel, declineDuel } from "./actions";
import { NewChallengeButton } from "./NewChallengeButton";

export default async function DuelsPage({ searchParams }: PageProps<"/duels">) {
  const me = await requireUser();
  const gate = await checkFeature("duels");
  if (!gate.visible) return <FeatureUnavailable title="1v1 Duels" decision={gate} />;
  const { vs, problem } = await searchParams;
  if (!me.cfHandle) {
    return (
      <div className="flex flex-col items-center gap-6 py-4 text-center">
        <Pxl mood="think" size={112} />
        <Window title="Link Codeforces Handle" className="max-w-md">
          <p className="text-sm text-ink/85">Link your Codeforces handle before you can duel other members.</p>
          <div className="mt-4 flex justify-center">
            <ButtonLink href="/me?tab=accounts" variant="primary">
              Link handle
            </ButtonLink>
          </div>
        </Window>
      </div>
    );
  }

  await expireStale();
  after(() => pollAbandoned().catch((e) => console.error("[duels] background poll failed", e)));
  const [mine, feed, members, fixedProblemRows] = await Promise.all([
    duelsFor(me.id, 30),
    recentDuels(8),
    db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating })
      .from(users)
      .where(and(isNotNull(users.cfHandle), ne(users.id, me.id), eq(users.banned, false)))
      .orderBy(asc(users.cfHandleLower)),
    typeof problem === "string"
      ? db
          .select({ key: problems.key, name: problems.name, rating: problems.rating })
          .from(problems)
          .where(eq(problems.key, problem))
          .limit(1)
      : Promise.resolve([]),
  ]);
  const fixedProblem = fixedProblemRows[0] ?? null;
  const byId = new Map(members.map((m) => [m.id, m]));
  byId.set(me.id, { id: me.id, handle: me.cfHandle, name: me.name, rating: me.cfRating });
  const other = (d: (typeof mine)[number]) => byId.get(d.challengerId === me.id ? d.opponentId : d.challengerId);

  const active = mine.find((d) => d.status === "active");
  const incoming = mine.filter((d) => d.status === "pending" && d.opponentId === me.id);
  const outgoing = mine.filter((d) => d.status === "pending" && d.challengerId === me.id);
  const history = mine.filter((d) => d.status === "finished").slice(0, 10);
  const defaultRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));
  const defaultOpponent = typeof vs === "string" ? vs : undefined;
  const fixedProblemInfo = fixedProblem
    ? { key: fixedProblem.key, name: fixedProblem.name, rating: fixedProblem.rating ?? null }
    : null;
  const memberOptions = members.filter((m) => m.handle).map((m) => ({ handle: m.handle!, name: m.name }));

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="1v1 Duels" decision={gate} />
      <PageHeader
        icon={<Pxl mood="wow" size={56} />}
        title="1v1 Duels"
        subtitle="Same problem, same clock. CPC rules: solve time + 20 min per wrong try; compile errors are free."
        actions={
          gate.writable ? (
            <NewChallengeButton
              key={`${defaultOpponent ?? ""}:${fixedProblemInfo?.key ?? ""}`}
              members={memberOptions}
              defaultOpponent={defaultOpponent}
              defaultRating={defaultRating}
              durations={DURATIONS}
              fixedProblem={fixedProblemInfo}
              defaultOpen={Boolean(defaultOpponent || fixedProblemInfo)}
            />
          ) : undefined
        }
      />

      {active && (
        <Flash kind="info">
          ⚔ You&apos;re in an active duel vs {other(active)?.handle}.{" "}
          <ButtonLink href={`/duels/${active.id}`} variant="primary" size="sm" className="ml-2 align-middle">
            Open duel ▶
          </ButtonLink>
        </Flash>
      )}

      {incoming.length > 0 && (
        <Window title={`Incoming Challenges (${incoming.length})`}>
          <ul className="divide-y divide-line-soft">
            {incoming.map((d) => {
              const o = other(d);
              const badge = d.problemKey
                ? formatDuelProblemBadge({ key: d.problemKey, rating: d.problemRating, url: d.problemUrl })
                : null;
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-[200px] flex-1 space-y-1 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>
                        {o?.handle && <Handle handle={o.handle} rating={o.rating} />} challenged you
                      </span>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {badge ? (
                          <Badge tone={badge.isGym || badge.isGroup ? "accent" : "info"}>{badge.label}</Badge>
                        ) : (
                          <Badge tone="info">{d.targetRating}</Badge>
                        )}
                        <Badge tone="neutral">{d.durationMin} min</Badge>
                        <Badge tone={d.rated ? "accent" : "neutral"}>{d.rated ? "Rated" : "Unrated"}</Badge>
                      </span>
                    </div>
                    {d.problemKey && badge && (
                      <p className="truncate text-xs text-ink/80">
                        Picked problem:{" "}
                        <a
                          href={duelProblemHref(d.problemKey, d.problemUrl)}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="font-semibold text-title underline hover:text-acm-dark"
                        >
                          <span className="font-mono">{badge.code}</span>
                          {d.problemName ? ` · ${d.problemName}` : ""} ↗
                        </a>
                      </p>
                    )}
                  </div>
                  {gate.writable && (
                    <div className="flex flex-wrap items-center gap-2">
                      <form action={acceptDuel}>
                        <input type="hidden" name="id" value={d.id} />
                        <Button type="submit" variant="primary" size="sm">
                          Accept
                        </Button>
                      </form>
                      <form action={declineDuel}>
                        <input type="hidden" name="id" value={d.id} />
                        <Button type="submit" variant="ghost" size="sm">
                          Decline
                        </Button>
                      </form>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Window>
      )}

      <ClientTabs
        label="Duel views"
        defaultId="mine"
        panels={[
          {
            id: "mine",
            label: "My Duels",
            icon: "⚔",
            count: outgoing.length + history.length,
            content: (
              <div className="space-y-6">
                {outgoing.length > 0 && (
                  <Window title={`Waiting for Answer (${outgoing.length})`}>
                    <ul className="divide-y divide-line-soft">
                      {outgoing.map((d) => {
                        const o = other(d);
                        const badge = d.problemKey
                          ? formatDuelProblemBadge({ key: d.problemKey, rating: d.problemRating, url: d.problemUrl })
                          : null;
                        return (
                          <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0 text-sm">
                            <div className="min-w-[200px] flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span>
                                  vs {o?.handle && <Handle handle={o.handle} rating={o.rating} />}
                                </span>
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  {badge ? (
                                    <Badge tone={badge.isGym || badge.isGroup ? "accent" : "info"}>{badge.label}</Badge>
                                  ) : (
                                    <Badge tone="info">{d.targetRating}</Badge>
                                  )}
                                  <Badge tone="neutral">{d.durationMin} min</Badge>
                                  <Badge tone={d.rated ? "accent" : "neutral"}>{d.rated ? "Rated" : "Unrated"}</Badge>
                                </span>
                              </div>
                              {d.problemKey && badge && (
                                <p className="truncate text-xs text-ink/75">
                                  Problem:{" "}
                                  <a
                                    href={duelProblemHref(d.problemKey, d.problemUrl)}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="font-semibold text-title underline hover:text-acm-dark"
                                  >
                                    <span className="font-mono">{badge.code}</span>
                                    {d.problemName ? ` · ${d.problemName}` : ""} ↗
                                  </a>
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <ButtonLink href={`/duels/${d.id}`} variant="secondary" size="sm">
                                Open
                              </ButtonLink>
                              {gate.writable && (
                                <form action={cancelDuel}>
                                  <input type="hidden" name="id" value={d.id} />
                                  <ConfirmButton message="Cancel this duel challenge?">Cancel</ConfirmButton>
                                </form>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </Window>
                )}

                <Window title="Duel History" tour="duel-mine">
                  {history.length === 0 ? (
                    <Empty action={{ href: "/leaderboard?view=rating", label: "Find someone at your rating" }}>
                      No finished duels yet. Challenge someone near your rating!
                    </Empty>
                  ) : (
                    <ul className="divide-y divide-line-soft">
                      {history.map((d) => {
                        const o = other(d);
                        const won = d.winnerId === me.id;
                        const delta = d.challengerId === me.id ? d.challengerDelta : d.opponentDelta;
                        const ratingLabel = d.problemKey
                          ? formatDuelProblemBadge({ key: d.problemKey, rating: d.problemRating, url: d.problemUrl }).label
                          : String(d.targetRating);
                        return (
                          <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                            <Badge
                              tone={won ? "success" : d.winnerId ? "danger" : "neutral"}
                              className="w-14 justify-center"
                            >
                              {won ? "WIN" : d.winnerId ? "LOSS" : "DRAW"}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate">
                              vs {o?.handle && <Handle handle={o.handle} rating={o.rating} />}{" "}
                              <span className="font-mono text-xs text-ink/65">· {ratingLabel}</span>
                            </span>
                            {d.rated && delta != null && (
                              <span
                                className={`font-mono text-xs font-semibold tabular-nums ${
                                  delta > 0 ? "text-title" : delta < 0 ? "text-signal" : "text-ink/70"
                                }`}
                              >
                                {delta > 0 ? `+${delta}` : delta}
                              </span>
                            )}
                            <ButtonLink href={`/duels/${d.id}`} variant="secondary" size="sm">
                              Replay
                            </ButtonLink>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Window>
              </div>
            ),
          },
          {
            id: "feed",
            label: "Arena Feed",
            icon: "📡",
            count: feed.length,
            content: (
              <Window title="Recent Arena Duels" bodyClassName={feed.length === 0 ? undefined : "p-0"}>
                {feed.length === 0 ? (
                  <Empty action={{ href: "/leaderboard?view=rating", label: "Find a rival near your rating" }}>
                    No duels finished yet — start the first 1v1 in the arena!
                  </Empty>
                ) : (
                  <div className="crt px-4 py-3 text-lg">
                    <ul className="space-y-1">
                      {feed.map(({ duel, a, b }) => {
                        const [w, l] = duel.winnerId === duel.opponentId ? [b!, a!] : [a!, b!];
                        const feedBadge = duel.problemKey
                          ? formatDuelProblemBadge({
                              key: duel.problemKey,
                              rating: duel.problemRating,
                              url: duel.problemUrl,
                            }).label
                          : String(duel.targetRating);
                        return (
                          <li key={duel.id} className="truncate">
                            &gt;{" "}
                            <Link href={`/duels/${duel.id}`} className="hover:underline">
                              {duel.winnerId ? `${w.handle} beat ${l.handle}` : `${a!.handle} drew ${b!.handle}`}
                            </Link>{" "}
                            <span className="opacity-60">[{feedBadge}]</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </Window>
            ),
          },
        ]}
      />
    </div>
  );
}
