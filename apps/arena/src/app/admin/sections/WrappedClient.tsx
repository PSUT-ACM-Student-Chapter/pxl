"use client";

import { useActionState } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import type { GuildChannelOption, GuildOption } from "@/lib/wrapped-discord";
import type { WrappedEditionStatus } from "@/lib/wrapped-types";
import {
  announceWrappedLaunchAction,
  importRosterAction,
  rebuildClubWrappedAction,
  resetCfErrorsAction,
  saveWrappedDiscordConfigAction,
  saveWrappedEditionAction,
  seedMembersRosterAction,
  syncCfBatchAction,
  syncDiscordBatchAction,
} from "../wrapped-actions";

export function EditionStatusForm({ year, status }: { year: number; status: WrappedEditionStatus }) {
  const [state, action] = useActionState(saveWrappedEditionAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="year" value={year} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs font-bold uppercase tracking-wider text-ink/75">
          Visibility
          <select name="status" defaultValue={status} className="field ml-2">
            <option value="draft">DRAFT (hidden — admins &amp; devs preview only)</option>
            <option value="live">LIVE (public for all members &amp; visitors)</option>
            <option value="archived">ARCHIVED (public read-only archive)</option>
          </select>
        </label>
        <SubmitButton className="btn bg-acm text-white" pendingText="SAVING…">SAVE STATUS</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

export function CfRosterImportForm({ year }: { year: number }) {
  const [importState, importAction] = useActionState(importRosterAction, undefined);
  const [seedState, seedAction] = useActionState(seedMembersRosterAction, undefined);
  const [syncState, syncAction] = useActionState(syncCfBatchAction, undefined);
  const [resetState, resetAction] = useActionState(resetCfErrorsAction, undefined);

  return (
    <div className="space-y-4">
      <form action={importAction} className="space-y-2">
        <input type="hidden" name="year" value={year} />
        <label className="block text-xs font-bold uppercase tracking-wider text-ink/75">
          Bulk add extra PSUT Codeforces handles (one per line: <code>handle</code> or <code>handle, 2024</code> or <code>handle, 2024, ICPC</code>)
        </label>
        <textarea
          name="handles"
          rows={5}
          placeholder={"tourist, 2024\nbenq, 2025, ICPC Squad\npsut_coder"}
          className="field w-full font-mono text-xs"
        />
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton className="btn bg-acm text-white" pendingText="IMPORTING…">IMPORT HANDLES</SubmitButton>
        </div>
        <FormResult state={importState} />
      </form>

      <div className="flex flex-wrap items-center gap-2 border-t-2 border-ink/10 pt-3">
        <form action={seedAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton pendingText="QUEUING…">QUEUE ALL ARENA MEMBERS</SubmitButton>
        </form>
        <form action={syncAction} className="inline-flex items-center gap-2">
          <input type="hidden" name="year" value={year} />
          <input type="hidden" name="limit" value="8" />
          <SubmitButton className="btn bg-phosphor text-ink" pendingText="SYNCING 8 HANDLES (~35s)…">SYNC NEXT 8 CF HANDLES</SubmitButton>
        </form>
        <form action={resetAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton pendingText="RESETTING…">RETRY FAILED</SubmitButton>
        </form>
      </div>
      <FormResult state={seedState} />
      <FormResult state={syncState} />
      <FormResult state={resetState} />
    </div>
  );
}

export function DiscordWrappedConfigForm({
  year,
  connectedGuildName,
  connectedGuildId,
  guilds,
  selectedGuildId,
  scanAll,
  channels,
  selectedPublic,
  selectedLegacy,
  legacyBotId,
  legacyBotPrefix,
  petsChannelId,
}: {
  year: number;
  connectedGuildName: string | null;
  connectedGuildId: string | null;
  guilds: GuildOption[];
  selectedGuildId: string | null;
  scanAll: boolean;
  channels: GuildChannelOption[];
  selectedPublic: string[];
  selectedLegacy: string[];
  legacyBotId: string | null;
  legacyBotPrefix: string;
  petsChannelId: string | null;
}) {
  const [cfgState, cfgAction] = useActionState(saveWrappedDiscordConfigAction, undefined);
  const [syncState, syncAction] = useActionState(syncDiscordBatchAction, undefined);

  const pubSet = new Set(selectedPublic);
  const legSet = new Set(selectedLegacy);

  return (
    <div className="space-y-4">
      <form action={cfgAction} className="space-y-4">
        <input type="hidden" name="year" value={year} />

        {/* Server picker (automatically uses Arena's connected Discord server!) */}
        <div className="space-y-2 border-2 border-line bg-surface p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-ink/75">
            1. Discord Server (automatically linked from Arena&apos;s Discord bot)
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {connectedGuildId ? (
              <span className="border-2 border-phosphor bg-phosphor/15 px-2.5 py-1 font-bold text-ink">
                ✔ Connected to: {connectedGuildName ?? connectedGuildId}
              </span>
            ) : (
              <span className="border-2 border-amber bg-amber/20 px-2.5 py-1 text-ink">
                ⚠ No default Discord server connected yet — configure in <code>/admin?section=comms&amp;tab=discord</code> (or select/paste below).
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {guilds.length > 0 ? (
              <select name="discordGuildId" defaultValue={selectedGuildId ?? ""} className="field min-w-56 flex-1 text-xs">
                <option value="">
                  Use Arena&apos;s connected server{connectedGuildName ? ` (${connectedGuildName})` : ""}
                </option>
                {guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.id})
                  </option>
                ))}
              </select>
            ) : (
              <input
                name="discordGuildId"
                defaultValue={selectedGuildId ?? ""}
                placeholder={
                  connectedGuildName
                    ? `Using connected server: ${connectedGuildName} (leave blank)`
                    : "Optional override Guild ID (leave blank to use Arena's connected server)"
                }
                className="field min-w-56 flex-1 text-xs"
              />
            )}
            <label className="inline-flex cursor-pointer items-center gap-2 border-2 border-line bg-phosphor/25 px-3 py-2 text-xs font-bold">
              <input type="checkbox" name="discordScanAll" value="1" defaultChecked={scanAll} />
              Scan ENTIRE server (all public channels &amp; VC chats)
            </label>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
            2. Or pick specific public channels &amp; VC text chats (ignored when &ldquo;Scan ENTIRE server&rdquo; is checked)
          </p>
          {channels.length === 0 ? (
            <p className="text-xs text-ink/70">No guild channels loaded yet. Ensure DISCORD_BOT_TOKEN is set and save your Discord server above.</p>
          ) : (
            <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto border-2 border-line bg-surface p-2 sm:grid-cols-2 md:grid-cols-3">
              {channels.map((ch) => (
                <label key={ch.id} className="flex cursor-pointer items-center gap-2 px-1.5 py-1 text-xs hover:bg-sky/30">
                  <input type="checkbox" name="discordChannelId" value={ch.id} defaultChecked={pubSet.has(ch.id)} />
                  <span className="truncate">
                    {ch.kindLabel === "vc-chat" ? "🔊 " : "#"}
                    {ch.name}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="border-t-2 border-ink/10 pt-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
            3. Legacy TLE / previous bot channel(s) (optional)
          </p>
          {channels.length > 0 && (
            <div className="mb-3 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto border-2 border-line bg-surface p-2 sm:grid-cols-2 md:grid-cols-3">
              {channels.map((ch) => (
                <label key={`leg-${ch.id}`} className="flex cursor-pointer items-center gap-2 px-1.5 py-1 text-xs hover:bg-amber/20">
                  <input type="checkbox" name="legacyBotChannelId" value={ch.id} defaultChecked={legSet.has(ch.id)} />
                  <span className="truncate">📼 #{ch.name}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <label className="text-xs">
              <span className="block font-bold text-ink/75">Command prefix</span>
              <input name="legacyBotPrefix" defaultValue={legacyBotPrefix} className="field mt-1 w-24" placeholder=";" />
            </label>
            <label className="min-w-48 flex-1 text-xs">
              <span className="block font-bold text-ink/75">Legacy Bot User ID (optional, helps count replies without Message Content Intent)</span>
              <input name="legacyBotId" defaultValue={legacyBotId ?? ""} className="field mt-1 w-full" placeholder="e.g. 511786918783090688" />
            </label>
          </div>
        </div>

        <div className="border-t-2 border-ink/10 pt-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink/75">
            4. Pets channel (optional) 🐾
          </p>
          <p className="mb-2 text-xs text-ink/75">
            Pick your server&apos;s pets channel to compute Pet Tax Paid, Total Awws, Petfluencer of the Year, and Top 3 Most-Loved Pet Posts. Changing #pets or prefix after a sync requires <strong>FRESH RESCAN</strong>.
          </p>
          {channels.length === 0 && <input type="hidden" name="petsChannelId" value={petsChannelId ?? ""} />}
          <select name="petsChannelId" defaultValue={petsChannelId ?? ""} className="field min-w-56 text-xs" disabled={channels.length === 0}>
            <option value="">None</option>
            {channels.map((ch) => (
              <option key={`pet-${ch.id}`} value={ch.id}>
                🐾 #{ch.name}
              </option>
            ))}
            {petsChannelId && channels.length > 0 && !channels.some((c) => c.id === petsChannelId) && (
              <option value={petsChannelId}>(channel {petsChannelId} — no longer visible)</option>
            )}
          </select>
        </div>

        <SubmitButton className="btn bg-acm text-white" pendingText="SAVING…">SAVE DISCORD CHANNELS</SubmitButton>
        <FormResult state={cfgState} />
      </form>

      <div className="flex flex-wrap items-center gap-2 border-t-2 border-ink/10 pt-3">
        <form action={syncAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton className="btn bg-phosphor text-ink" pendingText="SCANNING DISCORD…">SYNC DISCORD BATCH</SubmitButton>
        </form>
        <form action={syncAction}>
          <input type="hidden" name="year" value={year} />
          <input type="hidden" name="reset" value="1" />
          <SubmitButton pendingText="RESTARTING…">FRESH RESCAN</SubmitButton>
        </form>
      </div>
      <FormResult state={syncState} />
    </div>
  );
}

export function ClubBuildAndLaunchForm({ year, isLive }: { year: number; isLive: boolean }) {
  const [buildState, buildAction] = useActionState(rebuildClubWrappedAction, undefined);
  const [annState, annAction] = useActionState(announceWrappedLaunchAction, undefined);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <form action={buildAction}>
          <input type="hidden" name="year" value={year} />
          <SubmitButton className="btn bg-acm text-white" pendingText="BUILDING CLUB WRAPPED…">REBUILD CLUB WRAPPED &amp; CHAMPIONS</SubmitButton>
        </form>

        <form
          action={annAction}
          onSubmit={(e) => {
            if (!isLive) e.preventDefault();
          }}
          className="inline-flex items-center gap-2"
        >
          <input type="hidden" name="year" value={year} />
          <label className={`inline-flex items-center gap-1.5 text-xs ${!isLive ? "opacity-50" : ""}`}>
            <input type="checkbox" name="ping" value="1" disabled={!isLive} /> Ping @Arena
          </label>
          {isLive ? (
            <SubmitButton className="btn bg-phosphor text-ink" pendingText="POSTING…">
              ANNOUNCE LAUNCH IN DISCORD
            </SubmitButton>
          ) : (
            <button type="button" disabled className="btn opacity-40">
              ANNOUNCE LAUNCH IN DISCORD
            </button>
          )}
        </form>
      </div>
      {!isLive && <p className="text-xs text-ink/70">Set status to LIVE above to enable the Discord launch announcement.</p>}
      <FormResult state={buildState} />
      <FormResult state={annState} />
    </div>
  );
}
