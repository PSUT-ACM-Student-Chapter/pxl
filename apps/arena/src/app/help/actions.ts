"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { FEEDBACK_LIMITS, submitFeedback } from "@/lib/feedback";
import { notifyAdmins } from "@/lib/notify";
import { sanitizePostHogPath } from "@/lib/posthog";
import { trackServer } from "@/lib/posthog-server";

export type HelpState = { error?: string; ok?: string } | undefined;

const input = z.object({
  kind: z.enum(["idea", "bug"]),
  title: z.string().trim().min(3, "Give it a short title.").max(FEEDBACK_LIMITS.title),
  body: z.string().trim().min(10, "Tell us a bit more (at least a sentence).").max(FEEDBACK_LIMITS.body),
  // Only a path on this site, e.g. /ide/123 (never a full URL).
  page: z
    .string()
    .trim()
    .max(200)
    .transform((p) => (/^\/[\w\-./?=&%]*$/.test(p) ? p : null)),
});

export async function sendFeedback(_prev: HelpState, form: FormData): Promise<HelpState> {
  const me = await requireUser();
  const parsed = input.safeParse({ kind: form.get("kind"), title: form.get("title") ?? "", body: form.get("body") ?? "", page: form.get("page") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  if (!(await submitFeedback(me.id, parsed.data))) return { error: `That's ${FEEDBACK_LIMITS.perDay} today already. Thanks! Send more tomorrow.` };
  const who = me.cfHandle ?? me.name;
  const { kind, title, body, page } = parsed.data;
  trackServer(
    me.id,
    "help_feedback_submitted",
    { kind, from_path: sanitizePostHogPath(page) },
    { isTestAccount: Boolean(me.testExpiresAt) },
  );
  after(async () => {
    await notifyAdmins({
      includeDevelopers: kind === "bug",
      actorId: me.id,
      title: `New /help ${kind === "bug" ? "bug report" : "idea"}: ${title}`,
      body: `From ${who}${page ? ` on ${page}` : ""}:\n${body.slice(0, 400)}`,
      url: "/admin?section=feedback",
    });
  });
  revalidatePath("/help");
  return { ok: parsed.data.kind === "bug" ? "Thanks! The bug report reached the committee." : "Thanks! Your idea reached the committee." };
}
