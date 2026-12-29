import { after } from "next/server";
import { hmac } from "@/lib/crypto";
import { api, DiscordError, withArenaButton } from "@/lib/discord";
import { type Interaction, PRIVATE_COMMANDS, quickReply, type Reply, slowReply, verifyInteraction } from "@/lib/discord-bot";
import { DUEL_HOST_MODAL_PREFIX } from "@/lib/discord-duel-ui";
import { OPS_PREFIX, type OpsButtonResult, type OpsModalResult, opsModalFor, pressOpsButton, submitOpsModal } from "@/lib/discord-ops";
import { safeOpsError } from "@/lib/discord-ops-ui";
import { type ButtonResult, type DuelHostModalResult, duelHostModalFor, pressButton, submitDuelHostModal } from "@/lib/discord-play";
import { trackServer } from "@/lib/posthog-server";

// POST /api/discord/interactions — Discord's "Interactions Endpoint URL" for
// the PXL bot. Every slash command, button press and modal submission arrives
// here, signed by Discord; anything without a valid signature is refused.
//
// Discord wants an answer within 3 seconds. We start working right away and
// answer directly if we're done within ~2.2 s (most commands are). Otherwise
// we answer "PXL is thinking…" and edit the real reply in afterwards
// (Discord allows up to 15 minutes), e.g. when Codeforces is slow.

export const maxDuration = 60;

const PONG = 1;
const MESSAGE = 4;
const THINKING = 5;
const UPDATING = 6; // a button press; its message will be edited
const UPDATE_NOW = 7; // a button press answered by editing its message right away
const MODAL = 9; // pop up a form modal (must be answered directly, never deferred)
const PRIVATE = 64;
const DIRECT_MS = 2200;

const hook = (i: Interaction, path = "/messages/@original") => `/webhooks/${i.application_id}/${i.token}${path}`;
const noPings = { allowed_mentions: { parse: [] } };
const oops = "Something went wrong. Try again in a minute.";

const followUp = async (i: Interaction, body: Reply, label: string) => {
  const payload = withArenaButton({ ...noPings, ...body });
  try {
    await api(hook(i, ""), { method: "POST", body: payload });
  } catch (e) {
    // On direct interaction responses, an immediate follow-up in `after()` can briefly race
    // Discord's edge registering the interaction token (HTTP 404 / 10015). Retry once.
    if (e instanceof DiscordError && e.status === 404) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        await api(hook(i, ""), { method: "POST", body: payload });
        return;
      } catch (e2) {
        console.error(`[discord] ${label} retry failed`, (e2 as Error).message);
        return;
      }
    }
    console.error(`[discord] ${label} failed`, (e as Error).message);
  }
};

/** Wait for `work` up to `ms`; null if it's still running (it keeps running). */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Edit the "thinking…" message into the reply. If Discord refuses it (e.g. a
 * bad button), try again with the text only, so nobody is left on "thinking".
 */
async function editOriginal(i: Interaction, reply: Reply) {
  try {
    await api(hook(i), { method: "PATCH", body: withArenaButton({ ...noPings, ...reply, flags: undefined }) });
  } catch (e) {
    console.error("[discord] edit failed, retrying without buttons", i.data?.name ?? i.data?.custom_id, (e as Error).message);
    await api(hook(i), { method: "PATCH", body: withArenaButton({ ...noPings, ...reply, components: [], flags: undefined }) }).catch((e2) =>
      console.error("[discord] edit failed again", (e2 as Error).message),
    );
  }
}

const log = (what: string, i: Interaction) => console.log(`[discord] ${what} ${i.data?.name ?? i.data?.custom_id ?? `type ${i.type}`}`);
const optVal = (i: Interaction, name: string) => i.data?.options?.find((o) => o.name === name)?.value;

export async function POST(request: Request) {
  const body = await request.text();
  const ok = await verifyInteraction(body, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"));
  if (!ok) return new Response("Bad signature", { status: 401 });

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === 1) return Response.json({ type: PONG });

  const presser = interaction.member?.user ?? interaction.user;
  if (interaction.type === 2 && interaction.data?.name && presser?.id) {
    trackServer(`discord:${hmac(`ph-discord:${presser.id}`).slice(0, 24)}`, "discord_command_used", {
      command: interaction.data.name,
      in_guild: Boolean(interaction.guild_id),
      $process_person_profile: false,
    });
  }

  try {
    const quick = await quickReply(interaction);
    if (quick) {
      log("quick", interaction);
      return Response.json({ type: MESSAGE, data: withArenaButton(quick) });
    }
  } catch (e) {
    console.error("[discord] quick reply failed", (e as Error).message);
    return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: oops }) });
  }

  // Private blind duel host modal opener (/duel-host) must reply immediately with type 9.
  if (interaction.type === 2 && interaction.data?.name === "duel-host" && presser) {
    try {
      const rawP1 = optVal(interaction, "player1");
      const rawP2 = optVal(interaction, "player2");
      const rawMin = optVal(interaction, "minutes");
      const rawRated = optVal(interaction, "rated");
      const res = await duelHostModalFor(presser.id, {
        p1DiscordId: typeof rawP1 === "string" ? rawP1 : undefined,
        p2DiscordId: typeof rawP2 === "string" ? rawP2 : undefined,
        minutes: typeof rawMin === "number" ? rawMin : undefined,
        rated: rawRated === true,
      });
      if ("modal" in res) {
        log("duel-host modal", interaction);
        return Response.json({ type: MODAL, data: res.modal });
      }
      return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: res.error, ...noPings }) });
    } catch (e) {
      console.error("[discord] duel-host modal open failed", (e as Error).message);
      return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: oops, ...noPings }) });
    }
  }

  const replyModalSubmit = async (
    work: Promise<{ ephemeral: Reply; announce?: Reply }>,
    label: string,
  ) => {
    const done = await within(work, DIRECT_MS);
    if (done) {
      log(`${label} direct`, interaction);
      if (done.announce) after(() => followUp(interaction, done.announce!, `${label} announce`));
      return Response.json({ type: MESSAGE, data: withArenaButton({ ...noPings, ...done.ephemeral, flags: PRIVATE }) });
    }
    log(`${label} deferred`, interaction);
    after(async () => {
      const result = await work;
      await editOriginal(interaction, result.ephemeral);
      if (result.announce) await followUp(interaction, result.announce, `${label} announce`);
      log(`${label} finished`, interaction);
    });
    return Response.json({ type: THINKING, data: { flags: PRIVATE } });
  };

  // Private blind duel host modal submission (type 5): reply ephemerally to host + announce spoiler-free in channel.
  if (interaction.type === 5 && presser && interaction.data?.custom_id?.startsWith(DUEL_HOST_MODAL_PREFIX)) {
    const customId = interaction.data.custom_id;
    const work: Promise<DuelHostModalResult> = submitDuelHostModal(customId, interaction.data.components, presser.id).catch(
      (e: unknown) => {
        console.error("[discord] duel-host modal failed", customId, e instanceof Error ? e.message : e);
        return { ephemeral: { content: oops } };
      },
    );
    return replyModalSubmit(work, "duel-host modal");
  }

  // Modal openers (/issue, ops:issue:modal, ops:banner:modal) must reply immediately with type 9.
  const modalTrigger =
    interaction.type === 2 && interaction.data?.name === "issue"
      ? "issue"
      : interaction.type === 3 && (interaction.data?.custom_id === "ops:issue:modal" || interaction.data?.custom_id === "ops:banner:modal")
        ? interaction.data.custom_id
        : null;
  if (modalTrigger && presser) {
    try {
      const res = await opsModalFor(modalTrigger, presser.id, interaction.channel_id, interaction.guild_id);
      if ("modal" in res) {
        log("modal", interaction);
        return Response.json({ type: MODAL, data: res.modal });
      }
      return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: res.error, ...noPings }) });
    } catch (e) {
      console.error("[discord] modal open failed", modalTrigger, (e as Error).message);
      return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: safeOpsError(e, oops) }) });
    }
  }

  // An ops modal submission (type 5).
  if (interaction.type === 5 && presser && interaction.data?.custom_id?.startsWith(OPS_PREFIX)) {
    const customId = interaction.data.custom_id;
    const work: Promise<OpsModalResult> = submitOpsModal(customId, interaction.data.components, presser.id, interaction.channel_id, interaction.guild_id).catch(
      (e: unknown) => {
        console.error("[discord] ops modal failed", customId, e instanceof Error ? e.message : e);
        return { ephemeral: { content: safeOpsError(e, oops) } };
      },
    );
    return replyModalSubmit(work, "ops modal");
  }

  // An ops control panel button press (type 3, custom_id starts with "ops:").
  if (interaction.type === 3 && presser && interaction.data?.custom_id?.startsWith(OPS_PREFIX)) {
    const customId = interaction.data.custom_id;
    // Buttons on the persistent panel reply with a new ephemeral message; confirmation buttons edit their ephemeral prompt.
    const editsPrompt = customId.includes(":run") || customId.includes(":set:") || customId === "ops:cancel";
    const work: Promise<OpsButtonResult> = pressOpsButton(customId, presser.id, interaction.channel_id, interaction.guild_id).catch((e: unknown) => {
      console.error("[discord] ops button failed", customId, e instanceof Error ? e.message : e);
      const content = safeOpsError(e, oops);
      return editsPrompt ? { edit: { content, embeds: [], components: [] } } : { ephemeral: { content } };
    });
    const done = await within(work, DIRECT_MS);
    if (done) {
      log("ops button direct", interaction);
      if (done.announce) after(() => followUp(interaction, done.announce!, "announce"));
      if (done.edit) return Response.json({ type: UPDATE_NOW, data: withArenaButton({ ...noPings, ...done.edit }) });
      return Response.json({ type: MESSAGE, data: withArenaButton({ ...noPings, ...(done.ephemeral ?? { content: oops }), flags: PRIVATE }) });
    }
    log("ops button deferred", interaction);
    after(async () => {
      const result = await work;
      const reply = editsPrompt
        ? (result.edit ?? { embeds: [], components: [], ...(result.ephemeral ?? { content: oops }) })
        : (result.ephemeral ?? result.edit ?? { content: oops });
      await editOriginal(interaction, reply);
      if (result.announce) await followUp(interaction, result.announce, "announce");
      log("ops button finished", interaction);
    });
    return editsPrompt ? Response.json({ type: UPDATING }) : Response.json({ type: THINKING, data: { flags: PRIVATE } });
  }

  // A game button press (quest, gimme, duel).
  if (interaction.type === 3 && presser) {
    const work: Promise<ButtonResult> = pressButton(interaction.data?.custom_id ?? "", presser.id).catch((e: Error) => {
      console.error("[discord] button failed", interaction.data?.custom_id, e.message);
      return { whisper: oops };
    });
    const done = await within(work, DIRECT_MS);
    if (done) {
      log("button direct", interaction);
      if (done.edit) {
        if (done.whisper) after(() => followUp(interaction, { content: done.whisper, flags: PRIVATE }, "whisper"));
        return Response.json({ type: UPDATE_NOW, data: withArenaButton({ ...noPings, ...done.edit }) });
      }
      return Response.json({ type: MESSAGE, data: withArenaButton({ content: done.whisper ?? oops, flags: PRIVATE, ...noPings }) });
    }
    log("button deferred", interaction);
    after(async () => {
      const result = await work;
      if (result.edit) await editOriginal(interaction, result.edit);
      if (result.whisper) await followUp(interaction, { content: result.whisper, flags: PRIVATE }, "whisper");
      log("button finished", interaction);
    });
    return Response.json({ type: UPDATING });
  }

  if (interaction.type !== 2) return Response.json({ type: MESSAGE, data: withArenaButton({ flags: PRIVATE, content: "That doesn't do anything anymore." }) });

  // A slash command.
  const cmdName = interaction.data?.name ?? "";
  const opsPost = cmdName === "ops" && interaction.data?.options?.find((o) => o.name === "post")?.value === true;
  const isPrivate = PRIVATE_COMMANDS.has(cmdName) || (cmdName === "ops" && !opsPost);
  const work: Promise<Reply> = slowReply(interaction).catch((e: Error) => {
    console.error("[discord] command failed", interaction.data?.name, e.message);
    return { content: oops, flags: PRIVATE };
  });
  const done = await within(work, DIRECT_MS);
  if (done) {
    log("command direct", interaction);
    // Private if the command is, or if it's an error from a public command (only the sender sees it).
    const flags = isPrivate || done.flags === PRIVATE ? PRIVATE : undefined;
    return Response.json({ type: MESSAGE, data: withArenaButton({ ...noPings, ...done, flags }) });
  }

  log("command deferred", interaction);
  after(async () => {
    const reply = await work;
    // A public command that ended in an error (e.g. a /duel that can't start): show it to the sender only.
    if (!isPrivate && reply.flags === PRIVATE) {
      await api(hook(interaction), { method: "DELETE" }).catch(() => {});
      await api(hook(interaction, ""), { method: "POST", body: withArenaButton({ ...reply, ...noPings }) }).catch((e) => console.error("[discord] follow-up failed", (e as Error).message));
    } else {
      // Whether it's private was decided when deferring; an edit can't change it.
      await editOriginal(interaction, reply);
    }
    log("command finished", interaction);
  });
  return Response.json({ type: THINKING, data: isPrivate ? { flags: PRIVATE } : {} });
}
