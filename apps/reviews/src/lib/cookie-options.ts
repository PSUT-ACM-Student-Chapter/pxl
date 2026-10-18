/**
 * Settings shared by every cookie the app sets (admin and trainer sessions,
 * the review pass, the anonymous browser id): not readable from JavaScript,
 * HTTPS-only in production, and not sent on cross-site POSTs.
 */
export function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge: maxAgeSeconds,
    path: "/",
  };
}
