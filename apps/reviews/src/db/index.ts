import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type ReviewsDb = PostgresJsDatabase<typeof schema>;
const globalForDb = globalThis as unknown as { db?: ReviewsDb };

// Preview deployments use their own database, so testing a change can never
// write into live data. Never fall back to production.
function databaseUrl() {
  if (process.env.APP_ENV === "preview" || process.env.VERCEL_ENV === "preview") {
    const url = process.env.PREVIEW_DATABASE_URL;
    if (!url) throw new Error("PREVIEW_DATABASE_URL is not set — refusing to use the production database in a preview");
    return url;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

// Lazily initialized on first query so `next build` can import routes without DATABASE_URL set.
function getDb(): ReviewsDb {
  if (!globalForDb.db) {
    const url = databaseUrl();
    // `prepare: false` keeps us compatible with transaction poolers (Neon, Supabase).
    // The local PGlite stand-in mixes up replies across connections, so dev uses 1.
    const max = Number(process.env.DATABASE_POOL_MAX) || (process.env.NODE_ENV === "production" ? 10 : 1);
    globalForDb.db = drizzle(postgres(url, { prepare: false, max, idle_timeout: 20, max_lifetime: 60 * 30, connect_timeout: 10 }), { schema });
  }
  return globalForDb.db;
}

export const db: ReviewsDb = new Proxy({} as ReviewsDb, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export * from "./schema";
