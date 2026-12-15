import { eq } from "drizzle-orm";
import { db, handleChecks } from "@/db";
import { requireUser } from "@/lib/auth";
import { BATCH_MIN_YEAR, batchFromStudentEmail } from "@/lib/batch";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { getNotifyConfig } from "@/lib/notify";
import { inferOnboardingPreset, parseWelcomeStep } from "@/lib/onboarding-rules";
import { sanitizeNextPath } from "@/lib/safe-next";
import { CHECK_MINUTES } from "@/lib/verify";
import { pushConfigured, vapidPublicKey } from "@/lib/web-push";
import { WelcomeWizard } from "./WelcomeClient";

export default async function WelcomePage({ searchParams }: PageProps<"/welcome">) {
  const [user, sp, nowMs] = await Promise.all([requireUser(), searchParams, serverNow()]);
  const [[check], notifyGlobal] = await Promise.all([
    db.select().from(handleChecks).where(eq(handleChecks.userId, user.id)),
    getNotifyConfig(),
  ]);

  const step = parseWelcomeStep(sp.step);
  const next = sanitizeNextPath(typeof sp.next === "string" ? sp.next : null);
  const discordBanner = typeof sp.discord === "string" ? sp.discord : null;

  const currentYear = new Date(nowMs).getFullYear();
  const years = Array.from({ length: currentYear - BATCH_MIN_YEAR + 1 }, (_, i) => currentYear - i);
  const inferredBatch = batchFromStudentEmail(user.email, currentYear);

  return (
    <WelcomeWizard
      step={step}
      next={next}
      discordBanner={discordBanner}
      user={{
        name: user.name,
        email: user.email,
        cfHandle: user.cfHandle,
        cfRating: user.cfRating,
        discordId: user.discordId,
        cfApiKeyConnected: Boolean(user.cfApiKeyEnc),
        batch: user.batch,
        inferredBatch,
        hidden: user.hidden,
        initialPreset: inferOnboardingPreset(user.notifyPrefs),
      }}
      check={
        check
          ? {
              handle: check.handle,
              contestId: check.contestId,
              problemIndex: check.problemIndex,
              problemName: check.problemName,
              problemUrl: problemUrl(`${check.contestId}-${check.problemIndex}`),
              expiresLabel: check.expiresAt.toLocaleTimeString("en-GB", {
                timeZone: "Asia/Amman",
                hour: "2-digit",
                minute: "2-digit",
              }),
              live: check.expiresAt.getTime() > nowMs,
            }
          : null
      }
      checkMinutes={CHECK_MINUTES}
      discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
      vapidKey={pushConfigured() ? vapidPublicKey() : null}
      years={years}
    />
  );
}
