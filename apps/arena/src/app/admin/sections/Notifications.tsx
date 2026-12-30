import { and, asc, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { dateTimeFmt } from "@/components/format";
import { ReminderRuleForm } from "@/components/ReminderRuleForm";
import { Window } from "@/components/Window";
import { db, hiitEditions, tournaments, tracks, users } from "@/db";
import { pct } from "@/lib/analytics-math";
import { discordConfigured, listTrackedDiscordInvites } from "@/lib/discord";
import { emailConfigured, emailFrom } from "@/lib/email";
import { getNotifyConfig, lastEmailError, previewScopeReach, recentNotificationBatches } from "@/lib/notify";
import { isNotifyCategory, NOTIFICATION_CATEGORIES } from "@/lib/notify-rules";
import { getReminderRulesForKinds } from "@/lib/reminders";
import {
  BroadcastForm,
  NotifyConfigForm,
  RunRemindersButton,
  TestEmailButton,
  TrackedDiscordInvitesManager,
} from "./NotificationsForms";

export async function Notifications() {
  const [
    config,
    batchesRaw,
    trackList,
    history,
    openTournaments,
    activeHiit,
    initialReach,
    [memberReach],
    emailErr,
    trackedInvites,
  ] = await Promise.all([
    getNotifyConfig(),
    db
      .selectDistinct({ batch: users.batch })
      .from(users)
      .where(and(isNotNull(users.batch), isNull(users.testExpiresAt)))
      .orderBy(desc(users.batch)),
    db.select({ slug: tracks.slug, name: tracks.name }).from(tracks).orderBy(asc(tracks.position)),
    recentNotificationBatches(20),
    db
      .select({ id: tournaments.id, title: tournaments.title })
      .from(tournaments)
      .where(eq(tournaments.status, "registration"))
      .orderBy(desc(tournaments.createdAt))
      .limit(10),
    db
      .select({ id: hiitEditions.id, name: hiitEditions.name })
      .from(hiitEditions)
      .where(and(eq(hiitEditions.status, "active"), isNull(hiitEditions.deletedAt)))
      .orderBy(desc(hiitEditions.createdAt))
      .limit(5),
    previewScopeReach("all", { category: "events" }),
    db
      .select({
        total: count(),
        discord: sql<number>`count(*) filter (where ${users.discordId} is not null)::int`,
      })
      .from(users)
      .where(and(isNull(users.testExpiresAt), eq(users.banned, false))),
    lastEmailError(),
    listTrackedDiscordInvites(),
  ]);

  const ruleMap = await getReminderRulesForKinds(
    ["tournament_unregistered", "hiit_streak_risk"],
    [...openTournaments.map((t) => t.id), ...activeHiit.map((h) => h.id)],
  );
  const batches = batchesRaw.map((b) => b.batch).filter((b): b is number => b != null);
  const hasEmail = emailConfigured();
  const hasDiscord = discordConfigured();
  const totalDelivered = history.reduce((sum, h) => sum + h.batch.inAppSent + h.batch.discordSent + h.batch.emailSent, 0);
  const activeReminderCount = openTournaments.length + activeHiit.length;

  return (
    <div className="space-y-6">
      {/* Channel Health & Reach KPI Strip */}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">IN-APP INBOX</span>
          <span className={`mt-1 block font-pixel text-base ${config.channels.inApp ? "text-acm-dark" : "text-signal"}`}>
            {config.channels.inApp ? "ACTIVE" : "PAUSED"}
          </span>
          <span className="block font-term text-base text-ink/75">{memberReach.total} members reachable</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">DISCORD DMs</span>
          <span className={`mt-1 block font-pixel text-base ${hasDiscord && config.channels.discord ? "text-acm-dark" : "text-ink/70"}`}>
            {!hasDiscord ? "NOT SET" : config.channels.discord ? "READY" : "PAUSED"}
          </span>
          <span className="block font-term text-base text-ink/75">
            {memberReach.discord} linked ({pct(memberReach.discord, memberReach.total)}%)
          </span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">EMAIL (RESEND)</span>
          <span className={`mt-1 block font-pixel text-base ${hasEmail && config.channels.email ? "text-acm-dark" : "text-ink/70"}`}>
            {!hasEmail ? "NOT SET" : config.channels.email ? "READY" : "PAUSED"}
          </span>
          <span className="block font-term text-base text-ink/75">{hasEmail ? emailFrom() : "set RESEND_API_KEY in Coolify"}</span>
        </li>
        <li className="border-[3px] border-line bg-surface p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <span className="block font-pixel text-[8px] tracking-widest text-ink/70">DELIVERIES</span>
          <span className="mt-1 block font-pixel text-xl text-title">{totalDelivered}</span>
          <span className="block font-term text-base text-ink/75">across last {history.length} broadcasts</span>
        </li>
      </ul>
      {(hasEmail || emailErr) && (
        <div className="space-y-2 border-2 border-ink/15 bg-surface px-3 py-2.5">
          {hasEmail && <TestEmailButton />}
          {emailErr && (
            <p className="font-term text-lg text-signal">
              &gt; last email error: {emailErr}
            </p>
          )}
        </div>
      )}

      {/* Primary Workflow: Broadcast Composer */}
      <Window title="BROADCAST_AND_EVENT_INVITES">
        <p className="mb-3 text-sm text-ink/80">
          Send an event invite, reminder, or announcement to a targeted audience. Member channel preferences are respected unless Critical is checked.
        </p>
        <BroadcastForm
          batches={batches}
          tracks={trackList}
          initialReach={initialReach}
          discordInviteUrl={config.discordInviteUrl ?? null}
          socialLinks={config.socialLinks}
          replyToEmail={config.replyToEmail ?? null}
          emailFooterNote={config.emailFooterNote ?? null}
        />
      </Window>

      {/* Delivery Log with structured channel pills */}
      <Window title={`DELIVERY_LOG (${history.length})`}>
        {history.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no broadcasts sent yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b-2 border-line bg-beige font-pixel text-[8px]">
                <tr>
                  <th className="p-2">WHEN</th>
                  <th className="p-2">AUDIENCE</th>
                  <th className="p-2">TITLE</th>
                  <th className="p-2 text-right">DELIVERY BREAKDOWN</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-ink/10 bg-surface">
                {history.map(({ batch, actorHandle, actorEmail }) => {
                  const catLabel = isNotifyCategory(batch.category) ? NOTIFICATION_CATEGORIES[batch.category].label : batch.category;
                  return (
                    <tr key={batch.id}>
                      <td className="p-2 whitespace-nowrap text-xs text-ink/75">
                        <div>{dateTimeFmt.format(batch.createdAt)}</div>
                        <div className="text-ink/55">by {actorHandle ?? actorEmail ?? "system"}</div>
                      </td>
                      <td className="p-2 text-xs">
                        <span className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono">{batch.scope}</span>
                        <span className="mt-0.5 block text-ink/65">{catLabel}</span>
                      </td>
                      <td className="p-2">
                        <span className="font-semibold">{batch.title}</span>
                        <span className="block font-term text-sm text-ink/65">{batch.totalTargets} targeted</span>
                      </td>
                      <td className="p-2 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap justify-end gap-1 font-pixel text-[7px]">
                          <span className="bg-sky px-1.5 py-0.5">APP {batch.inAppSent}</span>
                          <span className="bg-acm/20 px-1.5 py-0.5 text-acm-dark">DM {batch.discordSent}</span>
                          <span className="bg-panel px-1.5 py-0.5">MAIL {batch.emailSent}</span>
                          {batch.failedCount > 0 && <span className="bg-signal px-1.5 py-0.5 text-white">ERR {batch.failedCount}</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Window>

      {/* Discord Invite Tracking + Channels & Social Links */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Window title={`DISCORD_INVITES_&_TRACKING (${trackedInvites.length})`}>
          <p className="mb-3 text-sm text-ink/80">
            Generate tracked Discord invite links via the Arena bot, monitor how many students join each link, and pick which link is included alongside the 1-click Connect Discord button in notification emails.
          </p>
          <TrackedDiscordInvitesManager
            invites={trackedInvites}
            activeInviteUrl={config.discordInviteUrl ?? null}
            botReady={hasDiscord}
          />
        </Window>

        <Window title="CHANNELS_&_SOCIAL_MEDIA_LINKS">
          <p className="mb-3 text-sm text-ink/80">
            Configure club social media links (Instagram, LinkedIn, Website) shown in notification emails, plus global channel switches.
          </p>
          <NotifyConfigForm config={config} />
        </Window>
      </div>

      {/* Smart Reminders */}
      <Window title={`SMART_REMINDERS (${activeReminderCount})`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink/80">
            {activeReminderCount > 0
              ? `${openTournaments.length} open tournament${openTournaments.length === 1 ? "" : "s"} · ${activeHiit.length} active HIIT`
              : "No open tournaments or active HIIT campaigns right now."}
          </p>
          <RunRemindersButton />
        </div>
        {activeReminderCount > 0 && (
          <details className="mt-3 border-t-2 border-ink/10 pt-3">
            <summary className="chip cursor-pointer">EDIT REMINDER RULES ▾</summary>
            <div className="mt-3 space-y-4">
              {openTournaments.length > 0 && (
                <div className="space-y-2">
                  <p className="font-pixel text-[8px] text-ink/75">OPEN TOURNAMENTS</p>
                  {openTournaments.map((t) => (
                    <ReminderRuleForm
                      key={t.id}
                      kind="tournament_unregistered"
                      scopeId={t.id}
                      title={`Tournament registration reminder · ${t.title}`}
                      initial={ruleMap.get(`tournament_unregistered:${t.id}`)}
                    />
                  ))}
                </div>
              )}
              {activeHiit.length > 0 && (
                <div className="space-y-2">
                  <p className="font-pixel text-[8px] text-ink/75">ACTIVE HIIT CAMPAIGNS</p>
                  {activeHiit.map((h) => (
                    <ReminderRuleForm
                      key={h.id}
                      kind="hiit_streak_risk"
                      scopeId={h.id}
                      title={`HIIT streak protection · ${h.name}`}
                      initial={ruleMap.get(`hiit_streak_risk:${h.id}`)}
                    />
                  ))}
                </div>
              )}
            </div>
          </details>
        )}
      </Window>
    </div>
  );
}
