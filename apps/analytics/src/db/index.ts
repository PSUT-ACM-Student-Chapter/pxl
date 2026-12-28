import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  analyticsSql?: ReturnType<typeof postgres>;
  analyticsDb?: ReturnType<typeof drizzle<typeof schema>>;
};

function poolMax(): number {
  const raw = Number.parseInt(process.env.DATABASE_POOL_MAX ?? "5", 10);
  return Number.isFinite(raw) && raw >= 1 && raw <= 15 ? raw : 5;
}

function getDb() {
  if (!globalForDb.analyticsDb) {
    if (!globalForDb.analyticsSql) {
      const url = process.env.DATABASE_URL?.trim();
      if (!url) {
        throw new Error("DATABASE_URL is not set for PXL Analytics.");
      }
      globalForDb.analyticsSql = postgres(url, {
        max: poolMax(),
        idle_timeout: 20,
        connect_timeout: 5,
        prepare: false,
      });
    }
    globalForDb.analyticsDb = drizzle(globalForDb.analyticsSql, { schema });
  }
  return globalForDb.analyticsDb;
}

export const db = new Proxy({} as ReturnType<typeof drizzle<typeof schema>>, {
  get(_target, prop) {
    const instance = getDb();
    return Reflect.get(instance, prop, instance);
  },
});

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export * from "./schema";
