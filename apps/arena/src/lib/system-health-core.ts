// Pure System Setup & Integrations Health evaluator and types (zero DB/server-only imports).
// Reused by `/admin -> System -> Setup & Health` (#645) and the Semester Handover Wizard (#650).

export type HealthItemStatus = "ready" | "warning" | "error";

export type PingServiceId =
  | "postgres"
  | "discord_bot"
  | "discord_webhook"
  | "resend"
  | "reviews_policy";

export type SystemHealthItem = {
  id: string;
  title: string;
  status: HealthItemStatus;
  badge: string;
  summary: string;
  detail: string;
  fixAction: string | null;
  actionHref?: string;
  actionLabel?: string;
  pingService?: PingServiceId;
};

export type SystemHealthSnapshot = {
  checkedAt: string;
  counts: { ready: number; warning: number; error: number };
  items: SystemHealthItem[];
};

export type SystemHealthFacts = {
  isProd: boolean;
  dbOk: boolean;
  dbLatencyMs: number | null;
  dbPoolMax: number;
  appSecretOk: boolean;
  googleConfigured: boolean;
  googlePartial: boolean;
  nativePoolEnabled: boolean;
  onlineWorkers: { total: number; ide: number; official: number; reference: number };
  pistonConfigured: boolean;
  ideTeamRunsPerHour: number;
  ideGlobalRunsPerHour: number;
  discordBotConfigured: boolean;
  discordOAuthConfigured: boolean;
  discordOAuthPartial: boolean;
  discordWebhookConfigured: boolean;
  discordWebhookDecryptError: boolean;
  emailProviderConfigured: boolean;
  emailChannelEnabled: boolean;
  emailFromAddr: string;
  emailLastError: string | null;
  polygonKeyConfigured: boolean;
  polygonSecretConfigured: boolean;
  polygonSource: "admin" | "env" | "none";
  polygonDecryptError: boolean;
  ssoSecretOk: boolean;
  analyticsSsoSecretOk: boolean;
  reviewsSyncEnabled: boolean;
  reviewsSyncConfigured: boolean;
  vapidConfigured: boolean;
  vapidPartial: boolean;
  cronSecretConfigured: boolean;
  lastSyncAtIso: string | null;
  lastSyncAgeMinutes: number | null;
};

/** Pure evaluator for the 9-item System Setup & Integrations Health checklist. */
export function evaluateSystemHealth(facts: SystemHealthFacts): SystemHealthSnapshot {
  const items: SystemHealthItem[] = [];

  // 1. Core Postgres DB & pool headroom
  if (!facts.dbOk) {
    items.push({
      id: "postgres",
      title: "Core Postgres DB & Pool",
      status: "error",
      badge: "OFFLINE",
      summary: "Database health check failed.",
      detail: `Configured pool size: max=${facts.dbPoolMax}.`,
      fixAction: "Verify DATABASE_URL and confirm the pxl-postgres container is healthy on the internal network.",
      pingService: "postgres",
    });
  } else if ((facts.isProd && facts.dbPoolMax < 10) || (facts.dbLatencyMs !== null && facts.dbLatencyMs > 250)) {
    items.push({
      id: "postgres",
      title: "Core Postgres DB & Pool",
      status: "warning",
      badge: "TIGHT HEADROOM",
      summary: `Connected (${facts.dbLatencyMs ?? 0} ms) · pool max=${facts.dbPoolMax}.`,
      detail:
        facts.dbPoolMax < 10
          ? "Production pool max is below 10; concurrent logins or contests can queue."
          : "Query latency exceeded 250 ms — check shared VPS load.",
      fixAction: "Set DATABASE_POOL_MAX=20..25 on arena-prod (and 5 on arena-dev) in Coolify.",
      pingService: "postgres",
    });
  } else {
    items.push({
      id: "postgres",
      title: "Core Postgres DB & Pool",
      status: "ready",
      badge: "READY",
      summary: `Healthy (${facts.dbLatencyMs ?? 0} ms) · pool max=${facts.dbPoolMax}.`,
      detail: facts.appSecretOk
        ? "APP_SECRET (32+ chars) is configured for sessions & AES-256-GCM encryption."
        : "Warning: APP_SECRET is missing or shorter than 32 characters.",
      fixAction: facts.appSecretOk ? null : "Set a 32+ char random APP_SECRET in environment variables immediately.",
      pingService: "postgres",
    });
  }

  // 2. Google OAuth Login
  if (facts.googleConfigured && facts.appSecretOk) {
    items.push({
      id: "google",
      title: "Google OAuth Login",
      status: "ready",
      badge: "READY",
      summary: "Students & committee can sign in with Google.",
      detail: "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and APP_SECRET are set.",
      fixAction: null,
    });
  } else if (facts.googlePartial || !facts.appSecretOk) {
    items.push({
      id: "google",
      title: "Google OAuth Login",
      status: "error",
      badge: "MISCONFIGURED",
      summary: !facts.appSecretOk
        ? "APP_SECRET is missing or under 32 chars."
        : "Only one of GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET is set.",
      detail: "Sign-in callbacks cannot verify tokens or mint sessions until both OAuth credentials and APP_SECRET are valid.",
      fixAction: "Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and a 32+ char APP_SECRET in Coolify / .env.local.",
    });
  } else {
    items.push({
      id: "google",
      title: "Google OAuth Login",
      status: facts.isProd ? "error" : "warning",
      badge: facts.isProd ? "MISSING" : "DEV MODE",
      summary: facts.isProd
        ? "Google OAuth is not configured on production."
        : "Google OAuth unset (local dev sign-in available).",
      detail: "Add Google OAuth credentials so PSUT students can log in with @std.psut.edu.jo accounts.",
      fixAction: "Create an OAuth 2.0 Web Client in Google Cloud Console and set GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET.",
    });
  }

  // 3. Native pxl-worker Fleet (official / reference / ide)
  const { total, ide, official, reference } = facts.onlineWorkers;
  const workerBreakdown = `ide=${ide} · official=${official} · reference=${reference}`;
  if (!facts.nativePoolEnabled) {
    items.push({
      id: "workers",
      title: "Native pxl-worker Fleet",
      status: facts.pistonConfigured ? "warning" : "error",
      badge: facts.pistonConfigured ? "PAUSED (PISTON)" : "DISABLED",
      summary: "Native IDE worker pool is toggled OFF.",
      detail: `Online workers: ${total} (${workerBreakdown}). Contest IDE caps: ${facts.ideTeamRunsPerHour}/team/hr, ${facts.ideGlobalRunsPerHour}/global/hr.`,
      fixAction: "Enable Native Worker Pool below (or unset IDE_NATIVE_WORKER_POOL=0) to route IDE runs to pxl-worker.",
      actionHref: "/admin?section=system&tab=ide",
      actionLabel: "Open IDE Runner",
    });
  } else if (total > 0) {
    items.push({
      id: "workers",
      title: "Native pxl-worker Fleet",
      status: "ready",
      badge: `${total} ONLINE`,
      summary: `Serving IDE & native judging (${workerBreakdown}).`,
      detail: `Contest IDE caps: ${facts.ideTeamRunsPerHour}/team/hr · ${facts.ideGlobalRunsPerHour}/global/hr${facts.pistonConfigured ? " · Legacy Piston fallback set" : " · Zero Piston dependency"}.`,
      fixAction: null,
      actionHref: "/admin?section=system&tab=ide",
      actionLabel: "Open IDE Runner",
    });
  } else {
    items.push({
      id: "workers",
      title: "Native pxl-worker Fleet",
      status: facts.pistonConfigured ? "warning" : "error",
      badge: "0 ONLINE",
      summary: facts.pistonConfigured
        ? "0 native workers online (falling back to legacy Piston)."
        : "0 native workers online — IDE & native judging cannot execute code.",
      detail: "Expected at least 1 global unscoped pxl-worker (--pool ide or official).",
      fixAction:
        "Mint a global worker token in /icpc and start 1 lightweight pxl-worker container (see infra/worker/docker-compose.ide.yml).",
      actionHref: "/icpc",
      actionLabel: "Open ICPC Workers",
    });
  }

  // 4. Discord Bot, OAuth2 & Alert Webhook
  if (facts.discordWebhookDecryptError) {
    items.push({
      id: "discord",
      title: "Discord Bot & Alerts",
      status: "error",
      badge: "DECRYPT ERROR",
      summary: "Saved Discord alert webhook could not be decrypted with APP_SECRET.",
      detail: "APP_SECRET likely changed after saving the webhook URL.",
      fixAction: "Re-enter or clear the Discord Alert Webhook URL in Encrypted Credentials below.",
      actionHref: "/admin?section=comms&tab=discord",
      actionLabel: "Discord Settings",
    });
  } else if (facts.discordBotConfigured && facts.discordOAuthConfigured) {
    items.push({
      id: "discord",
      title: "Discord Bot & Alerts",
      status: "ready",
      badge: "READY",
      summary: `Bot & 1-click Discord OAuth2 configured${facts.discordWebhookConfigured ? " · Alert webhook set" : ""}.`,
      detail: "Slash commands, DMs, channel announcements, and account linking are active.",
      fixAction: null,
      actionHref: "/admin?section=comms&tab=discord",
      actionLabel: "Discord Settings",
      pingService: "discord_bot",
    });
  } else if (facts.discordBotConfigured) {
    items.push({
      id: "discord",
      title: "Discord Bot & Alerts",
      status: facts.discordOAuthPartial ? "error" : "warning",
      badge: facts.discordOAuthPartial ? "OAUTH PARTIAL" : "BOT ONLY",
      summary: facts.discordOAuthPartial
        ? "Discord OAuth2 is half-configured."
        : "Discord Bot is active, but 1-click Discord OAuth2 is unset.",
      detail: facts.discordWebhookConfigured
        ? "Optional Discord alert webhook is configured."
        : "Members can still link via slash command, or add DISCORD_CLIENT_ID + DISCORD_CLIENT_SECRET for 1-click web linking.",
      fixAction: "Set both DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET with callback /auth/discord/callback.",
      actionHref: "/admin?section=comms&tab=discord",
      actionLabel: "Discord Settings",
      pingService: "discord_bot",
    });
  } else {
    items.push({
      id: "discord",
      title: "Discord Bot & Alerts",
      status: "warning",
      badge: "OPTIONAL",
      summary: "DISCORD_BOT_TOKEN is not set.",
      detail: facts.discordWebhookConfigured
        ? "Alert webhook is saved, but bot DMs and channel posts are disabled."
        : "Discord DMs, channel announcements, and slash commands are disabled until configured.",
      fixAction: "Set DISCORD_BOT_TOKEN (and optionally DISCORD_CLIENT_ID / SECRET) in Coolify.",
      actionHref: "/admin?section=comms&tab=discord",
      actionLabel: "Discord Settings",
      pingService: facts.discordWebhookConfigured ? "discord_webhook" : undefined,
    });
  }

  // 5. Outbound Email (Resend)
  if (!facts.emailProviderConfigured) {
    items.push({
      id: "email",
      title: "Outbound Email (Resend)",
      status: "warning",
      badge: "NOT SET",
      summary: "RESEND_API_KEY is unset — backup & attendance emails are off.",
      detail: `Default sender: ${facts.emailFromAddr}.`,
      fixAction: "Add RESEND_API_KEY from resend.com (with psutacm.com verified) in Coolify.",
      actionHref: "/admin?section=comms&tab=notifications",
      actionLabel: "Notification Settings",
    });
  } else if (!facts.emailChannelEnabled) {
    items.push({
      id: "email",
      title: "Outbound Email (Resend)",
      status: "warning",
      badge: "PAUSED",
      summary: "RESEND_API_KEY is set, but Email delivery is switched OFF in Notifications.",
      detail: `Sender: ${facts.emailFromAddr}.`,
      fixAction: "Enable the Email channel toggle under Admin → Comms → Notifications.",
      actionHref: "/admin?section=comms&tab=notifications",
      actionLabel: "Notification Settings",
      pingService: "resend",
    });
  } else if (facts.emailLastError) {
    items.push({
      id: "email",
      title: "Outbound Email (Resend)",
      status: "warning",
      badge: "RECENT ERROR",
      summary: `Last send reported an error (${facts.emailFromAddr}).`,
      detail: facts.emailLastError.slice(0, 180),
      fixAction: "Run Test Connection below or send a test email from Admin → Comms → Notifications to verify Resend.",
      actionHref: "/admin?section=comms&tab=notifications",
      actionLabel: "Notification Settings",
      pingService: "resend",
    });
  } else {
    items.push({
      id: "email",
      title: "Outbound Email (Resend)",
      status: "ready",
      badge: "READY",
      summary: `Active · sending as ${facts.emailFromAddr}.`,
      detail: "Backup notification emails, broadcasts, and attendance confirmations are enabled.",
      fixAction: null,
      actionHref: "/admin?section=comms&tab=notifications",
      actionLabel: "Notification Settings",
      pingService: "resend",
    });
  }

  // 6. Polygon Problem Import API
  if (facts.polygonDecryptError) {
    items.push({
      id: "polygon",
      title: "Polygon Problem Import API",
      status: "error",
      badge: "DECRYPT ERROR",
      summary: "Saved Polygon credentials could not be decrypted with APP_SECRET.",
      detail: "APP_SECRET likely changed after saving the encrypted key/secret.",
      fixAction: "Re-enter your Polygon API Key & Secret in Encrypted Credentials below (or clear them).",
    });
  } else if (facts.polygonKeyConfigured && facts.polygonSecretConfigured) {
    items.push({
      id: "polygon",
      title: "Polygon Problem Import API",
      status: "ready",
      badge: facts.polygonSource === "admin" ? "READY (ADMIN DB)" : "READY (ENV)",
      summary: "Server-side Polygon API credentials are available for global admins.",
      detail:
        facts.polygonSource === "admin"
          ? "Encrypted at rest in Postgres with APP_SECRET."
          : "Loaded from POLYGON_API_KEY / POLYGON_API_SECRET env vars (can be managed in /admin below).",
      fixAction: null,
    });
  } else if (facts.polygonKeyConfigured !== facts.polygonSecretConfigured) {
    items.push({
      id: "polygon",
      title: "Polygon Problem Import API",
      status: "error",
      badge: "HALF-CONFIGURED",
      summary: "Only one of Polygon API Key or Secret is saved.",
      detail: "Both key and secret are required to authenticate Polygon API pulls.",
      fixAction: "Provide both Polygon API Key and Secret in Encrypted Credentials below.",
    });
  } else {
    items.push({
      id: "polygon",
      title: "Polygon Problem Import API",
      status: "warning",
      badge: "OPTIONAL",
      summary: "No shared Polygon credentials saved (admins can still paste keys per import).",
      detail: "Save encrypted Polygon credentials below so global admins don't need to re-paste keys during contest prep.",
      fixAction: "Optional: save Polygon API Key & Secret in Encrypted Credentials below.",
    });
  }

  // 7. Reviews & IDE @pxl/policy SSO Sync
  if (!facts.ssoSecretOk) {
    items.push({
      id: "policy_sync",
      title: "Reviews & IDE @pxl/policy Sync",
      status: "warning",
      badge: "UNLINKED",
      summary: "PXL_SSO_SECRET (32+ chars) is not set.",
      detail: "Cross-app SSO handoff and signed policy snapshots for Reviews and IDE are inactive.",
      fixAction: "Generate one 32+ char PXL_SSO_SECRET and set the same value on arena-prod, reviews, and ide.",
      actionHref: "/admin?section=policy&tab=features",
      actionLabel: "Policy Control Plane",
    });
  } else if (!facts.reviewsSyncEnabled) {
    items.push({
      id: "policy_sync",
      title: "Reviews & IDE @pxl/policy Sync",
      status: "warning",
      badge: "PUSH PAUSED",
      summary: "PXL_SSO_SECRET is active, but Reviews push notifications are paused.",
      detail: `IDE snapshot signing: Ready · Analytics SSO: ${facts.analyticsSsoSecretOk ? "Ready" : "Optional/Unset"}. Reviews still pulls on TTL.`,
      fixAction: "Enable Reviews Policy Push in Runtime Knobs below when ready for instant invalidation.",
      actionHref: "/admin?section=policy&tab=features",
      actionLabel: "Policy Control Plane",
    });
  } else {
    items.push({
      id: "policy_sync",
      title: "Reviews & IDE @pxl/policy Sync",
      status: facts.reviewsSyncConfigured ? "ready" : "warning",
      badge: facts.reviewsSyncConfigured ? "READY" : "NO PUSH URL",
      summary: facts.reviewsSyncConfigured
        ? "Signed policy snapshots & Reviews push sync are active."
        : "PXL_SSO_SECRET is set, but Reviews push URL could not be resolved.",
      detail: `Analytics SSO secret: ${facts.analyticsSsoSecretOk ? "Configured" : "Not set (optional)"}.`,
      fixAction: facts.reviewsSyncConfigured
        ? null
        : "Set REVIEWS_POLICY_SYNC_URL=http://pxl-reviews:3000/api/policy/sync (or NEXT_PUBLIC_REVIEWS_URL).",
      actionHref: "/admin?section=policy&tab=features",
      actionLabel: "Policy Control Plane",
      pingService: facts.reviewsSyncConfigured ? "reviews_policy" : undefined,
    });
  }

  // 8. Web Push (VAPID)
  if (facts.vapidConfigured) {
    items.push({
      id: "web_push",
      title: "Web Push (VAPID)",
      status: "ready",
      badge: "READY",
      summary: "Browser & PWA push notifications are enabled.",
      detail: "VAPID public & private keys are valid for RFC 8291/8292 delivery.",
      fixAction: null,
    });
  } else if (facts.vapidPartial) {
    items.push({
      id: "web_push",
      title: "Web Push (VAPID)",
      status: "error",
      badge: "HALF-CONFIGURED",
      summary: "Only one of VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY is set.",
      detail: "Push delivery fails until both public and private P-256 keys match.",
      fixAction: "Set both VAPID_PUBLIC_KEY (or NEXT_PUBLIC_VAPID_PUBLIC_KEY) and VAPID_PRIVATE_KEY.",
    });
  } else {
    items.push({
      id: "web_push",
      title: "Web Push (VAPID)",
      status: "warning",
      badge: "OPTIONAL",
      summary: "VAPID keys are unset — mobile/desktop PWA push is off.",
      detail: "In-App, Discord DM, and Email notifications still work normally.",
      fixAction: "Optional: generate a VAPID keypair and set VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in Coolify.",
    });
  }

  // 9. Background Sync & Reminder Crons
  if (!facts.cronSecretConfigured) {
    items.push({
      id: "crons",
      title: "Background Sync & Reminder Crons",
      status: facts.isProd ? "error" : "warning",
      badge: "NO CRON_SECRET",
      summary: "CRON_SECRET is unset — scheduled sync & reminder endpoints reject requests.",
      detail: facts.lastSyncAtIso
        ? `Last Codeforces sync: ${facts.lastSyncAgeMinutes ?? 0} min ago.`
        : "No Codeforces sync recorded yet.",
      fixAction: "Set CRON_SECRET in Coolify and configure the 3 Coolify Scheduled Tasks (see infra/DEPLOY.md §3).",
      actionHref: "/admin?section=system&tab=data",
      actionLabel: "Sync & Data",
    });
  } else if (facts.lastSyncAgeMinutes === null || facts.lastSyncAgeMinutes > 120) {
    items.push({
      id: "crons",
      title: "Background Sync & Reminder Crons",
      status: "warning",
      badge: facts.lastSyncAgeMinutes === null ? "NEVER SYNCED" : "STALE SYNC",
      summary:
        facts.lastSyncAgeMinutes === null
          ? "CRON_SECRET is set, but no Codeforces sync has completed yet."
          : `Last Codeforces sync was ${Math.round(facts.lastSyncAgeMinutes / 60)}h ago (expected ≤ 2h).`,
      detail: "Leaderboards, streaks, and 1-hour round reminders rely on scheduled /api/cron/sync & /api/cron/reminders ticks.",
      fixAction: "Check Coolify Scheduled Tasks on arena-prod or trigger a manual sync in Admin → System → Sync & Data.",
      actionHref: "/admin?section=system&tab=data",
      actionLabel: "Sync & Data",
    });
  } else {
    items.push({
      id: "crons",
      title: "Background Sync & Reminder Crons",
      status: "ready",
      badge: "READY",
      summary: `CRON_SECRET set · last sync ${facts.lastSyncAgeMinutes} min ago.`,
      detail: "Codeforces stats, boards, and round reminders are syncing on schedule.",
      fixAction: null,
      actionHref: "/admin?section=system&tab=data",
      actionLabel: "Sync & Data",
    });
  }

  const counts = {
    ready: items.filter((i) => i.status === "ready").length,
    warning: items.filter((i) => i.status === "warning").length,
    error: items.filter((i) => i.status === "error").length,
  };

  return {
    checkedAt: new Date().toISOString(),
    counts,
    items,
  };
}
