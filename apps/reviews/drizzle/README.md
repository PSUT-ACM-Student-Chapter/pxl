# `drizzle/` — database migrations

Generated SQL that turns the database into what `src/db/schema.ts` describes. Files run in order
(`0000_…`, `0001_…`), each exactly once; the database remembers which ones ran in
`drizzle.__drizzle_migrations`. `meta/` holds drizzle-kit's snapshots and journal — commit it together
with the SQL, never edit it by hand.

**How migrations reach production:** merging to `main` runs `drizzle-kit migrate` in GitHub Actions
(`.github/workflows/reviews.yml` (repo root)) before the new code is deployed. A failed migration is rolled back and
stops the deploy.

Rules:

1. **Never edit, rename or delete a migration that is already on `main`.** Production has run it; to fix
   something, generate a new migration.
2. **Generate, don't hand-write:** change `src/db/schema.ts`, run `npm run db:generate`, read the SQL.
3. **Stay backwards compatible:** the old code keeps running against the new schema for about a minute.
   Adding tables/columns (nullable or with a default) is safe. Renaming or dropping must be split: first
   deploy code that no longer uses the column, then drop it in a later PR.
4. **Test locally first:** `npm run db:local`, then `npm run db:migrate`, then use the app.
5. Before a risky migration (dropping data), run the *Database backup* workflow by hand.

History, briefly: `0000` initial tables · `0001` rate limits and auto-close · `0002` trainer logins ·
`0003` final set of rating questions · `0004` / `0007` Google Drive sharing added, then removed · `0005`
levels renamed to Level 0/1/2 · `0006`, `0008`, `0009` comment moderation status · `0010` review cap
(blocked reviews) · `0011` admin accounts and the activity log. (Some early ones rename or drop columns;
that was fine before launch, not now.)
