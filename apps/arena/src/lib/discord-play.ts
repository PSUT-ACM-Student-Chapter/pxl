import "server-only";
import { and, eq } from "drizzle-orm";
import { db, duels, users } from "@/db";
import { evaluateBadges } from "./badges";
import { answerStillHere } from "./coach-sessions";
import { COLOR, type Embed, linkButton, md, SITE, stamp } from "./discord";
import { accept, createChallenge, respond } from "./duels";
import { GIT_GUD_TAGS, letterPick, matchingPositions, parsePositions, type Position, positionsLabel, positionsTag, ratingLabel, ratingRange } from "./gitgud";
import { gimme } from "./practice";
import { abandonQuest, activeQuest, checkQuest, harderVersion, rerollQuest, rollHarderVersion, rollQuest, switchVersion, versionsOf } from "./quests";
import { isDoubleWeek, questGp } from "./scoring";

// The PXL bot's interactive commands: /gitgud, /gimme and /duel, and their
// buttons. They call the same functions as the website, so a gitgud rolled
// in Discord is the same gitgud on /gitgud and vice versa. (Internally a
// gitgud is a "quest": the quests table, questGp, the "quest:" button ids.)
//
// Button ids carry who may press them (e.g. "duel:accept:<duel id>"), and
// every press is checked against the presser's linked Arena account.

export type Reply = { content?: string; embeds?: Embed[]; components?: unknown[]; flags?: number; allowed_mentions?: unknown };
/** A member with a verified Codeforces handle (memberByDiscord only returns those). */
type Member = typeof users.$inferSelect & { cfHandle: string };

const linkHint = "Use **/link** to connect your Discord to your PXL Arena account first.";
const problemUrl = (key: string) => {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
};
// Button emoji must be real emoji (Discord rejects the whole message otherwise), e.g. 🚩 not ⚑.
const button = (label: string, custom_id: string, style = 2, emoji?: string) => ({ type: 2, style, label, custom_id, ...(emoji ? { emoji: { name: emoji } } : {}) });
const row = (...components: unknown[]) => ({ type: 1, components });
/** The member's level for a quick roll: their rating + 100, rounded to a problem rating. */
const levelOf = (m: Member) => Math.min(3500, Math.max(800, Math.round(((m.cfRating || 800) + 100) / 100) * 100));

export async function memberByDiscord(discordId: string): Promise<Member | null> {
  const [m] = await db.select().from(users).where(and(eq(users.discordId, discordId), eq(users.banned, false)));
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

export async function gimmeCommand(discordId: string, rating?: number, to?: number, topic?: string, div?: string, letter?: string): Promise<Reply> {
  const m = await memberByDiscord(discordId);
  if (!m) return { content: linkHint };
  const picks = letterPick(div, letter);
  if ((div || letter) && !picks) return { content: pickBoth };
  // BY LETTER: any rating (the letter sets the difficulty), like the website's Gimme.
  if (picks) return gimmeView(m, 800, 3500, topic ?? "", undefined, picks);
  const from = rating ?? Math.min(3500, Math.max(800, Math.round((m.cfRating || 800) / 100) * 100));
  return gimmeView(m, from, Math.max(from, to ?? from), topic ?? "");
}

export const GIMME_TOPICS = GIT_GUD_TAGS.slice(0, 25);

// ---------------------------------------------------------------------------
// /duel
// ---------------------------------------------------------------------------

export async function duelCommand(discordId: string, opponentDiscordId: string, rating: number, minutes: number, rated: boolean): Promise<Reply> {
  const me = await memberByDiscord(discordId);
  if (!me) return { content: linkHint, flags: 64 };
  const them = await memberByDiscord(opponentDiscordId);
  if (!them) return { content: "That member hasn't linked their Arena account yet (they can use /link).", flags: 64 };
  const targetRating = Math.min(3500, Math.max(800, Math.round(rating / 100) * 100));
  const r = await createChallenge(me.id, { opponentHandle: them.cfHandle!, targetRating, durationMin: minutes, rated });
  if (!r.ok) return { content: `⚠ ${r.error}`, flags: 64 };
  return {
    content: `<@${opponentDiscordId}>, you've been challenged!`,
    allowed_mentions: { parse: [], users: [opponentDiscordId] },
    embeds: [
      {
        title: `⚔ ${me.cfHandle} challenges ${them.cfHandle}`,
        url: `${SITE}/duels/${r.id}`,
        color: COLOR.signal,
        description: `A random **${targetRating}** problem neither of you has tried · **${minutes} min** · ${r.note ? md(r.note) : rated ? "rated" : "unrated"}\nThe challenge expires in 15 minutes.`,
      },
    ],
    components: [row(button("Accept", `duel:accept:${r.id}`, 3, "⚔️"), button("Decline", `duel:decline:${r.id}`, 4), button("Cancel", `duel:cancel:${r.id}`, 2), linkButton("Open on the Arena", `${SITE}/duels/${r.id}`))],
  };
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

/** What a button press does: an edit to the message it's on, and/or a private reply to the presser. */
/** What a button press does: edit its message, reply privately, and/or post a new public message. */
export type ButtonResult = { edit?: Reply; whisper?: string; announce?: Reply };

export async function pressButton(customId: string, discordId: string): Promise<ButtonResult> {
  const [kind, action, id, ...rest] = customId.split(":");
  const presser = await memberByDiscord(discordId);
  if (!presser) return { whisper: linkHint };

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
      // Gimme is private, a gitgud is public: say so here, and post the card in the channel.
      return {
        edit: { content: "🚩 It's your gitgud now. It's posted in the channel, with its buttons.", embeds: [], components: [] },
        announce: await questView(presser, "🚩 New gitgud from /gimme!"),
      };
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

  if (kind === "duel") {
    const [duel] = await db.select().from(duels).where(eq(duels.id, id));
    if (!duel) return { whisper: "That duel no longer exists." };
    if (action === "accept" || action === "decline") {
      if (presser.id !== duel.opponentId) return { whisper: "Only the challenged player can answer." };
      if (action === "decline") {
        await respond(id, presser.id, "decline");
        return { edit: { content: "", embeds: [{ title: "Challenge declined", url: `${SITE}/duels/${id}`, color: COLOR.navy }], components: [] } };
      }
      const r = await accept(id, presser.id);
      if (!r.ok) return { whisper: `⚠ ${r.error}` };
      const [started] = await db.select().from(duels).where(eq(duels.id, id));
      const at = started?.startsAt?.getTime();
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
    if (action === "cancel") {
      if (presser.id !== duel.challengerId) return { whisper: "Only the challenger can cancel." };
      await respond(id, presser.id, "cancel");
      return { edit: { content: "", embeds: [{ title: "Challenge cancelled", url: `${SITE}/duels/${id}`, color: COLOR.navy }], components: [] } };
    }
  }
  return { whisper: "That button doesn't do anything anymore." };
}
