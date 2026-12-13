import "server-only";
import { and, count, eq, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { dailyProblems, db, feedback, users } from "@/db";
import { getAnnouncement, logAdmin, saveAnnouncement } from "./admin";
import { rerollDailyTier } from "./daily";
import { COLOR, getDiscordConfig, linkButton, md, saveDiscordConfig, SITE, stamp } from "./discord";
import {
  actionRow,
  bannerModal,
  checkAllowedOpsChannel,
  extractModalFields,
  issueModal,
  type ModalPayload,
  type ModalSubmitRow,
  opsButton,
  opsPanelMessage,
  parseBannerFields,
  parseIssueFields,
} from "./discord-ops-ui";
import type { Reply } from "./discord-play";
import { githubIssuesConfigured, openIssue } from "./github-issues";
import {
  compareProdAhead,
  dispatchWorkflow,
  getProdPaused,
  githubOpsConfigured,
  issueFromDiscord,
  latestWorkflowRun,
  setProdPaused,
} from "./github-ops";
import { getKv, tryLock } from "./kv";
import { DAILY_TIERS, dailyWindow } from "./scoring";

// Arena ops controls for Discord: a persistent button panel and /ops + /issue
// commands for linked Admins and Developers, locked to a single ops channel.

export const OPS_PREFIX = "ops:";
const UNAUTHORIZED = "🔒 Admins and developers only. Link your Arena account with **/link** first if you haven't.";
const NO_GITHUB_OPS = "⚠ `GITHUB_OPS_TOKEN` isn't configured on the Arena server yet.";
const CLAIM_MS = 15_000;

export type OpsButtonResult = {
  /** Edit the ephemeral message the button lives on (confirmation prompts). */
  edit?: Reply;
  /** Reply with a new ephemeral message (buttons on the persistent panel). */
  ephemeral?: Reply;
  /** Post a short public receipt in the channel so the team sees what ran. */
  announce?: Reply;
};

export type OpsModalResult = {
  ephemeral: Reply;
  announce?: Reply;
};

type Operator = {
  id: string;
  email: string;
  cfHandle: string | null;
  name: string | null;
  isAdmin: boolean;
  isDeveloper: boolean;
};

const actorLabel = (op: Operator) => op.cfHandle ?? op.name ?? op.email;

/** Non-throwing audit log write so a transient DB error never masks an already-executed external action. */
function safeLogAdmin(op: Operator, action: string, target?: string | null, detail?: string | null) {
  return logAdmin(op, action, target, detail).catch((e) => console.error("[discord] ops audit log failed", action, (e as Error).message));
}

/** Verify linked Admin/Developer (non-test, non-banned) and ops channel in parallel. */
async function authorizeOps(
  discordId: string,
  channelId: string | undefined,
  guildId?: string,
  allowBind = false,
): Promise<{ ok: true; op: Operator } | { ok: false; error: string }> {
  const envChannel = process.env.DISCORD_OPS_CHANNEL_ID;
  const [[op], config] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        cfHandle: users.cfHandle,
        name: users.name,
        isAdmin: users.isAdmin,
        isDeveloper: users.isDeveloper,
      })
      .from(users)
      .where(and(eq(users.discordId, discordId), eq(users.banned, false), isNull(users.testExpiresAt), or(eq(users.isAdmin, true), eq(users.isDeveloper, true)))),
    envChannel?.trim() ? Promise.resolve(null) : getDiscordConfig(),
  ]);
  if (!op) return { ok: false, error: UNAUTHORIZED };
  const check = checkAllowedOpsChannel(channelId, envChannel, config?.opsChannelId ?? null, {
    allowBind,
    guildId,
    configuredGuildId: config?.guildId ?? null,
  });
  if (!check.ok) return { ok: false, error: check.error };
  if (check.bind) {
    await saveDiscordConfig({ opsChannelId: check.bind });
    await safeLogAdmin(op, "discord.ops.channel", check.bind);
  }
  return { ok: true, op };
}

/** Check auth and return the modal payload for triggers that must answer with Discord `type: 9` (MODAL). */
export async function opsModalFor(
  trigger: string,
  discordId: string,
  channelId?: string,
  guildId?: string,
): Promise<{ modal: ModalPayload } | { error: string }> {
  const auth = await authorizeOps(discordId, channelId, guildId);
  if (!auth.ok) return { error: auth.error };
  if (trigger === "ops:issue:modal" || trigger === "issue") {
    if (!githubIssuesConfigured()) return { error: "⚠ `GITHUB_ISSUES_TOKEN` isn't configured on the Arena server yet." };
    return { modal: issueModal() };
  }
  if (trigger === "ops:banner:modal") {
    return { modal: bannerModal() };
  }
  return { error: "Unknown modal." };
}

/** `/ops` slash command: shows the control panel privately, or posts it to the channel when `post: true`. */
export async function opsCommand(discordId: string, postPublic: boolean, channelId?: string, guildId?: string): Promise<Reply> {
  const auth = await authorizeOps(discordId, channelId, guildId, postPublic);
  if (!auth.ok) return { content: auth.error, flags: 64 };
  const panel = opsPanelMessage();
  return postPublic ? panel : { ...panel, flags: 64 };
}

async function checkDbHealth(): Promise<string> {
  const start = Date.now();
  try {
    await db.execute(sql`select 1`);
    return `🟢 OK (${Date.now() - start}ms)`;
  } catch {
    return "🔴 DB Error";
  }
}

async function checkHttpHealth(baseUrl: string): Promise<string> {
  const start = Date.now();
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/health`, { signal: AbortSignal.timeout(4000), cache: "no-store" });
    const ms = Date.now() - start;
    return res.ok ? `🟢 OK (${ms}ms)` : `🔴 HTTP ${res.status}`;
  } catch {
    return "🔴 Unreachable";
  }
}

function formatRun(
  run: { status: string; conclusion: string | null; createdAt: string; url: string; headSha?: string; headTitle?: string } | null,
  showCommit = false,
): string {
  if (!run) return "No runs yet";
  const icon =
    run.status !== "completed"
      ? "🟡"
      : run.conclusion === "success"
        ? "🟢"
        : run.conclusion === "cancelled"
          ? "⚪"
          : "🔴";
  const label = run.status === "completed" ? (run.conclusion ?? "done") : run.status;
  const ts = run.createdAt ? Date.parse(run.createdAt) : NaN;
  const when = Number.isFinite(ts) ? ` · ${stamp(ts, "R")}` : "";
  const commit = showCommit && run.headTitle ? `\n\`${run.headSha ?? ""}\` ${md(run.headTitle)}` : "";
  return `${icon} [${label}](${run.url})${when}${commit}`;
}

/** Handle any button press whose custom_id starts with `ops:`. */
export async function pressOpsButton(
  customId: string,
  discordId: string,
  channelId?: string,
  guildId?: string,
): Promise<OpsButtonResult> {
  const auth = await authorizeOps(discordId, channelId, guildId);
  if (!auth.ok) return { ephemeral: { content: auth.error } };
  const { op } = auth;

  const actor = actorLabel(op);
  const mention = `<@${discordId}>`;

  if (customId === "ops:cancel") {
    return { edit: { content: "Cancelled.", embeds: [], components: [] } };
  }

  // 1. Status snapshot (ephemeral)
  if (customId === "ops:status") {
    const hasGh = githubOpsConfigured();
    const devUrl = process.env.ARENA_DEV_URL?.trim();
    const [dbHealth, devHealth, lastSyncRaw, [openFeedback], banner, paused, ahead, prodRun, syncRun] = await Promise.all([
      checkDbHealth(),
      devUrl ? checkHttpHealth(devUrl) : Promise.resolve(null),
      getKv("sync:last"),
      db.select({ n: count() }).from(feedback).where(eq(feedback.status, "new")),
      getAnnouncement(),
      hasGh ? getProdPaused().catch(() => null) : Promise.resolve(null),
      hasGh ? compareProdAhead().catch(() => null) : Promise.resolve(null),
      hasGh ? latestWorkflowRun("arena-prod.yml").catch(() => null) : Promise.resolve(null),
      hasGh ? latestWorkflowRun("arena-sync.yml").catch(() => null) : Promise.resolve(null),
    ]);

    const lastSync = lastSyncRaw && /^\d+$/.test(lastSyncRaw) ? stamp(Number(lastSyncRaw), "R") : "never";
    const pendingValue = !hasGh
      ? "Set `GITHUB_OPS_TOKEN`"
      : ahead === null
        ? "Unknown (GitHub error)"
        : ahead.missing
          ? "No `arena-prod` branch yet"
          : ahead.aheadBy === 0
            ? "✅ Up to date"
            : `[${ahead.aheadBy} commit${ahead.aheadBy === 1 ? "" : "s"}](${ahead.compareUrl})`;

    const pendingCommitsField =
      ahead && !ahead.missing && ahead.commits.length > 0
        ? [
            {
              name: "Pending Commits",
              value: [
                ...ahead.commits.map((c) => `• \`${c.sha}\` ${md(c.message)}`),
                ...(ahead.aheadBy > ahead.commits.length
                  ? [`…and ${ahead.aheadBy - ahead.commits.length} more ([view all](${ahead.compareUrl}))`]
                  : []),
              ].join("\n"),
              inline: false,
            },
          ]
        : [];

    const fields = [
      { name: "Arena DB", value: dbHealth, inline: true },
      ...(devHealth ? [{ name: "Dev Health", value: devHealth, inline: true }] : []),
      { name: "Scheduled Prod", value: paused === null ? (hasGh ? "Unknown" : "Not configured") : paused ? "⏸ Frozen" : "🟢 Active", inline: true },
      { name: "Pending on main", value: pendingValue, inline: true },
      { name: "Last Prod Release", value: hasGh ? formatRun(prodRun, true) : "—", inline: true },
      { name: "Last CF Sync", value: `${lastSync}${hasGh && syncRun ? `\n${formatRun(syncRun)}` : ""}`, inline: true },
      { name: "Open Feedback", value: `[${openFeedback?.n ?? 0} new](${SITE}/admin?tab=feedback)`, inline: true },
      { name: "Homepage Banner", value: banner ? `${banner.tone}: ${md(banner.text.slice(0, 80))}` : "None", inline: true },
      ...pendingCommitsField,
    ];

    return {
      ephemeral: {
        embeds: [{ title: "🩺 PXL Arena · Live Status", url: `${SITE}/admin`, color: COLOR.acm, fields }],
      },
    };
  }

  // 2. Rollout Prod (confirm → dispatch)
  if (customId === "ops:deploy:ask") {
    if (!githubOpsConfigured()) return { ephemeral: { content: NO_GITHUB_OPS } };
    const [ahead, paused] = await Promise.all([compareProdAhead().catch(() => null), getProdPaused().catch(() => false)]);
    const commitLines =
      ahead && !ahead.missing && ahead.commits.length
        ? [
            ...ahead.commits.map((c) => `• \`${c.sha}\` ${md(c.message)}`),
            ...(ahead.aheadBy > ahead.commits.length
              ? [`…and ${ahead.aheadBy - ahead.commits.length} more ([view all](${ahead.compareUrl}))`]
              : []),
          ].join("\n")
        : ahead && !ahead.missing
          ? "_No commits ahead of `arena-prod` (use Force to redeploy anyway)._"
          : ahead?.missing
            ? "_No `arena-prod` branch yet (initial release)._"
            : "_Could not compare against `arena-prod`._";
    return {
      ephemeral: {
        embeds: [
          {
            title: "🚀 Roll out Arena to Production?",
            color: COLOR.amber,
            description: [
              paused ? "⚠️ **Scheduled prod deploys are currently frozen** (`ARENA_PROD_PAUSED=true`), but manual rollouts still run." : "",
              ahead && !ahead.missing
                ? `**${ahead.aheadBy}** commit${ahead.aheadBy === 1 ? "" : "s"} ahead of \`arena-prod\` ([compare](${ahead.compareUrl})):`
                : "",
              commitLines,
              "",
              "Dispatches `arena-prod.yml` on `main` (runs lint, typecheck, tests, build, dev health check, then Coolify deploy).",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        ],
        components: [
          actionRow(
            opsButton("Confirm Rollout", "ops:deploy:run:normal", 3, "🚀"),
            opsButton("Force Rollout", "ops:deploy:run:force", 1, "⚡"),
            opsButton("Skip Dev Health", "ops:deploy:run:emergency", 4, "🚨"),
            opsButton("Cancel", "ops:cancel", 2),
          ),
        ],
      },
    };
  }

  if (customId.startsWith("ops:deploy:run:")) {
    if (!githubOpsConfigured()) return { edit: { content: NO_GITHUB_OPS, embeds: [], components: [] } };
    const mode = customId.slice("ops:deploy:run:".length);
    if (mode !== "normal" && mode !== "force" && mode !== "emergency") {
      return { edit: { content: "Invalid rollout mode.", embeds: [], components: [] } };
    }
    if (!(await tryLock("ops:deploy", CLAIM_MS))) {
      return { edit: { content: "⏳ A prod rollout was already triggered a moment ago.", embeds: [], components: [] } };
    }
    const force = mode === "force" || mode === "emergency";
    const skipDev = mode === "emergency";
    const url = await dispatchWorkflow("arena-prod.yml", { force, skip_dev_health: skipDev });
    await safeLogAdmin(op, "discord.ops.deploy", mode, `force=${force}, skip_dev_health=${skipDev}`);
    const tag = mode === "emergency" ? " (emergency: force + skip dev health)" : mode === "force" ? " (force)" : "";
    return {
      edit: {
        content: `🚀 Dispatched **arena-prod.yml**${tag}.`,
        embeds: [],
        components: [actionRow(linkButton("View Workflow Runs", url, "🔗"))],
      },
      announce: {
        content: `🚀 ${mention} (**${md(actor)}**) triggered **Arena prod rollout**${tag}.`,
        components: [actionRow(linkButton("View Workflow Runs", url, "🔗"))],
      },
    };
  }

  // 3. Freeze / Resume scheduled prod deploys
  if (customId === "ops:freeze:ask") {
    if (!githubOpsConfigured()) return { ephemeral: { content: NO_GITHUB_OPS } };
    const paused = await getProdPaused();
    return {
      ephemeral: {
        content: paused
          ? "⏸ Scheduled prod deploys are currently **FROZEN** (`ARENA_PROD_PAUSED=true`). Resume the 04:00 AM Amman auto-deploy?"
          : "🟢 Scheduled prod deploys are currently **ACTIVE**. Freeze the 04:00 AM Amman auto-deploy (`ARENA_PROD_PAUSED=true`)?",
        components: [
          actionRow(
            paused
              ? opsButton("Resume Prod Deploys", "ops:freeze:set:false", 3, "▶️")
              : opsButton("Freeze Prod Deploys", "ops:freeze:set:true", 4, "⏸️"),
            opsButton("Cancel", "ops:cancel", 2),
          ),
        ],
      },
    };
  }

  if (customId === "ops:freeze:set:true" || customId === "ops:freeze:set:false") {
    if (!githubOpsConfigured()) return { edit: { content: NO_GITHUB_OPS, embeds: [], components: [] } };
    if (!(await tryLock("ops:freeze", CLAIM_MS))) {
      return { edit: { content: "⏳ Freeze state was just updated a moment ago.", embeds: [], components: [] } };
    }
    const nextPaused = customId.endsWith(":true");
    await setProdPaused(nextPaused);
    await safeLogAdmin(op, "discord.ops.freeze", nextPaused ? "paused" : "resumed");
    const msg = nextPaused ? "⏸ **Frozen** scheduled prod deploys (`ARENA_PROD_PAUSED=true`)." : "▶️ **Resumed** scheduled prod deploys (`ARENA_PROD_PAUSED=false`).";
    return {
      edit: { content: msg, embeds: [], components: [] },
      announce: { content: `${nextPaused ? "⏸" : "▶️"} ${mention} (**${md(actor)}**) ${nextPaused ? "froze" : "resumed"} scheduled Arena prod deploys.` },
    };
  }

  // 4. Backup DB
  if (customId === "ops:backup:ask") {
    if (!githubOpsConfigured()) return { ephemeral: { content: NO_GITHUB_OPS } };
    return {
      ephemeral: {
        content: "💾 Dispatch **arena-backup.yml** to take a fresh Postgres backup now?",
        components: [actionRow(opsButton("Confirm Backup", "ops:backup:run", 3, "💾"), opsButton("Cancel", "ops:cancel", 2))],
      },
    };
  }

  if (customId === "ops:backup:run") {
    if (!githubOpsConfigured()) return { edit: { content: NO_GITHUB_OPS, embeds: [], components: [] } };
    if (!(await tryLock("ops:backup", CLAIM_MS))) {
      return { edit: { content: "⏳ A DB backup was already triggered a moment ago.", embeds: [], components: [] } };
    }
    const url = await dispatchWorkflow("arena-backup.yml");
    await safeLogAdmin(op, "discord.ops.backup", "arena-backup.yml");
    return {
      edit: { content: "💾 Dispatched **arena-backup.yml**.", embeds: [], components: [actionRow(linkButton("View Workflow Runs", url, "🔗"))] },
      announce: {
        content: `💾 ${mention} (**${md(actor)}**) triggered an **Arena DB backup**.`,
        components: [actionRow(linkButton("View Workflow Runs", url, "🔗"))],
      },
    };
  }

  // 5. Trigger Codeforces Sync
  if (customId === "ops:sync:ask") {
    if (!githubOpsConfigured()) return { ephemeral: { content: NO_GITHUB_OPS } };
    return {
      ephemeral: {
        content: "🔄 Dispatch **arena-sync.yml** to run a full Codeforces sync now?",
        components: [actionRow(opsButton("Confirm Sync", "ops:sync:run", 3, "🔄"), opsButton("Cancel", "ops:cancel", 2))],
      },
    };
  }

  if (customId === "ops:sync:run") {
    if (!githubOpsConfigured()) return { edit: { content: NO_GITHUB_OPS, embeds: [], components: [] } };
    if (!(await tryLock("ops:sync", CLAIM_MS))) {
      return { edit: { content: "⏳ A Codeforces sync was already triggered a moment ago.", embeds: [], components: [] } };
    }
    const url = await dispatchWorkflow("arena-sync.yml");
    await safeLogAdmin(op, "discord.ops.sync", "arena-sync.yml");
    return {
      edit: { content: "🔄 Dispatched **arena-sync.yml**.", embeds: [], components: [actionRow(linkButton("View Workflow Runs", url, "🔗"))] },
      announce: {
        content: `🔄 ${mention} (**${md(actor)}**) triggered a **Codeforces sync**.`,
        components: [actionRow(linkButton("View Workflow Runs", url, "🔗"))],
      },
    };
  }

  // 6. Reroll Daily Gud
  if (customId === "ops:daily:ask") {
    const { day } = dailyWindow();
    const rows = await db.select().from(dailyProblems).where(eq(dailyProblems.day, day));
    const list = DAILY_TIERS.map((t) => {
      const p = rows.find((r) => r.tier === t);
      return `• **${t}**: ${p ? `${p.problemKey.replace("-", "")} · ${md(p.problemName)}` : "not rolled yet"}`;
    }).join("\n");
    return {
      ephemeral: {
        content: `🎲 Pick which **Daily Gud** tier to reroll for **${day}** (clears today's solves for that tier):\n${list}`,
        components: [
          actionRow(
            ...DAILY_TIERS.map((t) => opsButton(`Reroll ${t}`, `ops:daily:run:${t}`, 4)),
            opsButton("Cancel", "ops:cancel", 2),
          ),
        ],
      },
    };
  }

  if (customId.startsWith("ops:daily:run:")) {
    const tier = Number(customId.slice("ops:daily:run:".length));
    if (!(DAILY_TIERS as readonly number[]).includes(tier)) return { edit: { content: "Invalid tier.", embeds: [], components: [] } };
    if (!(await tryLock(`ops:daily:${tier}`, CLAIM_MS))) {
      return { edit: { content: `⏳ Tier **${tier}** was already rerolled a moment ago.`, embeds: [], components: [] } };
    }
    const { day, old, fresh } = await rerollDailyTier(tier);
    if (!fresh) {
      return { edit: { content: `⚠ No fresh replacement problem found for tier **${tier}** (today's problem was kept unchanged).`, embeds: [], components: [] } };
    }
    await safeLogAdmin(op, "daily.reroll", `${day} · ${tier}`, `${old?.problemKey ?? "none"} → ${fresh.problemKey} (via Discord)`);
    revalidatePath("/", "layout");
    const summary = `**${fresh.problemKey.replace("-", "")} · ${md(fresh.problemName)}**`;
    return {
      edit: { content: `🎲 Rerolled today's **${tier}** Daily Gud → ${summary}.`, embeds: [], components: [] },
      announce: { content: `🎲 ${mention} (**${md(actor)}**) rerolled today's **${tier}** Daily Gud → ${summary}.` },
    };
  }

  return { ephemeral: { content: "That ops button doesn't do anything anymore." } };
}

/** Handle modal submissions whose custom_id starts with `ops:`. */
export async function submitOpsModal(
  customId: string,
  rows: ModalSubmitRow[] | undefined,
  discordId: string,
  channelId?: string,
  guildId?: string,
): Promise<OpsModalResult> {
  const auth = await authorizeOps(discordId, channelId, guildId);
  if (!auth.ok) return { ephemeral: { content: auth.error } };
  const { op } = auth;

  const actor = actorLabel(op);
  const mention = `<@${discordId}>`;
  const fields = extractModalFields(rows);

  if (customId === "ops:issue:submit") {
    if (!githubIssuesConfigured()) return { ephemeral: { content: "⚠ `GITHUB_ISSUES_TOKEN` isn't configured on the Arena server yet." } };
    const parsed = parseIssueFields(fields);
    if (!parsed.ok) return { ephemeral: { content: `⚠ ${parsed.error}` } };
    const url = await openIssue(issueFromDiscord({ ...parsed, author: actor }));
    await safeLogAdmin(op, "discord.ops.issue", parsed.title, url);
    return {
      ephemeral: {
        content: `🐛 Opened GitHub issue (**${parsed.kind}**): **${md(parsed.title)}**`,
        components: [actionRow(linkButton("Open Issue on GitHub", url, "🔗"))],
      },
      announce: {
        content: `🐛 ${mention} (**${md(actor)}**) opened a GitHub **${parsed.kind}**: **${md(parsed.title)}**`,
        components: [actionRow(linkButton("View Issue", url, "🔗"))],
      },
    };
  }

  if (customId === "ops:banner:submit") {
    const parsed = parseBannerFields(fields);
    if (!parsed.ok) return { ephemeral: { content: `⚠ ${parsed.error}` } };
    if (parsed.clear) {
      await saveAnnouncement(null);
      await safeLogAdmin(op, "announcement.clear", "discord");
      revalidatePath("/", "layout");
      return {
        ephemeral: { content: "📢 Cleared the Arena homepage announcement banner." },
        announce: { content: `📢 ${mention} (**${md(actor)}**) cleared the Arena announcement banner.` },
      };
    }
    await saveAnnouncement({ text: parsed.text, tone: parsed.tone, link: parsed.link, until: null });
    await safeLogAdmin(op, "announcement.set", "discord", parsed.text);
    revalidatePath("/", "layout");
    return {
      ephemeral: { content: `📢 Updated the Arena banner (**${parsed.tone}**): ${md(parsed.text)}` },
      announce: { content: `📢 ${mention} (**${md(actor)}**) updated the Arena banner (**${parsed.tone}**): ${md(parsed.text)}` },
    };
  }

  return { ephemeral: { content: "Unknown form submission." } };
}
