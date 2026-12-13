"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { currentUser, isTestUser, requireMember } from "@/lib/auth";
import { linkButton, postToDiscord, SITE } from "@/lib/discord";
import { tryLock, unlock } from "@/lib/kv";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { recordTestReaction } from "@/lib/test-accounts";
import { isValidCardTheme, isValidCostume } from "@/app/wrapped/_components/WrappedPxl";
import { GOAL_PLEDGES } from "@/lib/wrapped-archetypes";
import { availableShareKinds, buildDiscordShareEmbed, isWrappedShareKind } from "@/lib/wrapped-share";
import { canViewEdition, getClaimTeaser, getOrBuildPersonalWrapped, getWrappedEdition, updateWrappedPreferences } from "@/lib/wrapped";

export type WrappedActionState = { ok?: string; error?: string } | undefined;

function isValidYear(year: number): boolean {
  return Number.isInteger(year) && year >= 2020 && year <= 2040;
}

export async function saveGoalPledgeAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const pledge = String(fd.get("pledge") ?? "").trim().slice(0, 120);
  if (!isValidYear(year)) return { error: "Invalid year." };
  const [edition, policy] = await Promise.all([getWrappedEdition(year), currentPolicy()]);
  if (!canViewEdition(edition, me, policy.can("club.wrapped"))) return { error: "This Rewind edition is not available yet." };
  const valid = pledge === "" || (GOAL_PLEDGES as readonly string[]).includes(pledge) || pledge.length >= 3;
  if (!valid) return { error: "Pick a goal or type at least 3 characters." };

  await updateWrappedPreferences(year, me.id, { goalPledge: pledge || null });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return { ok: pledge ? `Saved your ${year + 1} goal pledge!` : "Cleared goal pledge." };
}

export async function toggleWrappedPublicAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const nextPublic = fd.get("isPublic") === "1";
  if (!isValidYear(year)) return { error: "Invalid year." };
  const [edition, policy] = await Promise.all([getWrappedEdition(year), currentPolicy()]);
  if (!canViewEdition(edition, me, policy.can("club.wrapped"))) return { error: "This Rewind edition is not available yet." };

  await updateWrappedPreferences(year, me.id, { isPublic: nextPublic });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return {
    ok: nextPublic
      ? "Your Rewind & Trading Card are now shareable via link!"
      : "Your Rewind is now private (only visible to you).",
  };
}

export async function refreshMyWrappedAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  if (!isValidYear(year)) return { error: "Invalid year." };
  const [edition, policy] = await Promise.all([getWrappedEdition(year), currentPolicy()]);
  if (!canViewEdition(edition, me, policy.can("club.wrapped"))) return { error: "This Rewind edition is not available yet." };

  if (!(await tryLock(`wrapped:refresh:${year}:${me.id}`, 60_000))) {
    return { error: "You just refreshed — please wait a minute before refreshing again." };
  }

  await getOrBuildPersonalWrapped(year, me.id, { forceRebuild: true, allowOnDemandCf: true });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return { ok: "Refreshed your PXL Rewind with the latest Arena & Discord data!" };
}

export async function lookupWrappedHandleAction(fd: FormData) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return;
  const year = Number(fd.get("year"));
  const raw = String(fd.get("handle") ?? "").trim().replace(/^@/, "");
  if (!isValidYear(year) || !raw) return;

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  if (!canViewEdition(edition, viewer, policy.can("club.wrapped"))) return;

  const found = await getClaimTeaser(year, raw);
  if (found?.kind === "member" && !found.hidden) {
    redirect(`/wrapped/${year}/${encodeURIComponent(found.handle)}`);
  }
  redirect(`/wrapped/${year}/claim/${encodeURIComponent(raw)}`);
}

/** Share either the full Rewind overview (with 16:9 Trading Card PNG) or a specific metric to Discord #arena. */
export async function shareWrappedToDiscordAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const rawKind = String(fd.get("kind") ?? "overview").trim();
  if (!isValidYear(year)) return { error: "Invalid year." };
  if (!isWrappedShareKind(rawKind)) return { error: "Pick a valid highlight to share." };

  const edition = await getWrappedEdition(year);
  if (!edition || edition.status !== "live") {
    return { error: "Sharing to Discord unlocks once this Rewind edition is LIVE." };
  }

  const built = await getOrBuildPersonalWrapped(year, me.id, { allowOnDemandCf: false });
  if (!built) return { error: "Your Rewind isn't ready yet." };
  if (!built.snapshot.isPublic) {
    return { error: "Your Rewind is currently Private — switch it to Shareable first before posting to Discord." };
  }

  const allowed = availableShareKinds(built.payload);
  const picked = allowed.find((o) => o.id === rawKind);
  if (!picked) return { error: "You don't have stats for that highlight yet." };

  const rawCostume = String(fd.get("costume") ?? "").trim();
  const rawTheme = String(fd.get("theme") ?? "").trim();
  const embed = buildDiscordShareEmbed(built.payload, picked.id, SITE, {
    costume: isValidCostume(rawCostume) ? rawCostume : undefined,
    theme: isValidCardTheme(rawTheme) ? rawTheme : undefined,
  });

  if (isTestUser(me)) {
    await recordTestReaction(me, "discord", "wrapped.share", `Shared ${year} Rewind (${picked.label}) to #arena`, {
      kind: picked.id,
      title: embed.title,
    });
    return { ok: `[TEST] Posted your ${picked.label} highlight to #arena!` };
  }

  const burstKey = `wrapped:discord-share-burst:${me.id}`;
  const kindKey = `wrapped:discord-share:${year}:${me.id}:${picked.id}`;
  if (!(await tryLock(burstKey, 30_000))) {
    return { error: "Easy there! Wait 30 seconds before sharing another highlight." };
  }
  if (!(await tryLock(kindKey, 6 * 3600 * 1000))) {
    await unlock(burstKey);
    return { error: `You already shared your ${picked.label} to Discord recently (6h cooldown per highlight).` };
  }

  const posted = await postToDiscord("arena", {
    embeds: [embed],
    components: [{ type: 1, components: [linkButton(`Open ${built.payload.handle}'s ${year} Rewind`, embed.url, "✦")] }],
  });

  if (!posted) {
    await Promise.all([unlock(burstKey), unlock(kindKey)]);
    return { error: "Couldn't post to Discord right now (check that PXL Bot's #arena channel is connected)." };
  }

  trackServer(
    me.id,
    "wrapped_shared",
    { year, kind: picked.id, method: "discord" },
    { isTestAccount: Boolean(me.testExpiresAt) },
  );
  return { ok: `Shared your ${picked.label} to Discord #arena!` };
}

