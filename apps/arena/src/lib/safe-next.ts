import { sanitizeSafeNextPath } from "@pxl/auth";

// Safe relative redirect path validation for post-login redirects (`?next=...`).
// Prevents open redirects (e.g. `//evil.com`, `https://evil.com`, `/\evil.com`)
// and auth redirect loops (`/login`, `/auth/*`).

export function sanitizeNextPath(raw: string | null | undefined): string | null {
  return sanitizeSafeNextPath(raw);
}

export function loginHref(next?: string | null, error?: string | null): string {
  const safeNext = sanitizeNextPath(next);
  const params = new URLSearchParams();
  if (error) params.set("e", error);
  if (safeNext) params.set("next", safeNext);
  const qs = params.toString();
  return qs ? `/login?${qs}` : "/login";
}

export function googleAuthHref(next?: string | null): string {
  const safeNext = sanitizeNextPath(next);
  if (!safeNext) return "/auth/google";
  return `/auth/google?${new URLSearchParams({ next: safeNext }).toString()}`;
}
