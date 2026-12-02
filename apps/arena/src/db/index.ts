import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type ArenaDb = PostgresJsDatabase<typeof schema>;
const globalForDb = globalThis as unknown as { db?: ArenaDb };

// Preview deployments use their own database, so testing a branch can never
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
function getDb(): ArenaDb {
  if (!globalForDb.db) {
    const url = databaseUrl();
    // Direct Postgres (VPS) benefits from prepared statements and a larger pool;
    // transaction poolers (e.g. Neon `-pooler.`) require `prepare: false`.
    // The local PGlite stand-in mixes up replies across connections, so dev uses 1.
    const max = Number(process.env.DATABASE_POOL_MAX) || (process.env.NODE_ENV === "production" ? 15 : 1);
    const prepare = process.env.DATABASE_PREPARE === "0" ? false : !url.includes("-pooler.");
    globalForDb.db = drizzle(postgres(url, { prepare, max, idle_timeout: 20, max_lifetime: 60 * 30, connect_timeout: 10 }), { schema });
  }
  return globalForDb.db;
}

export const db: ArenaDb = new Proxy({} as ArenaDb, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export * from "./schema";
