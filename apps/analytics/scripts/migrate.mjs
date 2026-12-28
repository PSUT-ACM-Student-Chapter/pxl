import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

if (process.env.SKIP_MIGRATIONS === "1") {
  console.log("[migrate] skipped (SKIP_MIGRATIONS=1)");
  process.exit(0);
}

const isPreview = process.env.APP_ENV?.trim().toLowerCase() === "preview";
const url = (isPreview ? process.env.PREVIEW_DATABASE_URL : process.env.DATABASE_URL)?.trim();
if (!url) {
  console.error(
    isPreview
      ? "[migrate] PREVIEW_DATABASE_URL is not set — refusing to use DATABASE_URL in preview"
      : "[migrate] DATABASE_URL is not set",
  );
  process.exit(1);
}

// Arbitrary stable lock ID so concurrent container starts serialize migrations safely.
const MIGRATE_LOCK_ID = 7081209;
const sql = postgres(url, { max: 1, prepare: false });
try {
  await sql`select pg_advisory_lock(${MIGRATE_LOCK_ID})`;
  try {
    console.log("[migrate] applying drizzle migrations...");
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    console.log("[migrate] up to date");
  } finally {
    await sql`select pg_advisory_unlock(${MIGRATE_LOCK_ID})`;
  }
} finally {
  await sql.end();
}
