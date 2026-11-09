import { Window } from "@/components/Window";
import { botGuilds, botIdentity, discordConfigured, DISCORD_EVENTS, DISCORD_PINGS, getDiscordConfig, inviteUrl, roundEventsError } from "@/lib/discord";
import { COMMANDS } from "@/lib/discord-bot";
import { DiscordCommandsForm, DiscordEventsForm, DiscordGuildForm, DiscordSetupForm, DiscordTestForm } from "../forms";

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <Window title={`STEP ${n} · ${title}${done ? " ✓" : ""}`}>
      <div className="space-y-3">{children}</div>
    </Window>
  );
}

/** Connect the PXL Discord bot: token, invite, server, channels, events, test. */
export async function Discord() {
  const config = await getDiscordConfig();
  const hasToken = discordConfigured();
  const bot = hasToken ? await botIdentity().catch((e: Error) => ({ error: e.message })) : null;
  const ok = bot && !("error" in bot) ? bot : null;
  const guilds = ok ? await botGuilds().catch(() => []) : [];
  const eventsError = await roundEventsError();
  const channelLink = (id: string | null) => (config.guildId && id ? `https://discord.com/channels/${config.guildId}/${id}` : null);

  return (
    <div className="space-y-6">
      <p className="text-sm">
        The Arena posts to the club&apos;s Discord through the <strong>PXL</strong> bot: admin announcements in <strong>#arena-announcements</strong>; Codeforces /
        AtCoder rounds, Mini Divs and rating changes in <strong>#contest-announcements</strong>; and Daily Gud drops, first bloods, winners and duels in{" "}
        <strong>#arena</strong>. Do the steps in order; each one turns ✓ when it&apos;s done.
      </p>

      <Step n={1} title="BOT TOKEN" done={Boolean(ok)}>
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
                In a terminal, in the <code>pxl-arena</code> folder: <code className="bg-surface px-1">vercel env add DISCORD_BOT_TOKEN production</code>, paste the token, and
                choose <strong>sensitive</strong>.
              </li>
              <li>Redeploy (merge anything, or Actions → CI → Run workflow), then reload this page.</li>
            </ol>
          </>
        )}
      </Step>

      <Step n={2} title="INVITE THE BOT" done={guilds.length > 0}>
        {ok ? (
          <>
            <p className="text-sm">
              Opens Discord to add PXL to a server you manage. It asks for exactly what it needs: create the two channels and set their permissions, post messages and
              embeds, list contest rounds under the server&apos;s Events, and (later) slash commands. Invited PXL before contest events existed? Invite it again
              with this button (it keeps its roles), or give its role <strong>Manage Events</strong>. You can take <strong>Manage Channels</strong> and <strong>Manage Roles</strong> away again after step 4.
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

      <Step n={3} title="PICK THE SERVER" done={Boolean(config.guildId)}>
        {guilds.length ? (
          <DiscordGuildForm guilds={guilds} current={config.guildId} />
        ) : (
          <p className="font-term text-xl text-ink/70">&gt; invite the bot first (step 2), then reload.</p>
        )}
      </Step>

      <Step n={4} title="CREATE THE CHANNELS" done={Boolean(config.arenaChannelId && config.announceChannelId && config.contestsChannelId)}>
        <p className="text-sm">
          Creates the <strong>@Arena</strong> role (for people who want Arena pings) and a <strong>PXL ARENA</strong> category with four channels, or repairs them if
          they exist, with these permissions:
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
                <td className="p-2">read and react only (no posting, no threads, no @everyone)</td>
                <td className="p-2">posts official announcements (also published to following servers if it&apos;s an announcement channel)</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">#contest-announcements</td>
                <td className="p-2">read and react only</td>
                <td className="p-2">posts Codeforces and AtCoder rounds, Mini Divs (new, 1 hour before, finished) and rating changes</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">#arena-commands</td>
                <td className="p-2">read and react only: just the pinned guide to every command</td>
                <td className="p-2">keeps the guide up to date (step 7)</td>
              </tr>
              <tr>
                <td className="p-2 font-semibold">#arena</td>
                <td className="p-2">read, react, discuss in each post&apos;s thread, use slash commands; no direct posts or @everyone, so the feed stays clean</td>
                <td className="p-2">posts the live feed</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-ink/75">
          Server admins and moderators keep their usual powers in every channel. Only the bot can mention @Arena (the role isn&apos;t mentionable, so it can&apos;t be
          spammed). Members join it through Discord&apos;s <strong>Channels &amp; Roles</strong> (Community servers),, with /pings, or with the button from step 7.
        </p>
        {config.guildId ? <DiscordSetupForm ready={Boolean(config.arenaChannelId)} /> : <p className="font-term text-xl text-ink/70">&gt; pick the server first.</p>}
        {config.arenaChannelId && (
          <p className="flex flex-wrap gap-2">
            <a href={channelLink(config.arenaChannelId)!} target="_blank" rel="noreferrer" className="chip">
              OPEN #ARENA ↗
            </a>
            <a href={channelLink(config.announceChannelId)!} target="_blank" rel="noreferrer" className="chip">
              OPEN #ARENA-ANNOUNCEMENTS ↗
            </a>
            {config.contestsChannelId ? (
              <a href={channelLink(config.contestsChannelId)!} target="_blank" rel="noreferrer" className="chip">
                OPEN #CONTEST-ANNOUNCEMENTS ↗
              </a>
            ) : (
              <span className="font-term text-lg text-signal">&gt; press the button again to add #contest-announcements (until then, contest posts go to #arena-announcements).</span>
            )}
          </p>
        )}
      </Step>

      <Step n={5} title="WHAT TO POST, WHO TO PING" done={Boolean(config.arenaChannelId)}>
        <DiscordEventsForm events={config.events} labels={DISCORD_EVENTS} pings={config.pings} pingLabels={DISCORD_PINGS} />
        <p className="text-xs text-ink/75">
          Posts go out with the sync (Vercel&apos;s daily job at 04:00 Amman and the GitHub schedule every ~30 minutes); first bloods right away
          when someone presses ✔. Rounds: 📣 when a round is announced (Codeforces doesn&apos;t publish when registration opens, so this is the first moment we
          can know), a ☀ digest of the day&apos;s rounds each morning, 🚨 1 hour before each round (a
          sleeping Vercel Workflow per round wakes it on time), and each round as a Discord event in the next 14 days: members who mark it
          &quot;Interested&quot; get Discord&apos;s own reminder when it starts. Announcements are posted from ANNOUNCEMENT with &quot;Also post in
          #arena-announcements&quot;.
        </p>
        {eventsError && <p className="font-term text-xl text-signal">&gt; round events: {eventsError}</p>}
      </Step>

      <Step n={6} title="TEST" done={false}>
        {config.arenaChannelId ? <DiscordTestForm /> : <p className="font-term text-xl text-ink/70">&gt; create the channels first.</p>}
      </Step>
      <Step n={7} title="SLASH COMMANDS" done={false}>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            Developer Portal → your app → <strong>General Information</strong> → <strong>Interactions Endpoint URL</strong>: paste{" "}
            <code className="break-all bg-surface px-1">https://arena.psutacm.com/api/discord/interactions</code> and <strong>Save</strong>. Discord tests it on the spot;
            it should save without errors.
          </li>
          <li>
            Register the commands on the server (press again after any bot update). Then publish the pinned guide in <strong>#arena-commands</strong> (created if
            missing) and the welcome with the <strong>🔔 pings button</strong> in <strong>#arena-announcements</strong>. Pressing them again updates the same
            messages instead of posting new ones.
          </li>
        </ol>
        {config.guildId ? <DiscordCommandsForm /> : <p className="font-term text-xl text-ink/70">&gt; pick the server first.</p>}
        <p className="text-xs text-ink/75">
          Commands: {COMMANDS.map((c) => `/${c.name}`).join(", ")}. Members connect their Arena account with /link (needed for /rank about themselves) and turn
          @Arena pings on or off with /pings or the welcome&apos;s button.
        </p>
      </Step>
    </div>
  );
}
