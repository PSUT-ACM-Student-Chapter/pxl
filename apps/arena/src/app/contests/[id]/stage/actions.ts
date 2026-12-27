"use server";

import { revalidatePath } from "next/cache";
import { logAdmin } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import {
  canManageStageContest,
  featureKeyForStageKind,
  rerollStageDrawSeed,
  resolveStageContestRef,
  saveStageCustomSlides,
  setStageRevealCount,
} from "@/lib/stage-mode";
import type { StageCustomSlide } from "@/lib/stage-mode-rules";

type StageActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function authorizeStageMutation(contestId: string) {
  const user = await requireUser();
  const ref = await resolveStageContestRef(contestId, { fresh: true });
  if (!ref) return { ok: false as const, error: "Contest not found." };

  const write = await guardFeatureWrite(featureKeyForStageKind(ref.kind));
  if (!write.ok) return { ok: false as const, error: write.error };

  const allowed = await canManageStageContest(ref, user);
  if (!allowed) {
    return { ok: false as const, error: "Only contest organizers can edit Stage Mode." };
  }
  return { ok: true as const, ref, user };
}

export async function saveStageSlidesAction(
  contestId: string,
  slides: StageCustomSlide[],
): Promise<StageActionResult<{ slides: StageCustomSlide[] }>> {
  const auth = await authorizeStageMutation(contestId);
  if (!auth.ok) return auth;

  const saved = await saveStageCustomSlides(auth.ref, auth.user.id, slides);
  if (auth.user.isAdmin) {
    await logAdmin(auth.user, "stage.slides.save", auth.ref.id, `${auth.ref.kind} slides=${saved.length}`);
  }
  revalidatePath(`/contests/${auth.ref.id}/stage`);
  return { ok: true, slides: saved };
}

export async function setStageRevealAction(
  contestId: string,
  revealCount: number,
  maxCards: number,
): Promise<StageActionResult<{ drawRevealCount: number }>> {
  const auth = await authorizeStageMutation(contestId);
  if (!auth.ok) return auth;

  const savedCount = await setStageRevealCount(auth.ref, auth.user.id, revealCount, maxCards);
  return { ok: true, drawRevealCount: savedCount };
}

export async function rerollStageSeedAction(
  contestId: string,
): Promise<StageActionResult<{ drawSeed: string }>> {
  const auth = await authorizeStageMutation(contestId);
  if (!auth.ok) return auth;

  const res = await rerollStageDrawSeed(auth.ref, auth.user.id);
  if (!res.ok) return res;
  if (auth.user.isAdmin) {
    await logAdmin(auth.user, "stage.draw.reroll", auth.ref.id, auth.ref.kind);
  }
  revalidatePath(`/contests/${auth.ref.id}/stage`);
  return { ok: true, drawSeed: res.drawSeed };
}
