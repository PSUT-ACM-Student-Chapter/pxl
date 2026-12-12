import { desc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { db, wrappedCfRoster, wrappedDiscordStats, wrappedSnapshots } from "@/db";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Window } from "@/components/Window";
import { dateTimeFmt } from "@/components/format";
import { getDiscordConfig } from "@/lib/discord";
import { listWrappedDiscordChannels, listWrappedDiscordGuilds } from "@/lib/wrapped-discord";
import { getWrappedEdition, listWrappedEditions } from "@/lib/wrapped";
import { removeRosterAction } from "../wrapped-actions";
import {
  CfRosterImportForm,
  ClubBuildAndLaunchForm,
  DiscordWrappedConfigForm,
  EditionStatusForm,
  ResyncEverythingPanel,
} from "./WrappedClient";

/** Admin workspace for PXL Rewind (Annual Wrapped): Draft/Live switch, CF roster, Discord server & TLE sync, Club rebuild. */
export async function Wrapped({ year: requestedYear }: { year?: number }) {
  const defaultYear = new Date().getFullYear();
  const year = requestedYear && requestedYear >= 2020 && requestedYear <= 2040 ? requestedYear : defaultYear;

  const existingEdition = await getWrappedEdition(year);
  const edition = existingEdition ?? {
    year,
    status: "draft" as const,
    discordGuildId: null,
    discordScanAll: true,
    discordChannelIds: [] as string[],
    legacyBotChannelIds: [] as string[],
    legacyBotId: null,
    legacyBotPrefix: ";",
    petsChannelId: null,
    clubSnapshot: null,
    clubBuiltAt: null,
    discordSyncedAt: null,
    createdAt: new Date(),
  };

  const [allEditions, rosterStats, rosterSample, discordSummary, snapshotCount, discordCfg, guilds, channels] = await Promise.all([
    listWrappedEditions(),
    db
      .select({
        total: sql<number>`count(*)::int`,
        synced: sql<number>`count(*) filter (where ${wrappedCfRoster.syncedAt} is not null and ${wrappedCfRoster.syncError} is null)::int`,
        failed: sql<number>`count(*) filter (where ${wrappedCfRoster.syncError} is not null)::int`,
        extra: sql<number>`count(*) filter (where ${wrappedCfRoster.isExtra} = true)::int`,
      })
      .from(wrappedCfRoster)
      .where(eq(wrappedCfRoster.year, year)),
    db
      .select()
      .from(wrappedCfRoster)
      .where(eq(wrappedCfRoster.year, year))
      .orderBy(desc(wrappedCfRoster.createdAt)),
    db
      .select({
        chatters: sql<number>`count(*)::int`,
        messages: sql<number>`coalesce(sum(${wrappedDiscordStats.messageCount}), 0)::int`,
        legacy: sql<number>`coalesce(sum(${wrappedDiscordStats.legacyBotCommands}), 0)::int`,
      })
      .from(wrappedDiscordStats)
      .where(eq(wrappedDiscordStats.year, year)),
    db
      .select({
        built: sql<number>`count(*)::int`,
        viewed: sql<number>`count(*) filter (where ${wrappedSnapshots.viewedAt} is not null)::int`,
      })
      .from(wrappedSnapshots)
      .where(eq(wrappedSnapshots.year, year)),
    getDiscordConfig(),
    listWrappedDiscordGuilds(),
    listWrappedDiscordChannels(edition.discordGuildId),
  ]);

  const rs = rosterStats[0] ?? { total: 0, synced: 0, failed: 0, extra: 0 };
  const ds = discordSummary[0] ?? { chatters: 0, messages: 0, legacy: 0 };
  const ss = snapshotCount[0] ?? { built: 0, viewed: 0 };
  const pct = rs.total > 0 ? Math.round((rs.synced / rs.total) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Edition selector & visibility */}
      <Window title={`PXL_REWIND_${year}.CFG`}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {allEditions.map((e) => (
                <Link
                  key={e.year}
                  href={`/admin?section=wrapped&year=${e.year}`}
                  className={`border-2 border-line px-2.5 py-1 font-pixel text-[9px] ${
                    e.year === year ? "bg-acm text-white" : "bg-surface hover:bg-sky/40"
                  }`}
                >
                  {e.year} ({e.status.toUpperCase()})
                </Link>
              ))}
              {!allEditions.some((e) => e.year === defaultYear) && (
                <Link href={`/admin?section=wrapped&year=${defaultYear}`} className="border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[9px]">
                  + {defaultYear}
                </Link>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/wrapped/${year}`} className="btn py-1.5 text-[9px]">
                PREVIEW CLUB WRAPPED ↗
              </Link>
              <Link href={`/wrapped/${year}/me`} className="btn py-1.5 text-[9px]">
                PREVIEW MY REWIND ↗
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="border-2 border-line bg-surface p-2.5">
              <div className="text-[11px] uppercase text-ink/70">CF Handles Synced</div>
              <div className="font-pixel text-sm text-title">{rs.synced} / {rs.total}</div>
              <div className="text-[11px] text-ink/70">{rs.extra} extra roster · {rs.failed} err</div>
            </div>
            <div className="border-2 border-line bg-surface p-2.5">
              <div className="text-[11px] uppercase text-ink/70">Discord Scanned</div>
              <div className="font-pixel text-sm text-title">{ds.messages.toLocaleString()}</div>
              <div className="text-[11px] text-ink/70">{ds.chatters} chatters · {ds.legacy} TLE cmds</div>
            </div>
            <div className="border-2 border-line bg-surface p-2.5">
              <div className="text-[11px] uppercase text-ink/70">Personal Views</div>
              <div className="font-pixel text-sm text-title">{ss.viewed}</div>
              <div className="text-[11px] text-ink/70">{ss.built} snapshots built</div>
            </div>
            <div className="border-2 border-line bg-surface p-2.5">
              <div className="text-[11px] uppercase text-ink/70">Club Snapshot</div>
              <div className="font-pixel text-sm text-title">{edition.clubSnapshot ? "READY" : "NOT BUILT"}</div>
              <div className="text-[11px] text-ink/70">
                {edition.clubBuiltAt ? dateTimeFmt.format(edition.clubBuiltAt) : "Run rebuild below"}
              </div>
            </div>
          </div>

          <EditionStatusForm year={year} status={edition.status} />
          <ResyncEverythingPanel key={year} year={year} isArchived={edition.status === "archived"} />
        </div>
      </Window>

      {/* Codeforces Roster & Deep Sync */}
      <Window title="CF_ROSTER_SYNC.EXE">
        <div className="space-y-4">
          <p className="text-sm text-ink/85">
            Add extra PSUT Codeforces handles (non-Arena students, alumni, ICPC teams) AND queue verified Arena members so everyone gets full {year} stats (ICPC teams, persistent problem, Test-N heartbreak, verdicts, languages). Extra handles stay isolated from <code>/leaderboard</code>.
          </p>
          {rs.total > 0 && (
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span>Sync progress</span>
                <span className="font-pixel text-[9px]">{pct}% ({rs.synced}/{rs.total})</span>
              </div>
              <div className="h-3 w-full border-2 border-line bg-surface">
                <div className="h-full bg-phosphor transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}

          <CfRosterImportForm key={year} year={year} />

          {rosterSample.length > 0 && (
            <div className="border-t-2 border-ink/10 pt-3">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
                Roster handles ({rosterSample.length} of {rs.total})
              </p>
              <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {rosterSample.map((r) => (
                  <form key={r.handleLower} action={removeRosterAction} className="inline-flex items-center gap-1 border-2 border-line bg-surface pl-2 text-xs">
                    <input type="hidden" name="year" value={year} />
                    <input type="hidden" name="handleLower" value={r.handleLower} />
                    <span className={r.syncError ? "text-signal" : r.syncedAt ? "text-ink" : "text-ink/60"}>
                      {r.handle}
                      {r.isExtra ? " ★" : ""}
                      {r.summary ? ` (${r.summary.uniqueSolves})` : r.syncError ? " !" : " …"}
                    </span>
                    <ConfirmButton
                      title="REMOVE ROSTER HANDLE"
                      message={`Remove "${r.handle}" from the ${year} Wrapped Codeforces roster?`}
                      confirmLabel="REMOVE HANDLE"
                      buttonTitle="Remove"
                      className="border-l-2 border-line px-1.5 py-0.5 text-signal hover:bg-signal hover:text-white"
                    >
                      ✕
                    </ConfirmButton>
                  </form>
                ))}
              </div>
            </div>
          )}
        </div>
      </Window>

      {/* Discord Server & Legacy TLE Sync */}
      <Window title="DISCORD_SERVER_SCAN.EXE">
        <div className="space-y-3">
          <p className="text-sm text-ink/85">
            Connect an entire <strong>Discord server</strong> (scan all public channels &amp; VC text chats in 1 click, or pick specific ones) plus your legacy TLE bot channel. Stores <strong>metadata counters only</strong> — zero message text is ever saved.
          </p>
          <DiscordWrappedConfigForm
            key={year}
            year={year}
            connectedGuildName={discordCfg.guildName}
            connectedGuildId={discordCfg.guildId}
            guilds={guilds}
            selectedGuildId={edition.discordGuildId}
            scanAll={edition.discordScanAll}
            channels={channels}
            selectedPublic={edition.discordChannelIds ?? []}
            selectedLegacy={edition.legacyBotChannelIds ?? []}
            legacyBotId={edition.legacyBotId}
            legacyBotPrefix={edition.legacyBotPrefix ?? ";"}
            petsChannelId={edition.petsChannelId ?? null}
          />
        </div>
      </Window>

      {/* Rebuild Club Wrapped & Announce */}
      <Window title="LAUNCH_CONTROL.EXE">
        <div className="space-y-3">
          <p className="text-sm text-ink/85">
            After syncing Codeforces and Discord, rebuild the cached Club Wrapped + PXL Champions podiums, preview both pages, switch status to <strong>LIVE</strong>, and announce in Discord!
          </p>
          <ClubBuildAndLaunchForm year={year} isLive={edition.status === "live"} />
        </div>
      </Window>
    </div>
  );
}
