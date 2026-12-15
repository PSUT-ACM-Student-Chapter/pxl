import { Window } from "@/components/Window";
import { botGuilds, botIdentity, discordConfigured, DISCORD_EVENTS, DISCORD_PINGS, getDiscordConfig, inviteUrl, roundEventsError } from "@/lib/discord";
import { COMMANDS } from "@/lib/discord-bot";
import { DiscordArenaRoleSyncForm, DiscordCommandsForm, DiscordEventsForm, DiscordGuildForm, DiscordSetupForm, DiscordTestForm } from "../forms";

function Step({ n, title, done, defaultOpen, children }: { n: number; title: string; done: boolean; defaultOpen?: boolean; children: React.ReactNode }) {
  return (
    <Window title={`STEP ${n} · ${title}${done ? " ✓" : ""}`}>
      <details open={defaultOpen ?? !done}>
        <summary className="flex cursor-pointer items-center justify-between gap-2 font-term text-lg">
          <span className={done ? "text-acm-dark" : "text-ink/80"}>
            {done ? "✓ completed — click to review or change" : "▶ action needed"}
          </span>
          <span className="chip">{done ? "EDIT ▾" : "COLLAPSE ▾"}</span>
        </summary>
        <div className="mt-3 space-y-3 border-t-2 border-ink/10 pt-3">{children}</div>
      </details>
    </Window>
  );
}

/** Connect the PXL Discord bot: connection status summary + collapsible setup steps + daily event/test controls. */
export async function Discord() {
  const hasToken = discordConfigured();
  const [config, bot, eventsError] = await Promise.all([
    getDiscordConfig(),
    hasToken ? botIdentity().catch((e: Error) => ({ error: e.message })) : Promise.resolve(null),
    roundEventsError(),
  ]);
  const ok = bot && !("error" in bot) ? bot : null;
  const guilds = ok ? await botGuilds().catch(() => []) : [];
  const channelLink = (id: string | null) => (config.guildId && id ? `https://discord.com/channels/${config.guildId}/${id}` : null);

  const step1Done = Boolean(ok);
  const step2Done = guilds.length > 0;
  const step3Done = Boolean(config.guildId);
  const step4Done = Boolean(config.arenaChannelId && config.announceChannelId && config.contestsChannelId);
  const setupDoneCount = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const activeGuild = guilds.find((g) => g.id === config.guildId);

  return (
    <div className="space-y-6">
      {/* Connection Status Strip */}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">BOT STATUS</span>
          <span className={`mt-1 block font-pixel text-base ${ok ? "text-acm-dark" : "text-signal"}`}>
            {ok ? "ONLINE" : "OFFLINE"}
          </span>
          <span className="block truncate font-term text-base text-ink/75">{ok ? ok.username : "set DISCORD_BOT_TOKEN"}</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">SERVER</span>
          <span className="mt-1 block truncate font-pixel text-sm leading-snug text-title">{activeGuild?.name ?? (config.guildId ? "CONNECTED" : "NONE")}</span>
          <span className="block font-term text-base text-ink/75">{guilds.length} server{guilds.length === 1 ? "" : "s"} joined</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">CHANNELS</span>
          <span className={`mt-1 block font-pixel text-base ${step4Done ? "text-acm-dark" : "text-ink/70"}`}>
            {step4Done ? "READY" : "PENDING"}
          </span>
          <span className="block font-term text-base text-ink/75">arena · announce · contests</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">SETUP PROGRESS</span>
          <span className="mt-1 block font-pixel text-xl text-title">{setupDoneCount}/4</span>
          <span className="block font-term text-base text-ink/75">{setupDoneCount === 4 ? "all setup steps complete" : "finish steps below"}</span>
        </li>
      </ul>

      <Step n={1} title="BOT TOKEN" done={step1Done}>
        {ok ? (
          <p className="font-term text-xl">
            &gt; connected as <strong>{ok.username}</strong> (app &quot;{ok.appName}&quot;).
          </p>
        ) : (
          <>
            {bot && "error" in bot && <p className="font-term text-xl text-signal">&gt; the token didn&apos;t work: {bot.error}</p>}
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                Open the{" "}
                <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="chip align-middle">
                  DEVELOPER PORTAL ↗
                </a>{" "}
                → your app → <strong>Bot</strong> → <strong>Reset Token</strong>, and copy it. Never paste it in a chat.
              </li>
              <li>
                Set <code className="bg-surface px-1">DISCORD_BOT_TOKEN</code> in environment variables and redeploy, then reload this page.
              </li>
            </ol>
          </>
        )}
      </Step>

      <Step n={2} title="INVITE THE BOT" done={step2Done}>
        {ok ? (
          <>
            <p className="text-sm">
              Opens Discord to add PXL to a server you manage with permissions for channels, embeds, Events, and slash commands.
            </p>
            <a href={inviteUrl(ok.appId)} target="_blank" rel="noreferrer" className="btn">
              ▶ INVITE PXL TO DISCORD ↗
            </a>
            {guilds.length > 0 && <p className="font-term text-lg">&gt; PXL is in: {guilds.map((g) => g.name).join(", ")}</p>}
          </>
        ) : (
          <p className="font-term text-xl text-ink/70">&gt; finish step 1 first.</p>
        )}
      </Step>

      <Step n={3} title="PICK THE SERVER" done={step3Done}>
        {guilds.length ? (
          <DiscordGuildForm guilds={guilds} current={config.guildId} />
        ) : (
          <p className="font-term text-xl text-ink/70">&gt; invite the bot first (step 2), then reload.</p>
        )}
      </Step>

      <Step n={4} title="CREATE THE CHANNELS" done={step4Done}>
        <p className="text-sm">
          Creates the <strong>@Arena</strong> role and a <strong>PXL ARENA</strong> category with four read-only/thread channels, or repairs them if they exist:
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="bg-beige font-pixel text-[8px]">
              <tr>
                <th className="p-2">CHANNEL</th>
                <th className="p-2">MEMBERS</th>
                <th className="p-2">PXL BOT</th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-ink/10 bg-surface">
              <tr>
                <td className="p-2 font-semibold">#arena-announcements</td>
                <td className="p-2">read &amp; react only</td>
                <td className="p-2">official announcements</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">#contest-announcements</td>
                <td className="p-2">read &amp; react only</td>
                <td className="p-2">Codeforces/AtCoder rounds, Mini Divs, rating changes</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">#arena-commands</td>
                <td className="p-2">read &amp; react only</td>
                <td className="p-2">pinned command guide</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">#arena</td>
                <td className="p-2">read, chat, react, threads &amp; slash commands (no @everyone)</td>
                <td className="p-2">live feed (Daily Gud, first bloods, duels)</td>
              </tr>
            </tbody>
          </table>
        </div>
        {config.guildId ? <DiscordSetupForm ready={Boolean(config.arenaChannelId)} /> : <p className="font-term text-xl text-ink/70">&gt; pick the server first.</p>}
        {config.guildId && config.arenaChannelId && (
          <p className="flex flex-wrap gap-2">
            <a href={channelLink(config.arenaChannelId)!} target="_blank" rel="noreferrer" className="chip">
              OPEN #ARENA ↗
            </a>
            {config.announceChannelId && (
              <a href={channelLink(config.announceChannelId)!} target="_blank" rel="noreferrer" className="chip">
                OPEN #ARENA-ANNOUNCEMENTS ↗
              </a>
            )}
            {config.contestsChannelId && (
              <a href={channelLink(config.contestsChannelId)!} target="_blank" rel="noreferrer" className="chip">
                OPEN #CONTEST-ANNOUNCEMENTS ↗
              </a>
            )}
          </p>
        )}
      </Step>

      <Window title="EVENTS_AND_PINGS">
        <div className="space-y-3">
          <DiscordEventsForm events={config.events} labels={DISCORD_EVENTS} pings={config.pings} pingLabels={DISCORD_PINGS} />
          <p className="text-xs text-ink/75">
            Posts run with the scheduled sync (every 30 minutes and daily at 04:00 Amman); first bloods post immediately. 1-hour round reminders are checked every 5 minutes.
          </p>
          {eventsError && <p className="font-term text-xl text-signal">&gt; round events: {eventsError}</p>}
          {config.guildId && config.arenaRoleId && (
            <div className="border-t-2 border-ink/10 pt-3">
              <DiscordArenaRoleSyncForm />
            </div>
          )}
        </div>
      </Window>

      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Window title="TEST_MESSAGE">
          {config.arenaChannelId ? <DiscordTestForm /> : <p className="font-term text-xl text-ink/70">&gt; create the channels first.</p>}
        </Window>

        <Window title="SLASH_COMMANDS">
          <div className="space-y-3">
            <p className="text-xs text-ink/75">
              Interactions Endpoint URL: <code className="break-all bg-surface px-1">https://arena.psutacm.com/api/discord/interactions</code>
            </p>
            {config.guildId ? <DiscordCommandsForm /> : <p className="font-term text-xl text-ink/70">&gt; pick the server first.</p>}
            <p className="text-xs text-ink/75">Commands: {COMMANDS.map((c) => `/${c.name}`).join(", ")}.</p>
          </div>
        </Window>
      </div>
    </div>
  );
}
