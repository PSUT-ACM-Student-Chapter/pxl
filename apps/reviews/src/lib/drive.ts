import "server-only";
import { Readable } from "node:stream";
import { and, eq, isNotNull, ne, or, isNull, sql } from "drizzle-orm";
import { google } from "googleapis";
import { db, lectures, reviews, trainers, type Lecture, type Trainer } from "@/db";
import { CRITERIA, DIFFICULTY, LEVEL_LABELS, MIN_REVIEWS_FOR_EXPORT } from "./criteria";

const FOLDER = "application/vnd.google-apps.folder";
const SHEET = "application/vnd.google-apps.spreadsheet";

export function driveConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REFRESH_TOKEN &&
      process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID,
  );
}

// We authenticate as the chapter's Google account (OAuth refresh token from
// `npm run drive:connect`) rather than a service account: service accounts have
// no storage quota of their own. The token only has the `drive.file` scope, so
// the app can see the files it created and nothing else in that Drive.
function drive() {
  const auth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  auth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  return google.drive({ version: "v3", auth });
}

type Drive = ReturnType<typeof drive>;

/** Gives the trainer read access to their folder, once per email address. */
async function shareTrainerFolders(d: Drive) {
  const pending = await db
    .select()
    .from(trainers)
    .where(
      and(
        isNotNull(trainers.driveFolderId),
        isNotNull(trainers.email),
        eq(trainers.active, true),
        or(isNull(trainers.driveSharedEmail), ne(trainers.driveSharedEmail, trainers.email)),
      ),
    );
  for (const t of pending) {
    await d.permissions.create({
      fileId: t.driveFolderId!,
      requestBody: { type: "user", role: "reader", emailAddress: t.email! },
      emailMessage: "Your anonymous lecture reviews from the PSUT ACM chapter will appear in this folder.",
    });
    await db.update(trainers).set({ driveSharedEmail: t.email }).where(eq(trainers.id, t.id));
  }
  return pending.length;
}

async function ensureTrainerFolder(d: Drive, trainer: Trainer) {
  if (trainer.driveFolderId) return trainer.driveFolderId;
  const res = await d.files.create({
    requestBody: {
      name: `${trainer.name} — ACM Reviews`,
      mimeType: FOLDER,
      parents: [process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID!],
    },
    fields: "id",
  });
  const id = res.data.id!;
  await db.update(trainers).set({ driveFolderId: id }).where(eq(trainers.id, trainer.id));
  return id;
}

// A comment like `=HYPERLINK("http://evil", "click")` would run as a formula
// in Google Sheets. Prefixing with ' makes Sheets show it as plain text.
function cell(v: string | number | null) {
  if (typeof v === "number") return String(v);
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function csv(rows: (string | number | null)[][]) {
  return rows
    .map((r) => r.map((v) => `"${cell(v).replaceAll('"', '""')}"`).join(","))
    .join("\n");
}

async function upsertSheet(d: Drive, opts: { fileId: string | null; folderId: string; name: string; body: string }) {
  const media = { mimeType: "text/csv", body: Readable.from([opts.body]) };
  if (opts.fileId) {
    try {
      await d.files.update({ fileId: opts.fileId, requestBody: { name: opts.name }, media });
      return opts.fileId;
    } catch {
      // File was deleted or moved by hand; fall through and recreate it.
    }
  }
  const res = await d.files.create({
    requestBody: { name: opts.name, mimeType: SHEET, parents: [opts.folderId] },
    media,
    fields: "id",
  });
  return res.data.id!;
}

function lectureSheet(lecture: Lecture, rows: (typeof reviews.$inferSelect)[]) {
  const difficulty = Object.fromEntries(DIFFICULTY.map((x) => [x.key, x.label]));
  // Shuffle so row order doesn't reveal submission order.
  const shuffled = [...rows].sort(() => Math.random() - 0.5);
  return csv([
    [`${lecture.title} (${LEVEL_LABELS[lecture.level]})`, lecture.heldOn.toISOString().slice(0, 10)],
    [],
    [...CRITERIA.map((c) => c.label), "Difficulty", "What went well", "What to improve"],
    ...shuffled.map((r) => [
      ...CRITERIA.map((c) => r[c.key]),
      difficulty[r.difficulty],
      r.commentHidden ? "(hidden by admin)" : r.liked,
      r.commentHidden ? "(hidden by admin)" : r.improve,
    ]),
    [],
    ["Average", ...CRITERIA.map((c) => (rows.reduce((s, r) => s + r[c.key], 0) / rows.length).toFixed(2))],
    ["Responses", rows.length],
  ]);
}

async function syncTrainerSummary(d: Drive, trainer: Trainer, folderId: string) {
  const avg = Object.fromEntries(CRITERIA.map((c) => [c.key, sql<string>`round(avg(${reviews[c.key]}), 2)`]));
  const rows = await db
    .select({ title: lectures.title, heldOn: lectures.heldOn, level: lectures.level, n: sql<number>`count(*)`.mapWith(Number), ...avg })
    .from(lectures)
    .innerJoin(reviews, eq(reviews.lectureId, lectures.id))
    .where(eq(lectures.trainerId, trainer.id))
    .groupBy(lectures.id)
    .having(sql`count(*) >= ${MIN_REVIEWS_FOR_EXPORT}`)
    .orderBy(lectures.heldOn);
  if (rows.length === 0) return;

  const body = csv([
    ["Date", "Lecture", "Level", "Responses", ...CRITERIA.map((c) => c.label)],
    ...rows.map((r) => [
      r.heldOn.toISOString().slice(0, 10),
      r.title,
      LEVEL_LABELS[r.level],
      r.n,
      ...CRITERIA.map((c) => (r as Record<string, unknown>)[c.key] as string),
    ]),
  ]);

  // Keep a single summary sheet per trainer folder, found by name.
  const name = `00 — ${trainer.name} — Summary`;
  const existing = await d.files.list({
    q: `'${folderId}' in parents and name = '${name.replaceAll("'", "\\'")}' and trashed = false`,
    fields: "files(id)",
  });
  await upsertSheet(d, { fileId: existing.data.files?.[0]?.id ?? null, folderId, name, body });
}

/**
 * Pushes every lecture that has new reviews since its last sync (and enough
 * reviews to stay anonymous) into its trainer's Drive folder as a Google Sheet,
 * then refreshes that trainer's summary sheet.
 */
export async function syncToDrive() {
  if (!driveConfigured()) throw new Error("Google Drive is not configured");
  const d = drive();

  const pending = await db
    .select({ lecture: lectures, trainer: trainers })
    .from(lectures)
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .where(
      sql`exists (select 1 from ${reviews} where ${reviews.lectureId} = ${lectures.id}
        and (${lectures.driveSyncedAt} is null or ${reviews.createdOn} >= date_trunc('day', ${lectures.driveSyncedAt})))`,
    );

  const touched = new Map<string, { trainer: Trainer; folderId: string }>();
  let synced = 0;
  let skipped = 0;

  for (const { lecture, trainer } of pending) {
    const rows = await db.select().from(reviews).where(eq(reviews.lectureId, lecture.id));
    if (rows.length < MIN_REVIEWS_FOR_EXPORT) {
      skipped++;
      continue;
    }
    const folderId = touched.get(trainer.id)?.folderId ?? (await ensureTrainerFolder(d, trainer));
    touched.set(trainer.id, { trainer: { ...trainer, driveFolderId: folderId }, folderId });

    const fileId = await upsertSheet(d, {
      fileId: lecture.driveFileId,
      folderId,
      name: `${lecture.heldOn.toISOString().slice(0, 10)} — ${lecture.title}`,
      body: lectureSheet(lecture, rows),
    });
    await db.update(lectures).set({ driveFileId: fileId, driveSyncedAt: new Date() }).where(eq(lectures.id, lecture.id));
    synced++;
  }

  for (const { trainer, folderId } of touched.values()) {
    await syncTrainerSummary(d, trainer, folderId);
  }
  const shared = await shareTrainerFolders(d);

  return { synced, skipped, trainers: touched.size, shared };
}

