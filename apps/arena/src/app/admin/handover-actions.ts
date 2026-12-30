"use server";

import { and, eq, isNull, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { db, users } from "@/db";
import { logAdmin } from "@/lib/admin";
import { isTestUser } from "@/lib/auth";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import { validateHandoverSemesterInput } from "@/lib/handover-core";
import { clearJudgeAuthCache, syncJudgeAccessBestEffort } from "@/lib/judge-access";
import { requireCapability, setUserRoles } from "@/lib/policy";
import { pushPolicyToSubscribersBestEffort } from "@/lib/policy-sync";
import { allSemesters, startSemester } from "@/lib/semesters";
import { lastSyncAt, syncAll } from "@/lib/sync";
import { type ReactionKind, recordTestReaction, type TestActor } from "@/lib/test-accounts";
import { ammanDateTime } from "@/lib/track-input";

export type HandoverActionState =
  | {
      ok?: string;
      error?: string;
      changed?: boolean;
      createdSemesterName?: string;
      archivedSemesterName?: string;
    }
  | undefined;

async function testIntercept(
  actor: TestActor,
  kind: ReactionKind,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
): Promise<HandoverActionState | null> {
  if (!isTestUser(actor)) return null;
  await recordTestReaction(actor, kind, action, summary, payload);
  revalidatePath("/admin");
  return { ok: `[TEST MODE] Simulated: ${summary}`, changed: true };
}

function readStr(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Step 2: Archive the current semester (strictly additive/archive-only — never deletes history)
 * and create the new active semester. Requires both `admin.data` and `training.manage_all`
 * (or super-admin, who holds `*`).
 */
export async function handoverStartSemesterAction(
  _prev: HandoverActionState,
  form: FormData,
): Promise<HandoverActionState> {
  const { user: admin, policy } = await requireCapability("admin.data");
  if (!policy.can("training.manage_all")) {
    return { error: "You need Training Management permission (or super-admin) to start a new semester." };
  }

  const existing = await allSemesters();
  const checked = validateHandoverSemesterInput({
    name: readStr(form, "name"),
    starts: readStr(form, "starts"),
    confirm: readStr(form, "confirm"),
    existingSlugs: existing.map((s) => s.slug),
  });
  if (!checked.ok) return { error: checked.error };

  const startsAt = ammanDateTime(`${checked.starts}T00:00`);
  if (!startsAt) return { error: "Pick a valid start date." };

  const copyTrainers = form.get("copyTrainers") === "on";
  const copyHeads = form.get("copyHeads") === "on";

  const sim = await testIntercept(
    admin,
    "admin",
    "handover.semester.start",
    `Start new semester "${checked.name}" (${checked.starts})`,
    { name: checked.name, starts: checked.starts, copyTrainers, copyHeads },
  );
  if (sim) {
    return { ...sim, createdSemesterName: checked.name };
  }

  const res = await startSemester({
    name: checked.name,
    startsAt,
    copyTrainers,
    copyHeads,
  });
  if (!res.ok) return { error: res.error };

  await logAdmin(
    admin,
    "semester.start",
    res.semester.name,
    `via handover wizard after ${res.previous.name} (copyTrainers=${copyTrainers}, copyHeads=${copyHeads})`,
  );
  revalidatePath("/", "layout");
  return {
    ok: `${res.semester.name} is now active! ${res.previous.name} is preserved read-only in the archive.`,
    createdSemesterName: res.semester.name,
    archivedSemesterName: res.previous.name,
  };
}

/**
 * Step 3: Assign or update an incoming/outgoing officer's `@pxl/policy` roles by user ID, handle, or email
 * without touching raw policy JSON. Enforces super-admin protection and self-demotion guard via `setUserRoles`.
 */
export async function handoverAssignRolesAction(
  _prev: HandoverActionState,
  form: FormData,
): Promise<HandoverActionState> {
  const { user: admin, policy } = await requireCapability("admin.members.roles");

  const rawIdentifier = readStr(form, "identifier");
  const rawUserId = readStr(form, "userId");
  const nextSlugs = form
    .getAll("roles")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());

  let target: { id: string; email: string; cfHandle: string | null; name: string } | undefined;
  if (rawUserId && /^[0-9a-f-]{36}$/i.test(rawUserId)) {
    [target] = await db
      .select({ id: users.id, email: users.email, cfHandle: users.cfHandle, name: users.name })
      .from(users)
      .where(and(eq(users.id, rawUserId), isNull(users.testExpiresAt)))
      .limit(1);
  } else if (rawIdentifier) {
    const clean = rawIdentifier.replace(/^@+/, "").trim().toLowerCase();
    [target] = await db
      .select({ id: users.id, email: users.email, cfHandle: users.cfHandle, name: users.name })
      .from(users)
      .where(and(isNull(users.testExpiresAt), or(eq(users.email, clean), eq(users.cfHandleLower, clean))))
      .limit(1);
    if (!target && !clean.includes("@")) {
      const aliased = await findMemberByHandleAlias(clean);
      if (aliased && !aliased.testExpiresAt) {
        target = { id: aliased.id, email: aliased.email, cfHandle: aliased.cfHandle, name: aliased.name };
      }
    }
  } else {
    return { error: "Enter a member's Codeforces handle or PSUT email address." };
  }

  if (!target) {
    return {
      error: "Member not found. Ask the incoming officer to sign into PXL Arena once with Google first.",
    };
  }

  const label = target.cfHandle ?? target.email;
  const sim = await testIntercept(
    admin,
    "admin",
    "handover.roles.update",
    `Update roles for ${label} (${nextSlugs.join(", ") || "no roles"})`,
    { targetUserId: target.id, nextSlugs },
  );
  if (sim) return sim;

  const res = await setUserRoles(admin.id, target.id, nextSlugs, policy.isSuper);
  if (!res.ok) return { error: res.error };

  if (res.added.length === 0 && res.removed.length === 0) {
    return { ok: `${label} already has those exact roles (no changes needed).`, changed: false };
  }

  clearJudgeAuthCache();
  const parts = [
    res.added.length ? `+${res.added.join(", +")}` : "",
    res.removed.length ? `-${res.removed.join(", -")}` : "",
  ].filter(Boolean);
  await logAdmin(admin, "member.roles", label, `${parts.join(" · ")} (via handover wizard)`);

  after(() => {
    void syncJudgeAccessBestEffort();
    void pushPolicyToSubscribersBestEffort();
  });

  revalidatePath("/admin");
  return { ok: `Updated roles for ${label}: ${parts.join(" · ")}.`, changed: true };
}

const SYNC_COOLDOWN_MS = 30_000;

/** Step 4: Trigger a safe Codeforces sync directly from the Handover Wizard (shared 30s cooldown via Postgres kv). */
export async function handoverSyncCodeforcesAction(): Promise<{
  ok: boolean;
  message: string;
}> {
  const { user: admin } = await requireCapability("admin.data");

  const sim = await testIntercept(admin, "admin", "handover.sync", "Run Codeforces sync from handover wizard");
  if (sim) return { ok: true, message: sim.ok ?? "Simulated Codeforces sync." };

  const last = await lastSyncAt();
  if (last) {
    const remainingMs = SYNC_COOLDOWN_MS - (Date.now() - last.getTime());
    if (remainingMs > 0) {
      return {
        ok: false,
        message: `Please wait ${Math.ceil(remainingMs / 1000)}s before triggering another sync.`,
      };
    }
  }

  try {
    const r = await syncAll({ daily: false });
    if (r.skipped) {
      return { ok: false, message: `Skipped: ${r.skipped}.` };
    }
    await logAdmin(admin, "sync.run", null, `${r.refreshed ?? 0}/${r.members ?? 0} members (via handover wizard)`);
    revalidatePath("/", "layout");
    const errSuffix = r.errors?.length ? ` Errors: ${r.errors.slice(0, 3).join("; ")}` : "";
    return {
      ok: !r.errors?.length,
      message: `Synced ${r.refreshed ?? 0}/${r.members ?? 0} members.${errSuffix}`,
    };
  } catch {
    return { ok: false, message: "Codeforces sync failed — try again in a moment." };
  }
}
