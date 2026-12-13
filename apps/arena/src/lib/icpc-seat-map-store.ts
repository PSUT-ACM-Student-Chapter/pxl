import "server-only";
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, kv } from "@/db";
import { getKv, setKv } from "@/lib/kv";
import {
  buildDefaultTemplateBlueprints,
  isValidSeatMapTemplateId,
  labBlueprintsKvKey,
  MAX_SEAT_MAP_TEMPLATES,
  MAX_TEMPLATE_NAME_CHARS,
  parseLabBlueprints,
  parseSeatMapTemplateIndex,
  sanitizeTemplateDescription,
  sanitizeTemplateName,
  SEAT_MAP_TEMPLATES_INDEX_KEY,
  seatMapTemplateKvKey,
  summarizeBlueprintSet,
  validateLabBlueprints,
  type LabBlueprint,
  type SeatMapTemplateMeta,
} from "./icpc-seat-map";

// Dedicated advisory lock namespace for seat-map template index mutations.
const TEMPLATE_INDEX_LOCK_NS = 718_241;

function generateTemplateId(): string {
  return `tpl_${randomBytes(6).toString("hex")}`;
}

export async function listSeatMapTemplates(): Promise<SeatMapTemplateMeta[]> {
  const raw = await getKv(SEAT_MAP_TEMPLATES_INDEX_KEY);
  return parseSeatMapTemplateIndex(raw).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getSeatMapTemplate(
  templateId: string,
): Promise<{ meta: SeatMapTemplateMeta; blueprints: LabBlueprint[] } | null> {
  if (!isValidSeatMapTemplateId(templateId)) return null;
  const [rawIndex, rawBlueprints] = await Promise.all([
    getKv(SEAT_MAP_TEMPLATES_INDEX_KEY),
    getKv(seatMapTemplateKvKey(templateId)),
  ]);
  const index = parseSeatMapTemplateIndex(rawIndex);
  const meta = index.find((t) => t.id === templateId);
  if (!meta) return null;
  const parsed = parseLabBlueprints(rawBlueprints);
  const blueprints = parsed.length > 0 ? parsed : buildDefaultTemplateBlueprints();
  return { meta, blueprints };
}

export type SaveTemplateResult =
  | { ok: true; meta: SeatMapTemplateMeta; blueprints: LabBlueprint[] }
  | { ok: false; error: string };

/** Create a new reusable seat map template or update an existing one atomically. */
export async function saveSeatMapTemplate(input: {
  id?: string;
  name: string;
  description?: string;
  blueprints: unknown;
}): Promise<SaveTemplateResult> {
  const name = sanitizeTemplateName(input.name);
  if (!name) return { ok: false, error: "Seat map name is required." };
  const description = sanitizeTemplateDescription(input.description);

  const validated = validateLabBlueprints(input.blueprints);
  if (!validated.ok) return { ok: false, error: validated.error };
  if (validated.blueprints.length === 0) {
    return { ok: false, error: "Seat map must include at least one lab." };
  }

  const isUpdate = Boolean(input.id);
  if (isUpdate && !isValidSeatMapTemplateId(input.id)) {
    return { ok: false, error: "Invalid seat map template ID." };
  }

  const summary = summarizeBlueprintSet(validated.blueprints);
  const nowIso = new Date().toISOString();

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${TEMPLATE_INDEX_LOCK_NS}, 1)`);

    const [indexRow] = await tx
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, SEAT_MAP_TEMPLATES_INDEX_KEY));
    const currentIndex = parseSeatMapTemplateIndex(indexRow?.value);

    let targetId = input.id;
    if (targetId) {
      if (!currentIndex.some((t) => t.id === targetId)) {
        return { ok: false as const, error: "Seat map template not found." };
      }
    } else {
      if (currentIndex.length >= MAX_SEAT_MAP_TEMPLATES) {
        return {
          ok: false as const,
          error: `Maximum of ${MAX_SEAT_MAP_TEMPLATES} reusable seat maps reached. Delete an unused one first.`,
        };
      }
      targetId = generateTemplateId();
    }

    const meta: SeatMapTemplateMeta = {
      id: targetId,
      name,
      description,
      labCount: summary.labCount,
      totalPcs: summary.totalPcs,
      totalChairs: summary.totalChairs,
      updatedAt: nowIso,
    };

    const nextIndex = isUpdate
      ? currentIndex.map((t) => (t.id === targetId ? meta : t))
      : [meta, ...currentIndex];

    const payloadKey = seatMapTemplateKvKey(targetId);
    const payloadValue = JSON.stringify(validated.blueprints);
    const indexValue = JSON.stringify(nextIndex);
    const now = new Date();

    await tx
      .insert(kv)
      .values({ key: payloadKey, value: payloadValue, updatedAt: now })
      .onConflictDoUpdate({ target: kv.key, set: { value: payloadValue, updatedAt: now } });

    await tx
      .insert(kv)
      .values({ key: SEAT_MAP_TEMPLATES_INDEX_KEY, value: indexValue, updatedAt: now })
      .onConflictDoUpdate({ target: kv.key, set: { value: indexValue, updatedAt: now } });

    return { ok: true as const, meta, blueprints: validated.blueprints };
  });
}

export async function duplicateSeatMapTemplate(
  sourceTemplateId: string,
): Promise<SaveTemplateResult> {
  if (!isValidSeatMapTemplateId(sourceTemplateId)) {
    return { ok: false, error: "Invalid seat map template ID." };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${TEMPLATE_INDEX_LOCK_NS}, 1)`);

    const [indexRow] = await tx
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, SEAT_MAP_TEMPLATES_INDEX_KEY));
    const currentIndex = parseSeatMapTemplateIndex(indexRow?.value);
    const sourceMeta = currentIndex.find((t) => t.id === sourceTemplateId);
    if (!sourceMeta) return { ok: false as const, error: "Seat map template not found." };

    if (currentIndex.length >= MAX_SEAT_MAP_TEMPLATES) {
      return {
        ok: false as const,
        error: `Maximum of ${MAX_SEAT_MAP_TEMPLATES} reusable seat maps reached. Delete an unused one first.`,
      };
    }

    const [payloadRow] = await tx
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, seatMapTemplateKvKey(sourceTemplateId)));
    const parsed = parseLabBlueprints(payloadRow?.value);
    const blueprints = parsed.length > 0 ? parsed : buildDefaultTemplateBlueprints();
    const summary = summarizeBlueprintSet(blueprints);

    const copySuffix = " (Copy)";
    const baseName = sourceMeta.name.slice(0, MAX_TEMPLATE_NAME_CHARS - copySuffix.length).trimEnd();
    const copyName = sanitizeTemplateName(`${baseName}${copySuffix}`);
    const newId = generateTemplateId();
    const now = new Date();
    const meta: SeatMapTemplateMeta = {
      id: newId,
      name: copyName,
      description: sourceMeta.description,
      labCount: summary.labCount,
      totalPcs: summary.totalPcs,
      totalChairs: summary.totalChairs,
      updatedAt: now.toISOString(),
    };

    const nextIndex = [meta, ...currentIndex];
    const payloadValue = JSON.stringify(blueprints);
    const indexValue = JSON.stringify(nextIndex);

    await tx
      .insert(kv)
      .values({ key: seatMapTemplateKvKey(newId), value: payloadValue, updatedAt: now })
      .onConflictDoUpdate({ target: kv.key, set: { value: payloadValue, updatedAt: now } });

    await tx
      .insert(kv)
      .values({ key: SEAT_MAP_TEMPLATES_INDEX_KEY, value: indexValue, updatedAt: now })
      .onConflictDoUpdate({ target: kv.key, set: { value: indexValue, updatedAt: now } });

    return { ok: true as const, meta, blueprints };
  });
}

export async function deleteSeatMapTemplate(
  templateId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isValidSeatMapTemplateId(templateId)) {
    return { ok: false, error: "Invalid seat map template ID." };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${TEMPLATE_INDEX_LOCK_NS}, 1)`);

    const [indexRow] = await tx
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, SEAT_MAP_TEMPLATES_INDEX_KEY));
    const currentIndex = parseSeatMapTemplateIndex(indexRow?.value);
    const nextIndex = currentIndex.filter((t) => t.id !== templateId);
    if (nextIndex.length === currentIndex.length) {
      return { ok: false as const, error: "Seat map template not found." };
    }

    const indexValue = JSON.stringify(nextIndex);
    const now = new Date();
    await tx
      .insert(kv)
      .values({ key: SEAT_MAP_TEMPLATES_INDEX_KEY, value: indexValue, updatedAt: now })
      .onConflictDoUpdate({ target: kv.key, set: { value: indexValue, updatedAt: now } });

    await tx.delete(kv).where(eq(kv.key, seatMapTemplateKvKey(templateId)));
    return { ok: true as const };
  });
}

/** Copy a reusable seat map template's blueprints into a specific contest. */
export async function copyTemplateToContest(
  templateId: string,
  contestId: string,
): Promise<{ ok: true; meta: SeatMapTemplateMeta; blueprints: LabBlueprint[] } | { ok: false; error: string }> {
  const tpl = await getSeatMapTemplate(templateId);
  if (!tpl) return { ok: false, error: "Seat map template not found." };
  await setKv(labBlueprintsKvKey(contestId), JSON.stringify(tpl.blueprints));
  return { ok: true, meta: tpl.meta, blueprints: tpl.blueprints };
}
