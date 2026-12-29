export type DiscordWebhookValidationResult =
  | { ok: true; canonicalUrl: string; webhookId: string; tail: string }
  | { ok: false; error: string };

export type PostDiscordWebhookOptions = {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  allowMentions?: boolean;
};

export type PostDiscordWebhookResult =
  | { ok: true; status: number }
  | { ok: false; status?: number; error: string };

export type ErrorAlertError = {
  name?: string;
  message?: string;
  digest?: string;
};

export type ErrorAlertRequest = {
  path?: string;
  method?: string;
};

export type ErrorAlertContext = {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
};

export type ErrorAlertReporterOptions = {
  /** Service label shown in alerts (e.g. `"arena"`, `"reviews"`, `"analytics"`, `"ide"`). */
  service?: string;
  /** Alias for `service` for drop-in compatibility with existing Next.js reporters. */
  app?: string;
  /** Environment variable name holding the Discord webhook URL (default: `"DISCORD_ALERT_WEBHOOK_URL"`). */
  webhookUrlEnv?: string;
  /** Custom webhook URL getter (overrides `webhookUrlEnv`). */
  webhookUrl?: () => string | null | undefined;
  /** Deduplication window in milliseconds (default: 5 minutes). */
  dedupeWindowMs?: number;
  /** Alias for `dedupeWindowMs`. */
  windowMs?: number;
  /** Maximum distinct alerts allowed per window (default: 10). */
  globalCap?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  logError?: (message: string) => void;
};

export type ErrorAlertReporter = (
  error: ErrorAlertError,
  request?: ErrorAlertRequest,
  context?: ErrorAlertContext,
) => Promise<boolean>;

export function validateDiscordWebhookUrl(raw: string | null | undefined): DiscordWebhookValidationResult;
export function maskDiscordWebhookUrl(url: string | null | undefined): string | null;
export function postDiscordWebhook(
  rawUrl: string | null | undefined,
  payload: Record<string, unknown>,
  opts?: PostDiscordWebhookOptions,
): Promise<PostDiscordWebhookResult>;
export function createErrorAlertReporter(opts?: ErrorAlertReporterOptions): ErrorAlertReporter;
