import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { db, problems, users } from "@/db";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Empty } from "@/components/Empty";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { Pxl } from "@pxl/ui/pxl";
import { Badge, Button, ButtonLink, PageHeader } from "@/components/ui";
import { ClientTabs } from "@/components/ui/ClientTabs";
import { Window } from "@pxl/ui/window";
import { currentUser, requireUser } from "@/lib/auth";
import {
  canHostRatedBlindDuel,
  duelProblemHref,
  formatDuelProblemBadge,
  isHostBlindDuel,
  parseDuelProblemInput,
} from "@/lib/duel-problems";
import { DURATIONS, duelsFor, expireStale, pollAbandoned, recentDuels } from "@/lib/duels";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { loginHref } from "@/lib/safe-next";
import { acceptDuel, cancelDuel, declineDuel } from "./actions";
import { NewChallengeButton } from "./NewChallengeButton";

export default async function DuelsPage({ searchParams }: PageProps<"/duels">) {
  const { vs, problem } = await searchParams;
  // Signing in must not lose the problem and opponent from the link.
  if (typeof problem === "string" && !(await currentUser())) {
    redirect(loginHref(`/duels?${new URLSearchParams({ problem, ...(typeof vs === "string" ? { vs } : {}) })}`));
  }
  const me = await requireUser();
  const [gate, policy] = await Promise.all([checkFeature("duels"), currentPolicy()]);
  if (!gate.visible) return <FeatureUnavailable title="1v1 Duels" decision={gate} />;
  const hasCfHandle = Boolean(me.cfHandle);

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
  // Codeforces lists a Div. 1 + Div. 2 shared problem under one contest only. Keep an unlisted one: sending the
  // challenge looks it up live, while dropping it would quietly offer a random rated duel instead.
  const unlisted = typeof problem === "string" ? parseDuelProblemInput(problem) : null;
  const fixedProblem =
    fixedProblemRows[0] ?? (unlisted && { key: unlisted.problemKey, name: unlisted.problemKey.replace("-", ""), rating: null });
  const byId = new Map(members.map((m) => [m.id, m]));
  byId.set(me.id, { id: me.id, handle: me.cfHandle, name: me.name, rating: me.cfRating });

  // Fetch any participant or host accounts not already in `members` (e.g. a coach without a linked CF handle).
  const missingUserIds = [
    ...new Set(
      mine
        .flatMap((d) => [d.challengerId, d.opponentId, d.createdById])
        .filter((id): id is string => id != null && !byId.has(id)),
    ),
  ];
  if (missingUserIds.length > 0) {
    const extraUsers = await db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating })
      .from(users)
      .where(inArray(users.id, missingUserIds));
    for (const u of extraUsers) byId.set(u.id, u);
  }

  const other = (d: (typeof mine)[number]) => byId.get(d.challengerId === me.id ? d.opponentId : d.challengerId);
  const hostDisplay = (d: (typeof mine)[number]) => {
    if (!d.createdById) return null;
    const h = byId.get(d.createdById);
    if (h?.handle) return `@${h.handle}`;
    return h?.name ?? "the host";
  };

  const isPlayerIn = (d: (typeof mine)[number]) => d.challengerId === me.id || d.opponentId === me.id;
  const active = mine.find((d) => d.status === "active" && isPlayerIn(d));
  const activeHosted = mine.filter((d) => d.status === "active" && d.createdById === me.id);
  const incoming = mine.filter(
    (d) =>
      d.status === "pending" &&
      (isHostBlindDuel(d) ? isPlayerIn(d) : d.opponentId === me.id),
  );
  const outgoing = mine.filter(
    (d) =>
      d.status === "pending" &&
      (isHostBlindDuel(d) ? d.createdById === me.id : d.challengerId === me.id),
  );
  const history = mine.filter((d) => d.status === "finished" && isPlayerIn(d)).slice(0, 10);
  const defaultRating = Math.min(3500, Math.max(800, Math.round(((me.cfRating || 800) + 100) / 100) * 100));
  const defaultOpponent = typeof vs === "string" ? vs : undefined;
  const fixedProblemInfo = fixedProblem
    ? { key: fixedProblem.key, name: fixedProblem.name, rating: fixedProblem.rating ?? null }
    : null;
  const memberOptions = members.filter((m) => m.handle).map((m) => ({ handle: m.handle!, name: m.name }));
  const canHostRated = canHostRatedBlindDuel((cap) => policy.can(cap));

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
              canHostRated={canHostRated}
              hasCfHandle={hasCfHandle}
              defaultOpen={Boolean(defaultOpponent || fixedProblemInfo)}
            />
          ) : undefined
        }
      />

      {!hasCfHandle && (
        <Flash kind="info">
          Link your Codeforces handle to play 1v1 duels directly — you can still host blind duels for two members.{" "}
          <ButtonLink href="/me?tab=accounts" variant="secondary" size="sm" className="ml-2 align-middle">
            Link handle
          </ButtonLink>
        </Flash>
      )}

      {active && (
        <Flash kind="info">
          ⚔ You&apos;re in an active duel vs {other(active)?.handle ?? "opponent"}.{" "}
          <ButtonLink href={`/duels/${active.id}`} variant="primary" size="sm" className="ml-2 align-middle">
            Open duel ▶
          </ButtonLink>
        </Flash>
      )}

      {activeHosted.map((h) => (
        <Flash key={h.id} kind="info">
          🎭 Your hosted blind duel ({byId.get(h.challengerId)?.handle ?? "P1"} vs{" "}
          {byId.get(h.opponentId)?.handle ?? "P2"}) is live.{" "}
          <ButtonLink href={`/duels/${h.id}`} variant="primary" size="sm" className="ml-2 align-middle">
            Watch duel ▶
          </ButtonLink>
        </Flash>
      ))}

      {incoming.length > 0 && (
        <Window title={`Incoming Challenges (${incoming.length})`}>
          <ul className="divide-y divide-line-soft">
            {incoming.map((d) => {
              const o = other(d);
              const blind = isHostBlindDuel(d);
              const myReady = d.challengerId === me.id ? Boolean(d.challengerAcceptedAt) : Boolean(d.opponentAcceptedAt);
              const otherReady = d.challengerId === me.id ? Boolean(d.opponentAcceptedAt) : Boolean(d.challengerAcceptedAt);
              // STRICT BLIND: never read or render problem metadata on a player's pending blind card.
              const badge =
                !blind && d.problemKey
                  ? formatDuelProblemBadge({ key: d.problemKey, rating: d.problemRating, url: d.problemUrl })
                  : null;
              const hostName = hostDisplay(d);
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-[200px] flex-1 space-y-1 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>
                        {blind ? (
                          <>
                            vs {o?.handle && <Handle handle={o.handle} rating={o.rating} />}
                          </>
                        ) : (
                          <>
                            {o?.handle && <Handle handle={o.handle} rating={o.rating} />} challenged you
                          </>
                        )}
                      </span>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {blind ? (
                          <Badge tone="accent">
                            {d.problemKey ? "🎭 Mystery" : `🎭 Blind ${d.targetRating}`}
                          </Badge>
                        ) : badge ? (
                          <Badge tone={badge.isGym || badge.isGroup ? "accent" : "info"}>{badge.label}</Badge>
                        ) : (
                          <Badge tone="info">{d.targetRating}</Badge>
                        )}
                        <Badge tone="neutral">{d.durationMin} min</Badge>
                        <Badge tone={d.rated ? "accent" : "neutral"}>{d.rated ? "Rated" : "Unrated"}</Badge>
                      </span>
                    </div>
                    {blind ? (
                      <p className="text-xs text-ink/80">
                        {d.problemKey ? "Mystery problem set by " : `Blind ${d.targetRating} duel set by `}
                        <strong className="font-mono">{hostName}</strong> ·{" "}
                        {myReady
                          ? `You're ready ✓ — waiting for @${o?.handle ?? "opponent"}`
                          : otherReady
                            ? `@${o?.handle ?? "opponent"} is ready ✓ — accept to start`
                            : "Both players must accept to start"}
                      </p>
                    ) : (
                      d.problemKey &&
                      badge && (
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
                      )
                    )}
                  </div>
                  {gate.writable && (
                    <div className="flex flex-wrap items-center gap-2">
                      {blind && myReady ? (
                        <ButtonLink href={`/duels/${d.id}`} variant="secondary" size="sm">
                          ✓ Ready · Open
                        </ButtonLink>
                      ) : (
                        <form action={acceptDuel}>
                          <input type="hidden" name="id" value={d.id} />
                          <Button type="submit" variant="primary" size="sm">
                            {blind ? "Accept & Ready" : "Accept"}
                          </Button>
                        </form>
                      )}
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
                        const isHosting = isHostBlindDuel(d) && d.createdById === me.id;
                        const p1 = byId.get(d.challengerId);
                        const p2 = byId.get(d.opponentId);
                        const o = other(d);
                        const badge = d.problemKey
                          ? formatDuelProblemBadge({ key: d.problemKey, rating: d.problemRating, url: d.problemUrl })
                          : null;
                        return (
                          <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0 text-sm">
                            <div className="min-w-[200px] flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span>
                                  {isHosting ? (
                                    <>
                                      🎭 Hosted:{" "}
                                      {p1?.handle && <Handle handle={p1.handle} rating={p1.rating} />} vs{" "}
                                      {p2?.handle && <Handle handle={p2.handle} rating={p2.rating} />}
                                    </>
                                  ) : (
                                    <>vs {o?.handle && <Handle handle={o.handle} rating={o.rating} />}</>
                                  )}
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
                              {isHosting && (
                                <p className="text-xs text-ink/75">
                                  Ready: <span className="font-mono">@{p1?.handle ?? "P1"}</span>{" "}
                                  {d.challengerAcceptedAt ? "✓" : "…"} ·{" "}
                                  <span className="font-mono">@{p2?.handle ?? "P2"}</span>{" "}
                                  {d.opponentAcceptedAt ? "✓" : "…"}
                                </p>
                              )}
                              {d.problemKey && badge && (
                                <p className="truncate text-xs text-ink/75">
                                  {isHosting ? "Hidden problem (host-only): " : "Problem: "}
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
                                  <ConfirmButton message={isHosting ? "Cancel this hosted blind duel?" : "Cancel this duel challenge?"}>
                                    Cancel
                                  </ConfirmButton>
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
