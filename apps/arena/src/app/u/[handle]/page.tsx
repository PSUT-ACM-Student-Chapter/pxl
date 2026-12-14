import { and, eq, ne, or } from "drizzle-orm";
import Link from "next/link";
import { Tabs } from "@/components/Tabs";
import { notFound } from "next/navigation";
import { db, duels, memberKinds, problems, quests, solves, users } from "@/db";
import { LEGACY_QUEST_KEY } from "@/lib/tle-legacy-rules";
import { Avatar } from "@/components/Avatar";
import { Backdrop } from "@/components/Backdrop";
import { CopyButton } from "@/components/CopyButton";
import { agoShort } from "@/components/format";
import { type BadgeData, Badges, Showcase, SHOWCASE_MAX } from "@/components/Badges";
import { ContestDnaView } from "@/components/ContestDnaView";
import { DifficultyChart } from "@/components/DifficultyChart";
import { GitGudStats } from "@/components/GitGudStats";
import { PanelTabs, type PanelTabItem } from "@/components/PanelTabs";
import { ProfileCharts } from "@/components/ProfileCharts";
import { ProfileInsightChart } from "@/components/ProfileInsights";
import { ProfileRefresher } from "@/components/ProfileRefresher";
import { Pxl } from "@/components/Pxl";
import { RatingHeatmap } from "@/components/RatingHeatmap";
import { Meter } from "@/components/Meter";
import { RatingChart } from "@/components/RatingChart";
import { parseSolvesQuery, SolvesExplorer } from "@/components/SolvesExplorer";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { coachBadge } from "@/lib/coaching";
import { contestDnaFor } from "@/lib/contest-dna";
import { discordName } from "@/lib/discord";
import { currentSemester } from "@/lib/semesters";
import { trainingRoles } from "@/lib/tracks";
import { clubCatalog, earnedBadges, measureBadges, rarity } from "@/lib/badges";
import { profile } from "@/lib/boards";
import { HANDLE_RE, problemUrl, profileUrl } from "@/lib/cf";
import { levelFor, nextCfRank } from "@/lib/level";
import { checkFeature } from "@/lib/policy";
import { comboMultiplier, dayKey, rankColor, rankInk } from "@/lib/scoring";
import { memberSolvesWithTries, stalk } from "@/lib/stalk";
import { GRAPH_KINDS } from "@/lib/graph-kinds";
import { TitleChip } from "@/components/Handle";
import { type BadgeItem, equippedItem, nameStyle, SHOP_ITEMS } from "@/lib/shop-catalog";
import { ownedItems, wallet } from "@/lib/shop";
import { MarkSolves, ProgressTable, WeaknessTable } from "@/components/Progress";
import { TleProgress } from "@/components/TleProgress";
import { memberProgress, recentForMarking } from "@/lib/progress";
import { sheetSummary } from "@/lib/sheet";
import { listProfileTeams } from "@/lib/teams";
import { setHelp, toggleShowcase } from "./actions";
import { PROFILE_TABS } from "@/components/sections";

function isStale(d: Date) {
  return Date.now() - d.getTime() > 5 * 60_000;
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="border-2 border-line/25 bg-surface px-3.5 py-2.5">
      <div className="label text-ink/65">{label}</div>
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
  const decoded = decodeURIComponent(handle);
  const sp = await searchParams;
  const asked = sp.tab === "history" ? "progress" : sp.tab;
  const tab: ProfileTab = PROFILE_TABS.some((t) => t.id === asked) ? (asked as ProfileTab) : "overview";
  const viewer = await currentUser();
  const p = await profile(decoded, viewer?.id);

  // External Codeforces handle (not registered in PSUT Arena): show live scout view instead of 404.
  if (!p) {
    if (!HANDLE_RE.test(decoded)) notFound();
    // Privacy gate: never fall through to live Codeforces for hidden or banned PSUT members.
    const [existingMember] = await db.select({ id: users.id }).from(users).where(eq(users.cfHandleLower, decoded.toLowerCase()));
    if (existingMember) notFound();
    // Prevent unauthenticated bots/crawlers from exhausting the global Codeforces API queue.
    if (!viewer) {
      return (
        <Window title="SCOUT.EXE">
          <div className="space-y-3">
            <p className="font-term text-xl">
              &gt; <strong>{decoded}</strong> isn&apos;t in PSUT Arena. Sign in to scout external Codeforces handles live.
            </p>
            <Link href="/login" className="btn">▶ SIGN IN</Link>
          </div>
        </Window>
      );
    }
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
          <div className="flex items-end gap-4">
            <Pxl mood="think" size={56} />
            <div>
              <h1 className="font-pixel text-lg text-title">{decoded}</h1>
              <p className="font-term text-xl text-signal">&gt; {ext.error}</p>
            </div>
          </div>
          <Link href="/u" className="btn">◀ FIND ANOTHER PLAYER</Link>
        </div>
      );
    }
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar seed={ext.handle} size={64} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-pixel text-lg sm:text-xl" style={{ color: rankInk(ext.rating) }}>
                  {ext.handle}
                </h1>
                <span className="border-2 border-line bg-surface px-2 py-0.5 font-pixel text-[8px] text-ink/75">
                  LIVE FROM CODEFORCES
                </span>
              </div>
              <p className="font-term text-xl text-ink/80">
                &gt; {ext.rating != null ? `rating ${ext.rating}` : "unrated"} · {ext.solves.length} solved problems · not in PSUT Arena
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={profileUrl(ext.handle)} target="_blank" rel="noreferrer" className="btn">
              CODEFORCES ↗
            </a>
            <Link href="/u" className="btn btn-ghost">
              🔍 FIND PLAYER
            </Link>
          </div>
        </div>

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
  const [now, discord, [semester, roles, trainees], shop, owned, prog, toMark, tleSummary, h2h, [measured, earnedRows], rar, clubs, doneQuests, historySolves, solvesTabData, contestDna, profileTeams] = await Promise.all([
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
      {/* Search for another member, in the page's corner (not inside the card). */}
      <div className="flex flex-wrap justify-end gap-2">
        {/* The shop is only reachable from your own profile. */}
        {isMe && shop && (
          <Link href="/shop" className="btn" data-tour="profile-shop">
            🛒 SHOP · {shop.balance} GP
          </Link>
        )}
        <Link href="/u" className="btn btn-ghost" data-tour="find-player">🔍 FIND A PLAYER</Link>
      </div>
      {/* Player card: rank-colored band, avatar, level and rank progress, the duel button. */}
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
            <span className="absolute -right-2 -bottom-2 border-2 border-line bg-amber px-1.5 font-pixel text-[9px] leading-relaxed">LV {lvl.level}</span>
          </div>
          <div className="min-w-0 space-y-1 text-center sm:text-left">
            <p className="font-term text-lg capitalize" style={{ color: rankInk(member.cfRating) }}>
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
            <p className="text-sm">
              {member.name}
              {member.batch ? ` · batch ${member.batch}` : ""}
              {member.kind !== "student" && <KindLabel slug={member.kind} />}
            </p>
            {(roles.head || member.isDeveloper || roles.trains.length > 0 || roles.studies.length > 0 || trainees !== null) && (
              <p className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                {roles.head && (
                  <Link href="/training" className="border-2 border-line bg-grape px-1.5 py-0.5 font-pixel text-[8px] text-white hover:brightness-110">HEAD OF TRAINING</Link>
                )}
                {member.isDeveloper && (
                  <span className="border-2 border-line bg-crt px-1.5 py-0.5 font-pixel text-[8px] text-phosphor" title="Maintains the Arena">DEVELOPER</span>
                )}
                {trainees !== null && (
                  <Link href="/coach" className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] hover:brightness-110">
                    COACH · {trainees} TRAINEE{trainees === 1 ? "" : "S"}
                  </Link>
                )}
                {roles.trains.map((t) => (
                  <Link key={`t-${t.slug}`} href={`/training/${t.slug}`} className="border-2 border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[8px] hover:brightness-110">
                    TRAINER · {t.name.toUpperCase()}
                  </Link>
                ))}
                {roles.studies.map((t) => (
                  <Link key={`s-${t.slug}`} href={`/training/${t.slug}`} className="border-2 border-line bg-sky px-1.5 py-0.5 font-pixel text-[8px] hover:brightness-110">
                    STUDENT · {t.name.toUpperCase()}
                  </Link>
                ))}
                <span className="font-term text-base text-ink/60">{semester.name}</span>
              </p>
            )}
            {discord && member.discordId && (
              <p className="flex flex-wrap items-center justify-center gap-2 text-sm sm:justify-start">
                <span className="text-ink/70">Discord:</span>
                <span className="font-semibold">@{discord}</span>
                <a href={`https://discord.com/users/${member.discordId}`} target="_blank" rel="noreferrer" className="chip" title="Opens their Discord profile, where you can send a message">
                  MESSAGE ↗
                </a>
                <CopyButton text={discord} label="COPY" className="chip" />
              </p>
            )}
            {p.weekRank && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1 sm:justify-start">
                <Link href="/leaderboard" className="border-2 border-line bg-amber px-1.5 py-0.5 font-pixel text-[8px] hover:brightness-110">
                  #{p.weekRank} THIS WEEK
                </Link>
                {h2h && h2h.w + h2h.l + h2h.d > 0 && (
                  <span className="border border-line/40 bg-surface px-2 py-0.5 text-xs font-semibold">
                    H2H vs you: {h2h.w}W–{h2h.l}L{h2h.d ? `–${h2h.d}D` : ""}
                  </span>
                )}
              </div>
            )}
            {!p.weekRank && h2h && h2h.w + h2h.l + h2h.d > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1 sm:justify-start">
                <span className="border border-line/40 bg-surface px-2 py-0.5 text-xs font-semibold">
                  H2H vs you: {h2h.w}W–{h2h.l}L{h2h.d ? `–${h2h.d}D` : ""}
                </span>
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
              <Link href={`/duels?vs=${encodeURIComponent(member.cfHandle!)}`} className="btn btn-danger">
                ⚔ CHALLENGE TO A DUEL
              </Link>
            )}
            {!viewer && (
              <Link href="/login" className="btn">
                ⚔ SIGN IN TO DUEL
              </Link>
            )}
            {isMe && <Link href="/me" className="btn btn-ghost">⚙ SETTINGS</Link>}
            <a href={profileUrl(member.cfHandle!)} target="_blank" rel="noreferrer" className="btn btn-ghost">CODEFORCES ↗</a>
          </div>
        </div>
      </section>

      {/* Four focused KPI tiles (secondary metrics live in their respective tabs). */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Rating" value={member.cfRating ?? "—"} sub={`max ${member.cfMaxRating ?? "—"} · ${p.contests} contests`} />
        <Stat
          label="Solved"
          value={p.totalSolved}
          sub={`${p.privateSolved ? `incl. ${p.privateSolved} private · ` : member.cfApiKeyEnc ? "" : "public only · "}synced ${member.cfSyncedAt ? agoShort(member.cfSyncedAt, new Date()) : "never"}`}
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
          {profileTeams.length > 0 && (
            <Window title={`COMPETITION_TEAMS · ${profileTeams.length}`}>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {profileTeams.map((t) => (
                  <Link
                    key={t.id}
                    href={`/teams/${t.slug}`}
                    className="group flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-surface px-3.5 py-2.5 shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:-translate-y-0.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-words font-pixel text-[10px] text-title group-hover:underline">
                          {t.name}
                        </span>
                        {t.role === "captain" && (
                          <span className="border border-line bg-amber px-1 py-0.5 font-pixel text-[7px] text-console">
                            ★ CAPTAIN
                          </span>
                        )}
                        {t.visibility === "private" && (
                          <span className="border border-line bg-console px-1 py-0.5 font-pixel text-[7px] text-paper">
                            PRIVATE
                          </span>
                        )}
                      </div>
                      {t.contestLabel && (
                        <p className="truncate font-mono text-[11px] text-ink/75">{t.contestLabel}</p>
                      )}
                    </div>
                    <span className="shrink-0 border-2 border-line bg-panel px-2 py-0.5 font-pixel text-[8px] text-ink">
                      {t.memberCount}/{t.maxSize}
                    </span>
                  </Link>
                ))}
              </div>
            </Window>
          )}

          <Window title="RATING_HEATMAP.MAP" tour="profile-activity">
            <RatingHeatmap days={[...p.ratingPerDay.entries()]} todayKey={dayKey(new Date(now))} />
          </Window>

          {collection.length > 0 && (
            <Window title={`SHOP_COLLECTION · ${collection.length}`}>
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

          <Window title={`BADGE_CABINET · ${earned} EARNED`} tour="profile-badges">
            <Badges d={badgeData} pin={isMe ? toggleShowcase : undefined} own={isMe} />
          </Window>

          <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
            <Window title="RECENT_SOLVES.LOG">
              <Link href={`/u/${encodeURIComponent(member.cfHandle!)}?tab=solves`} className="chip mb-3">
                ALL {p.totalSolved} SOLVES ▶
              </Link>
              {p.recent.length === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; nothing yet<span className="blink">_</span></p>
              ) : (
                <ul className="divide-y-2 divide-ink/10">
                  {p.recent.slice(0, 8).map((s) => (
                    <li key={s.problemKey} className="flex items-center gap-3 py-1.5 text-sm">
                      <span className="w-14 shrink-0 font-term text-lg text-ink/75">
                        {s.solvedAt.toLocaleDateString("en-GB", { timeZone: "Asia/Amman", day: "2-digit", month: "short" })}
                      </span>
                      {s.private && !isMe ? (
                        <span className="min-w-0 flex-1 truncate text-ink/75">🔒 private group problem</span>
                      ) : (
                        <a href={problemUrl(s.problemKey)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                          {s.problemKey.replace("-", "")} · {s.problemName}
                        </a>
                      )}
                      <span className="shrink-0 font-term text-lg">{s.problemRating ?? "?"}</span>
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
                        className={`w-12 shrink-0 border-2 border-line text-center font-pixel text-[8px] ${d.result === "win" ? "bg-phosphor" : d.result === "loss" ? "bg-signal text-white" : "bg-beige"}`}
                      >
                        {d.result.toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        vs{" "}
                        {d.opponent === "?" ? (
                          <span className="font-semibold">?</span>
                        ) : (
                          <Link href={`/u/${d.opponent}`} className="font-semibold hover:underline" style={{ color: rankInk(d.opponentRating) }}>
                            {d.opponent}
                          </Link>
                        )}{" "}
                        · {d.problemRating}
                      </span>
                      {d.rated && d.delta != null && (
                        <span className={`font-term text-lg ${d.delta >= 0 ? "text-acm-dark" : "text-signal"}`}>
                          {d.delta > 0 ? "+" : ""}
                          {d.delta}
                        </span>
                      )}
                      <Link href={`/duels/${d.id}`} className="chip">REPLAY ▶</Link>
                    </li>
                  ))}
                </ul>
              )}
            </Window>
          </div>
        </>
      )}

      {tab === "progress" && (
        <>
          <Window title="ANALYTICS.EXE">
            <PanelTabs
              label="Profile analytics charts"
              panels={[
                { id: "rating", label: "RATING", content: <RatingChart history={history} /> },
                { id: "perf", label: "PERFORMANCE", content: <ProfileInsightChart view="perf" history={history} solves={historySolves} /> },
                { id: "spread", label: "DIFFICULTY SPREAD", content: <DifficultyChart buckets={p.buckets} unrated={p.unrated} /> },
                { id: "trend", label: "DIFFICULTY TREND", content: <ProfileInsightChart view="trend" history={history} solves={historySolves} /> },
                { id: "volume", label: "SOLVE VOLUME", content: <ProfileInsightChart view="curve" history={history} solves={historySolves} /> },
                { id: "live", label: "LIVE CF CHARTS", content: <ProfileCharts charts={MORE_CHARTS} handle={member.cfHandle!} /> },
              ]}
            />
          </Window>

          {prog && (
            <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
              <Window title="PROGRESS.EXE" tour="profile-progress">
                <ProgressTable p={prog} isMe={isMe} />
              </Window>
              <Window title="WEAKNESS.TXT">
                <WeaknessTable p={prog} isMe={isMe} />
              </Window>
            </div>
          )}

          <Window title="PRACTICE.EXE">
            <PanelTabs
              label="Practice and trackers"
              panels={[
                ...(tleSummary ? [{ id: "tle", label: "TLE CP-31", content: <TleProgress summary={tleSummary} isMe={isMe} /> }] : []),
                { id: "gitgud", label: "GITGUD STATS", content: <GitGudStats quests={doneQuests} /> },
                ...(toMark ? [{ id: "solo", label: "SOLO / HELP LOG", content: <MarkSolves recent={toMark} action={setHelp} />, tour: "profile-solo" }] : []),
              ] satisfies PanelTabItem[]}
            />
          </Window>
        </>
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
