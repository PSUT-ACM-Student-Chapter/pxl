"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, users } from "@/db";
import { currentUser, isTestUser, requireDeveloper, restoreReturnSession, startTestSession } from "@/lib/auth";
import {
  clearTestReactions,
  createTestAccount,
  deleteTestGroup,
  type LiveMutation,
  mutateTestAccount,
  purgeExpiredTestAccounts,
} from "@/lib/test-accounts";
import { parseTestConfig } from "@/lib/test-presets";

export type TestActionState = { error?: string; ok?: string } | undefined;

const uuid = z.string().uuid();
const devQuickLoginAllowed = () => process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "1";

async function requireTestManager() {
  if (devQuickLoginAllowed()) {
    const me = await currentUser();
    if (!me) return null;
  }
  return requireDeveloper();
}

/** Create a customized ephemeral test account and optionally sign straight into it. */
export async function createTestAccountAction(_prev: TestActionState, form: FormData): Promise<TestActionState> {
  await requireTestManager();
  const config = parseTestConfig(form);
  const switchNow = form.get("switchNow") !== "0";

  let created;
  try {
    created = await createTestAccount(config);
  } catch (e) {
    return { error: (e as Error).message };
  }

  revalidatePath("/", "layout");
  if (switchNow) {
    await startTestSession(created);
    redirect("/");
  }
  return { ok: `Created test account ${created.cfHandle ?? created.email}.` };
}

/** Switch into an existing active test account (stashes the real session in a return cookie). */
export async function switchToTestAccount(form: FormData) {
  await requireDeveloper();
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return;
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id.data), isNotNull(users.testExpiresAt)));
  if (!target || (target.testExpiresAt && target.testExpiresAt <= new Date())) return;
  await startTestSession(target);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Delete a test account group immediately (primary + companions + sandboxed lectures + reactions). */
export async function deleteTestAccountAction(form: FormData) {
  const me = await currentUser();
  if (!me) redirect("/login");
  const groupId = uuid.safeParse(form.get("groupId"));
  if (!groupId.success) return;
  const isSelf = isTestUser(me) && (me.testGroupId ?? me.id) === groupId.data;
  if (!isSelf && !me.isAdmin && !me.isDeveloper) redirect("/");

  await deleteTestGroup(groupId.data);
  if (isSelf) {
    const restored = await restoreReturnSession();
    revalidatePath("/", "layout");
    redirect(restored ? "/admin?section=system&tab=test-accounts" : "/login");
  }
  revalidatePath("/admin");
}

/** Purge all expired test accounts immediately. */
export async function purgeExpiredAction(): Promise<TestActionState> {
  await requireDeveloper();
  const n = await purgeExpiredTestAccounts();
  revalidatePath("/admin");
  return { ok: n ? `Purged ${n} expired test account(s).` : "No expired test accounts found." };
}

/** Return from a test account back to the stashed real session. */
export async function returnFromTestAccount() {
  const restored = await restoreReturnSession();
  revalidatePath("/", "layout");
  redirect(restored ? "/admin?section=system&tab=test-accounts" : "/login");
}

const MUTATIONS = new Set<LiveMutation>([
  "add-solves",
  "bump-rating",
  "drop-rating",
  "add-gp",
  "add-lecture",
  "add-assignment",
  "toggle-admin",
  "toggle-cf",
  "extend-ttl",
]);

/** Run a live test-data mutation on the currently signed-in test account. */
export async function runLiveMutation(_prev: TestActionState, form: FormData): Promise<TestActionState> {
  const me = await currentUser();
  if (!me || !isTestUser(me)) return { error: "Only available while signed into a test account." };
  const raw = String(form.get("mutation") ?? "") as LiveMutation;
  if (!MUTATIONS.has(raw)) return { error: "Unknown test mutation." };
  try {
    const msg = await mutateTestAccount(me, raw);
    revalidatePath("/", "layout");
    return { ok: msg };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Clear the intercepted test reactions feed for the active test group. */
export async function clearReactionsAction() {
  const me = await currentUser();
  if (!me || !isTestUser(me)) return;
  await clearTestReactions(me.testGroupId ?? me.id);
  revalidatePath("/", "layout");
}
