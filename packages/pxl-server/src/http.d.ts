export type HeadersLike =
  | Pick<Headers, "get">
  | Record<string, string | string[] | undefined>;

export type SameOriginResult =
  | { ok: true; origin: string | null }
  | { ok: false; reason: string };

export type BoundedTextResult =
  | { ok: true; text: string }
  | { ok: false; status: number; error: string };

export type ReadJsonObjectResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string };

export type WindowLimiter = (rawKey: string | null | undefined, now?: number) => boolean;

export type ResolveClientIpOptions = {
  fallback?: string;
  trustCloudflare?: boolean;
};

export type ResolveBaseUrlOptions = {
  envUrl?: string | null;
  headers?: HeadersLike | null;
  fallback?: string;
  nodeEnv?: string;
};

export function isSafeInternalHostname(hostname: string | null | undefined): boolean;
export function safeRelativeRedirectPath(raw: string | null | undefined, fallback?: string): string;
export function parseBearerToken(header: string | null | undefined): string | null;
export function verifyCronBearerToken(
  authHeader: string | null | undefined,
  expectedSecret: string | null | undefined,
  minLen?: number,
): boolean;
export function verifySameOriginRequest(
  request: Request,
  allowedOrigins: string | Iterable<string | null | undefined>,
): SameOriginResult;
export function readBoundedText(source: Request | Response, maxBytes: number): Promise<BoundedTextResult>;
export function readJsonObject(source: Request | Response, maxBytes?: number): Promise<ReadJsonObjectResult>;
export function createWindowLimiter(windowMs: number, maxPerWindow: number, maxBuckets?: number): WindowLimiter;
export function resolveClientIp(
  headers: HeadersLike | null | undefined,
  fallbackOrOpts?: string | ResolveClientIpOptions,
): string;
export function resolveBaseUrl(opts?: ResolveBaseUrlOptions): string;
