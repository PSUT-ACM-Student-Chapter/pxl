import { asc, desc, eq, isNotNull } from "drizzle-orm";
import { db, hiitEditions, tournaments, tracks, users } from "@/db";
import { dateTimeFmt } from "@/components/format";
import { ReminderRuleForm } from "@/components/ReminderRuleForm";
import { Window } from "@/components/Window";
import { discordConfigured } from "@/lib/discord";
import { emailConfigured } from "@/lib/email";
import { getNotifyConfig, previewScopeReach, recentNotificationBatches } from "@/lib/notify";
import { isNotifyCategory, NOTIFICATION_CATEGORIES } from "@/lib/notify-rules";
import { getReminderRulesForKinds } from "@/lib/reminders";
import { BroadcastForm, NotifyConfigForm, RunRemindersButton } from "./NotificationsForms";

export async function Notifications() {
  const [config, batchesRaw, trackList, history, openTournaments, activeHiit, initialReach] = await Promise.all([
    getNotifyConfig(),
    db.selectDistinct({ batch: users.batch }).from(users).where(isNotNull(users.batch)).orderBy(desc(users.batch)),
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
      .where(eq(hiitEditions.status, "active"))
      .orderBy(desc(hiitEditions.createdAt))
      .limit(5),
    previewScopeReach("all", { category: "events" }),
  ]);

  const ruleMap = await getReminderRulesForKinds(
    ["tournament_unregistered", "hiit_streak_risk"],
    [...openTournaments.map((t) => t.id), ...activeHiit.map((h) => h.id)],
  );
  const batches = batchesRaw.map((b) => b.batch).filter((b): b is number => b != null);
  const hasEmail = emailConfigured();
  const hasDiscord = discordConfigured();

  return (
    <div className="space-y-6">
      <Window title="DELIVERY_STATUS">
        <div className="flex flex-wrap gap-4 text-sm">
          <span>
            In-App Inbox: <strong>{config.channels.inApp ? "✓ ON" : "OFF"}</strong>
          </span>
          <span>
            Discord DMs:{" "}
            <strong>{hasDiscord ? (config.channels.discord ? "✓ READY" : "PAUSED") : "NOT CONFIGURED (DISCORD_BOT_TOKEN)"}</strong>
          </span>
          <span>
            Email (Resend):{" "}
            <strong>{hasEmail ? (config.channels.email ? "✓ READY" : "PAUSED") : "NOT CONFIGURED (RESEND_API_KEY)"}</strong>
          </span>
        </div>
        {!hasEmail && (
          <p className="mt-2 text-xs text-ink/75">
            To enable email delivery, add <code className="bg-surface px-1">RESEND_API_KEY</code> (and optionally{" "}
            <code className="bg-surface px-1">EMAIL_FROM</code>) in Vercel environment variables.
          </p>
        )}
      </Window>

      <Window title="GLOBAL_CONTROLS">
        <p className="mb-3 text-sm text-ink/80">
          Master switches for the whole platform. Turning a channel or category off here pauses it for everyone (unless an admin sends a critical notice).
        </p>
        <NotifyConfigForm config={config} />
      </Window>

      <Window title="SMART_REMINDER_AUTOMATIONS">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink/80">
              Automatic, cooldown-protected reminders for open tournaments and active HIIT campaigns. Coaches &amp; trainers manage their own pair/track reminders from their panels.
            </p>
            <RunRemindersButton />
          </div>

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

          {openTournaments.length === 0 && activeHiit.length === 0 && (
            <p className="text-xs text-ink/70">No open tournaments or active HIIT campaigns right now.</p>
          )}
        </div>
      </Window>

      <Window title="BROADCAST_AND_EVENT_INVITES">
        <p className="mb-3 text-sm text-ink/80">
          Send an event invite, reminder, or announcement to a targeted audience. Every user&apos;s personal channel preferences are respected unless Critical is checked.
        </p>
        <BroadcastForm
          batches={batches}
          tracks={trackList}
          initialReach={initialReach}
          discordInviteUrl={config.discordInviteUrl ?? null}
        />
      </Window>

      <Window title="DELIVERY_LOG">
        {history.length === 0 ? (
          <p className="text-sm text-ink/70">No broadcasts sent yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="bg-beige font-pixel text-[8px]">
                <tr>
                  <th className="p-2">WHEN</th>
                  <th className="p-2">BY</th>
                  <th className="p-2">AUDIENCE</th>
                  <th className="p-2">TITLE</th>
                  <th className="p-2 text-right">DELIVERED</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-ink/10 bg-surface">
                {history.map(({ batch, actorHandle, actorEmail }) => {
                  const catLabel = isNotifyCategory(batch.category) ? NOTIFICATION_CATEGORIES[batch.category].label : batch.category;
                  return (
                    <tr key={batch.id}>
                      <td className="p-2 whitespace-nowrap text-xs text-ink/75">
                        {dateTimeFmt.format(batch.createdAt)}
                      </td>
                      <td className="p-2 text-xs">{actorHandle ?? actorEmail ?? "system"}</td>
                      <td className="p-2 text-xs font-mono">
                        {batch.scope}
                        <span className="block font-sans text-ink/65">{catLabel}</span>
                      </td>
                      <td className="p-2">
                        <span className="font-semibold">{batch.title}</span>
                      </td>
                      <td className="p-2 text-right font-mono text-xs whitespace-nowrap">
                        {batch.totalTargets} targets · {batch.inAppSent} app · {batch.discordSent} dm · {batch.emailSent} email
                        {batch.failedCount > 0 && <span className="text-signal"> · {batch.failedCount} err</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Window>
    </div>
  );
}
