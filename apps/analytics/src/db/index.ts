import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { isAnalyticsDatabaseConfigured, resolveAnalyticsDatabaseUrl } from "@/lib/db-url";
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
      const url = resolveAnalyticsDatabaseUrl();
      globalForDb.analyticsSql = postgres(url, {
        max: poolMax(),
        idle_timeout: 60,
        max_lifetime: 60 * 30,
        connect_timeout: 5,
        connection: { statement_timeout: 10_000 },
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
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export function isDatabaseConfigured(): boolean {
  return isAnalyticsDatabaseConfigured();
}

export * from "./schema";
