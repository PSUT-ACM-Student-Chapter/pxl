import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db, duels, users } from "@/db";
import { evaluateBadges } from "./badges";
import { answerStillHere } from "./coach-sessions";
import { COLOR, type Embed, linkButton, md, SITE, stamp } from "./discord";
import {
  buildDuelHostModal,
  formatBlindDuelPendingMessage,
  formatBlindDuelStartedMessage,
  formatDirectDuelEmbed,
  formatDuelClosedMessage,
  normalizeDuelDuration,
  parseDuelHostModalFields,
  parseDuelHostModalId,
} from "./discord-duel-ui";
import { extractModalFields, type ModalPayload, type ModalSubmitRow } from "./discord-ops-ui";
import { formatDuelProblemBadge, isHostBlindDuel } from "./duel-problems";
import { accept, createChallenge, createHostBlindDuel, respond } from "./duels";
import { GIT_GUD_TAGS, letterPick, matchingPositions, parsePositions, type Position, positionsLabel, positionsTag, ratingLabel, ratingRange } from "./gitgud";
import { policyForUser } from "./policy";
import { gimme } from "./practice";
import { abandonQuest, activeQuest, checkQuest, harderVersion, rerollQuest, rollHarderVersion, rollQuest, switchVersion, versionsOf } from "./quests";
import { isDoubleWeek, questGp } from "./scoring";

// The PXL bot's interactive commands: /gitgud, /gimme, /duel, and /duel-host,
// and their buttons. They call the same functions as the website, so a gitgud
// or duel started in Discord is identical on the website and vice versa.
//
// Button ids carry who may press them (e.g. "duel:accept:<duel id>"), and
// every press is checked against the presser's linked Arena account.

export type Reply = { content?: string; embeds?: Embed[]; components?: unknown[]; flags?: number; allowed_mentions?: unknown };
export type DuelHostModalResult = { ephemeral: Reply; announce?: Reply };
/** A linked Arena account (even without a CF handle, e.g. a coach hosting blind duels). */
type LinkedUser = typeof users.$inferSelect;
/** A member with a verified Codeforces handle (memberByDiscord only returns those). */
type Member = LinkedUser & { cfHandle: string };

const linkHint = "Use **/link** to connect your Discord to your PXL Arena account first.";
const cfHandleHint = "Link your Codeforces handle on PXL Arena (`/me?tab=accounts`) before playing directly.";
const problemUrl = (key: string) => {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
};
// Button emoji must be real emoji (Discord rejects the whole message otherwise), e.g. 🚩 not ⚑.
const button = (label: string, custom_id: string, style = 2, emoji?: string) => ({ type: 2, style, label, custom_id, ...(emoji ? { emoji: { name: emoji } } : {}) });
const row = (...components: unknown[]) => ({ type: 1, components });
/** The member's level for a quick roll: their rating + 100, rounded to a problem rating. */
const levelOf = (m: Member) => Math.min(3500, Math.max(800, Math.round(((m.cfRating || 800) + 100) / 100) * 100));

export async function userByDiscord(discordId: string): Promise<LinkedUser | null> {
  const [u] = await db.select().from(users).where(and(eq(users.discordId, discordId), eq(users.banned, false)));
  return u ?? null;
}

export async function memberByDiscord(discordId: string): Promise<Member | null> {
  const m = await userByDiscord(discordId);
  return m?.cfHandle ? (m as Member) : null;
}

// ---------------------------------------------------------------------------
// /gitgud
// ---------------------------------------------------------------------------

/**
 * The member's active gitgud as a card with buttons, or an offer to roll one.
 * The card is public (it names whose gitgud it is); only its owner can press
 * the buttons, anyone else gets a private note.
 */
async function questView(m: Member, note?: string, harderIndex?: string): Promise<Reply> {
  const q = await activeQuest(m.id);
  const whose = `**${md(m.cfHandle)}**'s gitgud`;
  if (!q) {
    const level = levelOf(m);
    return {
      content: `${note ? `${note}\n` : ""}${whose}: none active. Roll one at your level, or use **/gitgud rating: to: topic:** to pick (to: for a range).`,
      embeds: [],
      components: [
        row(
          // Right after a BY LETTER solve of C1: go straight on to C2.
          ...(harderIndex ? [button(`Harder version: ${harderIndex}`, `quest:next:${m.id}`, 1, "⬆️")] : []),
          button(`Roll a ${level}`, `quest:roll:${m.id}:${level}`, harderIndex ? 2 : 1, "🎲"),
          linkButton("GIT GUD", `${SITE}/gitgud`),
        ),
      ],
    };
  }
  const elapsed = (Date.now() - q.rolledAt.getTime()) / 1000;
  const gpInput = { problemRating: q.problemRating, ratingAtRoll: q.ratingAtRoll, elapsedSec: elapsed, rerolls: q.rerolls, comboBefore: q.comboBefore, doubleWeek: isDoubleWeek() };
  const gp = questGp(gpInput);
  const picks = parsePositions(q.chosenTag);
  // BY LETTER on a split problem: switch versions freely (not a reroll); GP follows the one solved. Discord fits 5 buttons a row.
  const others = picks ? (await versionsOf(q.problemKey)).filter((v) => v.key !== q.problemKey).slice(0, 5) : [];
  return {
    content: note ? `${note}\n${whose}` : whose,
    embeds: [
      {
        title: `⚑ ${q.problemKey.replace("-", "")} · ${q.problemName}`,
        url: problemUrl(q.problemKey),
        color: COLOR.signal,
        // BY LETTER and ranges hide the rating (that's the point of picking a Div. 2 D).
        description: `${picks ? `**${positionsLabel(matchingPositions(picks, q.problemKey.split("-")[1]))}**` : `Rated **${q.chosenRatingTo ? ratingLabel(q.chosenRating, q.chosenRatingTo) : q.problemRating}**`} · rolled ${stamp(q.rolledAt.getTime(), "R")}\nIf you solve it now: **+${gp.total} GP**${gp.speed > 1 ? ` (speed ×${gp.speed})` : ""}`,
        footer: { text: "Solve it on Codeforces, then press ✔. Abandoning is allowed 2 hours after rolling and resets your combo." },
      },
    ],
    components: [
      row(
        button("I solved it", `quest:solve:${m.id}`, 3, "✔️"),
        button("Reroll", `quest:reroll:${m.id}`, 2, "🔁"),
        button("Abandon", `quest:abandon:${m.id}`, 4, "✖️"),
      ),
      ...(others.length ? [row(...others.map((v) => button(`${v.index} · +${questGp({ ...gpInput, problemRating: v.rating }).total} GP`, `quest:version:${m.id}:${v.key}`, 2, "🔀")))] : []),
    ],
  };
}

const pickBoth = "For BY LETTER, pick both a **div** and a **letter**.";
/** A single BY LETTER pick as a button id segment ("div2-D"), read back with letterPick. */
const pickSegment = (picks?: Position[] | null) => (picks?.length === 1 ? `${picks[0].div}-${picks[0].letter}` : "");

/** /gitgud: public. Problems (not linked, nothing left to roll) are shown to the sender only. BY LETTER (div + letter) wins over a rating, like the website. */
export async function questCommand(discordId: string, rating?: number, topic?: string, to?: number, div?: string, letter?: string): Promise<Reply> {
  const m = await memberByDiscord(discordId);
  if (!m) return { content: linkHint, flags: 64 };
  const picks = letterPick(div, letter);
  if ((div || letter) && !picks) return { content: pickBoth, flags: 64 };
  if ((rating || picks) && !(await activeQuest(m.id))) {
    // BY LETTER ignores rating and topic: rollQuest picks by division and letter.
    let r;
    if (picks) r = await rollQuest(m, 800, positionsTag(picks));
    else {
      const range = ratingRange(rating!, to);
      r = await rollQuest(m, range.from, topic ?? null, { ratingTo: range.to });
    }
    if (!r.ok) return { content: `⚠ ${r.error}`, flags: 64 };
    return questView(m, "🎲 New gitgud rolled!");
  }
  return questView(m, rating || picks ? "You already have a gitgud: finish or abandon it first." : undefined);
}

// ---------------------------------------------------------------------------
// /gimme
// ---------------------------------------------------------------------------

/**
 * The "Another" button's id; Discord allows 100 characters, so the skipped problem is dropped if it wouldn't fit.
 * A BY LETTER pick goes last ("div2-D"), so buttons posted before it existed still read the same.
 */
function again(memberId: string, from: number, to: number, topic: string, skip: string, pick: string) {
  const id = `gimme:again:${memberId}:${from}:${to}:${topic}:${skip}:${pick}`;
  return id.length <= 100 ? id : `gimme:again:${memberId}:${from}:${to}:${topic}::${pick}`;
}

async function gimmeView(m: Member, from: number, to: number, topic: string, skip?: string, picks?: Position[] | null): Promise<Reply> {
  const pick = await gimme(m.id, { from, to, tags: topic ? [topic] : [], ban: [], positions: picks ?? undefined, skip });
  if (!pick) return { content: `Nothing unsolved matches. Try another ${picks ? "division or letter" : "rating"} or topic.`, embeds: [], components: [] };
  const segment = pickSegment(picks);
  return {
    content: "",
    embeds: [
      {
        title: `${pick.key.replace("-", "")} · ${pick.name}`,
        url: problemUrl(pick.key),
        color: COLOR.acm,
        description: `${md(pick.contest ?? "")}\n${picks ? `**${positionsLabel(picks)}** · ` : ""}Rating ${from === to ? `**${pick.rating}**` : `||${pick.rating}||`}${topic ? ` · ${md(topic)}` : ""}`,
      },
    ],
    components: [
      row(
        button("Make it my gitgud", `gimme:quest:${m.id}:${pick.key}${segment ? `:${segment}` : ""}`, 1, "🚩"),
        button("Another", again(m.id, from, to, topic, pick.key, segment), 2, "🔁"),
      ),
    ],
  };
}

/** /gimme: public. Errors (not linked, missing div/letter) are shown to the sender only. */
export async function gimmeCommand(discordId: string, rating?: number, to?: number, topic?: string, div?: string, letter?: string): Promise<Reply> {
  const m = await memberByDiscord(discordId);
  if (!m) return { content: linkHint, flags: 64 };
  const picks = letterPick(div, letter);
  if ((div || letter) && !picks) return { content: pickBoth, flags: 64 };
  // BY LETTER: any rating (the letter sets the difficulty), like the website's Gimme.
  if (picks) return gimmeView(m, 800, 3500, topic ?? "", undefined, picks);
  const from = rating ?? Math.min(3500, Math.max(800, Math.round((m.cfRating || 800) / 100) * 100));
  return gimmeView(m, from, Math.max(from, to ?? from), topic ?? "");
}

export const GIMME_TOPICS = GIT_GUD_TAGS.slice(0, 25);

// ---------------------------------------------------------------------------
// /duel & /duel-host
// ---------------------------------------------------------------------------

async function checkDuelsWritable(user: LinkedUser): Promise<string | null> {
  const policy = await policyForUser(user);
  const gate = policy.feature("duels");
  if (!gate.writable) return gate.message ?? "1v1 Duels are currently read-only.";
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function duelCommand(
  discordId: string,
  opponentDiscordId: string,
  minutes: number,
  opts: { rating?: number; problem?: string; rated?: boolean },
): Promise<Reply> {
  if (opponentDiscordId === discordId) {
    return { content: "⚠ You can't duel yourself (nice try).", flags: 64 };
  }
  const linked = await userByDiscord(discordId);
  if (!linked) return { content: linkHint, flags: 64 };
  if (!linked.cfHandle) return { content: cfHandleHint, flags: 64 };
  const blocked = await checkDuelsWritable(linked);
  if (blocked) return { content: `⚠ ${blocked}`, flags: 64 };

  const them = await memberByDiscord(opponentDiscordId);
  if (!them) return { content: "That member hasn't linked their Arena account & Codeforces handle yet (they can use /link).", flags: 64 };

  const rawProblem = opts.problem?.trim() ?? "";
  const validRating = opts.rating != null && Number.isFinite(opts.rating) ? opts.rating : undefined;
  if (!rawProblem && validRating == null) {
    return {
      content: "Pick either a **rating** (e.g. `1400`) or a **problem** (e.g. `1950C` or a Codeforces/Gym URL).",
      flags: 64,
    };
  }

  const durationMin = normalizeDuelDuration(minutes);
  const targetRating =
    validRating != null ? Math.min(3500, Math.max(800, Math.round(validRating / 100) * 100)) : undefined;
  const rated = rawProblem ? false : opts.rated !== false;
  const r = await createChallenge(linked.id, {
    opponentHandle: them.cfHandle,
    targetRating,
    durationMin,
    rated,
    problemInput: rawProblem || undefined,
  });
  if (!r.ok) return { content: `⚠ ${r.error}`, flags: 64 };

  const [created] = await db
    .select({
      targetRating: duels.targetRating,
      rated: duels.rated,
      problemKey: duels.problemKey,
      problemName: duels.problemName,
      problemRating: duels.problemRating,
      problemUrl: duels.problemUrl,
    })
    .from(duels)
    .where(eq(duels.id, r.id));

  return formatDirectDuelEmbed({
    duelId: r.id,
    siteUrl: SITE,
    challengerHandle: linked.cfHandle,
    opponentHandle: them.cfHandle,
    opponentDiscordId,
    durationMin,
    rated: created?.rated ?? rated,
    targetRating: created?.targetRating ?? targetRating ?? 1200,
    note: r.note,
    problem: created?.problemKey
      ? {
          key: created.problemKey,
          name: created.problemName,
          rating: created.problemRating,
          url: created.problemUrl,
        }
      : null,
  });
}

/** Validate host eligibility and return the private Discord modal for `/duel-host`. */
export async function duelHostModalFor(
  hostDiscordId: string,
  opts: { p1DiscordId?: string; p2DiscordId?: string; minutes?: number; rated?: boolean },
): Promise<{ modal: ModalPayload } | { error: string }> {
  if (opts.p1DiscordId && opts.p2DiscordId && opts.p1DiscordId === opts.p2DiscordId) {
    return { error: "⚠ Pick two different players for a hosted blind duel." };
  }
  if (opts.p1DiscordId === hostDiscordId || opts.p2DiscordId === hostDiscordId) {
    return { error: "⚠ You can't host a blind duel that you're playing in. Use **/duel** to challenge someone directly." };
  }

  const host = await userByDiscord(hostDiscordId);
  if (!host) return { error: linkHint };
  const blocked = await checkDuelsWritable(host);
  if (blocked) return { error: `⚠ ${blocked}` };

  return { modal: buildDuelHostModal(opts) };
}

/** Handle private modal submission for `/duel-host`, replying ephemerally to host and posting a spoiler-free channel embed. */
export async function submitDuelHostModal(
  customId: string,
  rows: ModalSubmitRow[] | undefined,
  hostDiscordId: string,
): Promise<DuelHostModalResult> {
  const meta = parseDuelHostModalId(customId);
  if (!meta) return { ephemeral: { content: "⚠ Invalid blind duel form. Run **/duel-host** again." } };

  const host = await userByDiscord(hostDiscordId);
  if (!host) return { ephemeral: { content: linkHint } };
  const blocked = await checkDuelsWritable(host);
  if (blocked) return { ephemeral: { content: `⚠ ${blocked}` } };

  const fields = parseDuelHostModalFields(extractModalFields(rows), {
    hasP1: Boolean(meta.p1DiscordId),
    hasP2: Boolean(meta.p2DiscordId),
  });
  if (!fields.ok) return { ephemeral: { content: `⚠ ${fields.error}` } };

  let player1Handle = fields.player1Handle ?? "";
  let player2Handle = fields.player2Handle ?? "";

  const prefilledIds = [meta.p1DiscordId, meta.p2DiscordId].filter((x): x is string => Boolean(x));
  if (prefilledIds.length > 0) {
    const linkedPlayers = await db
      .select({ discordId: users.discordId, cfHandle: users.cfHandle })
      .from(users)
      .where(and(inArray(users.discordId, prefilledIds), eq(users.banned, false)));
    const byDiscordId = new Map(linkedPlayers.map((u) => [u.discordId, u.cfHandle]));

    if (meta.p1DiscordId) {
      const h1 = byDiscordId.get(meta.p1DiscordId);
      if (!h1) {
        return {
          ephemeral: { content: `⚠ <@${meta.p1DiscordId}> hasn't linked their Arena account & Codeforces handle yet (they can use **/link**).` },
        };
      }
      player1Handle = h1;
    }
    if (meta.p2DiscordId) {
      const h2 = byDiscordId.get(meta.p2DiscordId);
      if (!h2) {
        return {
          ephemeral: { content: `⚠ <@${meta.p2DiscordId}> hasn't linked their Arena account & Codeforces handle yet (they can use **/link**).` },
        };
      }
      player2Handle = h2;
    }
  }

  const r = await createHostBlindDuel(host.id, {
    player1Handle,
    player2Handle,
    targetRating: fields.targetRating,
    durationMin: meta.durationMin,
    rated: meta.rated,
    problemInput: fields.problemInput,
  });
  if (!r.ok) return { ephemeral: { content: `⚠ ${r.error}` } };

  const [created] = await db.select().from(duels).where(eq(duels.id, r.id));
  if (!created) return { ephemeral: { content: "⚠ Blind duel created, but failed to load details." } };

  const playerRows = await db
    .select({ id: users.id, handle: users.cfHandle, discordId: users.discordId })
    .from(users)
    .where(inArray(users.id, [created.challengerId, created.opponentId]));
  const p1Row = playerRows.find((u) => u.id === created.challengerId);
  const p2Row = playerRows.find((u) => u.id === created.opponentId);
  const p1Handle = p1Row?.handle ?? player1Handle;
  const p2Handle = p2Row?.handle ?? player2Handle;
  const hostDisplay = host.cfHandle ? `@${host.cfHandle}` : (host.name ?? "the host");

  const privateSummary = created.problemKey
    ? `Hidden problem: **${formatDuelProblemBadge({ key: created.problemKey, rating: created.problemRating, url: created.problemUrl }).code}**${created.problemName ? ` · ${md(created.problemName)}` : ""}`
    : `Random blind **${created.targetRating}** problem`;
  const ratedNote = r.note ? `\n_${r.note}_` : meta.rated && !created.rated ? "\n_Marked unrated (only coaches & organizers can host rated blind duels)._" : "";

  return {
    ephemeral: {
      content: `🎭 Blind duel created for **${md(p1Handle)}** vs **${md(p2Handle)}**!\n${privateSummary} · **${created.durationMin} min** · ${created.rated ? "rated" : "unrated"}${ratedNote}\nOnly you can see the problem until both players accept and the 20s countdown ends.`,
      components: [row(linkButton("Open on the Arena", `${SITE}/duels/${created.id}`))],
    },
    announce: formatBlindDuelPendingMessage({
      duelId: created.id,
      siteUrl: SITE,
      p1Handle,
      p2Handle,
      hostDisplay,
      durationMin: created.durationMin,
      rated: created.rated,
      hasCustomProblem: Boolean(created.problemKey),
      targetRating: created.problemKey ? null : created.targetRating,
      ready: { a: Boolean(created.challengerAcceptedAt), b: Boolean(created.opponentAcceptedAt) },
      p1DiscordId: meta.p1DiscordId ?? p1Row?.discordId,
      p2DiscordId: meta.p2DiscordId ?? p2Row?.discordId,
      pingPlayers: true,
    }),
  };
}

/** Build a spoiler-free synced edit when a Discord duel card's buttons were clicked after the duel left `pending`. */
async function syncNonPendingDuelCard(duel: typeof duels.$inferSelect, blind: boolean): Promise<Reply> {
  if (duel.status === "active" || duel.status === "finished") {
    if (blind) {
      const people = await db
        .select({ id: users.id, handle: users.cfHandle })
        .from(users)
        .where(inArray(users.id, [duel.challengerId, duel.opponentId]));
      const byId = new Map(people.map((u) => [u.id, u.handle]));
      return formatBlindDuelStartedMessage({
        duelId: duel.id,
        siteUrl: SITE,
        p1Handle: byId.get(duel.challengerId) ?? "P1",
        p2Handle: byId.get(duel.opponentId) ?? "P2",
        startsAtMs: duel.status === "active" ? duel.startsAt?.getTime() : null,
        status: duel.status === "finished" ? "finished" : "active",
      });
    }
    return {
      content: "",
      embeds: [
        {
          title: duel.status === "finished" ? "⚔ Duel finished" : "⚔ Duel already started!",
          url: `${SITE}/duels/${duel.id}`,
          color: COLOR.phosphor,
          description: "Open the duel on the Arena to view the live status or replay.",
        },
      ],
      components: [row(linkButton("Go to the duel", `${SITE}/duels/${duel.id}`))],
    };
  }
  const label = duel.status === "declined" ? "declined" : duel.status === "cancelled" ? "cancelled" : "expired";
  return formatDuelClosedMessage({
    duelId: duel.id,
    siteUrl: SITE,
    title: blind ? `🎭 Blind duel ${label}` : `Challenge ${label}`,
  });
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

/** What a button press does: edit its message and/or reply privately to the presser. */
export type ButtonResult = { edit?: Reply; whisper?: string };

export async function pressButton(customId: string, discordId: string): Promise<ButtonResult> {
  const [kind, action, id, ...rest] = customId.split(":");
  const linked = await userByDiscord(discordId);
  if (!linked) return { whisper: linkHint };

  if (kind === "duel") {
    if ((action !== "accept" && action !== "decline" && action !== "cancel") || !id || !UUID_RE.test(id)) {
      return { whisper: "That button doesn't do anything anymore." };
    }
    const blocked = await checkDuelsWritable(linked);
    if (blocked) return { whisper: `⚠ ${blocked}` };
    const [duel] = await db.select().from(duels).where(eq(duels.id, id));
    if (!duel) return { whisper: "That duel no longer exists." };
    const blind = isHostBlindDuel(duel);

    if (action === "cancel") {
      if (blind) {
        if (linked.id !== duel.createdById) return { whisper: "Only the host can cancel this blind duel." };
      } else if (linked.id !== duel.challengerId) {
        return { whisper: "Only the challenger can cancel." };
      }
      if (duel.status !== "pending") {
        return {
          edit: await syncNonPendingDuelCard(duel, blind),
          whisper: "This challenge is no longer pending.",
        };
      }
      const ok = await respond(id, linked.id, "cancel");
      if (!ok) {
        const [latest] = await db.select().from(duels).where(eq(duels.id, id));
        return latest && latest.status !== "pending"
          ? { edit: await syncNonPendingDuelCard(latest, blind), whisper: "This challenge is no longer pending." }
          : { whisper: "This challenge is no longer pending." };
      }
      return {
        edit: formatDuelClosedMessage({
          duelId: id,
          siteUrl: SITE,
          title: blind ? "🎭 Blind duel cancelled" : "Challenge cancelled",
          description: blind ? "Cancelled by the host before starting." : undefined,
        }),
      };
    }

    if (action === "accept" || action === "decline") {
      if (!linked.cfHandle) return { whisper: cfHandleHint };
      const isPlayer = linked.id === duel.challengerId || linked.id === duel.opponentId;
      if (blind ? !isPlayer : linked.id !== duel.opponentId) {
        return {
          whisper: blind
            ? "Only the two players in this blind duel can respond."
            : "Only the challenged player can answer.",
        };
      }
      if (duel.status !== "pending") {
        return {
          edit: await syncNonPendingDuelCard(duel, blind),
          whisper: "This challenge is no longer pending.",
        };
      }
      if (action === "decline") {
        const ok = await respond(id, linked.id, "decline");
        if (!ok) {
          const [latest] = await db.select().from(duels).where(eq(duels.id, id));
          return latest && latest.status !== "pending"
            ? { edit: await syncNonPendingDuelCard(latest, blind), whisper: "This challenge is no longer pending." }
            : { whisper: "This challenge is no longer pending." };
        }
        return {
          edit: formatDuelClosedMessage({
            duelId: id,
            siteUrl: SITE,
            title: blind ? "🎭 Blind duel declined" : "Challenge declined",
            description: blind ? `Declined by **${md(linked.cfHandle)}** before starting.` : undefined,
          }),
        };
      }

      // Short-circuit duplicate Accept & Ready clicks by an already-ready player (0 DB writes / rate-limit tokens).
      if (blind) {
        const alreadyReady =
          linked.id === duel.challengerId ? Boolean(duel.challengerAcceptedAt) : Boolean(duel.opponentAcceptedAt);
        if (alreadyReady) {
          return { whisper: "✓ You're already Ready — waiting for the other player to accept." };
        }
      }

      const r = await accept(id, linked.id);
      if (!r.ok) {
        const [latest] = await db.select().from(duels).where(eq(duels.id, id));
        if (latest && latest.status !== "pending") {
          return { edit: await syncNonPendingDuelCard(latest, blind), whisper: `⚠ ${r.error}` };
        }
        return { whisper: `⚠ ${r.error}` };
      }
      const [fresh] = await db.select().from(duels).where(eq(duels.id, id));
      if (!fresh) return { whisper: "That duel no longer exists." };

      if (blind) {
        const userIds = [fresh.challengerId, fresh.opponentId, ...(fresh.createdById ? [fresh.createdById] : [])];
        const people = await db
          .select({ id: users.id, handle: users.cfHandle, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds));
        const byId = new Map(people.map((u) => [u.id, u]));
        const p1Handle = byId.get(fresh.challengerId)?.handle ?? "P1";
        const p2Handle = byId.get(fresh.opponentId)?.handle ?? "P2";

        if (r.started === false && fresh.status === "pending") {
          const host = fresh.createdById ? byId.get(fresh.createdById) : null;
          const hostDisplay = host?.handle ? `@${host.handle}` : (host?.name ?? "the host");
          return {
            edit: formatBlindDuelPendingMessage({
              duelId: id,
              siteUrl: SITE,
              p1Handle,
              p2Handle,
              hostDisplay,
              durationMin: fresh.durationMin,
              rated: fresh.rated,
              hasCustomProblem: Boolean(fresh.problemKey),
              targetRating: fresh.problemKey ? null : fresh.targetRating,
              ready: { a: Boolean(fresh.challengerAcceptedAt), b: Boolean(fresh.opponentAcceptedAt) },
              pingPlayers: false,
            }),
          };
        }

        return {
          edit: formatBlindDuelStartedMessage({
            duelId: id,
            siteUrl: SITE,
            p1Handle,
            p2Handle,
            startsAtMs: fresh.startsAt?.getTime(),
          }),
        };
      }

      const at = fresh.startsAt?.getTime();
      return {
        edit: {
          content: "",
          embeds: [
            {
              title: "⚔ Duel accepted!",
              url: `${SITE}/duels/${id}`,
              color: COLOR.phosphor,
              description: `${at ? `The problem appears ${stamp(at, "R")}. ` : ""}Open the duel on the Arena to see it, and may the fastest AC win.`,
            },
          ],
          components: [row(linkButton("Go to the duel", `${SITE}/duels/${id}`))],
        },
      };
    }
  }

  if (!linked.cfHandle) return { whisper: cfHandleHint };
  const presser: Member = linked as Member;

  if (kind === "quest" || kind === "gimme") {
    if (presser.id !== id) return { whisper: "That's someone else's. Use /gitgud or /gimme for your own." };
    if (kind === "quest" && action === "solve") {
      const r = await checkQuest(presser);
      if (!r.ok) return { edit: await questView(presser, `⚠ ${r.error}`) };
      await evaluateBadges([presser.id]).catch(() => {});
      const harder = await harderVersion(presser.id);
      return { edit: await questView(presser, `✅ Gitgud solved: **+${r.gp} GP**! Roll the next one:`, harder?.next?.index) };
    }
    if (kind === "quest" && action === "version") {
      const r = await switchVersion(presser.id, rest[0] ?? "");
      return { edit: await questView(presser, r.ok ? "🔀 Switched version." : `⚠ ${r.error}`) };
    }
    if (kind === "quest" && action === "next") {
      const r = await rollHarderVersion(presser);
      return { edit: await questView(presser, r.ok ? `⬆️ ${r.message}` : `⚠ ${r.error}`) };
    }
    if (kind === "quest" && action === "reroll") {
      const r = await rerollQuest(presser.id);
      return { edit: await questView(presser, r.ok ? "🔁 Rerolled." : `⚠ ${r.error}`) };
    }
    if (kind === "quest" && action === "abandon") {
      if (rest[0] === "no") return { edit: await questView(presser) };
      if (rest[0] !== "yes") {
        const q = await activeQuest(presser.id);
        if (!q) return { edit: await questView(presser) };
        const view = await questView(presser, "⚠ Abandon this gitgud? Your combo resets to ×1. This cannot be undone.");
        return {
          edit: {
            ...view,
            components: [
              row(
                button("Yes, abandon", `quest:abandon:${presser.id}:yes`, 4),
                button("Cancel", `quest:abandon:${presser.id}:no`, 2),
              ),
            ],
          },
        };
      }
      const r = await abandonQuest(presser.id);
      return { edit: await questView(presser, r.ok ? "Gitgud abandoned. Your combo is back to ×1." : `⚠ ${r.error}`) };
    }
    if (kind === "quest" && action === "roll") {
      const r = await rollQuest(presser, Number(rest[0]) || levelOf(presser), null);
      return { edit: await questView(presser, r.ok ? "🎲 New gitgud rolled!" : `⚠ ${r.error}`) };
    }
    if (kind === "gimme" && action === "quest") {
      // With a fixed problem, rollQuest uses that problem's own rating. A BY LETTER pick is kept, so the card hides the rating and a reroll stays at that letter.
      const [key, segment] = rest;
      const picks = segment ? letterPick(...segment.split("-")) : null;
      const r = await rollQuest(presser, levelOf(presser), picks ? positionsTag(picks) : null, { fixedKey: key });
      if (!r.ok) return { edit: { content: `⚠ ${r.error}`, embeds: [], components: [] } };
      return { edit: await questView(presser, "🚩 New gitgud from /gimme!") };
    }
    if (kind === "gimme" && action === "again") {
      const [from, to, topic, skip, segment] = rest;
      const picks = segment ? letterPick(...segment.split("-")) : null;
      return { edit: await gimmeView(presser, Number(from), Number(to), topic ?? "", skip || undefined, picks) };
    }
  }

  if (kind === "session" && action === "here") {
    const r = await answerStillHere(presser, id);
    return "ok" in r ? { edit: { content: `👍 ${r.ok} I'll check in again later.`, components: [] } } : { whisper: r.error };
  }

  return { whisper: "That button doesn't do anything anymore." };
}
