// Safe relative redirect path validation for post-login redirects (`?next=...`).
// Prevents open redirects (e.g. `//evil.com`, `https://evil.com`, `/\evil.com`)
// and auth redirect loops (`/login`, `/auth/*`).

const MAX_NEXT_LEN = 512;

export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_NEXT_LEN) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw, "https://arena.local");
  } catch {
    return null;
  }

  if (parsed.origin !== "https://arena.local") return null;
  if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) return null;
  if (
    parsed.pathname === "/login" ||
    parsed.pathname.startsWith("/login/") ||
    parsed.pathname === "/auth" ||
    parsed.pathname.startsWith("/auth/")
  ) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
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
