"use server";

import { revalidatePath } from "next/cache";
import { logAdmin } from "@/lib/admin";
import { requireMember, requireUser } from "@/lib/auth";
import { canUsePolygonProblems } from "@/lib/contest-policy";
import { invalidateUnifiedContestsCache } from "@/lib/contests-unified";
import {
  normalizeDeliveryMode,
  normalizeProblemSource,
  normalizeVenue,
  parseAmmanDate,
  type ContestKind,
} from "@/lib/contests-unified-rules";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import { canManageIdeContest, createContestSession } from "@/lib/ide-contest";
import { COUNTS, createMinidiv, DURATIONS, LETTERS_MODE } from "@/lib/minidiv";
import { currentPolicy, guardFeatureWrite } from "@/lib/policy";
import { canCreateTournament, createTournament } from "@/lib/tournaments";
import {
  normalizeParticipantMode,
  normalizeSeedBy,
  normalizeSeedingMode,
  type TournamentFormat,
} from "@/lib/tournament-engine";
import { createIcpcContestAction } from "../icpc/actions";

export type UnifiedCreateResult =
  | { ok: true; href: string; message?: string }
  | { ok: false; error: string };

function parseOptionalInt(raw: FormDataEntryValue | null): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Single server action backing the unified "+ New Contest" creator on `/contests`.
 * Delegates to the battle-tested creation functions for Mini Div, Tournament, and ICPC
 * while enforcing each feature's policy/capability gates, audit logging, and Amman timestamps.
 */
export async function createUnifiedContestAction(form: FormData): Promise<UnifiedCreateResult> {
  const rawKind = String(form.get("contestKind") ?? "").trim();
  if (rawKind !== "icpc" && rawKind !== "tournament" && rawKind !== "minidiv") {
    return { ok: false, error: "Choose a valid contest type." };
  }
  const kind: ContestKind = rawKind;

  const deliveryMode = normalizeDeliveryMode(
    form.get("deliveryMode"),
    kind === "icpc" ? "onsite" : "online",
  );
  const venue = normalizeVenue(form.get("venue"), deliveryMode);
  const problemSource =
    kind === "minidiv"
      ? normalizeProblemSource(form.get("problemSource"), "codeforces") === "polygon"
        ? "polygon"
        : "codeforces"
      : normalizeProblemSource(form.get("problemSource"), kind === "icpc" ? "polygon" : "codeforces");

  // ---------------- ICPC ----------------
  if (kind === "icpc") {
    const startParsed = parseAmmanDate(form.get("startsAt"));
    if (startParsed.provided && !startParsed.date) {
      return { ok: false, error: "Invalid start date or time." };
    }
    const fd = new FormData();
    for (const [k, v] of form.entries()) fd.append(k, v);
    if (startParsed.date) {
      fd.set("startsAtIso", startParsed.date.toISOString());
    }
    fd.set("deliveryMode", deliveryMode);
    if (venue) fd.set("venue", venue);
    else fd.delete("venue");
    fd.set("problemSource", problemSource);
    const res = await createIcpcContestAction(fd);
    if (!res.ok) return { ok: false, error: res.error };
    invalidateUnifiedContestsCache();
    revalidatePath("/contests");
    const slug = res.data?.slug;
    return {
      ok: true,
      href: slug ? `/icpc/${encodeURIComponent(slug)}/admin` : "/icpc",
      message: res.message,
    };
  }

  // ---------------- Tournament ----------------
  if (kind === "tournament") {
    const write = await guardFeatureWrite("tournaments");
    if (!write.ok) return { ok: false, error: write.error };
    const [user, policy] = await Promise.all([requireUser(), currentPolicy()]);
    const isStaff = policy.can("tournaments.manage");
    if (!isStaff && !(await canCreateTournament(user))) {
      return { ok: false, error: "You don't have permission to create tournaments right now." };
    }
    const title = String(form.get("title") ?? "").trim();
    if (title.length < 3 || title.length > 120) {
      return { ok: false, error: "Give the tournament a title (3–120 characters)." };
    }
    const description = String(form.get("description") ?? "").trim().slice(0, 500);
    const startParsed = parseAmmanDate(form.get("startsAt"));
    if (startParsed.provided && !startParsed.date) {
      return { ok: false, error: "Invalid start date or time." };
    }
    const regClosesParsed = parseAmmanDate(form.get("regClosesAt"));
    if (regClosesParsed.provided && !regClosesParsed.date) {
      return { ok: false, error: "Invalid registration close time." };
    }

    const format: TournamentFormat = form.get("format") === "swiss" ? "swiss" : "knockout";
    const participantMode = normalizeParticipantMode(form.get("participantMode"));
    const seedingMode = normalizeSeedingMode(form.get("seedingMode"));
    const seedBy = normalizeSeedBy(form.get("seedBy"));
    const wantsIde = form.get("ideContestMode") === "on";
    const canProctor = wantsIde ? await canManageIdeContest(user) : false;
    const ideContestMode = wantsIde && canProctor;
    const ideStrictMode = ideContestMode && form.get("ideStrictMode") === "on";

    const res = await createTournament(user.id, {
      title,
      description,
      format,
      maxPlayers: parseOptionalInt(form.get("maxPlayers")) ?? 16,
      swissRounds: parseOptionalInt(form.get("swissRounds")),
      minRating: parseOptionalInt(form.get("minRating")),
      maxRating: parseOptionalInt(form.get("maxRating")),
      allowUnrated: form.get("allowUnrated") !== "off",
      matchDurationMin: parseOptionalInt(form.get("matchDurationMin")) ?? 45,
      ratedDuels: form.get("ratedDuels") === "on",
      arenaRated: form.get("arenaRated") === "on",
      ideContestMode,
      ideStrictMode,
      cfFallback: problemSource === "codeforces" || problemSource === "mixed",
      startsAt: startParsed.date,
      regClosesAt: regClosesParsed.date,
      roundIntervalMin: parseOptionalInt(form.get("roundIntervalMin")) ?? 60,
      deliveryMode,
      venue,
      problemSource,
      participantMode,
      seedingMode,
      seedBy,
    });
    if (!res.ok) return { ok: false, error: res.error };
    if (isStaff) {
      await logAdmin(user, "tournament.create", res.id, title);
    }
    invalidateUnifiedContestsCache();
    revalidatePath("/tournaments");
    revalidatePath("/contests");
    return {
      ok: true,
      href: `/tournaments/${res.id}?tab=bank`,
      message: "Tournament created! Add problems to the bank next.",
    };
  }

  // ---------------- Mini Div ----------------
  const write = await guardFeatureWrite("minidiv");
  if (!write.ok) return { ok: false, error: write.error };
  const isPolygonMinidiv = problemSource === "polygon";
  const me = isPolygonMinidiv ? await requireUser() : await requireMember();
  if (isPolygonMinidiv && !(await canUsePolygonProblems(me))) {
    return { ok: false, error: "You don't have permission to use Polygon / Problem Vault problems in Mini Divs." };
  }

  const title = String(form.get("title") ?? "").trim();
  if (title.length < 3 || title.length > 60) {
    return { ok: false, error: "Give the Mini Div a title (3–60 characters)." };
  }
  const problemCountRaw = parseOptionalInt(form.get("problemCount")) ?? 5;
  const problemCount = (COUNTS as readonly number[]).includes(problemCountRaw) ? problemCountRaw : 5;
  const durationRaw = parseOptionalInt(form.get("durationMin")) ?? 90;
  const durationMin = (DURATIONS as readonly number[]).includes(durationRaw) ? durationRaw : 90;
  const ratingOffsetRaw = parseOptionalInt(form.get("ratingOffset")) ?? 100;
  const ratingOffset = Math.max(-300, Math.min(500, Math.round(ratingOffsetRaw / 100) * 100));
  const mode = form.get("minidivMode") === "letters" ? "letters" : "rating";
  const rawLetterDiv = String(form.get("letterDiv") ?? "any");
  const letterDiv =
    rawLetterDiv === "div1" || rawLetterDiv === "div2" || rawLetterDiv === "div3" || rawLetterDiv === "div4"
      ? rawLetterDiv
      : "any";
  const rawTag = String(form.get("tag") ?? "").trim();
  const safeTag = (GIT_GUD_TAGS as readonly string[]).includes(rawTag) ? rawTag : "";
  const letters = letterDiv === "any" ? LETTERS_MODE : `${LETTERS_MODE}:${letterDiv}`;
  const vaultProblemIds = isPolygonMinidiv
    ? form.getAll("vaultProblemId").map((v) => String(v))
    : undefined;

  const startParsed = parseAmmanDate(form.get("startsAt"));
  if (startParsed.provided && !startParsed.date) {
    return { ok: false, error: "Invalid start date or time." };
  }
  const startsAt = startParsed.date ?? new Date(Date.now() + 10 * 60_000);
  if (startsAt.getTime() < Date.now() + 60_000) {
    return { ok: false, error: "Pick a start time at least 1 minute in the future." };
  }
  if (startsAt.getTime() > Date.now() + 7 * 86400_000) {
    return { ok: false, error: "Mini Divs can be scheduled up to 7 days ahead." };
  }

  const res = await createMinidiv(me.id, {
    title,
    problemCount,
    durationMin,
    ratingOffset,
    tag: isPolygonMinidiv ? null : mode === "letters" ? letters : safeTag || null,
    startsAt,
    deliveryMode,
    venue,
    problemSource,
    vaultProblemIds,
  });
  if (!res.ok) return { ok: false, error: res.error };

  if (form.get("enableIdeContestMode") === "on" && (await canManageIdeContest(me))) {
    await createContestSession({
      title: `Mini Div: ${title}`,
      createdById: me.id,
      scope: "minidiv",
      targetMinidivId: res.id,
      strictMode: form.get("enableIdeStrictMode") === "on",
      startsAt,
      durationMinutes: durationMin,
    }).catch((e) => console.error("[contests] minidiv IDE contest mode failed", e));
  }

  invalidateUnifiedContestsCache();
  revalidatePath("/minidiv");
  revalidatePath("/contests");
  if (isPolygonMinidiv) revalidatePath("/contests/vault");
  return { ok: true, href: `/minidiv/${res.id}` };
}
