const DEFAULT_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_GLOBAL_CAP = 10;
const MAX_KEYS = 200;
const PATH_MAX = 200;
const MESSAGE_MAX = 300;
const FETCH_TIMEOUT_MS = 5_000;

export type ErrorAlertError = {
  name?: string;
  message?: string;
  digest?: string;
};

export type ErrorAlertRequest = {
  path: string;
  method: string;
};

export type ErrorAlertContext = {
  routerKind: string;
  routePath: string;
  routeType: string;
};

export type ReporterOptions = {
  app: string;
  webhookUrl?: () => string | undefined;
  fetchImpl?: typeof fetch;
  now?: () => number;
  windowMs?: number;
  globalCap?: number;
};

function sanitizeInline(raw: string, max: number): string {
  const clean = raw.replace(/`/g, "'").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function stripQuery(path: string): string {
  const cut = path.search(/[?#]/);
  return sanitizeInline(cut === -1 ? path : path.slice(0, cut), PATH_MAX) || "/";
}

function cleanMessage(raw: string | undefined): string {
  return sanitizeInline(raw ?? "Unknown server error", MESSAGE_MAX) || "Unknown server error";
}

export function createErrorAlertReporter(opts: ReporterOptions) {
  const windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
  const globalCap = opts.globalCap ?? DEFAULT_GLOBAL_CAP;
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const getWebhook = opts.webhookUrl ?? (() => process.env.DISCORD_ALERT_WEBHOOK_URL);

  const byKey = new Map<string, { lastSent: number; suppressed: number }>();
  const sentAt: number[] = [];

  function setKey(key: string, value: { lastSent: number; suppressed: number }) {
    if (!byKey.has(key) && byKey.size >= MAX_KEYS) {
      const oldest = byKey.keys().next().value;
      if (oldest !== undefined) byKey.delete(oldest);
    }
    byKey.set(key, value);
  }

  return async function report(
    error: ErrorAlertError,
    request: ErrorAlertRequest,
    context: ErrorAlertContext,
  ): Promise<boolean> {
    const url = getWebhook()?.trim();
    if (!url) return false;
    if (error?.digest?.startsWith("NEXT_")) return false;

    const nowMs = now();
    const method = (request.method || "GET").toUpperCase();
    const cleanPath = stripQuery(request.path || context.routePath || "/");
    const route = sanitizeInline(context.routePath || cleanPath, PATH_MAX) || cleanPath;
    const errName = sanitizeInline(error?.name || "Error", 60) || "Error";
    const errMsg = cleanMessage(error?.message);
    const key = `${method} ${route} :: ${errName}: ${errMsg.slice(0, 120)}`;

    const prev = byKey.get(key);
    if (prev && nowMs - prev.lastSent < windowMs) {
      prev.suppressed += 1;
      return false;
    }

    while (sentAt.length > 0 && nowMs - sentAt[0]! >= windowMs) {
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

    // Privacy: never include headers, cookies, bodies, query params, or user IPs.
    const meta = [
      `${context.routerKind}/${context.routeType}`,
      route !== cleanPath ? `route: ${route}` : null,
      error?.digest ? `digest: ${error.digest}` : null,
      suppressed > 0 ? `+${suppressed} suppressed` : null,
    ].filter(Boolean);

    const content = [
      `**[500] ${opts.app}** \`${method} ${cleanPath}\``,
      `\`${errName}: ${errMsg}\``,
      meta.length > 0 ? `_${meta.join(" · ")}_` : null,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.error(`[error-alerts] discord webhook returned ${res.status}`);
        return false;
      }
      return true;
    } catch (e) {
      console.error("[error-alerts] failed to send alert", (e as Error).message);
      return false;
    }
  };
}
