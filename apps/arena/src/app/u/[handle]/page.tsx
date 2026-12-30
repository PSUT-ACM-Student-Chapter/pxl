import { and, eq, ne, or } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArenaRatingProfileWindow } from "@/components/ArenaRatingProfileWindow";
import { ArenaTierBadge } from "@/components/ArenaRatingUi";
import { Avatar } from "@/components/Avatar";
import { Backdrop } from "@/components/Backdrop";
import { type BadgeData, Badges, Showcase, SHOWCASE_MAX } from "@/components/Badges";
import { ContestDnaView } from "@/components/ContestDnaView";
import { CopyButton } from "@/components/CopyButton";
import { DifficultyChart } from "@/components/DifficultyChart";
import { agoShort } from "@/components/format";
import { GitGudStats } from "@/components/GitGudStats";
import { TitleChip } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { PostHogTrackMount } from "@/components/PostHogTrackMount";
import { ProfileCharts } from "@/components/ProfileCharts";
import { ProfileInsightChart } from "@/components/ProfileInsights";
import { ProfileRefresher } from "@/components/ProfileRefresher";
import { MarkSolves, ProgressTable, WeaknessTable } from "@/components/Progress";
import { Pxl } from "@pxl/ui/pxl";
import { RatingChart } from "@/components/RatingChart";
import { RatingHeatmap } from "@/components/RatingHeatmap";
import { PROFILE_TABS } from "@/components/sections";
import { parseSolvesQuery, SolvesExplorer } from "@/components/SolvesExplorer";
import { Tabs } from "@/components/Tabs";
import { TleProgress } from "@/components/TleProgress";
import { Badge, ButtonLink, Card, PageHeader } from "@/components/ui";
import { ClientTabs } from "@/components/ui/ClientTabs";
import { Window } from "@pxl/ui/window";
import { db, duels, memberKinds, problems, quests, solves, users } from "@/db";
import { getMemberArenaRatingProfile } from "@/lib/arena-rating";
import { currentUser } from "@/lib/auth";
import { clubCatalog, earnedBadges, measureBadges, rarity } from "@/lib/badges";
import { profile } from "@/lib/boards";
import { HANDLE_RE, problemUrl, profileUrl } from "@/lib/cf";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import { buildCanonicalHandleRedirect } from "@/lib/cf-handles-rules";
import { serverNow } from "@/lib/clock";
import { coachBadge } from "@/lib/coaching";
import { contestDnaFor } from "@/lib/contest-dna";
import { discordName } from "@/lib/discord";
import { GRAPH_KINDS } from "@/lib/graph-kinds";
import { levelFor, nextCfRank } from "@/lib/level";
import { checkFeature } from "@/lib/policy";
import { memberProgress, recentForMarking } from "@/lib/progress";
import { comboMultiplier, dayKey, rankColor, rankInk } from "@/lib/scoring";
import { currentSemester } from "@/lib/semesters";
import { sheetSummary } from "@/lib/sheet";
import { ownedItems, wallet } from "@/lib/shop";
import { type BadgeItem, equippedItem, nameStyle, SHOP_ITEMS } from "@/lib/shop-catalog";
import { memberSolvesWithTries, stalk } from "@/lib/stalk";
import { listProfileTeams } from "@/lib/teams";
import { LEGACY_QUEST_KEY } from "@/lib/tle-legacy-rules";
import { trainingRoles } from "@/lib/tracks";
import { setHelp, toggleShowcase } from "./actions";

function isStale(d: Date) {
  return Date.now() - d.getTime() > 5 * 60_000;
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-[2px] border-2 border-line-soft bg-surface px-3.5 py-2.5">
      <div className="font-mono text-[11px] font-semibold uppercase text-ink/65">{label}</div>
      <div className="mt-1 font-pixel text-base text-title">{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-ink/70">{sub}</div>}
    </div>
  );
}

// Live Codeforces-API charts not yet built from local DB tables.
const MORE_CHARTS = GRAPH_KINDS.filter((k) => ["extreme", "speed"].includes(k.id));

// Four tabs (?tab=, PROFILE_TABS) instead of one long scroll.
type ProfileTab = (typeof PROFILE_TABS)[number]["id"];

/** Wins, losses and draws between the viewer and this member. */
async function headToHead(viewerId: string, memberId: string) {
  const games = await db
    .select({ winnerId: duels.winnerId })
    .from(duels)
    .where(
      and(
        eq(duels.status, "finished"),
        or(and(eq(duels.challengerId, viewerId), eq(duels.opponentId, memberId)), and(eq(duels.challengerId, memberId), eq(duels.opponentId, viewerId))),
      ),
    );
  return { w: games.filter((g) => g.winnerId === viewerId).length, l: games.filter((g) => g.winnerId === memberId).length, d: games.filter((g) => !g.winnerId).length };
}

export default async function ProfilePage({ params, searchParams }: PageProps<"/u/[handle]">) {
  const { handle } = await params;
  let decoded: string;
  try {
    decoded = decodeURIComponent(handle);
  } catch {
    notFound();
  }
  const sp = await searchParams;
  const asked = sp.tab === "history" ? "progress" : sp.tab;
  const tab: ProfileTab = PROFILE_TABS.some((t) => t.id === asked) ? (asked as ProfileTab) : "overview";
  const viewer = await currentUser();
  const p = await profile(decoded, viewer?.id, { allowAlias: false });

  // External Codeforces handle (not registered in PSUT Arena): show live scout view instead of 404.
  if (!p) {
    if (!HANDLE_RE.test(decoded)) notFound();
    const alias = await findMemberByHandleAlias(decoded);
    if (alias && !alias.banned && (!alias.hidden || viewer?.id === alias.id)) {
      redirect(buildCanonicalHandleRedirect("/u", alias.cfHandle, sp));
    }
    // Prevent unauthenticated bots/crawlers from exhausting CF API or probing hidden/banned members via 404 vs 200.
    if (!viewer) {
      return (
        <Window title="External Scout">
          <div className="space-y-3">
            <p className="text-sm text-ink/85">
              <strong>{decoded}</strong> isn&apos;t in PSUT Arena. Sign in to scout external Codeforces handles live.
            </p>
            <ButtonLink href="/login" variant="primary" size="sm">
              Sign in ▶
            </ButtonLink>
          </div>
        </Window>
      );
    }
    // Privacy gate: never fall through to live Codeforces for hidden or banned PSUT members (current or aliased handle).
    if (alias) notFound();
    const [existingMember] = await db.select({ id: users.id }).from(users).where(eq(users.cfHandleLower, decoded.toLowerCase()));
    if (existingMember) notFound();
    const [ext, now, viewerSolved] = await Promise.all([
      stalk(decoded),
      serverNow(),
      db
        .select({ key: solves.problemKey })
        .from(solves)
        .where(eq(solves.userId, viewer.id))
        .then((rows) => new Set(rows.map((r) => r.key))),
    ]);
    if ("error" in ext) {
      return (
        <div className="space-y-6">
          <PageHeader
            icon={<Pxl mood="think" size={56} />}
            title={decoded}
            subtitle={<span className="text-signal">{ext.error}</span>}
            actions={
              <ButtonLink href="/u" variant="secondary" size="sm">
                ◀ Find another player
              </ButtonLink>
            }
          />
        </div>
      );
    }
    return (
      <div className="space-y-6">
        <PageHeader
          icon={<Avatar seed={ext.handle} size={56} />}
          title={<span style={{ color: rankInk(ext.rating) }}>{ext.handle}</span>}
          badge={<Badge tone="neutral">Live from Codeforces</Badge>}
          subtitle={`${ext.rating != null ? `Rating ${ext.rating}` : "Unrated"} · ${ext.solves.length} solved problems · Not in PSUT Arena`}
          actions={
            <>
              <ButtonLink href={profileUrl(ext.handle)} external variant="primary" size="sm">
                Codeforces ↗
              </ButtonLink>
              <ButtonLink href="/u" variant="secondary" size="sm">
                🔍 Find player
              </ButtonLink>
            </>
          }
        />

        <SolvesExplorer
          handle={ext.handle}
          solves={ext.solves}
          viewerSolved={viewerSolved}
          now={now}
          basePath={`/u/${encodeURIComponent(ext.handle)}`}
          query={parseSolvesQuery(sp)}
        />
      </div>
    );
  }

  const { member } = p;
  const isMe = viewer?.id === member.id;
  const needBadges = tab === "overview" || member.showcase.length > 0;
  // Everything below needs only the member, so it's fetched at once, and only for the tab that shows it.
  const [now, discord, [semester, roles, trainees], shop, owned, prog, toMark, tleSummary, h2h, [measured, earnedRows], rar, clubs, doneQuests, historySolves, solvesTabData, contestDna, profileTeams, arenaRatingData] = await Promise.all([
    serverNow(),
    // Their Discord username, so members can message them (signed-in viewers only).
    viewer && member.discordId ? discordName(member.discordId) : null,
    // Head of training / trainer / student this semester, so members know who to ask.
    currentSemester().then((semester) => Promise.all([semester, trainingRoles(member.id, semester.id), coachBadge(member.id)])),
    // Shop: your wallet on your own profile, and what they own (only needed on overview).
    isMe ? wallet(member.id) : null,
    tab === "overview" ? ownedItems(member.id) : Promise.resolve(new Set<string>()),
    tab === "progress" ? memberProgress(member.id) : null,
    tab === "progress" && isMe ? recentForMarking(member.id) : null,
    tab === "progress" ? sheetSummary(member.id) : null,
    // Head-to-head record between the viewer and this member.
    viewer && !isMe ? headToHead(viewer.id, member.id) : null,
    // Badges: only compute full progress on overview; showcase only needs earned rows.
    Promise.all([
      tab === "overview" ? measureBadges(member.id) : Promise.resolve(null),
      needBadges ? earnedBadges(member.id) : Promise.resolve([]),
    ]),
    tab === "overview" ? rarity() : Promise.resolve({ holders: new Map<string, number>(), members: 0 }),
    needBadges ? clubCatalog() : Promise.resolve([]),
    // Charts skip the old-bot GP quest: rating 0 and solved in 0 hours would skew them.
    tab === "progress" ? db.select().from(quests).where(and(eq(quests.userId, member.id), eq(quests.status, "solved"), ne(quests.problemKey, LEGACY_QUEST_KEY))) : [],
    tab === "progress"
      ? db
          .select({ at: solves.solvedAt, rating: problems.rating })
          .from(solves)
          .leftJoin(problems, eq(problems.key, solves.problemKey))
          .where(eq(solves.userId, member.id))
          .then((rows) => rows.map((r) => ({ at: r.at.getTime(), rating: r.rating })))
      : [],
    tab === "solves"
      ? Promise.all([
          memberSolvesWithTries(member.id),
          viewer && !isMe
            ? db
                .select({ key: solves.problemKey })
                .from(solves)
                .where(eq(solves.userId, viewer.id))
                .then((rows) => new Set(rows.map((r) => r.key)))
            : Promise.resolve(null),
        ])
      : null,
    tab === "contests" ? contestDnaFor(member.cfHandle!, p.history) : null,
    tab === "overview"
      ? checkFeature("teams").then((g) => (g.visible ? listProfileTeams(member.id, viewer) : []))
      : Promise.resolve([]),
    checkFeature("arena_ratings").then((g) => (g.visible ? getMemberArenaRatingProfile(member.id) : null)),
  ]);
  const paint = equippedItem(member.equipped, "name");
  const glow = equippedItem(member.equipped, "effect");
  const icon = equippedItem(member.equipped, "icon");
  const badge = equippedItem(member.equipped, "badge");
  const banner = equippedItem(member.equipped, "banner");
  const backdrop = equippedItem(member.equipped, "backdrop");
  const collection = SHOP_ITEMS.filter((i): i is BadgeItem => i.slot === "badge" && owned.has(i.id));
  const earnedSet = new Set(earnedRows.map((b) => b.badgeId));
  const badgeData: BadgeData = {
    values: measured?.values ?? {},
    details: measured?.details ?? {},
    earned: earnedSet,
    holders: rar.holders,
    members: rar.members,
    clubs,
    showcase: member.showcase.filter((b) => earnedSet.has(b)).slice(0, SHOWCASE_MAX),
  };
  const earned = earnedSet.size;
  const lvl = levelFor(p.gp.all);
  const next = nextCfRank(member.cfRating);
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
      <PostHogTrackMount
        key={`profile:${isMe ? "self" : "other"}:${tab}`}
        event="profile_viewed"
        properties={{ is_self: isMe, tab }}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {/* The shop is only reachable from your own profile. */}
        {isMe && shop && (
          <ButtonLink href="/shop" variant="primary" size="sm" data-tour="profile-shop">
            🛒 Shop · {shop.balance} GP
          </ButtonLink>
        )}
        <ButtonLink href="/u" variant="secondary" size="sm" data-tour="find-player">
          🔍 Find a player
        </ButtonLink>
      </div>

      {/* Player card: rank-colored band, avatar, level and rank progress, actions. */}
      <section className="window overflow-hidden" data-tour="profile-card">
        {banner ? (
          <div aria-hidden className="h-6 border-b-2 border-line" style={{ background: banner.background }} title={banner.name} />
        ) : (
          <div aria-hidden className="h-3" style={{ backgroundColor: rankColor(member.cfRating) }} />
        )}
        <div className="relative isolate grid gap-5 p-5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
          <Backdrop item={backdrop} />
          <div className="relative justify-self-center">
            <Avatar seed={member.cfHandle!} size={112} label={`${member.cfHandle}'s avatar`} equipped={member.equipped} />
            <span className="absolute -right-2 -bottom-2 rounded-[2px] border-2 border-line bg-amber px-1.5 font-pixel text-[9px] leading-relaxed text-console">
              LV {lvl.level}
            </span>
          </div>
          <div className="min-w-0 space-y-1 text-center sm:text-left">
            <p className="font-mono text-xs font-semibold capitalize" style={{ color: rankInk(member.cfRating) }}>
              {member.cfRank ?? "unrated"}
            </p>
            <h1 className="flex items-center justify-center gap-2 font-pixel text-lg leading-relaxed sm:justify-start sm:text-2xl">
              <span className={`truncate ${paint?.anim ? "name-flow" : ""} ${glow?.className ?? ""}`} style={paint ? nameStyle(paint) : { color: rankInk(member.cfRating) }}>
                {member.cfHandle}
              </span>
              {icon && <span aria-hidden title={icon.name}>{icon.glyph}</span>}
              {badge && (
                <span className="grid h-8 w-8 shrink-0 place-items-center border-2 border-line text-base" style={{ background: badge.color }} title={badge.name}>
                  {badge.glyph}
                </span>
              )}
            </h1>
            <TitleChip equipped={member.equipped} />
            <p className="text-sm text-ink/85">
              {member.name}
              {member.batch ? ` · Batch ${member.batch}` : ""}
              {member.kind !== "student" && <KindLabel slug={member.kind} />}
            </p>
            {(roles.head || member.isDeveloper || roles.trains.length > 0 || roles.studies.length > 0 || trainees !== null) && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5 sm:justify-start">
                {roles.head && (
                  <Link href="/training" className="hover:brightness-110">
                    <Badge tone="accent">Head of Training</Badge>
                  </Link>
                )}
                {member.isDeveloper && (
                  <span title="Maintains the Arena">
                    <Badge tone="live">Developer</Badge>
                  </span>
                )}
                {trainees !== null && (
                  <Link href="/coach" className="hover:brightness-110">
                    <Badge tone="warning">
                      Coach · {trainees} trainee{trainees === 1 ? "" : "s"}
                    </Badge>
                  </Link>
                )}
                {roles.trains.map((t) => (
                  <Link key={`t-${t.slug}`} href={`/training/${t.slug}`} className="hover:brightness-110">
                    <Badge tone="success">Trainer · {t.name}</Badge>
                  </Link>
                ))}
                {roles.studies.map((t) => (
                  <Link key={`s-${t.slug}`} href={`/training/${t.slug}`} className="hover:brightness-110">
                    <Badge tone="info">Student · {t.name}</Badge>
                  </Link>
                ))}
                <span className="font-mono text-xs text-ink/60">{semester.name}</span>
              </div>
            )}
            {discord && member.discordId && (
              <p className="flex flex-wrap items-center justify-center gap-2 pt-0.5 text-sm sm:justify-start">
                <span className="text-ink/70">Discord:</span>
                <span className="font-semibold">@{discord}</span>
                <ButtonLink
                  href={`https://discord.com/users/${encodeURIComponent(member.discordId)}`}
                  external
                  variant="ghost"
                  size="sm"
                  title="Opens their Discord profile, where you can send a message"
                >
                  Message ↗
                </ButtonLink>
                <CopyButton text={discord} label="Copy" className="chip" />
              </p>
            )}
            {(p.weekRank || (h2h && h2h.w + h2h.l + h2h.d > 0)) && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1 sm:justify-start">
                {p.weekRank && (
                  <Link href="/leaderboard" className="hover:brightness-110">
                    <Badge tone="warning">#{p.weekRank} this week</Badge>
                  </Link>
                )}
                {h2h && h2h.w + h2h.l + h2h.d > 0 && (
                  <Badge tone="neutral">
                    H2H vs you: {h2h.w}W–{h2h.l}L{h2h.d ? `–${h2h.d}D` : ""}
                  </Badge>
                )}
              </div>
            )}
            <div className="grid gap-3 pt-3 sm:max-w-md">
              <Meter label={`Level ${lvl.level}`} value={lvl.into} max={lvl.need}>
                {lvl.into}/{lvl.need} GP to level {lvl.level + 1}
              </Meter>
              {next && (
                <Meter label={`Codeforces: ${member.cfRating}`} value={Math.round(next.progress * 100)} max={100} color="bg-acm">
                  +{next.need} to {next.name}
                </Meter>
              )}
            </div>
            {badgeData.showcase.length > 0 && (
              <div className="pt-2">
                <Showcase d={badgeData} own={isMe} />
              </div>
            )}
            {isMe && badgeData.showcase.length === 0 && earned > 0 && (
              <p className="pt-1 text-xs text-ink/75">Tip: pin up to 3 badges with ☆ in your badge cabinet below.</p>
            )}
            {member.hidden && <p className="text-sm text-signal">Hidden: only you can see this page.</p>}
          </div>
          <div className="flex flex-wrap justify-center gap-2 sm:flex-col">
            {viewer?.cfHandle && !isMe && (
              <ButtonLink href={`/duels?vs=${encodeURIComponent(member.cfHandle!)}`} variant="primary" size="sm">
                ⚔ Challenge to a duel
              </ButtonLink>
            )}
            {!viewer && (
              <ButtonLink href="/login" variant="primary" size="sm">
                ⚔ Sign in to duel
              </ButtonLink>
            )}
            {isMe && (
              <ButtonLink href="/me" variant="secondary" size="sm">
                ⚙ Settings
              </ButtonLink>
            )}
            <ButtonLink href={profileUrl(member.cfHandle!)} external variant="ghost" size="sm">
              Codeforces ↗
            </ButtonLink>
          </div>
        </div>
      </section>

      {/* Focused KPI tiles */}
      <div className={`grid grid-cols-2 gap-3 ${arenaRatingData ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4"}`}>
        {arenaRatingData && (
          <div className="col-span-2 sm:col-span-1">
            <Stat
              label="Arena Rating"
              value={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span>{arenaRatingData.allTime.rating ?? "—"}</span>
                  {arenaRatingData.allTime.rating != null && (
                    <ArenaTierBadge
                      rating={arenaRatingData.allTime.rating}
                      rankLadder={arenaRatingData.config.rankLadder}
                      provisional={arenaRatingData.allTime.provisional}
                    />
                  )}
                </span>
              }
              sub={
                arenaRatingData.allTime.ratedCount > 0
                  ? `max ${arenaRatingData.allTime.maxRating ?? "—"} · sem ${arenaRatingData.currentSemester.rating ?? "—"}`
                  : "Not rated yet"
              }
            />
          </div>
        )}
        <Stat label="CF Rating" value={member.cfRating ?? "—"} sub={`max ${member.cfMaxRating ?? "—"} · ${p.contests} contests`} />
        <Stat
          label="Solved"
          value={p.totalSolved}
          sub={`${p.privateSolved ? `incl. ${p.privateSolved} private · ` : member.cfApiKeyEnc ? "" : "public only · "}synced ${member.cfSyncedAt ? agoShort(member.cfSyncedAt, new Date(now)) : "never"}`}
        />
        <Stat
          label="GP · Gitguds"
          value={`${p.gp.week} GP`}
          sub={`${p.gp.all} all-time · ${p.gp.done} solved (×${comboMultiplier(member.questCombo)})`}
        />
        <Stat
          label="Streak · Duels"
          value={`${p.streak}d`}
          sub={`best ${p.bestStreak}d · ${member.duelRating} ELO (${member.duelWins}W ${member.duelLosses}L)`}
        />
      </div>

      <ProfileRefresher handle={member.cfHandle!} stale={!member.cfSyncedAt || isStale(member.cfSyncedAt)} />

      <Tabs
        label="Profile sections"
        tabs={PROFILE_TABS.map((t) => ({
          ...t,
          href: `/u/${encodeURIComponent(member.cfHandle!)}${t.id === "overview" ? "" : `?tab=${t.id}`}`,
          current: t.id === tab,
        }))}
      />

      {tab === "overview" && (
        <>
          {arenaRatingData && arenaRatingData.allTime.ratedCount > 0 && (
            <ArenaRatingProfileWindow data={arenaRatingData} />
          )}

          {profileTeams.length > 0 && (
            <Window title={`Competition Teams (${profileTeams.length})`}>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {profileTeams.map((t) => (
                  <Link
                    key={t.id}
                    href={`/teams/${t.slug}`}
                    className="group flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-2 border-line-soft bg-surface px-3.5 py-2.5 shadow-[var(--shadow-pixel-sm)] transition-[transform,border-color] hover:-translate-y-0.5 hover:border-control"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-words font-pixel text-[10px] text-title group-hover:underline">
                          {t.name}
                        </span>
                        {t.role === "captain" && <Badge tone="warning">★ Captain</Badge>}
                        {t.visibility === "private" && <Badge tone="neutral">Private</Badge>}
                      </div>
                      {t.contestLabel && (
                        <p className="truncate font-mono text-[11px] text-ink/75">{t.contestLabel}</p>
                      )}
                    </div>
                    <Badge tone="info">
                      {t.memberCount}/{t.maxSize}
                    </Badge>
                  </Link>
                ))}
              </div>
            </Window>
          )}

          <Window title="Activity Heatmap" tour="profile-activity">
            <RatingHeatmap days={[...p.ratingPerDay.entries()]} todayKey={dayKey(new Date(now))} />
          </Window>

          {collection.length > 0 && (
            <Window title={`Shop Collection (${collection.length})`}>
              <ul className="flex flex-wrap gap-3">
                {collection.map((b) => (
                  <li key={b.id} className="flex w-24 flex-col items-center gap-1 text-center" title={b.description}>
                    <span className="grid h-14 w-14 place-items-center border-[3px] border-line text-2xl shadow-[3px_3px_0_0_var(--color-shadow)]" style={{ background: b.color }}>
                      {b.glyph}
                    </span>
                    <span className="text-xs font-semibold leading-tight">{b.name}</span>
                  </li>
                ))}
              </ul>
            </Window>
          )}

          <Window title={`Badge Cabinet (${earned} earned)`} tour="profile-badges">
            <Badges d={badgeData} pin={isMe ? toggleShowcase : undefined} own={isMe} />
          </Window>

          <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
            <Window
              title="Recent Solves"
              barRight={
                <ButtonLink href={`/u/${encodeURIComponent(member.cfHandle!)}?tab=solves`} variant="ghost" size="sm">
                  All {p.totalSolved} ▶
                </ButtonLink>
              }
            >
              {p.recent.length === 0 ? (
                <p className="text-sm text-ink/75">No solves recorded yet.</p>
              ) : (
                <ul className="divide-y divide-line-soft">
                  {p.recent.slice(0, 8).map((s) => (
                    <li key={s.problemKey} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-14 shrink-0 font-mono text-xs text-ink/70">
                        {s.solvedAt.toLocaleDateString("en-GB", { timeZone: "Asia/Amman", day: "2-digit", month: "short" })}
                      </span>
                      {s.private && !isMe ? (
                        <span className="min-w-0 flex-1 truncate text-ink/75">🔒 private group problem</span>
                      ) : (
                        <a
                          href={problemUrl(s.problemKey)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-w-0 flex-1 truncate font-medium text-title hover:underline"
                        >
                          {s.problemKey.replace("-", "")} · {s.problemName}
                        </a>
                      )}
                      <span className="shrink-0 font-mono text-xs font-semibold text-ink/80">{s.problemRating ?? "?"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Window>

            <Window title="Recent Duels">
              {p.recentDuels.length === 0 ? (
                <p className="text-sm text-ink/75">No duels yet.</p>
              ) : (
                <ul className="divide-y divide-line-soft">
                  {p.recentDuels.map((d) => (
                    <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
                      <Badge
                        tone={d.result === "win" ? "success" : d.result === "loss" ? "danger" : "neutral"}
                        className="w-12 justify-center uppercase"
                      >
                        {d.result}
                      </Badge>
                      <span className="min-w-0 flex-1 truncate">
                        vs{" "}
                        {d.opponent === "?" ? (
                          <span className="font-semibold">?</span>
                        ) : (
                          <Link href={`/u/${encodeURIComponent(d.opponent)}`} className="font-semibold hover:underline" style={{ color: rankInk(d.opponentRating) }}>
                            {d.opponent}
                          </Link>
                        )}{" "}
                        <span className="font-mono text-xs text-ink/65">· {d.problemRating}</span>
                      </span>
                      {d.rated && d.delta != null && (
                        <span className={`font-mono text-xs font-semibold tabular-nums ${d.delta >= 0 ? "text-title" : "text-signal"}`}>
                          {d.delta > 0 ? "+" : ""}
                          {d.delta}
                        </span>
                      )}
                      <ButtonLink href={`/duels/${d.id}`} variant="secondary" size="sm">
                        Replay
                      </ButtonLink>
                    </li>
                  ))}
                </ul>
              )}
            </Window>
          </div>
        </>
      )}

      {tab === "progress" && (
        <div className="space-y-6">
          {arenaRatingData && <ArenaRatingProfileWindow data={arenaRatingData} />}
          <Card padding="md">
            <ClientTabs
              label="Profile analytics charts"
              panels={[
                { id: "rating", label: "Rating", content: <RatingChart history={history} /> },
                { id: "perf", label: "Performance", content: <ProfileInsightChart view="perf" history={history} solves={historySolves} /> },
                { id: "spread", label: "Difficulty Spread", content: <DifficultyChart buckets={p.buckets} unrated={p.unrated} /> },
                { id: "trend", label: "Difficulty Trend", content: <ProfileInsightChart view="trend" history={history} solves={historySolves} /> },
                { id: "volume", label: "Solve Volume", content: <ProfileInsightChart view="curve" history={history} solves={historySolves} /> },
                { id: "live", label: "Live CF", content: <ProfileCharts charts={MORE_CHARTS} handle={member.cfHandle!} /> },
              ]}
            />
          </Card>

          {prog && (
            <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
              <Window title="Progress by Rating" tour="profile-progress">
                <ProgressTable p={prog} isMe={isMe} />
              </Window>
              <Window title="Weak Topics">
                <WeaknessTable p={prog} isMe={isMe} />
              </Window>
            </div>
          )}

          <div className={`grid gap-6 ${tleSummary ? "md:grid-cols-2" : ""} [&>*]:min-w-0`}>
            {tleSummary && (
              <Window title="TLE CP-31 Sheet">
                <TleProgress summary={tleSummary} isMe={isMe} />
              </Window>
            )}
            <Window title="Gitgud Stats">
              <GitGudStats quests={doneQuests} />
            </Window>
          </div>

          {toMark && (
            <Window title="Solo / Help Log" tour="profile-solo">
              <MarkSolves recent={toMark} action={setHelp} />
            </Window>
          )}
        </div>
      )}

      {tab === "solves" && solvesTabData && (
        <SolvesExplorer
          handle={member.cfHandle!}
          solves={solvesTabData[0]}
          viewerSolved={solvesTabData[1]}
          now={now}
          basePath={`/u/${encodeURIComponent(member.cfHandle!)}`}
          tabParam="solves"
          query={parseSolvesQuery(sp)}
        />
      )}

      {tab === "contests" && contestDna && <ContestDnaView dna={contestDna} />}
    </div>
  );
}

/** The member type's display name (admins can rename types and create new ones). */
async function KindLabel({ slug }: { slug: string }) {
  const [k] = await db.select({ label: memberKinds.label }).from(memberKinds).where(eq(memberKinds.slug, slug));
  return <span className="text-grape"> · {k?.label ?? slug}</span>;
}
