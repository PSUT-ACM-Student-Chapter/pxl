import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { sql?: ReturnType<typeof postgres> };

function client() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // `prepare: false` keeps us compatible with transaction poolers (Neon, Supabase).
  // The local PGlite stand-in mixes up replies across connections, so dev uses 1.
  const max = Number(process.env.DATABASE_POOL_MAX ?? (process.env.NODE_ENV === "production" ? 5 : 1));
  return postgres(url, { prepare: false, max });
}

const sql = globalForDb.sql ?? client();
if (process.env.NODE_ENV !== "production") globalForDb.sql = sql;

export const db = drizzle(sql, { schema });
export * from "./schema";
