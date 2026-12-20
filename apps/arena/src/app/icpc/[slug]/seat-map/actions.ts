"use server";

import { and, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import {
  checkSeatAssignableInBlueprints,
  labBlueprintsKvKey,
  normalizeSeatKey,
  parseLabBlueprints,
  validateLabBlueprints,
  type LabBlueprint,
  type SeatMapTemplateMeta,
} from "@/lib/icpc-seat-map";
import { copyTemplateToContest, saveSeatMapTemplate } from "@/lib/icpc-seat-map-store";
import { getKv, setKv } from "@/lib/kv";

type SeatMapActionResult = { ok: true; message: string } | { ok: false; error: string };

const SEAT_LOCK_NS = 73420;

export async function saveLabBlueprintsAction(
  slug: string,
  blueprints: LabBlueprint[],
): Promise<SeatMapActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const validated = validateLabBlueprints(blueprints);
  if (!validated.ok) return { ok: false, error: validated.error };

  const kvKey = labBlueprintsKvKey(contest.id);
  const prevBlueprints = parseLabBlueprints(await getKv(kvKey));

  // Build lab/seat rename maps by stable ID so renaming a lab or seat cascades to seated teams
  const nextLabById = new Map(validated.blueprints.map((l) => [l.id, l]));
  const labRenameByOldNorm = new Map<string, string>();
  const seatRenameByOldKey = new Map<string, { lab: string; seat: string }>();

  for (const oldLab of prevBlueprints) {
    const newLab = nextLabById.get(oldLab.id);
    if (!newLab) continue;
    const oldNormLab = normalizeSeatKey(oldLab.name);
    if (oldNormLab !== normalizeSeatKey(newLab.name)) {
      labRenameByOldNorm.set(oldNormLab, newLab.name);
    }
    const nextSeatById = new Map(newLab.seats.filter((s) => s.kind === "seat").map((s) => [s.id, s]));
    for (const oldSeat of oldLab.seats) {
      if (oldSeat.kind !== "seat") continue;
      const newSeat = nextSeatById.get(oldSeat.id);
      if (!newSeat) continue;
      const oldNormSeat = normalizeSeatKey(oldSeat.label);
      if (oldNormLab !== normalizeSeatKey(newLab.name) || oldNormSeat !== normalizeSeatKey(newSeat.label)) {
        seatRenameByOldKey.set(`${oldNormLab}\0${oldNormSeat}`, {
          lab: newLab.name,
          seat: newSeat.label,
        });
      }
    }
  }

  await setKv(kvKey, JSON.stringify(validated.blueprints));

  if (labRenameByOldNorm.size > 0 || seatRenameByOldKey.size > 0) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEAT_LOCK_NS}, hashtext(${contest.id}))`);
      const existingTeams = await tx
        .select({ id: icpcTeams.id, lab: icpcTeams.lab, seat: icpcTeams.seat })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contest.id));

      for (const team of existingTeams) {
        if (!team.lab) continue;
        const normLab = normalizeSeatKey(team.lab);
        const normSeat = normalizeSeatKey(team.seat);
        const seatMatch = team.seat ? seatRenameByOldKey.get(`${normLab}\0${normSeat}`) : undefined;
        const renamedLab = labRenameByOldNorm.get(normLab);

        const nextLab = seatMatch?.lab ?? renamedLab ?? team.lab;
        const nextSeat = seatMatch?.seat ?? team.seat;
        if (nextLab !== team.lab || nextSeat !== team.seat) {
          await tx
            .update(icpcTeams)
            .set({ lab: nextLab, seat: nextSeat })
            .where(and(eq(icpcTeams.id, team.id), eq(icpcTeams.contestId, contest.id)));
        }
      }
    });
  }

  revalidatePath(`/icpc/${slug}/seat-map`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/balloons`);
  return { ok: true, message: "Lab blueprints saved." };
}

/**
 * Assign a team to a physical (lab, seat) — or unseat when either lab or seat is empty.
 * If another team already occupies the target (lab, seat), swaps their seats atomically!
 */
export async function assignTeamToSeatAction(
  slug: string,
  teamId: string,
  labName: string | null,
  seatLabel: string | null,
): Promise<SeatMapActionResult> {
  if (!UUID_RE.test(teamId)) return { ok: false, error: "Invalid team ID." };
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const cleanLab = labName?.trim().slice(0, 60) || null;
  const cleanSeat = seatLabel?.trim().slice(0, 32) || null;
  // Enforce all-or-nothing seat assignment so teams never end up half-seated
  const hasBoth = Boolean(cleanLab && cleanSeat);
  const nextLab = hasBoth ? cleanLab : null;
  const nextSeat = hasBoth ? cleanSeat : null;

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEAT_LOCK_NS}, hashtext(${contest.id}))`);

    const [movingTeam] = await tx
      .select({ id: icpcTeams.id, lab: icpcTeams.lab, seat: icpcTeams.seat, name: icpcTeams.name })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    if (!movingTeam) return { ok: false as const, error: "Team not found." };

    if (nextLab && nextSeat) {
      const savedBlueprints = parseLabBlueprints(await getKv(labBlueprintsKvKey(contest.id)));
      const assignable = checkSeatAssignableInBlueprints(savedBlueprints, nextLab, nextSeat);
      if (!assignable.ok) return assignable;

      const [occupant] = await tx
        .select({ id: icpcTeams.id })
        .from(icpcTeams)
        .where(
          and(
            eq(icpcTeams.contestId, contest.id),
            ne(icpcTeams.id, teamId),
            sql`lower(btrim(coalesce(${icpcTeams.lab}, ''))) = ${normalizeSeatKey(nextLab)}`,
            sql`lower(btrim(coalesce(${icpcTeams.seat}, ''))) = ${normalizeSeatKey(nextSeat)}`,
          ),
        )
        .limit(1);

      if (occupant) {
        // Swap occupant into movingTeam's previous seat (or unseat if movingTeam was unseated)
        const prevHasBoth = Boolean(movingTeam.lab && movingTeam.seat);
        await tx
          .update(icpcTeams)
          .set({
            lab: prevHasBoth ? movingTeam.lab : null,
            seat: prevHasBoth ? movingTeam.seat : null,
          })
          .where(and(eq(icpcTeams.id, occupant.id), eq(icpcTeams.contestId, contest.id)));
      }
    }

    await tx
      .update(icpcTeams)
      .set({ lab: nextLab, seat: nextSeat })
      .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)));

    return {
      ok: true as const,
      message:
        nextLab && nextSeat
          ? `Seated ${movingTeam.name} at ${nextLab} · ${nextSeat}.`
          : `Unseated ${movingTeam.name}.`,
    };
  });

  if (!outcome.ok) return outcome;
  revalidatePath(`/icpc/${slug}/seat-map`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/balloons`);
  return outcome;
}

export async function bulkAssignSeatsAction(
  slug: string,
  assignments: Array<{ teamId: string; lab: string; seat: string }>,
): Promise<SeatMapActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!Array.isArray(assignments) || assignments.length === 0) {
    return { ok: false, error: "No seat assignments provided." };
  }
  if (assignments.length > 400) {
    return { ok: false, error: "Too many assignments in a single batch." };
  }

  let applied = 0;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEAT_LOCK_NS}, hashtext(${contest.id}))`);

    const savedBlueprints = parseLabBlueprints(await getKv(labBlueprintsKvKey(contest.id)));
    const currentTeams = await tx
      .select({ id: icpcTeams.id, lab: icpcTeams.lab, seat: icpcTeams.seat })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id));

    const validTeamIds = new Set(currentTeams.map((t) => t.id));
    const occupiedSeats = new Set<string>();
    const assignedTeamsInBatch = new Set<string>();

    for (const t of currentTeams) {
      if (t.lab && t.seat) {
        occupiedSeats.add(`${normalizeSeatKey(t.lab)}\0${normalizeSeatKey(t.seat)}`);
      }
    }

    for (const a of assignments) {
      if (!a || !UUID_RE.test(a.teamId) || !validTeamIds.has(a.teamId)) continue;
      if (assignedTeamsInBatch.has(a.teamId)) continue;
      const lab = a.lab?.trim().slice(0, 60);
      const seat = a.seat?.trim().slice(0, 32);
      if (!lab || !seat) continue;
      if (!checkSeatAssignableInBlueprints(savedBlueprints, lab, seat).ok) continue;
      const seatKey = `${normalizeSeatKey(lab)}\0${normalizeSeatKey(seat)}`;
      if (occupiedSeats.has(seatKey)) continue;

      const res = await tx
        .update(icpcTeams)
        .set({ lab, seat })
        .where(and(eq(icpcTeams.id, a.teamId), eq(icpcTeams.contestId, contest.id)))
        .returning({ id: icpcTeams.id });
      if (res.length > 0) {
        occupiedSeats.add(seatKey);
        assignedTeamsInBatch.add(a.teamId);
        applied++;
      }
    }
  });

  revalidatePath(`/icpc/${slug}/seat-map`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/balloons`);
  return { ok: true, message: `Auto-seated ${applied} team${applied === 1 ? "" : "s"}.` };
}

/** Attach/copy a reusable seat map template onto this contest (overwrites the contest's blueprint). */
export async function applySeatMapTemplateToContestAction(
  slug: string,
  templateId: string,
): Promise<
  | { ok: true; message: string; blueprints: LabBlueprint[] }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const res = await copyTemplateToContest(templateId, contest.id);
  if (!res.ok) return res;

  revalidatePath(`/icpc/${slug}/seat-map`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/balloons`);
  return {
    ok: true,
    message: `Applied seat map "${res.meta.name}" (${res.meta.labCount} lab${res.meta.labCount === 1 ? "" : "s"}, ${res.meta.totalPcs} PCs).`,
    blueprints: res.blueprints,
  };
}

/** Save this contest's current seat map blueprints into the reusable template library. */
export async function saveContestMapAsTemplateAction(
  slug: string,
  name: string,
  description: string,
  blueprints: LabBlueprint[],
): Promise<
  | { ok: true; message: string; meta: SeatMapTemplateMeta }
  | { ok: false; error: string }
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "You need global icpc.manage permission to save reusable seat map templates." };
  }

  const saved = await saveSeatMapTemplate({ name, description, blueprints });
  if (!saved.ok) return saved;

  revalidatePath("/icpc");
  revalidatePath(`/icpc/${slug}/seat-map`);
  return {
    ok: true,
    message: `Saved "${saved.meta.name}" to reusable Seat Maps.`,
    meta: saved.meta,
  };
}

