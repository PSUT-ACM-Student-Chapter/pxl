// SSRF-safe Discord webhook validation, masking, posting, and 500 error-alerting engine.
// GitHub CodeQL-clean: reconstructs canonical https://discord.com/api/webhooks/<id>/<token>
// URLs before calling fetch, disables redirects (`redirect: "error"`), cancels response bodies
// to keep undici sockets healthy, and never logs webhook secrets or PII.

const ALLOWED_DISCORD_HOSTS = new Set(["discord.com", "discordapp.com"]);
const DISCORD_WEBHOOK_PATH_RE = /^\/api\/webhooks\/(\d{17,22})\/([A-Za-z0-9_-]{40,120})\/?$/;

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_GLOBAL_CAP = 10;
const MAX_KEYS = 200;
const PATH_MAX = 200;
const MESSAGE_MAX = 300;

/**
 * Strictly validate a Discord webhook URL to prevent SSRF or credential smuggling.
 * Allows ONLY `https://discord.com/api/webhooks/<snowflake>/<token>` (or `discordapp.com`).
 * Returns a freshly constructed canonical URL (`js/ssrf`-clean).
 * @param {string | null | undefined} raw
 * @returns {{ ok: true; canonicalUrl: string; webhookId: string; tail: string } | { ok: false; error: string }}
 */
export function validateDiscordWebhookUrl(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || trimmed.length > 300) {
    return { ok: false, error: "Discord webhook URL must be between 1 and 300 characters." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid Discord webhook URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Discord webhook URL must use HTTPS." };
  }
  if (parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: "Discord webhook URL must not include credentials or a custom port." };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: "Discord webhook URL must not include query parameters or fragments." };
  }
  if (!ALLOWED_DISCORD_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: "Only official discord.com webhook URLs are allowed." };
  }
  const match = DISCORD_WEBHOOK_PATH_RE.exec(parsed.pathname);
  if (!match) {
    return { ok: false, error: "URL must match https://discord.com/api/webhooks/<id>/<token>." };
  }
  const [, webhookId, webhookToken] = match;
  return {
    ok: true,
    canonicalUrl: `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`,
    webhookId,
    tail: webhookToken.slice(-4),
  };
}

/**
 * Mask a Discord webhook URL so raw tokens are never logged or returned to clients.
 * @param {string | null | undefined} url
 * @returns {string | null}
 */
export function maskDiscordWebhookUrl(url) {
  if (!url || typeof url !== "string" || !url.trim()) return null;
  const validated = validateDiscordWebhookUrl(url);
  if (!validated.ok) return "https://discord.com/api/webhooks/••••";
  return `https://discord.com/api/webhooks/${validated.webhookId}/••••${validated.tail}`;
}

/**
 * Post a JSON payload to a validated Discord webhook with bounded timeout,
 * `redirect: "error"`, disabled mentions by default, and guaranteed body cleanup.
 * Never leaks the raw webhook URL or token in returned error strings.
 * @param {string | null | undefined} rawUrl
 * @param {Record<string, unknown>} payload
 * @param {{ timeoutMs?: number; fetchImpl?: typeof fetch; allowMentions?: boolean }} [opts]
 * @returns {Promise<{ ok: true; status: number } | { ok: false; status?: number; error: string }>}
 */
export async function postDiscordWebhook(rawUrl, payload, opts = {}) {
  const validated = validateDiscordWebhookUrl(rawUrl);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "Discord webhook payload must be a JSON object." };
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs =
    typeof opts?.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS;

  const bodyPayload =
    opts?.allowMentions || Object.hasOwn(payload, "allowed_mentions")
      ? payload
      : { ...payload, allowed_mentions: { parse: [] } };

  try {
    const res = await fetchImpl(validated.canonicalUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bodyPayload),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      await res.body?.cancel?.();
    } catch {
      // Ignore stream cleanup errors.
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Discord webhook returned HTTP ${res.status}.` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    // Never echo err.message verbatim: fetch/proxy errors may contain the full webhook URL/token.
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      error: isTimeout ? "Discord webhook request timed out." : "Network error posting Discord webhook.",
    };
  }
}

function sanitizeInline(raw, max) {
  const clean = String(raw ?? "")
    .replace(/`/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function stripQuery(path) {
  const str = String(path ?? "");
  const cut = str.search(/[?#]/);
  return sanitizeInline(cut === -1 ? str : str.slice(0, cut), PATH_MAX) || "/";
}

function cleanMessage(raw) {
  return sanitizeInline(raw ?? "Unknown server error", MESSAGE_MAX) || "Unknown server error";
}

/**
 * Create a deduplicated, rate-capped, privacy-safe 500 error-alerting reporter for
 * Next.js `instrumentation.ts` (`onRequestError`) or plain Node servers (`apps/ide/server.mjs`).
 * Never includes headers, cookies, request bodies, query strings, or user IPs.
 * @param {{
 *   service?: string;
 *   app?: string;
 *   webhookUrlEnv?: string;
 *   webhookUrl?: () => string | null | undefined;
 *   dedupeWindowMs?: number;
 *   windowMs?: number;
 *   globalCap?: number;
 *   timeoutMs?: number;
 *   fetchImpl?: typeof fetch;
 *   now?: () => number;
 *   logError?: (message: string) => void;
 * }} [opts]
 */
export function createErrorAlertReporter(opts = {}) {
  const serviceName = sanitizeInline(opts?.service ?? opts?.app ?? "pxl", 40) || "pxl";
  const windowMs = opts?.dedupeWindowMs ?? opts?.windowMs ?? DEFAULT_WINDOW_MS;
  const globalCap = opts?.globalCap ?? DEFAULT_GLOBAL_CAP;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = opts?.now ?? Date.now;
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const webhookEnvKey = opts?.webhookUrlEnv ?? "DISCORD_ALERT_WEBHOOK_URL";
  const getWebhook = opts?.webhookUrl ?? (() => process.env[webhookEnvKey]);
  const logError = opts?.logError ?? ((msg) => console.error(msg));

  const byKey = new Map();
  const sentAt = [];

  function setKey(key, value) {
    if (!byKey.has(key) && byKey.size >= MAX_KEYS) {
      const oldest = byKey.keys().next().value;
      if (oldest !== undefined) byKey.delete(oldest);
    }
    byKey.set(key, value);
  }

  return async function report(error, request = {}, context = {}) {
    const rawUrl = getWebhook()?.trim();
    if (!rawUrl) return false;
    if (typeof error?.digest === "string" && error.digest.startsWith("NEXT_")) return false;

    const validated = validateDiscordWebhookUrl(rawUrl);
    if (!validated.ok) return false;

    const nowMs = now();
    const method = sanitizeInline(request?.method || "GET", 16).toUpperCase() || "GET";
    const cleanPath = stripQuery(request?.path || context?.routePath || "/");
    const route = context?.routePath ? stripQuery(context.routePath) : cleanPath;
    const errName = sanitizeInline(error?.name || "Error", 60) || "Error";
    const errMsg = cleanMessage(error?.message);
    const key = `${method} ${route} :: ${errName}: ${errMsg.slice(0, 120)}`;

    const prev = byKey.get(key);
    if (prev && nowMs - prev.lastSent < windowMs) {
      prev.suppressed += 1;
      return false;
    }

    while (sentAt.length > 0 && nowMs - sentAt[0] >= windowMs) {
      sentAt.shift();
    }
    if (sentAt.length >= globalCap) {
      if (prev) {
        prev.suppressed += 1;
      } else {
        setKey(key, { lastSent: -Infinity, suppressed: 1 });
      }
      return false;
    }

    const suppressed = prev?.suppressed ?? 0;
    setKey(key, { lastSent: nowMs, suppressed: 0 });
    sentAt.push(nowMs);

    const routerPart =
      context?.routerKind || context?.routeType
        ? `${sanitizeInline(context?.routerKind || "Server", 32)}/${sanitizeInline(context?.routeType || "route", 32)}`
        : null;
    const digestPart =
      typeof error?.digest === "string" && error.digest.trim()
        ? `digest: ${sanitizeInline(error.digest, 80)}`
        : null;

    const meta = [
      routerPart,
      route !== cleanPath ? `route: ${route}` : null,
      digestPart,
      suppressed > 0 ? `+${suppressed} suppressed` : null,
    ].filter(Boolean);

    const content = [
      `**[500] ${serviceName}** \`${method} ${cleanPath}\``,
      `\`${errName}: ${errMsg}\``,
      meta.length > 0 ? `_${meta.join(" · ")}_` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const res = await postDiscordWebhook(
      validated.canonicalUrl,
      { content, allowed_mentions: { parse: [] } },
      { timeoutMs, fetchImpl },
    );
    if (!res.ok) {
      logError(`[error-alerts] ${res.error}`);
      return false;
    }
    return true;
  };
}
