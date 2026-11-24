import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { sql?: ReturnType<typeof postgres> };

// Preview deployments (`vercel deploy` without --prod) use their own database,
// so testing a change can never write into the live data. Never fall back to
// production.
function databaseUrl() {
  if (process.env.VERCEL_ENV === "preview") {
    const url = process.env.PREVIEW_DATABASE_URL;
    if (!url) throw new Error("PREVIEW_DATABASE_URL is not set — refusing to use the production database in a preview");
    return url;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

function client() {
  const url = databaseUrl();
  // `prepare: false` keeps us compatible with transaction poolers (Neon, Supabase).
  // The local PGlite stand-in mixes up replies across connections, so dev uses 1.
  const max = Number(process.env.DATABASE_POOL_MAX ?? (process.env.NODE_ENV === "production" ? 3 : 1));
  return postgres(url, { prepare: false, max, idle_timeout: 20, max_lifetime: 60 * 30, connect_timeout: 10 });
}

const sql = globalForDb.sql ?? client();
if (process.env.NODE_ENV !== "production") globalForDb.sql = sql;

export const db = drizzle(sql, { schema });
export * from "./schema";
