import "server-only";

/** Server time for client countdowns (read in data loaders, not during render). */
export async function serverNow() {
  return Date.now();
}
