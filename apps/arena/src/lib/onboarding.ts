import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db, onboardingEvents, users } from "@/db";
import { bustTag } from "./cache";
import type { OnboardingEventKind } from "./onboarding-rules";
import { trackServer } from "./posthog-server";

export async function recordOnboardingEvent(
  userId: string,
  event: OnboardingEventKind,
  step?: 1 | 2 | 3 | null,
  meta?: Record<string, string | number | boolean | null>,
  opts?: { isTestAccount?: boolean },
): Promise<void> {
  try {
    await db.insert(onboardingEvents).values({
      userId,
      event,
      step: step ?? null,
      meta: meta ?? null,
    });
    trackServer(
      userId,
      `onboarding_${event}`,
      {
        step: step ?? undefined,
        ...(meta ?? {}),
      },
      { isTestAccount: opts?.isTestAccount },
    );
    if (event === "completed" || event === "cf_verified" || event === "discord_linked") {
      bustTag("analytics");
    }
  } catch (e) {
    console.error("[onboarding] failed to record event", event, e);
  }
}

export async function markOnboardingComplete(userId: string): Promise<void> {
  await db
    .update(users)
    .set({ onboardingCompletedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.onboardingCompletedAt)));
  bustTag("analytics");
}
