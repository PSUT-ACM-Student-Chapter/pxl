// Pure builders and parsers for Discord /duel custom-problem embeds and /duel-host
// private blind-duel modals & spoiler-free channel embeds.
// Kept free of `server-only` and DB imports so unit tests exercise every branch directly.

import { duelProblemHref, formatDuelProblemBadge } from "./duel-problems";
import { md } from "./discord-md";
import type { ModalField, ModalPayload } from "./discord-ops-ui";

export const DUEL_HOST_MODAL_PREFIX = "duel:host:";
export const ALLOWED_DUEL_DURATIONS = [30, 45, 60, 90] as const;

/** Shared Discord slash-command schemas for `/duel` and `/duel-host` (tested directly for Discord API limits). */
export const DUEL_SLASH_COMMANDS = [
  {
    name: "duel",
    description: "Challenge someone to a 1v1 on a random rating or a specific Codeforces/Gym problem",
    options: [
      { type: 6, name: "opponent", description: "Who to challenge", required: true },
      {
        type: 4,
        name: "minutes",
        description: "How long",
        required: true,
        choices: ALLOWED_DUEL_DURATIONS.map((m) => ({ name: `${m} min`, value: m })),
      },
      {
        type: 4,
        name: "rating",
        description: "Random problem rating (e.g. 1400; optional if problem is set)",
        required: false,
        min_value: 800,
        max_value: 3500,
      },
      {
        type: 3,
        name: "problem",
        description: "Specific CF problem ID (1950C) or CF/Gym/Group URL (unrated)",
        required: false,
        max_length: 240,
      },
      {
        type: 5,
        name: "rated",
        description: "Changes duel ratings for random duels (default yes)",
        required: false,
      },
    ],
  },
  {
    name: "duel-host",
    description: "Host a blind 1v1 duel for two players (enter the hidden problem privately in a form)",
    options: [
      {
        type: 6,
        name: "player1",
        description: "First player (optional — leave blank to enter CF handles in the form)",
        required: false,
      },
      {
        type: 6,
        name: "player2",
        description: "Second player (optional — leave blank to enter CF handles in the form)",
        required: false,
      },
      {
        type: 4,
        name: "minutes",
        description: "How long (default 60 min)",
        required: false,
        choices: ALLOWED_DUEL_DURATIONS.map((m) => ({ name: `${m} min`, value: m })),
      },
      {
        type: 5,
        name: "rated",
        description: "Mark rated (coaches & organizers only; default no)",
        required: false,
      },
    ],
  },
] as const;

const SNOWFLAKE_RE = /^\d{5,25}$/;
const COLOR_SIGNAL = 0xd93829;
const COLOR_ACM = 0x0085ca;
const COLOR_PHOSPHOR = 0x22c55e;
const COLOR_NAVY = 0x0f172a;

type DiscordButton =
  | { type: 2; style: 1 | 2 | 3 | 4; label: string; custom_id: string; emoji?: { name: string } }
  | { type: 2; style: 5; label: string; url: string; emoji?: { name: string } };

const actionButton = (label: string, custom_id: string, style: 1 | 2 | 3 | 4 = 2, emoji?: string): DiscordButton => ({
  type: 2,
  style,
  label,
  custom_id,
  ...(emoji ? { emoji: { name: emoji } } : {}),
});

const urlButton = (label: string, url: string, emoji?: string): DiscordButton => ({
  type: 2,
  style: 5,
  label,
  url,
  ...(emoji ? { emoji: { name: emoji } } : {}),
});

const actionRow = (...components: DiscordButton[]) => ({ type: 1 as const, components });

export function normalizeDuelDuration(minutes?: number | null): number {
  if (minutes != null && (ALLOWED_DUEL_DURATIONS as readonly number[]).includes(minutes)) {
    return minutes;
  }
  return 60;
}

/**
 * Build the private Discord Modal for `/duel-host`.
 * Problem ID/URL is ONLY ever collected inside this modal (never as a public slash-command option),
 * so players in the channel can never see it.
 */
export function buildDuelHostModal(opts: {
  p1DiscordId?: string | null;
  p2DiscordId?: string | null;
  minutes?: number | null;
  rated?: boolean;
}): ModalPayload {
  const p1 = opts.p1DiscordId && SNOWFLAKE_RE.test(opts.p1DiscordId) ? opts.p1DiscordId : "";
  const p2 = opts.p2DiscordId && SNOWFLAKE_RE.test(opts.p2DiscordId) ? opts.p2DiscordId : "";
  const minutes = normalizeDuelDuration(opts.minutes);
  const ratedFlag = opts.rated ? "1" : "0";

  const fields: ModalField[] = [];
  if (!p1) {
    fields.push({
      type: 4,
      custom_id: "player1",
      style: 1,
      label: "Player 1 Codeforces handle",
      placeholder: "e.g. tourist",
      required: true,
      min_length: 1,
      max_length: 30,
    });
  }
  if (!p2) {
    fields.push({
      type: 4,
      custom_id: "player2",
      style: 1,
      label: "Player 2 Codeforces handle",
      placeholder: "e.g. Benq",
      required: true,
      min_length: 1,
      max_length: 30,
    });
  }
  fields.push(
    {
      type: 4,
      custom_id: "problem",
      style: 1,
      label: "Hidden problem ID or URL (CF / Gym / Group)",
      placeholder: "e.g. 1950C or https://codeforces.com/gym/104555/problem/B",
      required: false,
      max_length: 240,
    },
    {
      type: 4,
      custom_id: "rating",
      style: 1,
      label: "Or random target rating (800–3500)",
      placeholder: "Leave blank if you entered a problem above (e.g. 1400)",
      required: false,
      max_length: 10,
    },
  );

  return {
    custom_id: `${DUEL_HOST_MODAL_PREFIX}submit:${p1}:${p2}:${minutes}:${ratedFlag}`,
    title: "Host Blind Duel (Private)",
    components: fields.map((f) => ({ type: 1, components: [f] })),
  };
}

export type ParsedDuelHostModalId = {
  p1DiscordId: string | null;
  p2DiscordId: string | null;
  durationMin: number;
  rated: boolean;
};

/** Parse `duel:host:submit:<p1>:<p2>:<minutes>:<rated>` safely. */
export function parseDuelHostModalId(customId: string): ParsedDuelHostModalId | null {
  const parts = customId.split(":");
  if (parts.length !== 7 || parts[0] !== "duel" || parts[1] !== "host" || parts[2] !== "submit") {
    return null;
  }
  const [, , , rawP1, rawP2, rawMin, rawRated] = parts;
  if (rawP1 && !SNOWFLAKE_RE.test(rawP1)) return null;
  if (rawP2 && !SNOWFLAKE_RE.test(rawP2)) return null;
  const durationMin = Number(rawMin);
  if (!(ALLOWED_DUEL_DURATIONS as readonly number[]).includes(durationMin)) return null;
  if (rawRated !== "0" && rawRated !== "1") return null;
  return {
    p1DiscordId: rawP1 || null,
    p2DiscordId: rawP2 || null,
    durationMin,
    rated: rawRated === "1",
  };
}

export type ParsedDuelHostFields =
  | {
      ok: true;
      player1Handle?: string;
      player2Handle?: string;
      problemInput?: string;
      targetRating?: number;
    }
  | { ok: false; error: string };

/** Validate modal field values submitted by a blind duel host. */
export function parseDuelHostModalFields(
  fields: Record<string, string>,
  meta: { hasP1: boolean; hasP2: boolean },
): ParsedDuelHostFields {
  const player1Handle = (fields.player1 ?? "").trim().replace(/^@+/, "");
  const player2Handle = (fields.player2 ?? "").trim().replace(/^@+/, "");
  if (!meta.hasP1 && !player1Handle) {
    return { ok: false, error: "Enter Player 1's Codeforces handle." };
  }
  if (!meta.hasP2 && !player2Handle) {
    return { ok: false, error: "Enter Player 2's Codeforces handle." };
  }
  if (player1Handle.length > 30 || player2Handle.length > 30) {
    return { ok: false, error: "Codeforces handles must be 30 characters or shorter." };
  }

  const problemInput = (fields.problem ?? "").trim();
  if (problemInput.length > 240) {
    return { ok: false, error: "Problem input is too long (max 240 characters)." };
  }

  const rawRating = (fields.rating ?? "").trim();
  let targetRating: number | undefined;
  if (!problemInput && rawRating) {
    if (!/^\d{3,4}$/.test(rawRating)) {
      return { ok: false, error: "Target rating must be a multiple of 100 between 800 and 3500 (e.g. 1400)." };
    }
    const n = Number(rawRating);
    if (!Number.isInteger(n) || n < 800 || n > 3500 || n % 100 !== 0) {
      return { ok: false, error: "Target rating must be a multiple of 100 between 800 and 3500 (e.g. 1400)." };
    }
    targetRating = n;
  }

  if (!problemInput && targetRating == null) {
    return { ok: false, error: "Enter either a Codeforces problem ID/URL or a target rating (800–3500)." };
  }

  return {
    ok: true,
    ...(player1Handle ? { player1Handle } : {}),
    ...(player2Handle ? { player2Handle } : {}),
    ...(problemInput ? { problemInput } : {}),
    ...(targetRating != null ? { targetRating } : {}),
  };
}

/**
 * Format the public `/duel` invite description for a direct 1v1 challenge.
 * Private CF Group URLs/codes/titles are redacted in public Discord channels so private
 * training mashups never leak outside the two participants on PXL Arena.
 */
export function formatDirectDuelEmbed(input: {
  duelId: string;
  siteUrl: string;
  challengerHandle: string;
  opponentHandle: string;
  opponentDiscordId: string;
  durationMin: number;
  rated: boolean;
  targetRating: number;
  note?: string;
  problem?: {
    key: string;
    name: string | null;
    rating: number | null;
    url: string | null;
  } | null;
}) {
  const duelUrl = `${input.siteUrl}/duels/${input.duelId}`;
  const validOpponentId = SNOWFLAKE_RE.test(input.opponentDiscordId) ? input.opponentDiscordId : null;
  let summaryLine: string;

  if (input.problem) {
    const isPrivateGroup = Boolean(input.problem.url?.includes("/group/"));
    if (isPrivateGroup) {
      summaryLine = `Picked problem: **Private Group problem** (unrated · open on PXL Arena to view) · **${input.durationMin} min**`;
    } else {
      const badge = formatDuelProblemBadge({
        key: input.problem.key,
        rating: input.problem.rating,
        url: input.problem.url,
      });
      const href = duelProblemHref(input.problem.key, input.problem.url);
      const titleText = input.problem.name ? `${badge.code} · ${md(input.problem.name)}` : badge.code;
      summaryLine = `Picked problem: [**${titleText}**](${href}) (${badge.label} · unrated) · **${input.durationMin} min**`;
    }
  } else {
    summaryLine = `A random **${input.targetRating}** problem neither of you has tried · **${input.durationMin} min** · ${input.note ? md(input.note) : input.rated ? "rated" : "unrated"}`;
  }

  return {
    content: validOpponentId ? `<@${validOpponentId}>, you've been challenged!` : "",
    allowed_mentions: { parse: [], users: validOpponentId ? [validOpponentId] : [] },
    embeds: [
      {
        title: `⚔ ${md(input.challengerHandle)} challenges ${md(input.opponentHandle)}`,
        url: duelUrl,
        color: COLOR_SIGNAL,
        description: `${summaryLine}\nThe challenge expires in 15 minutes.`,
      },
    ],
    components: [
      actionRow(
        actionButton("Accept", `duel:accept:${input.duelId}`, 3, "⚔️"),
        actionButton("Decline", `duel:decline:${input.duelId}`, 4),
        actionButton("Cancel", `duel:cancel:${input.duelId}`, 2),
        urlButton("Open on the Arena", duelUrl),
      ),
    ],
  };
}

/**
 * Format the public, strictly spoiler-free Discord message for a pending host-set blind duel.
 * Intentionally does NOT accept problem key, name, rating, or URL so spoilers are impossible here.
 */
export function formatBlindDuelPendingMessage(input: {
  duelId: string;
  siteUrl: string;
  p1Handle: string;
  p2Handle: string;
  hostDisplay: string;
  durationMin: number;
  rated: boolean;
  hasCustomProblem: boolean;
  targetRating?: number | null;
  ready: { a: boolean; b: boolean };
  p1DiscordId?: string | null;
  p2DiscordId?: string | null;
  pingPlayers?: boolean;
}) {
  const duelUrl = `${input.siteUrl}/duels/${input.duelId}`;
  const mentionUsers = input.pingPlayers
    ? [input.p1DiscordId, input.p2DiscordId].filter((id): id is string => Boolean(id && SNOWFLAKE_RE.test(id)))
    : [];
  const pingPrefix =
    mentionUsers.length > 0
      ? `${mentionUsers.map((id) => `<@${id}>`).join(" ")} — you've been paired for a blind duel!`
      : "";

  const problemLine = input.hasCustomProblem
    ? `Mystery problem set by **${md(input.hostDisplay)}**`
    : `Blind **${input.targetRating ?? 1200}** duel set by **${md(input.hostDisplay)}**`;

  const p1State = input.ready.a ? "**Ready ✓**" : "Waiting…";
  const p2State = input.ready.b ? "**Ready ✓**" : "Waiting…";

  return {
    content: pingPrefix,
    allowed_mentions: { parse: [], users: mentionUsers },
    embeds: [
      {
        title: `🎭 Blind Duel · ${md(input.p1Handle)} vs ${md(input.p2Handle)}`,
        url: duelUrl,
        color: COLOR_ACM,
        description: [
          `${problemLine} · **${input.durationMin} min** · ${input.rated ? "rated" : "unrated"}`,
          `P1 (**${md(input.p1Handle)}**): ${p1State} · P2 (**${md(input.p2Handle)}**): ${p2State}`,
          "Both players must press **Accept & Ready** within 15 minutes. The problem stays hidden until the 20s countdown ends.",
        ].join("\n"),
      },
    ],
    components: [
      actionRow(
        actionButton("Accept & Ready", `duel:accept:${input.duelId}`, 3, "⚔️"),
        actionButton("Decline", `duel:decline:${input.duelId}`, 4),
        actionButton("Cancel (Host)", `duel:cancel:${input.duelId}`, 2),
        urlButton("Open on the Arena", duelUrl),
      ),
    ],
  };
}

/** Format the public Discord embed once a blind duel has started (countdown, live, or finished — always spoiler-free). */
export function formatBlindDuelStartedMessage(input: {
  duelId: string;
  siteUrl: string;
  p1Handle: string;
  p2Handle: string;
  startsAtMs?: number | null;
  status?: "active" | "finished";
  nowMs?: number;
}) {
  const duelUrl = `${input.siteUrl}/duels/${input.duelId}`;
  const pair = `${md(input.p1Handle)} vs ${md(input.p2Handle)}`;

  if (input.status === "finished") {
    return {
      content: "",
      embeds: [
        {
          title: `🎭 Blind Duel finished · ${pair}`,
          url: duelUrl,
          color: COLOR_NAVY,
          description: "This blind duel has ended. Open it on PXL Arena to view the result and replay.",
        },
      ],
      components: [actionRow(urlButton("View replay", duelUrl))],
    };
  }

  const now = input.nowMs ?? Date.now();
  const inCountdown = input.startsAtMs != null && input.startsAtMs > now;
  const title = inCountdown ? `🎭 Blind Duel starting · ${pair}` : `🎭 Blind Duel live · ${pair}`;
  const description = inCountdown
    ? `Both players are ready! The mystery problem reveals <t:${Math.floor(input.startsAtMs! / 1000)}:R>. Open the duel on PXL Arena — may the fastest AC win.`
    : "This blind duel is live! Open the duel on PXL Arena to play or spectate.";

  return {
    content: "",
    embeds: [
      {
        title,
        url: duelUrl,
        color: COLOR_PHOSPHOR,
        description,
      },
    ],
    components: [actionRow(urlButton("Go to the duel", duelUrl))],
  };
}

/** Format a closed (declined or cancelled) blind duel card cleanly without revealing any problem info. */
export function formatDuelClosedMessage(input: {
  duelId: string;
  siteUrl: string;
  title: string;
  description?: string;
}) {
  return {
    content: "",
    embeds: [
      {
        title: input.title,
        url: `${input.siteUrl}/duels/${input.duelId}`,
        color: COLOR_NAVY,
        ...(input.description ? { description: input.description } : {}),
      },
    ],
    components: [],
  };
}
